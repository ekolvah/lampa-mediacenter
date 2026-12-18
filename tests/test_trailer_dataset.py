"""Тесты пополнения датасета запросов Langfuse — tools/trailer_service.py
(spec trailer-search-service, требование «Пополнение датасета запросов»).

Langfuse и YouTube не нужны: датасет, `urlopen` и поиск — двойники в памяти. Разметка просмотром
(требование «Разметка просмотром») идёт через настоящий `FeedingFinder` над `FakeDataset`. Фильмы и id роликов
вымышленные: настоящих запросов приставки здесь быть не должно.
"""

import base64
import http.client
import io
import json
import logging
import re
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from email.message import Message
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

from test_trailer_service import NOW, VERSIONS, Clock, FakeFinder, FakeTracker, Service, post
from trailer_service import (  # noqa: E402
    BadRequest,
    DatasetFailed,
    DatasetItem,
    FeedingFinder,
    Found,
    LangfuseDataset,
    Reporter,
    SearchFailed,
    TrackerFailed,
    TrailerAnswer,
    TrailerFinder,
    TrailerQuery,
    build_server,
    film_key,
    main,
    with_dataset_feed,
)

POOL = (
    {
        "video_id": "fake-video-1",
        "title": "Тихий маяк (2031) — русский трейлер",
        "channel": "Канал А",
        "description": "Описание",
        "published_at": "2031-01-01T10:00:00Z",
    },
    {
        "video_id": "fake-video-2",
        "title": "The Quiet Lighthouse | Official Trailer",
        "channel": "Канал Б",
        "description": "",
        "published_at": "2031-01-02T10:00:00Z",
    },
)
FOUND = Found(TrailerAnswer("fake-video-1", POOL[0]["title"], 0.9, "top"), POOL)
EMPTY = Found(TrailerAnswer(None, None, 0.0, "no candidates"))
FILM: dict[str, Any] = {
    "ru_title": "Тихий маяк",
    "original_title": "The Quiet Lighthouse",
    "year": 2031,
    "series": False,
}
QUERY = TrailerQuery("Тихий маяк", "The Quiet Lighthouse", 2031, series=False)
OTHER = TrailerQuery("Синий поезд", "The Blue Train", 2032, series=False)
OTHER_FILM: dict[str, Any] = {
    "ru_title": "Синий поезд",
    "original_title": "The Blue Train",
    "year": 2032,
    "series": False,
}
ITEMS_URL = "https://cloud.langfuse.com/api/public/dataset-items"


def path_of(query: TrailerQuery) -> str:
    params: dict[str, Any] = {
        "title": query.title,
        "original_title": query.original_title,
        "year": query.year,
    }
    if query.series is not None:
        params["series"] = int(query.series)
    return "/trailer?" + urllib.parse.urlencode(params)


class StubFinder:
    """Один и тот же ответ на любой запрос; исключение бросается. `barrier` — поиск ждёт, пока
    в него не войдут все участники."""

    def __init__(self, answer: Found | Exception, barrier: threading.Barrier | None = None) -> None:
        self.answer = answer
        self.barrier = barrier

    def find(self, query: TrailerQuery) -> Found:
        assert query.title
        if self.barrier is not None:
            self.barrier.wait(timeout=5)
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def has_cyrillic(text: str) -> bool:
    return re.search("[а-яё]", text, re.IGNORECASE) is not None


