"""Тесты HTTP-сервиса трейлеров — tools/trailer_service.py (spec trailer-search-service).

Устройство и YouTube не нужны: сервер поднимается на эфемерном порту loopback, поиск —
двойник `TrailerFinder`, часы подставные (design.md, решение 3). Адаптер библиотеки
`trailer-search` проверяется двойниками её функции и классов: модуль грузится без неё.
"""

import http.client
import json
import logging
import re
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from email.message import Message
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

from torrent_news import read_key  # noqa: E402
from trailer_service import (  # noqa: E402
    Found,
    GithubIssues,
    Issue,
    LibraryFinder,
    Reporter,
    SearchFailed,
    TrackerFailed,
    TrailerAnswer,
    TrailerFinder,
    TrailerQuery,
    build_server,
    issue_body,
    main,
    parse_report,
    read_env,
)

PICK = TrailerAnswer("J2VS_OlUJtA", "Зверь (2026)#трейлер в русской озвучке", 0.3, "ambiguous: 2")
NO_PICK = TrailerAnswer(None, None, 0.0, "no candidates")
# Пул поиска «Зверь» 2026 в полях кандидата golden set (proposal.md, Why).
POOL = (
    {
        "video_id": "J2VS_OlUJtA",
        "title": "Зверь (2026)#трейлер в русской озвучке",
        "channel": "Трейлеры",
        "description": "Русский трейлер фильма «Зверь»",
        "published_at": "2026-09-01T10:00:00Z",
    },
    {
        "video_id": "aB3xQ9zLk2w",
        "title": "The Beast | Official Trailer",
        "channel": "Netflix",
        "description": "",
        "published_at": "2026-08-20T16:00:00Z",
    },
    {
        "video_id": "old-beast-22",
        "title": "Зверь (2022) — трейлер",
        "channel": "Кино",
        "description": "Идрис Эльба",
        "published_at": "2022-07-01T09:00:00Z",
    },
)
FOUND = Found(PICK, POOL)
TMDB_VIDEOS = [
    {
        "key": "dvdJ--DV0Uo",
        "iso_639_1": "ru",
        "type": "Trailer",
        "official": True,
        "site": "YouTube",
        "name": "Зверь — русский трейлер",
    }
]
# Жалоба плагина на ролик сервиса для «Зверь» (тот же запрос, что BEAST) с KP-карточки.
REPORT = {
    "title": "Зверь",
    "original_title": "The Beast",
    "year": "2026",
    "video_id": "J2VS_OlUJtA",
    "shown": "service",
    "tmdb_videos": "[]",
    "source": "KP",
    "id": "5512124",
}
TMDB_REPORT = REPORT | {
    "video_id": "dvdJ--DV0Uo",
    "shown": "tmdb",
    "tmdb_videos": json.dumps(TMDB_VIDEOS),
    "source": "tmdb",
    "id": "1185344",
}
BEAST_KEY = "Зверь|The Beast|2026||"
ISSUE_URL = "https://github.com/ekolvah/trailer-search/issues/"
DAY_S = 24 * 60 * 60
BEAST = "/trailer?title=%D0%97%D0%B2%D0%B5%D1%80%D1%8C&original_title=The%20Beast&year=2026"
GENTLEMEN = (
    "/trailer?title=%D0%94%D0%B6%D0%B5%D0%BD%D1%82%D0%BB%D1%8C%D0%BC%D0%B5%D0%BD%D1%8B"
    "&original_title=The%20Gentlemen&year=2024"
)


class FakeFinder:
    """Отвечает по очереди из `answers` (`TrailerAnswer` — с пустым пулом); исключение в очереди
    бросается."""

    def __init__(self, *answers: Found | TrailerAnswer | Exception) -> None:
        self.answers = list(answers)
        self.queries: list[TrailerQuery] = []

    def find(self, query: TrailerQuery) -> Found:
        self.queries.append(query)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer if isinstance(answer, Found) else Found(answer)