class FakeDataset:
    """Датасет в памяти: элемент `n` — `items[n]` и `expected[n]` с id `item-n`; `*_failures`
    бросаются по очереди (None — вызов проходит), `gate` — `known` отвечает, только когда событие
    взведено. `writes` — вызовы `set_expected`, `lookups` — вызовы `item`."""

    def __init__(  # noqa: PLR0913 — у каждого метода двойника своя очередь сбоев
        self,
        films: Sequence[dict[str, Any]] = (),
        known_failures: Sequence[Exception | None] = (),
        add_failures: Sequence[Exception | None] = (),
        gate: threading.Event | None = None,
        item_failures: Sequence[Exception | None] = (),
        set_failures: Sequence[Exception | None] = (),
    ) -> None:
        self.items: list[tuple[dict[str, Any], list[dict[str, str]]]] = [(f, []) for f in films]
        self.expected: list[dict[str, Any]] = [{} for _ in films]
        self.known_failures = list(known_failures)
        self.add_failures = list(add_failures)
        self.item_failures = list(item_failures)
        self.set_failures = list(set_failures)
        self.gate = gate
        self.reads = 0
        self.lookups = 0
        self.writes: list[tuple[str, dict[str, Any]]] = []

    def known(self) -> set[str]:
        self.reads += 1
        if self.gate is not None:
            assert self.gate.wait(timeout=10)
        self._fail(self.known_failures)
        return {film_key(film) for film, _ in self.items}

    def add(self, film: dict[str, Any], candidates: Sequence[dict[str, str]]) -> None:
        self._fail(self.add_failures)
        self.items.append((film, list(candidates)))
        self.expected.append({})

    def item(self, key: str) -> DatasetItem | None:
        self.lookups += 1
        self._fail(self.item_failures)
        for n, (film, candidates) in enumerate(self.items):
            if film_key(film) == key:
                return DatasetItem(f"item-{n}", tuple(candidates), dict(self.expected[n]))
        return None

    def set_expected(self, item_id: str, expected: dict[str, Any]) -> None:
        self._fail(self.set_failures)
        self.writes.append((item_id, expected))
        self.expected[int(item_id.removeprefix("item-"))] = expected

    @staticmethod
    def _fail(failures: list[Exception | None]) -> None:
        failure = failures.pop(0) if failures else None
        if failure is not None:
            raise failure

    def films(self) -> list[dict[str, Any]]:
        return [film for film, _ in self.items]


def pooled(
    expected: dict[str, Any] | None = None,
    item_failures: Sequence[Exception | None] = (),
    set_failures: Sequence[Exception | None] = (),
) -> FakeDataset:
    """Датасет с одним элементом: запрос QUERY, пул POOL, `expectedOutput` — `expected`."""
    dataset = FakeDataset(item_failures=item_failures, set_failures=set_failures)
    dataset.items.append((FILM, list(POOL)))
    dataset.expected.append(expected or {})
    return dataset


@contextmanager
def serving(
    finder: TrailerFinder, marks: FeedingFinder | None = None, reporter: Reporter | None = None
) -> Iterator[str]:
    server = build_server(finder, lambda: 0.0, port=0, reporter=reporter, marks=marks)
    threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


def get(url: str) -> tuple[int, Any]:
    try:
        with urllib.request.urlopen(url, timeout=5) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read())


def messages(caplog: pytest.LogCaptureFixture, level: int) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.levelno == level]


# --- FeedingFinder: что и когда уходит в датасет


def test_feed_adds_new_request() -> None:
    dataset = FakeDataset([OTHER_FILM])
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    with serving(feed) as base:
        status, body = get(base + path_of(QUERY))
        # Второй ответ — из кэша: до датасета он не доходит.
        assert get(base + path_of(QUERY)) == (status, body)
    feed.close()
    assert (status, body["video_id"]) == (200, "fake-video-1")
    assert dataset.items == [(OTHER_FILM, []), (FILM, list(POOL))]


def test_feed_skips_known_request() -> None:
    # Новый FeedingFinder — это перезапущенный сервис: ключи он берёт из датасета.
    dataset = FakeDataset([FILM])
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    assert feed.find(QUERY) == FOUND
    feed.close()
    assert dataset.items == [(FILM, [])]