@dataclass
class FakeTracker:
    """GitHub в памяти: заведённые issue (открытые), `fail` — бросается из `find_or_create`,
    `dropped` — метки, которые «GitHub» молча отбрасывает."""

    fail: Exception | None = None
    dropped: tuple[str, ...] = ()
    issues: list[dict[str, Any]] = field(default_factory=list)

    def find_or_create(
        self, key: str, title: str, body: str, labels: tuple[str, ...]
    ) -> tuple[Issue, bool]:
        if self.fail is not None:
            raise self.fail
        for issue in self.issues:
            if issue["key"] == key:
                return self._issue(issue), False
        kept = tuple(label for label in labels if label not in self.dropped)
        issue = {"key": key, "title": title, "body": body, "labels": kept}
        issue["number"] = 42 + len(self.issues)
        self.issues.append(issue)
        return self._issue(issue), True

    @staticmethod
    def _issue(issue: dict[str, Any]) -> Issue:
        n = issue["number"]
        return Issue(n, f"https://github.com/ekolvah/trailer-search/issues/{n}", issue["labels"])


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@dataclass
class Service:
    finder: FakeFinder
    clock: Clock
    base: str
    tracker: FakeTracker | None = None


VERSIONS = {"trailer-search": "0.3.1", "yt-dlp": "2026.11.1"}
NOW = datetime(2026, 12, 12, 10, 30, tzinfo=UTC)


@contextmanager
def serving(
    finder: TrailerFinder, clock: Clock, tracker: FakeTracker | None = None
) -> Iterator[str]:
    reporter = Reporter(tracker, VERSIONS, lambda: NOW) if tracker else None
    server = build_server(finder, clock, port=0, reporter=reporter)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def service(request: pytest.FixtureRequest) -> Iterator[Service]:
    finder = FakeFinder(*request.param)
    clock = Clock()
    tracker = FakeTracker()
    with serving(finder, clock, tracker) as base:
        yield Service(finder, clock, base, tracker)


def get(svc: Service, path: str) -> tuple[int, Any]:
    try:
        with urllib.request.urlopen(svc.base + path, timeout=5) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read())


def post(svc: Service, path: str, fields: dict[str, str]) -> tuple[int, Any]:
    req = urllib.request.Request(
        svc.base + path,
        data=urllib.parse.urlencode(fields).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"},
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read())


@pytest.mark.parametrize("service", [[PICK]], indirect=True)
def test_found_returns_pick(service: Service) -> None:
    status, body = get(service, BEAST)
    assert status == 200
    assert body == {
        "video_id": "J2VS_OlUJtA",
        "title": "Зверь (2026)#трейлер в русской озвучке",
        "confidence": 0.3,
        "reason": "ambiguous: 2",
    }
    assert service.finder.queries == [TrailerQuery("Зверь", "The Beast", 2026)]


@pytest.mark.parametrize("service", [[NO_PICK]], indirect=True)
def test_no_match_returns_null(service: Service) -> None:
    status, body = get(service, BEAST)
    assert status == 200
    assert body["video_id"] is None
    assert body["reason"] == "no candidates"


@pytest.mark.parametrize("service", [[]], indirect=True)
@pytest.mark.parametrize(
    "path",
    ["/trailer", "/trailer?title=", "/trailer?title=x&year=20x6", "/trailer?original_title=x"],
)
def test_bad_request_400(service: Service, path: str) -> None:
    status, body = get(service, path)
    assert status == 400
    assert body["error"]
    assert service.finder.queries == []


@pytest.mark.parametrize("service", [[PICK]], indirect=True)
@pytest.mark.parametrize(
    ("suffix", "season", "series"),
    [
        ("&season=2", 2, None),
        ("&series=1", None, True),
        ("&series=0", None, False),
        ("", None, None),
    ],
)
def test_param_passed_to_finder(
    service: Service, suffix: str, season: int | None, series: bool | None
) -> None:
    status, body = get(service, GENTLEMEN + suffix)
    assert (status, body["video_id"]) == (200, "J2VS_OlUJtA")
    assert service.finder.queries == [
        TrailerQuery("Джентльмены", "The Gentlemen", 2024, season, series)
    ]


@pytest.mark.parametrize("service", [[]], indirect=True)
@pytest.mark.parametrize(
    ("name", "value"),
    [("season", v) for v in ["0", "-1", "x", "1.5", "²"]] + [("series", "2"), ("series", "true")],
)
def test_bad_int_param_400(service: Service, name: str, value: str) -> None:
    status, body = get(service, GENTLEMEN + f"&{name}=" + urllib.parse.quote(value))
    assert status == 400
    assert name in body["detail"]
    assert service.finder.queries == []


@pytest.mark.parametrize("service", [[]], indirect=True)
def test_unknown_path_404(service: Service) -> None:
    status, _ = get(service, "/nope")
    assert status == 404


@pytest.mark.parametrize("service", [[PICK]], indirect=True)
def test_optional_params_absent(service: Service) -> None:
    status, _ = get(service, "/trailer?title=x")
    assert status == 200
    assert service.finder.queries == [TrailerQuery("x", "", None)]