def test_feed_parallel_misses_add_one_item() -> None:
    dataset = FakeDataset()
    feed = FeedingFinder(StubFinder(FOUND, threading.Barrier(2)), dataset, has_cyrillic)
    answers: list[tuple[int, Any]] = []
    with serving(feed) as base:
        threads = [
            threading.Thread(target=lambda: answers.append(get(base + path_of(QUERY))))
            for _ in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    feed.close()
    assert [status for status, _ in answers] == [200, 200]
    assert dataset.films() == [FILM]


def test_feed_season_and_type_are_new_requests() -> None:
    dataset = FakeDataset([FILM])
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    title, original, year = QUERY.title, QUERY.original_title, QUERY.year
    feed.find(TrailerQuery(title, original, year, series=True))
    feed.find(TrailerQuery(title, original, year, season=2, series=True))
    feed.find(TrailerQuery(title, original, year))
    feed.close()
    untyped = {name: value for name, value in FILM.items() if name != "series"}
    assert dataset.films() == [
        FILM,
        untyped | {"series": True},
        untyped | {"season": 2, "series": True},
        untyped,
    ]


def test_feed_skips_empty_pool(caplog: pytest.LogCaptureFixture) -> None:
    dataset = FakeDataset()
    feed = FeedingFinder(StubFinder(EMPTY), dataset, has_cyrillic)
    with caplog.at_level(logging.INFO):
        assert feed.find(QUERY) == EMPTY
        feed.close()
    assert dataset.items == []
    assert any("Тихий маяк" in m for m in messages(caplog, logging.INFO)), caplog.messages


@pytest.mark.parametrize(
    ("failure", "status"), [(SearchFailed("no network"), 502), (BadRequest("bad profile"), 400)]
)
def test_feed_search_error_sends_nothing(failure: Exception, status: int) -> None:
    dataset = FakeDataset()
    feed = FeedingFinder(StubFinder(failure), dataset, has_cyrillic)
    with serving(feed) as base:
        assert get(base + path_of(QUERY))[0] == status
    feed.close()
    assert (dataset.items, dataset.reads) == ([], 0)


def test_feed_answer_does_not_wait() -> None:
    gate = threading.Event()
    dataset = FakeDataset(gate=gate)
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    try:
        with serving(feed) as base:
            status, body = get(base + path_of(QUERY))
        assert (status, body["video_id"]) == (200, "fake-video-1")
        assert dataset.items == []
    finally:
        gate.set()
        feed.close()
    assert dataset.films() == [FILM]


@pytest.mark.parametrize(
    "dataset",
    [
        FakeDataset(known_failures=[DatasetFailed("read 1 of 2 items")]),
        FakeDataset(add_failures=[DatasetFailed("HTTP 401")]),
        # Не только свой класс ошибки: непрочитанный Future проглотил бы любую другую.
        FakeDataset(add_failures=[RuntimeError("unexpected")]),
    ],
    ids=["known", "add", "unexpected"],
)
def test_feed_failure_logged_answer_ok(
    dataset: FakeDataset, caplog: pytest.LogCaptureFixture
) -> None:
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    with serving(feed) as base, caplog.at_level(logging.ERROR):
        status, body = get(base + path_of(QUERY))
        feed.close()
    assert (status, body["video_id"]) == (200, "fake-video-1")
    assert dataset.items == []
    [error] = messages(caplog, logging.ERROR)
    assert "Тихий маяк|The Quiet Lighthouse|2031||0" in error


def test_feed_rereads_known_after_failure() -> None:
    # Таймаут POST: элемент мог создаться, поэтому старым ключам верить нельзя.
    dataset = FakeDataset(add_failures=[None, DatasetFailed("timed out")])
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    for query in (QUERY, OTHER, QUERY, OTHER, OTHER):
        feed.find(query)
    feed.close()
    assert dataset.reads == 2
    assert dataset.films() == [FILM, OTHER_FILM]


# --- LangfuseDataset: двойник urlopen отвечает по очереди, запросы — в requests


class FakeUrlopen:
    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.requests: list[urllib.request.Request] = []

    def __call__(self, req: urllib.request.Request, timeout: float) -> io.BytesIO:
        assert timeout == 15
        self.requests.append(req)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return io.BytesIO(answer if isinstance(answer, bytes) else json.dumps(answer).encode())


def film_n(number: int) -> dict[str, Any]:
    return {"ru_title": f"Фильм {number}", "original_title": "", "year": 2030}


def item(number: int) -> dict[str, Any]:
    return {"id": f"item-{number}", "input": {"film": film_n(number), "candidates": []}}


def page(items: list[Any], total: int) -> dict[str, Any]:
    return {"data": items, "meta": {"totalItems": total}}


def basic(public: str, secret: str) -> str:
    return "Basic " + base64.b64encode(f"{public}:{secret}".encode()).decode()


def test_dataset_add_posts_item() -> None:
    urlopen = FakeUrlopen({"id": "new-item"})
    LangfuseDataset("pk-fake", "sk-fake", urlopen).add(FILM, POOL)
    [req] = urlopen.requests
    assert (req.get_method(), req.full_url) == ("POST", ITEMS_URL)
    assert req.get_header("Authorization") == basic("pk-fake", "sk-fake")
    assert req.get_header("Content-type") == "application/json"
    assert isinstance(req.data, bytes)
    assert json.loads(req.data) == {
        "datasetName": "lampa-requests",
        "input": {"film": FILM, "candidates": list(POOL)},
    }


def test_dataset_known_reads_all_pages() -> None:
    items = [item(n) for n in range(230)]
    urlopen = FakeUrlopen(page(items[:100], 230), page(items[100:200], 230), page(items[200:], 230))
    known = LangfuseDataset("pk-fake", "sk-fake", urlopen).known()
    assert known == {film_key(film_n(n)) for n in range(230)}
    assert len(known) == 230
    parts = [req.full_url.partition("?") for req in urlopen.requests]
    assert [(base, dict(urllib.parse.parse_qsl(query))) for base, _, query in parts] == [
        (ITEMS_URL, {"datasetName": "lampa-requests", "page": str(n), "limit": "100"})
        for n in (1, 2, 3)
    ]
    assert {req.get_method() for req in urlopen.requests} == {"GET"}
    auth = {req.get_header("Authorization") for req in urlopen.requests}
    assert auth == {basic("pk-fake", "sk-fake")}


@pytest.mark.parametrize("broken", [{"query": "x"}, {"film": None}, None, "text"])
def test_dataset_known_skips_item_without_film(
    broken: Any, caplog: pytest.LogCaptureFixture
) -> None:
    urlopen = FakeUrlopen(page([{"id": "broken-item", "input": broken}, item(1)], 2))
    with caplog.at_level(logging.WARNING):
        known = LangfuseDataset("pk-fake", "sk-fake", urlopen).known()
    assert known == {film_key(film_n(1))}
    [warning] = messages(caplog, logging.WARNING)
    assert "broken-item" in warning


def test_dataset_known_incomplete_raises() -> None:
    urlopen = FakeUrlopen(page([item(1)], 2), page([], 2))
    with pytest.raises(DatasetFailed, match="1 of 2"):
        LangfuseDataset("pk-fake", "sk-fake", urlopen).known()


@pytest.mark.parametrize(
    ("failure", "text"),
    [
        (
            urllib.error.HTTPError(
                ITEMS_URL, 400, "Bad Request", Message(), io.BytesIO(b"schema says no")
            ),
            "schema says no",
        ),
        (urllib.error.URLError("Name or service not known"), "not known"),
        (TimeoutError("timed out"), "timed out"),
        (ConnectionResetError("reset"), "reset"),
        (http.client.RemoteDisconnected("closed"), "closed"),
        (b"<html>not json</html>", "not JSON"),
        ({"message": "no data"}, "no data"),
        ([], "unexpected"),
    ],
)
def test_dataset_errors_raise(failure: Any, text: str) -> None:
    with pytest.raises(DatasetFailed, match=text):
        LangfuseDataset("pk-fake", "sk-fake", FakeUrlopen(failure)).known()


# --- ключи из .env

PUBLIC = "LANGFUSE_PUBLIC_KEY"
SECRET = "LANGFUSE_SECRET_KEY"  # pragma: allowlist secret


@pytest.mark.parametrize(
    ("content", "missing", "present"),
    [
        (None, [PUBLIC, SECRET], []),
        ("GITHUB_TOKEN=<токен>\n", [PUBLIC, SECRET], []),
        (f"{PUBLIC}=pk-fake\n", [SECRET], [PUBLIC]),
        (f"{PUBLIC}=\n{SECRET}=sk-fake\n", [PUBLIC], [SECRET]),
    ],
)
def test_with_dataset_feed_no_keys_warns(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    content: str | None,
    missing: list[str],
    present: list[str],
) -> None:
    env = tmp_path / "service.env"
    if content is not None:
        env.write_text(content, encoding="utf-8")
    urlopen = FakeUrlopen()
    with caplog.at_level(logging.WARNING):
        finder, marks = with_dataset_feed(StubFinder(FOUND), env, has_cyrillic, urlopen)
    [warning] = messages(caplog, logging.WARNING)
    assert all(name in warning for name in missing)
    assert not any(name in warning for name in present)
    assert "-fake" not in warning
    assert finder.find(QUERY) == FOUND
    assert marks is None
    assert urlopen.requests == []


def test_with_dataset_feed_keys_send(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    env = tmp_path / "service.env"
    env.write_text(f"GITHUB_TOKEN=<токен>\n{PUBLIC}=pk-fake\n{SECRET}=sk-fake\n", encoding="utf-8")
    urlopen = FakeUrlopen(page([], 0), {"id": "new-item"})
    with caplog.at_level(logging.WARNING):
        finder, marks = with_dataset_feed(StubFinder(FOUND), env, has_cyrillic, urlopen)
        assert finder.find(QUERY) == FOUND
        assert isinstance(finder, FeedingFinder)
        assert marks is finder
        finder.close()
    assert messages(caplog, logging.WARNING) == []
    assert [req.get_method() for req in urlopen.requests] == ["GET", "POST"]
    assert urlopen.requests[1].get_header("Authorization") == basic("pk-fake", "sk-fake")


def test_main_without_langfuse_keys_warns(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        main(
            ["--port", "0", "--env", str(tmp_path / "service.env")],
            finder=StubFinder(FOUND),
            run=lambda s: s.server_close(),
        )
    assert any(PUBLIC in m and SECRET in m for m in messages(caplog, logging.WARNING))


# --- Разметка просмотром: POST /seen и снятие отметки жалобой

SEEN = {
    "title": "Тихий маяк",
    "original_title": "The Quiet Lighthouse",
    "year": "2031",
    "series": "0",
    "video_id": "fake-video-1",
}
KEY = "Тихий маяк|The Quiet Lighthouse|2031||0"
REPORT = SEEN | {"shown": "service", "tmdb_videos": "[]", "source": "KP", "id": "100001"}


def post_to(base: str, path: str, fields: dict[str, str]) -> tuple[int, Any]:
    return post(Service(FakeFinder(), Clock(), base), path, fields)


def mark(dataset: FakeDataset, fields: dict[str, str]) -> int:
    """`POST /seen` к сервису с разметкой над `dataset`; возвращается после всех записей."""
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    with serving(feed, marks=feed) as base:
        status, _ = post_to(base, "/seen", fields)
    feed.close()
    return status


@pytest.mark.parametrize(
    ("expected", "written"),
    [
        ({}, {"seen": ["fake-video-1"]}),
        (
            {"seen": ["fake-video-3"], "note": "n"},
            {"seen": ["fake-video-3", "fake-video-1"], "note": "n"},
        ),
    ],
    ids=["first", "appended"],
)
def test_mark_adds_seen(expected: dict[str, Any], written: dict[str, Any]) -> None:
    dataset = pooled(expected)
    assert mark(dataset, SEEN) == 202
    assert dataset.writes == [("item-0", written)]
    assert dataset.items == [(FILM, list(POOL))]


def skipped(caplog: pytest.LogCaptureFixture, dataset: FakeDataset, video_id: str) -> list[str]:
    with caplog.at_level(logging.INFO):
        assert mark(dataset, SEEN | {"video_id": video_id}) == 202
    assert dataset.writes == []
    return messages(caplog, logging.INFO)


def test_mark_skips_already_seen(caplog: pytest.LogCaptureFixture) -> None:
    infos = skipped(caplog, pooled({"seen": ["fake-video-1"]}), "fake-video-1")
    assert any("already seen" in m and KEY in m for m in infos), infos


def test_mark_skips_no_cyrillic(caplog: pytest.LogCaptureFixture) -> None:
    infos = skipped(caplog, pooled(), "fake-video-2")
    assert any("no cyrillic" in m and KEY in m for m in infos), infos


def test_mark_skips_not_in_pool(caplog: pytest.LogCaptureFixture) -> None:
    infos = skipped(caplog, pooled(), "fake-video-3")
    assert any("not in pool" in m and KEY in m for m in infos), infos


def test_mark_skips_owner_label(caplog: pytest.LogCaptureFixture) -> None:
    infos = skipped(caplog, pooled({"correct": "fake-video-2", "seen": []}), "fake-video-1")
    assert any("owner label" in m and KEY in m for m in infos), infos


def test_mark_missing_item_warns(caplog: pytest.LogCaptureFixture) -> None:
    dataset = FakeDataset([OTHER_FILM])
    with caplog.at_level(logging.WARNING):
        assert mark(dataset, SEEN) == 202
    assert dataset.writes == []
    [warning] = messages(caplog, logging.WARNING)
    assert KEY in warning


def test_mark_after_feed_sees_new_item() -> None:
    gate = threading.Event()
    dataset = FakeDataset(gate=gate)
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    try:
        with serving(feed, marks=feed) as base:
            assert get(base + path_of(QUERY))[0] == 200
            assert post_to(base, "/seen", SEEN)[0] == 202
    finally:
        gate.set()
        feed.close()
    assert dataset.films() == [FILM]
    assert dataset.writes == [("item-0", {"seen": ["fake-video-1"]})]


@pytest.mark.parametrize(
    "dataset",
    [
        pooled(item_failures=[DatasetFailed("HTTP 500")]),
        pooled(set_failures=[DatasetFailed("timed out")]),
    ],
    ids=["read", "write"],
)
def test_mark_failure_logged(dataset: FakeDataset, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.ERROR):
        assert mark(dataset, SEEN) == 202
    assert dataset.writes == []
    [error] = messages(caplog, logging.ERROR)
    assert KEY in error


def test_unmark_keeps_owner_labels_and_empty_seen() -> None:
    owner = {"correct": "fake-video-2", "trap": ["fake-video-1"]}
    dataset = pooled(owner | {"seen": ["fake-video-1"]})
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    feed.unmark_seen(QUERY, "fake-video-1")
    feed.close()
    assert dataset.writes == [("item-0", owner | {"seen": []})]


@pytest.mark.parametrize(
    "dataset",
    [pooled({"seen": ["fake-video-2"]}), pooled(), FakeDataset()],
    ids=["other-seen", "no-label", "no-item"],
)
def test_unmark_not_seen_writes_nothing(dataset: FakeDataset) -> None:
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    feed.unmark_seen(QUERY, "fake-video-1")
    feed.close()
    assert dataset.writes == []


@pytest.mark.parametrize(
    ("video_id", "warm", "tracker", "status"),
    [
        ("fake-video-2", True, FakeTracker(), 409),
        ("fake-video-1", False, FakeTracker(), 410),
        ("fake-video-1", True, FakeTracker(fail=TrackerFailed("HTTP 500 from GitHub")), 502),
    ],
    ids=["409", "410", "502"],
)
def test_report_unmarks_whatever_outcome(
    video_id: str, warm: bool, tracker: FakeTracker, status: int
) -> None:
    seen = ["fake-video-1", "fake-video-2"]
    dataset = pooled({"correct": "fake-video-1", "seen": seen})
    feed = FeedingFinder(StubFinder(FOUND), dataset, has_cyrillic)
    reporter = Reporter(tracker, VERSIONS, lambda: NOW, marks=feed)
    with serving(feed, marks=feed, reporter=reporter) as base:
        if warm:
            assert get(base + path_of(QUERY))[0] == 200
        assert post_to(base, "/report", REPORT | {"video_id": video_id})[0] == status
    feed.close()
    kept = [seen_id for seen_id in seen if seen_id != video_id]
    assert dataset.writes == [("item-0", {"correct": "fake-video-1", "seen": kept})]


def without(name: str) -> dict[str, str]:
    return {key: value for key, value in SEEN.items() if key != name}


@pytest.mark.parametrize(
    "fields",
    [without("title"), without("video_id"), SEEN | {"year": "abc"}],
    ids=["no-title", "no-video-id", "bad-year"],
)
def test_seen_bad_request(fields: dict[str, str]) -> None:
    dataset = pooled()
    assert mark(dataset, fields) == 400
    assert (dataset.reads, dataset.lookups, dataset.writes) == (0, 0, [])


def test_seen_without_marks_503(tmp_path: Path) -> None:
    finder, marks = with_dataset_feed(
        StubFinder(FOUND), tmp_path / "service.env", has_cyrillic, FakeUrlopen()
    )
    assert marks is None
    with serving(finder, marks=marks) as base:
        assert post_to(base, "/seen", SEEN) == (503, {"error": "no dataset"})


def seen_cors(base: str, fields: dict[str, str]) -> tuple[int, str | None]:
    req = urllib.request.Request(
        base + "/seen",
        data=urllib.parse.urlencode(fields).encode(),
        headers={"Origin": "http://lampa.mx"},
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, resp.headers["Access-Control-Allow-Origin"]
    except urllib.error.HTTPError as err:
        return err.code, err.headers["Access-Control-Allow-Origin"]


@pytest.mark.parametrize(
    ("with_marks", "fields", "status"),
    [(True, SEEN, 202), (True, without("video_id"), 400), (False, SEEN, 503)],
    ids=["202", "400", "503"],
)
def test_seen_cors(with_marks: bool, fields: dict[str, str], status: int) -> None:
    feed = FeedingFinder(StubFinder(FOUND), pooled(), has_cyrillic)
    with serving(feed, marks=feed if with_marks else None) as base:
        assert seen_cors(base, fields) == (status, "*")
    feed.close()


# --- LangfuseDataset: чтение элемента и запись expectedOutput


def test_dataset_item_finds_by_film() -> None:
    items = [item(n) for n in range(150)]
    items[120] = item(120) | {"expectedOutput": {"seen": ["fake-video-1"]}}
    items[120]["input"]["candidates"] = [POOL[0]]
    items[7] = item(7) | {"expectedOutput": None}
    pages = [page(items[:100], 150), page(items[100:], 150)]
    dataset = LangfuseDataset("pk-fake", "sk-fake", FakeUrlopen(*pages * 3))
    assert dataset.item(film_key(film_n(120))) == DatasetItem(
        "item-120", (POOL[0],), {"seen": ["fake-video-1"]}
    )
    assert dataset.item(film_key(film_n(7))) == DatasetItem("item-7", (), {})
    assert dataset.item(film_key(film_n(150))) is None
    incomplete = FakeUrlopen(page([item(1)], 2), page([], 2))
    with pytest.raises(DatasetFailed, match="1 of 2"):
        LangfuseDataset("pk-fake", "sk-fake", incomplete).item(film_key(film_n(1)))


def test_dataset_item_duplicate_warns(caplog: pytest.LogCaptureFixture) -> None:
    second = item(1) | {"id": "item-dup", "expectedOutput": {"seen": []}}
    urlopen = FakeUrlopen(page([item(1), second], 2))
    with caplog.at_level(logging.WARNING):
        found = LangfuseDataset("pk-fake", "sk-fake", urlopen).item(film_key(film_n(1)))
    assert found == DatasetItem("item-1", (), {})
    [warning] = messages(caplog, logging.WARNING)
    assert "Фильм 1" in warning


def test_dataset_set_expected_posts_id_and_expected_only() -> None:
    urlopen = FakeUrlopen({"id": "item-7"})
    expected = {"seen": ["fake-video-1"]}
    LangfuseDataset("pk-fake", "sk-fake", urlopen).set_expected("item-7", expected)
    [req] = urlopen.requests
    assert (req.get_method(), req.full_url) == ("POST", ITEMS_URL)
    assert req.get_header("Authorization") == basic("pk-fake", "sk-fake")
    assert isinstance(req.data, bytes)
    assert json.loads(req.data) == {
        "datasetName": "lampa-requests",
        "id": "item-7",
        "expectedOutput": expected,
    }