@pytest.mark.parametrize(
    "service", [[SearchFailed("Sign in to confirm you're not a bot")]], indirect=True
)
def test_retrieval_error_502_logged(service: Service, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.ERROR):
        status, body = get(service, BEAST)
    assert status == 502
    assert body["error"]
    assert "not a bot" in body["detail"]
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1
    assert "Зверь" in errors[0] and "2026" in errors[0]


@pytest.mark.parametrize(
    ("service", "path", "form"),
    [
        ([PICK], BEAST, None),
        ([SearchFailed("blocked")], BEAST, None),
        ([], "/trailer", None),
        ([], "/nope", None),
        ([FOUND], "/report", TMDB_REPORT),
        ([], "/report", REPORT),
        ([], "/report", {}),
    ],
    indirect=["service"],
)
def test_cors_any_origin(service: Service, path: str, form: dict[str, str] | None) -> None:
    # Страница Lampa (http://lampa.mx) читает ответ loopback-сервиса только с этим заголовком:
    # без него WebView отдаёт плагину status 0, хотя сервис ответил 200 (наблюдение 2026-11-16).
    data = None if form is None else urllib.parse.urlencode(form).encode()
    req = urllib.request.Request(
        service.base + path, data=data, headers={"Origin": "http://lampa.mx"}
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            headers = resp.headers
    except urllib.error.HTTPError as err:
        headers = err.headers
    assert headers["Access-Control-Allow-Origin"] == "*"


@pytest.mark.parametrize("service", [[PICK]], indirect=True)
def test_cache_hit_skips_search(service: Service) -> None:
    first = get(service, BEAST)
    service.clock.now += DAY_S - 1
    assert get(service, BEAST) == first
    assert len(service.finder.queries) == 1


@pytest.mark.parametrize("service", [[NO_PICK]], indirect=True)
def test_cache_keeps_null(service: Service) -> None:
    get(service, BEAST)
    status, body = get(service, BEAST)
    assert (status, body["video_id"]) == (200, None)
    assert len(service.finder.queries) == 1


@pytest.mark.parametrize("service", [[NO_PICK, PICK]], indirect=True)
def test_cache_expires_after_24h(service: Service) -> None:
    get(service, BEAST)
    service.clock.now += DAY_S + 1
    status, body = get(service, BEAST)
    assert (status, body["video_id"]) == (200, "J2VS_OlUJtA")
    assert len(service.finder.queries) == 2


@pytest.mark.parametrize("service", [[NO_PICK, PICK]], indirect=True)
@pytest.mark.parametrize(
    ("first", "second", "params"),
    [
        ("", "&season=2", [(None, None), (2, None)]),
        ("&series=0", "&series=1", [(None, False), (None, True)]),
    ],
)
def test_cache_key_includes_params(
    service: Service, first: str, second: str, params: list[tuple[Any, Any]]
) -> None:
    get(service, GENTLEMEN + first)
    status, body = get(service, GENTLEMEN + second)
    assert (status, body["video_id"]) == (200, "J2VS_OlUJtA")
    assert [(q.season, q.series) for q in service.finder.queries] == params


@pytest.mark.parametrize("service", [[SearchFailed("blocked"), PICK]], indirect=True)
def test_error_not_cached(service: Service) -> None:
    assert get(service, BEAST)[0] == 502
    status, body = get(service, BEAST)
    assert (status, body["video_id"]) == (200, "J2VS_OlUJtA")
    assert len(service.finder.queries) == 2


# --- адаптер библиотеки trailer-search: двойники find_trailer, FilmProfile, TrailerRetrievalError


@dataclass
class FakeProfile:
    ru_title: str
    original_title: str
    year: int | None
    season: int | None = None
    series: bool | None = None


@dataclass
class FakePick:
    video_id: str | None
    title: str | None
    confidence: float
    reason: str


class FakeRetrievalError(Exception):
    pass


@dataclass
class FakeCandidate:
    video_id: str
    title: str
    channel: str = ""
    description: str = ""
    published_at: str = ""


class FakeRetriever:
    """Двойник `YtDlpRetriever`: отдаёт пул `FakeCandidate`, запросы — в `profiles`."""

    def __init__(self, *pool: FakeCandidate) -> None:
        self.pool = list(pool)
        self.profiles: list[Any] = []

    def search_candidates(self, profile: Any) -> list[FakeCandidate]:
        self.profiles.append(profile)
        return self.pool


def test_library_adapter_records_pool() -> None:
    pool = [FakeCandidate(**c) for c in POOL]

    def find(profile: Any, retriever: Any) -> FakePick:
        first = retriever.search_candidates(profile)[0]
        return FakePick(first.video_id, first.title, 0.3, "ambiguous: 2")

    retriever = FakeRetriever(*pool)
    found = LibraryFinder(retriever, find, FakeProfile, FakeRetrievalError).find(
        TrailerQuery("Зверь", "The Beast", 2026)
    )
    assert found == FOUND
    assert found.candidates[0]["description"] == "Русский трейлер фильма «Зверь»"
    assert retriever.profiles == [FakeProfile("Зверь", "The Beast", 2026)]


def test_library_adapter_maps_pick() -> None:
    seen: list[Any] = []

    def find(profile: Any, _retriever: Any) -> FakePick:
        seen.append(profile)
        return FakePick("J2VS_OlUJtA", "Зверь", 0.3, "ambiguous: 2")

    finder = LibraryFinder(FakeRetriever(), find, FakeProfile, FakeRetrievalError)
    answer = finder.find(TrailerQuery("Зверь", "The Beast", 2026)).answer
    assert answer == TrailerAnswer("J2VS_OlUJtA", "Зверь", 0.3, "ambiguous: 2")
    assert seen == [FakeProfile("Зверь", "The Beast", 2026)]


@pytest.mark.parametrize(("season", "series"), [(2, None), (None, True), (None, False)])
def test_library_adapter_passes_params(season: int | None, series: bool | None) -> None:
    seen: list[Any] = []

    def find(profile: Any, _retriever: Any) -> FakePick:
        seen.append(profile)
        return FakePick("3xow3-n2VQM", "Джентльмены (2 сезон)", 0.9, "ru language")

    finder = LibraryFinder(FakeRetriever(), find, FakeProfile, FakeRetrievalError)
    answer = finder.find(TrailerQuery("Джентльмены", "The Gentlemen", 2024, season, series)).answer
    assert answer == TrailerAnswer("3xow3-n2VQM", "Джентльмены (2 сезон)", 0.9, "ru language")
    assert seen == [FakeProfile("Джентльмены", "The Gentlemen", 2024, season=season, series=series)]


def test_rejected_profile_400() -> None:
    # trailer-search v0.3.0 отвергает `season` с `series=False` в FilmProfile (design.md, решение 4).
    searched: list[Any] = []

    def reject(*_args: Any, **_kwargs: Any) -> Any:
        raise ValueError("season 2 contradicts series=False")

    clock = Clock()
    with serving(
        LibraryFinder(
            FakeRetriever(), lambda p, _r: searched.append(p), reject, FakeRetrievalError
        ),
        clock,
    ) as base:
        status, body = get(Service(FakeFinder(), clock, base), GENTLEMEN + "&season=2&series=0")
    assert status == 400
    assert "contradicts" in body["detail"]
    assert searched == []


def test_library_adapter_season_fallback_null() -> None:
    # Текст замены — trailer-search v0.2.0, strategy.py:158 (design.md, решение 5).
    def find(_profile: Any, _retriever: Any) -> FakePick:
        return FakePick(
            "1st-season", "Джентльмены (1 сезон)", 0.9, "ru language; season 2 fallback"
        )

    finder = LibraryFinder(FakeRetriever(), find, FakeProfile, FakeRetrievalError)
    answer = finder.find(TrailerQuery("Джентльмены", "The Gentlemen", 2024, 2)).answer
    assert answer == TrailerAnswer(None, None, 0.0, "ru language; season 2 fallback")


def test_library_adapter_maps_error() -> None:
    def find(profile: Any, _retriever: Any) -> FakePick:
        raise FakeRetrievalError(f"all queries failed for {profile.ru_title}")

    finder = LibraryFinder(FakeRetriever(), find, FakeProfile, FakeRetrievalError)
    with pytest.raises(SearchFailed, match="all queries failed for Зверь"):
        finder.find(TrailerQuery("Зверь", "", None))


def test_library_adapter_passes_other_errors() -> None:
    def find(profile: Any, _retriever: Any) -> FakePick:
        raise KeyError(profile.ru_title)

    finder = LibraryFinder(FakeRetriever(), find, FakeProfile, FakeRetrievalError)
    with pytest.raises(KeyError):
        finder.find(TrailerQuery("Зверь", "", None))


def test_main_binds_loopback() -> None:
    servers: list[ThreadingHTTPServer] = []

    def run(server: ThreadingHTTPServer) -> None:
        servers.append(server)
        server.server_close()

    main(["--port", "0"], finder=FakeFinder(), run=run)
    assert servers[0].server_address[0] == "127.0.0.1"


def test_main_default_port() -> None:
    ports: list[int] = []

    def run(server: ThreadingHTTPServer) -> None:
        ports.append(server.server_address[1])
        server.server_close()

    try:
        main([], finder=FakeFinder(), run=run)
    except OSError as err:  # порт 9118 занят на машине разработчика — тест о другом
        pytest.skip(f"127.0.0.1:9118 занят: {err}")
    assert ports == [9118]


# --- жалоба на трейлер: POST /report (spec trailer-search-service, «Жалоба на трейлер»)


def golden_case(body: str) -> Any:
    match = re.search(r"```json\n(.*?)\n```", body, re.S)
    assert match, body
    return json.loads(match.group(1))


@pytest.mark.parametrize("service", [[FOUND]], indirect=True)
def test_report_creates_issue_with_pool(service: Service) -> None:
    assert get(service, BEAST)[0] == 200
    status, body = post(service, "/report", REPORT)
    assert (status, body) == (201, {"number": 42, "url": ISSUE_URL + "42"})
    assert service.tracker is not None
    [issue] = service.tracker.issues
    assert issue["key"] == BEAST_KEY
    assert issue["labels"] == ("bug", "wrong-trailer")
    assert issue["title"] == "Неверный трейлер: «Зверь» (2026)"
    for text in [
        "https://youtu.be/J2VS_OlUJtA",
        "0.3",
        "ambiguous: 2",
        "trailer-search 0.3.1",
        "yt-dlp 2026.11.1",
        "KP:5512124",
    ]:
        assert text in issue["body"], text
    case = golden_case(issue["body"])
    assert case["candidates"] == list(POOL)
    assert case["correct"] is None
    assert len(service.finder.queries) == 1  # пул из кэша, поиска заново нет


@pytest.mark.parametrize(
    ("form", "film"),
    [
        (REPORT, {"ru_title": "Зверь", "original_title": "The Beast", "year": 2026}),
        (
            REPORT | {"season": "2", "series": "1"},
            {
                "ru_title": "Зверь",
                "original_title": "The Beast",
                "year": 2026,
                "season": 2,
                "series": True,
            },
        ),
    ],
)
def test_issue_body_has_golden_case(form: dict[str, str], film: dict[str, Any]) -> None:
    report = parse_report(urllib.parse.urlencode(form | {"tmdb_videos": json.dumps(TMDB_VIDEOS)}))
    case = golden_case(issue_body(report, FOUND, VERSIONS, NOW))
    assert case == {
        "film": film,
        "correct": None,
        "candidates": list(POOL),
        "note": "report: 2026-12-12 10:30 UTC, показан J2VS_OlUJtA (service)",
        "tmdb_videos": TMDB_VIDEOS,
    }
    assert case["candidates"][0]["description"] == "Русский трейлер фильма «Зверь»"


@pytest.mark.parametrize("service", [[FOUND]], indirect=True)
def test_report_duplicate_returns_open_issue(service: Service) -> None:
    get(service, BEAST)
    assert post(service, "/report", REPORT)[0] == 201
    status, body = post(service, "/report", REPORT)
    assert (status, body) == (200, {"number": 42, "url": ISSUE_URL + "42"})
    assert service.tracker is not None and len(service.tracker.issues) == 1


@pytest.mark.parametrize("service", [[FOUND]], indirect=True)
def test_report_tmdb_searches_and_files(service: Service) -> None:
    status, body = post(service, "/report", TMDB_REPORT)
    assert (status, body["number"]) == (201, 42)
    assert service.finder.queries == [TrailerQuery("Зверь", "The Beast", 2026)]
    assert service.tracker is not None
    [issue] = service.tracker.issues
    assert issue["title"] == "Неверный трейлер: «Зверь» (2026) (TMDB)"
    case = golden_case(issue["body"])
    assert case["candidates"] == list(POOL)
    assert case["tmdb_videos"] == TMDB_VIDEOS
    # Поиск жалобы попал в кэш: /trailer по тому же запросу YouTube не спрашивает.
    assert get(service, BEAST)[0] == 200
    assert len(service.finder.queries) == 1


@pytest.mark.parametrize("shown", ["tmdb", "tmdb-season"])
def test_issue_body_tmdb_names_both(shown: str) -> None:
    report = parse_report(urllib.parse.urlencode(TMDB_REPORT | {"shown": shown}))
    body = issue_body(report, FOUND, VERSIONS, NOW)
    assert f"https://youtu.be/dvdJ--DV0Uo ({shown})" in body
    assert "выбрал бы https://youtu.be/J2VS_OlUJtA" in body
    note = f"report: 2026-12-12 10:30 UTC, показан dvdJ--DV0Uo ({shown})"
    assert golden_case(body)["note"] == note


@pytest.mark.parametrize(
    "service", [[SearchFailed("Sign in to confirm you're not a bot")]], indirect=True
)
def test_report_tmdb_search_error_files_empty_pool(
    service: Service, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING):
        status, body = post(service, "/report", TMDB_REPORT)
    assert (status, body["number"]) == (201, 42)
    assert service.tracker is not None
    [issue] = service.tracker.issues
    assert "not a bot" in issue["body"]
    assert golden_case(issue["body"])["candidates"] == []
    warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert any("not a bot" in w and "Зверь" in w for w in warnings), warnings


@pytest.mark.parametrize("service", [[FOUND, FOUND]], indirect=True)
def test_report_cache_miss_410_no_search(service: Service) -> None:
    assert post(service, "/report", REPORT) == (410, {"error": "pool expired"})
    assert service.finder.queries == []
    get(service, BEAST)
    service.clock.now += DAY_S + 1
    assert post(service, "/report", REPORT) == (410, {"error": "pool expired"})
    assert len(service.finder.queries) == 1
    assert service.tracker is not None and service.tracker.issues == []


@pytest.mark.parametrize("service", [[FOUND]], indirect=True)
def test_report_pick_mismatch_409(service: Service) -> None:
    get(service, BEAST)
    assert post(service, "/report", REPORT | {"video_id": "other-video"}) == (
        409,
        {"error": "pick changed"},
    )
    assert service.tracker is not None and service.tracker.issues == []


def test_report_labels_dropped_warns(caplog: pytest.LogCaptureFixture) -> None:
    tracker = FakeTracker(dropped=("wrong-trailer",))
    clock = Clock()
    with serving(FakeFinder(FOUND), clock, tracker) as base:
        svc = Service(FakeFinder(), clock, base, tracker)
        with caplog.at_level(logging.WARNING):
            status, body = post(svc, "/report", TMDB_REPORT)
    assert (status, body) == (201, {"number": 42, "url": ISSUE_URL + "42", "labels_dropped": True})
    warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert any("wrong-trailer" in w for w in warnings), warnings


def test_report_tracker_failure_502_logged(caplog: pytest.LogCaptureFixture) -> None:
    tracker = FakeTracker(fail=TrackerFailed("HTTP 500 from GitHub"))
    clock = Clock()
    with serving(FakeFinder(FOUND), clock, tracker) as base:
        svc = Service(FakeFinder(), clock, base, tracker)
        get(svc, BEAST)
        with caplog.at_level(logging.ERROR):
            status, body = post(svc, "/report", REPORT)
    assert status == 502
    assert "HTTP 500" in body["detail"]
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1
    assert BEAST_KEY in errors[0] and "HTTP 500" in errors[0]


def test_report_without_token_503() -> None:
    clock = Clock()
    finder = FakeFinder(FOUND)
    with serving(finder, clock, None) as base:
        svc = Service(finder, clock, base)
        assert post(svc, "/report", REPORT) == (503, {"error": "no token"})
        status, body = get(svc, BEAST)
    assert (status, body["video_id"]) == (200, "J2VS_OlUJtA")


@pytest.mark.parametrize("service", [[FOUND]], indirect=True)
@pytest.mark.parametrize(
    "form",
    [
        {k: v for k, v in REPORT.items() if k != "title"},
        {k: v for k, v in REPORT.items() if k != "video_id"},
        REPORT | {"year": "20x6"},
        REPORT | {"shown": "kinopoisk"},
        REPORT | {"tmdb_videos": "{}"},
        REPORT | {"tmdb_videos": "not json"},
    ],
)
def test_report_bad_body_400(service: Service, form: dict[str, str]) -> None:
    get(service, BEAST)
    status, body = post(service, "/report", form)
    assert status == 400
    assert body["error"] == "bad request"
    assert service.tracker is not None and service.tracker.issues == []


@pytest.mark.parametrize("content", [None, "TMDB_API_KEY=x\n", "GITHUB_TOKEN=\n"])
def test_main_without_token_warns(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, content: str | None
) -> None:
    env = tmp_path / ".env"
    if content is not None:
        env.write_text(content, encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        main(
            ["--port", "0", "--env", str(env)], finder=FakeFinder(), run=lambda s: s.server_close()
        )
    warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert any("GITHUB_TOKEN" in w for w in warnings), warnings


def test_main_with_token_no_warning(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    env = tmp_path / ".env"
    env.write_text("GITHUB_TOKEN=<токен>\n", encoding="utf-8")
    with caplog.at_level(logging.WARNING):
        main(
            ["--port", "0", "--env", str(env)], finder=FakeFinder(), run=lambda s: s.server_close()
        )
    assert not [r for r in caplog.records if "GITHUB_TOKEN" in r.getMessage()]


# --- адаптер GitHub: двойник urlopen отвечает по очереди, запросы — в requests


class FakeResponse:
    def __init__(self, data: bytes) -> None:
        self.data = data

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *_exc: Any) -> None:
        return None

    def read(self) -> bytes:
        return self.data


class FakeUrlopen:
    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.requests: list[urllib.request.Request] = []

    def __call__(self, req: urllib.request.Request, timeout: float) -> FakeResponse:
        assert timeout == 5
        self.requests.append(req)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return FakeResponse(answer if isinstance(answer, bytes) else json.dumps(answer).encode())


MARKER = f"<!-- trailer-report: {urllib.parse.quote(BEAST_KEY)} -->"
LABELS = [{"name": "bug"}, {"name": "wrong-trailer"}]


def created(number: int, labels: list[dict[str, str]]) -> dict[str, Any]:
    return {"number": number, "html_url": ISSUE_URL + str(number), "labels": labels}


def test_github_find_or_create_skips_pull_requests() -> None:
    pr = {"number": 7, "body": "fix\n" + MARKER, "pull_request": {"url": "x"}, "labels": LABELS}
    other = {"number": 8, "body": None, "html_url": ISSUE_URL + "8", "labels": LABELS}
    own = {
        "number": 9,
        "body": "жалоба\n\n" + MARKER,
        "html_url": ISSUE_URL + "9",
        "labels": LABELS,
    }
    urlopen = FakeUrlopen([pr, other, own])
    issue, was_created = GithubIssues("<токен>", urlopen).find_or_create(
        BEAST_KEY, "t", "b", ("bug", "wrong-trailer")
    )
    assert (issue, was_created) == (Issue(9, ISSUE_URL + "9", ("bug", "wrong-trailer")), False)
    [req] = urlopen.requests
    assert req.get_method() == "GET"
    assert req.full_url == (
        "https://api.github.com/repos/ekolvah/trailer-search/issues"
        "?labels=wrong-trailer&state=open&per_page=100"
    )
    assert req.get_header("Authorization") == "Bearer <токен>"

    # Маркер только у PR — заводится новый issue, маркер дописан к телу.
    urlopen = FakeUrlopen([pr], created(10, LABELS))
    issue, was_created = GithubIssues("<токен>", urlopen).find_or_create(
        BEAST_KEY, "Неверный трейлер", "тело", ("bug", "wrong-trailer")
    )
    assert (issue.number, was_created) == (10, True)
    sent = urlopen.requests[1]
    assert sent.get_method() == "POST"
    assert sent.full_url == "https://api.github.com/repos/ekolvah/trailer-search/issues"
    assert isinstance(sent.data, bytes)
    assert json.loads(sent.data) == {
        "title": "Неверный трейлер",
        "body": "тело\n\n" + MARKER,
        "labels": ["bug", "wrong-trailer"],
    }


def test_github_issues_reads_labels() -> None:
    urlopen = FakeUrlopen([], created(11, [{"name": "bug"}]))
    issue, was_created = GithubIssues("<токен>", urlopen).find_or_create(
        BEAST_KEY, "t", "b", ("bug", "wrong-trailer")
    )
    assert (issue, was_created) == (Issue(11, ISSUE_URL + "11", ("bug",)), True)


@pytest.mark.parametrize(
    "failure",
    [
        urllib.error.URLError("Name or service not known"),
        urllib.error.HTTPError("https://api.github.com", 401, "Bad credentials", Message(), None),
        TimeoutError("timed out"),
        ConnectionResetError("reset"),
        http.client.RemoteDisconnected("closed"),
        b"<html>not json</html>",
        {"message": "not a list"},
    ],
)
def test_github_issues_maps_errors(failure: Any) -> None:
    with pytest.raises(TrackerFailed):
        GithubIssues("<токен>", FakeUrlopen(failure)).find_or_create(BEAST_KEY, "t", "b", ("bug",))


@pytest.mark.parametrize("answer", [b"[]", {"number": 1}])
def test_github_issues_maps_bad_create_answer(answer: Any) -> None:
    with pytest.raises(TrackerFailed):
        GithubIssues("<токен>", FakeUrlopen([], answer)).find_or_create(
            BEAST_KEY, "t", "b", ("bug",)
        )


@pytest.mark.parametrize("length", ["abc", "-1", str(64 * 1024 + 1)])
@pytest.mark.parametrize("service", [[PICK]], indirect=True)
def test_report_bad_length_is_400(service: Service, length: str) -> None:
    # Content-Length не число, отрицательный или больше лимита: ответ 400, а не оборванное
    # соединение с трейсбеком в потоке обработчика (§IV).
    host, port = urllib.parse.urlsplit(service.base).netloc.split(":")
    conn = http.client.HTTPConnection(host, int(port), timeout=5)
    conn.putrequest("POST", "/report")
    conn.putheader("Content-Length", length)
    conn.endheaders()
    resp = conn.getresponse()
    assert resp.status == 400
    assert json.loads(resp.read())["error"] == "bad request"
    conn.close()


@pytest.mark.parametrize(
    "text",
    ["", "OTHER=1\n", "{name}=\n", "  {name} = v1 \n", "# c\n{name}=a=b\n{name}=second\n"],
)
def test_read_env_matches_torrent_news_parser(tmp_path: Path, text: str) -> None:
    # read_env — копия torrent_news.read_key (сервисы деплоятся по одному файлу в разные
    # каталоги chroot): тест держит два парсера .env одинаковыми.
    env = tmp_path / ".env"
    env.write_text(text.format(name="GITHUB_TOKEN"), encoding="utf-8")
    token = read_env(env, "GITHUB_TOKEN")
    env.write_text(text.format(name="TMDB_API_KEY"), encoding="utf-8")
    assert token == read_key(env)


def test_github_marker_survives_comment_end_in_title() -> None:
    # «-->» в названии закрыл бы HTML-комментарий маркера: ключ в маркере кодируется, и чужой
    # текст «<!-- trailer-report: a-->» за маркер не сходит.
    forged = {"number": 7, "body": "<!-- trailer-report: a-->", "labels": LABELS}
    urlopen = FakeUrlopen([forged], created(8, LABELS))
    issue, was_created = GithubIssues("<токен>", urlopen).find_or_create(
        "a-->b", "t", "b", ("bug", "wrong-trailer")
    )
    assert (issue.number, was_created) == (8, True)
    sent = urlopen.requests[1].data
    assert isinstance(sent, bytes)
    assert "<!-- trailer-report: a--%3Eb -->" in json.loads(sent)["body"]


@pytest.mark.parametrize("service", [[PICK]], indirect=True)
def test_report_non_ascii_digit_length_is_400(service: Service) -> None:
    host, port = urllib.parse.urlsplit(service.base).netloc.split(":")
    conn = http.client.HTTPConnection(host, int(port), timeout=5)
    conn.putrequest("POST", "/report")
    conn.putheader("Content-Length", "\u00b2".encode("latin-1"))
    conn.endheaders()
    resp = conn.getresponse()
    assert resp.status == 400
    conn.close()


class SlowGithub:
    """GitHub Issues в памяти: список отвечает с задержкой, чтобы две жалобы перекрылись."""

    def __init__(self) -> None:
        self.issues: list[dict[str, Any]] = []
        self.posts = 0

    def __call__(self, req: urllib.request.Request, timeout: float) -> FakeResponse:
        assert timeout == 5
        if req.get_method() == "GET":
            listed = list(self.issues)
            threading.Event().wait(0.2)
            return FakeResponse(json.dumps(listed).encode())
        self.posts += 1
        assert isinstance(req.data, bytes)
        issue = created(self.posts, LABELS) | {"body": json.loads(req.data)["body"]}
        self.issues.append(issue)
        return FakeResponse(json.dumps(issue).encode())


def test_github_parallel_reports_file_one_issue() -> None:
    # Двойное нажатие или повтор по таймауту плагина: две жалобы с одним ключом одновременно.
    github = SlowGithub()
    tracker = GithubIssues("<токен>", github)
    threads = [
        threading.Thread(target=tracker.find_or_create, args=(BEAST_KEY, "t", "b", ("bug",)))
        for _ in range(2)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert github.posts == 1
