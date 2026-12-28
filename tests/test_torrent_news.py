"""Тесты сервиса новинок на торрентах — tools/torrent_news.py (spec torrent-news-service).

JacRed и TMDB — двойники в памяти за `JacRedFeed`/`TmdbSearch`, часы подставные (design.md,
решение 3). Страница двойника JacRed собрана так, как её отдаёт `/sync/fdb/torrents`: поля фильма
у каждой раздачи (design.md, Context). HTTP-адаптеры проверяются на локальном сервере.
"""

# Тесты одного сервиса по сценариям его spec, карта — tasks.md change.
# pylint: disable=too-many-lines

import json
import logging
import socket
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))

from torrent_news import (  # noqa: E402
    POLL_S,
    RETRY_S,
    FeedError,
    HttpJacRed,
    HttpTmdb,
    News,
    Releases,
    TmdbError,
    build_server,
    collection_releases,
    main,
    save_state,
    to_filetime,
)

NOW = datetime(2026, 12, 5, tzinfo=UTC)
# FileTime эпохи Unix — независимая от реализации опора для перевода дат.
UNIX_FILETIME = 116444736000000000
TRACKERS3 = ("rutor", "kinozal", "nnmclub")


def release(name: str, tracker: str, created: str, **fields: Any) -> dict[str, Any]:
    """Раздача в виде `TorrentDetails` JacRed; `fields` — `year`, `quality`, `sid`, `types`,
    `title`, `original`, `seasons` вместо значений по умолчанию (без `seasons` поля нет)."""
    f: dict[str, Any] = {
        "year": 2026,
        "quality": 1080,
        "sid": 10,
        "types": ("movie",),
        "title": None,
        "original": "",
    }
    f.update(fields)
    url = f"http://{tracker}/{name}/{f['year']}/{created}/{f['quality']}/{f['sid']}/{f['title']}"
    extra = {}
    if f.get("seasons") is not None:
        extra["seasons"] = list(f["seasons"])
        url += f"/s{extra['seasons']}"
    return extra | {
        "trackerName": tracker,
        "types": list(f["types"]),
        "url": url,
        "title": f["title"] or f"{name} / {f['original']} ({f['year']}) WEB-DL 1080p",
        "sid": f["sid"],
        "createTime": created,
        "name": name,
        "originalname": f["original"],
        "relased": f["year"],
        "quality": f["quality"],
    }


def collection(key: str, *releases: dict[str, Any], file_time: int | None = None) -> dict[str, Any]:
    return {
        "Key": key,
        "Value": {
            "time": "2026-12-05T00:00:00",
            "fileTime": to_filetime(NOW) if file_time is None else file_time,
            "torrents": {r["url"]: r for r in releases},
        },
    }


def page(*collections: dict[str, Any], nextread: bool = False) -> dict[str, Any]:
    return {"nextread": nextread, "collections": list(collections)}


def on_trackers(name: str, created: str, trackers: tuple[str, ...] = TRACKERS3, **kw: Any) -> list:
    return [release(name, t, created, **kw) for t in trackers]


class FakeFeed:
    """Отдаёт страницы по очереди; исключение в очереди бросается; пустая очередь — пустая
    страница или вызов `then`. `search` отдаёт без отбора раздачи отданных страниц и `base`: база
    JacRed шире окна; исключение для названия в `errors` бросается."""

    def __init__(self, *pages: dict[str, Any] | Exception, then: Any = None) -> None:
        self.pages = list(pages)
        self.then = then
        self.times: list[int] = []
        self.base: list[dict[str, Any]] = []
        self.errors: dict[str, Exception] = {}

    def page(self, time: int) -> dict[str, Any]:
        self.times.append(time)
        if not self.pages:
            return self.then.page(time) if self.then else page()
        item = self.pages.pop(0)
        if isinstance(item, Exception):
            raise item
        for one in item["collections"]:
            self.base.extend(one["Value"]["torrents"].values())
        return item

    def search(self, name: str) -> list[dict[str, Any]]:
        return list(_raise_or(self.errors.get(name, self.base)))


def serial(name: str, created: str, seasons: Any, **kw: Any) -> list:
    """Раздачи сериала на трёх трекерах; `seasons` `None` — без поля."""
    kw.setdefault("types", ("serial",))
    return on_trackers(name, created, seasons=seasons, **kw)


class FakeTmdb:
    """`search`: ответы по `(query, year)`; без ответа — один результат с `title` = query и новым
    id. `search_tv`: ответы по query; без ответа — сериал `name` = query с новым id и
    `first_air_date` 2026-11-01. `tv`: ответы по id; без ответа — сезоны 0–29 с `air_date`
    2026-11-01. Исключение в ответе бросается."""

    def __init__(
        self,
        answers: dict[tuple[str, int | None], Any] | None = None,
        tv_answers: dict[str, Any] | None = None,
        details: dict[int, Any] | None = None,
    ) -> None:
        self.answers = answers or {}
        self.tv_answers = tv_answers or {}
        self.details = details or {}
        self.calls: list[tuple[str, int | None]] = []
        self.tv_searches: list[str] = []
        self.tv_calls: list[int] = []
        self.ids: dict[str, int] = {}

    def search_tv(self, query: str) -> list[dict[str, Any]]:
        self.tv_searches.append(query)
        if query in self.tv_answers:
            return list(_raise_or(self.tv_answers[query]))
        tmdb_id = self.ids.setdefault("tv " + query, 5000 + len(self.ids))
        return [{"id": tmdb_id, "name": query, "original_name": "", "first_air_date": "2026-11-01"}]

    def tv(self, series_id: int) -> dict[str, Any]:
        self.tv_calls.append(series_id)
        if series_id in self.details:
            return dict(_raise_or(self.details[series_id]))
        seasons = [{"season_number": n, "air_date": "2026-11-01"} for n in range(30)]
        return {"id": series_id, "seasons": seasons}

    def search(self, query: str, year: int | None) -> list[dict[str, Any]]:
        self.calls.append((query, year))
        if (query, year) in self.answers:
            answer = self.answers[(query, year)]
            if isinstance(answer, Exception):
                raise answer
            return list(answer)
        if year is None:
            return []
        tmdb_id = self.ids.setdefault(query, 1000 + len(self.ids))
        return [
            {"id": tmdb_id, "title": query, "original_title": "", "release_date": f"{year}-01-01"}
        ]


def _raise_or(answer: Any) -> Any:
    if isinstance(answer, Exception):
        raise answer
    return answer


class Clock:
    def __init__(self, now: datetime = NOW) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


def make(
    *pages: Any,
    tmdb: FakeTmdb | None = None,
    clock: Clock | None = None,
    state_path: Path | None = None,
) -> tuple:
    feed = FakeFeed(*pages)
    tmdb = tmdb or FakeTmdb()
    clock = clock or Clock()
    return News(feed, tmdb, clock, state_path), feed, tmdb, clock


def titles(news: News) -> list[str]:
    return [card["title"] for card in news.answer()["results"]]


def seasons_of(news: News) -> list[tuple[str, int]]:
    return [(e["card"]["name"], e["season"]) for e in news.answer()["seasons"]]


def warned(caplog: pytest.LogCaptureFixture, *needles: str) -> bool:
    return any(
        r.levelno == logging.WARNING and all(n in r.getMessage() for n in needles)
        for r in caplog.records
    )


def filetime(moment: datetime) -> int:
    return UNIX_FILETIME + int(moment.timestamp()) * 10**7


WINDOW_START = datetime(2026, 11, 5, tzinfo=UTC)


# --- Опрос JacRed ---


def test_poll_reads_pages_until_nextread_false() -> None:
    news, feed, _, _ = make(
        page(collection("a", *on_trackers("Вывоз", "2026-11-25"), file_time=100)),
        page(collection("b", *on_trackers("Фьорд", "2026-11-25"), file_time=250), nextread=True),
        page(collection("c", *on_trackers("Кит", "2026-11-25"), file_time=300)),
    )
    news.poll()
    news.poll()
    news.poll()
    assert feed.times[1:] == [100, 250, 300]


def test_failed_first_poll_backs_off() -> None:
    refused = FeedError("refused")
    news, *_ = make(*[refused] * 8, page(), refused)
    delays = [news.poll() for _ in range(10)]
    assert delays == [5, 10, 20, 40, 80, 160, 300, 300, 3600, 300]


def test_first_poll_starts_30_days_back() -> None:
    news, feed, _, _ = make()
    news.poll()
    assert feed.times == [filetime(WINDOW_START)]


# --- Состояние между рестартами ---


def saved_release(
    name: str = "Вывоз", first: datetime = datetime(2026, 11, 25, tzinfo=UTC)
) -> Releases:
    return Releases(name, "", 2026, first, dict.fromkeys(TRACKERS3, 10))


def saved_titles(state: Path) -> list[str]:
    """Названия карточек TMDB в файле состояния."""
    data = json.loads(state.read_text(encoding="utf-8"))
    return [card["title"] for *_, card in data.get("matches", [])]


def test_restart_resumes_from_saved_cursor(tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    polled = datetime(2026, 12, 4, 23, tzinfo=UTC)
    first, *_ = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-25"), file_time=to_filetime(polled))),
        state_path=state,
    )
    first.poll()
    news, feed, tmdb, _ = make(state_path=state)
    assert news.poll() == POLL_S
    assert feed.times == [filetime(polled)]
    assert tmdb.calls == []
    assert titles(news) == ["Вывоз"]


def test_restart_serves_saved_lists(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    state = tmp_path / "state.json"
    first, *_ = make(
        page(
            collection("k", *on_trackers("Вывоз", "2026-11-25")),
            collection("n", *on_trackers("Ненайденный", "2026-11-25")),
            collection("s", *serial("Полярный", "2026-11-25", [3])),
        ),
        tmdb=FakeTmdb({("Ненайденный", 2026): []}),
        state_path=state,
    )
    first.poll()
    lists = first.answer()
    assert (titles(first), seasons_of(first)) == (["Вывоз"], [("Полярный", 3)])
    news, feed, tmdb, _ = make(state_path=state)
    feed.then = HttpJacRed(f"http://127.0.0.1:{closed_port()}")
    assert news.answer() == lists
    with caplog.at_level(logging.ERROR):
        news.poll()
    assert news.answer() == lists
    assert lists["stale"] is None
    assert (tmdb.calls, tmdb.tv_searches, tmdb.tv_calls) == ([], [], [])
    assert any(r.levelno == logging.ERROR and "JacRed" in r.getMessage() for r in caplog.records)


def test_restart_keeps_cards_when_tmdb_fails(tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    first, *_ = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))), state_path=state)
    first.poll()
    down = TmdbError("down")
    news, *_ = make(
        page(collection("n", *on_trackers("Новый", "2026-11-25"))),
        tmdb=FakeTmdb({("Вывоз", 2026): down, ("Новый", 2026): down}),
        state_path=state,
    )
    assert news.poll() == POLL_S
    assert titles(news) == ["Вывоз"]
    assert "TMDB" in news.answer()["stale"]
    assert saved_titles(state) == ["Вывоз"]


def test_state_drops_card_of_gone_record(tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    news, *_ = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-25"))),
        page(collection("k")),
        state_path=state,
    )
    news.poll()
    assert saved_titles(state) == ["Вывоз"]
    news.poll()
    assert saved_titles(state) == []


def test_saved_cursor_older_than_window_clamped(tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    old = saved_release("Старьё", datetime(2026, 10, 15, tzinfo=UTC))
    records = {("results", "вывоз", 2026): saved_release(), ("results", "старье", 2026): old}
    cards: dict[Any, Any] = {
        key: {"id": i, "title": r.name} for i, (key, r) in enumerate(records.items())
    }
    save_state(state, filetime(datetime(2026, 10, 1, tzinfo=UTC)), {"k": records}, cards)
    news, feed, _, _ = make(state_path=state)
    assert titles(news) == ["Вывоз"]
    news.poll()
    assert feed.times == [filetime(WINDOW_START)]
    assert titles(news) == ["Вывоз"]


def _set_version(state: Path) -> None:
    data = json.loads(state.read_text(encoding="utf-8"))
    data["version"] = "other"
    state.write_text(json.dumps(data), encoding="utf-8")


def _truncate(state: Path) -> None:
    text = state.read_text(encoding="utf-8")
    state.write_text(text[: len(text) // 2], encoding="utf-8")


def _record_field(index: int, value: Any) -> Any:
    def corrupt(state: Path) -> None:
        data = json.loads(state.read_text(encoding="utf-8"))
        data["keys"]["k"][0][index] = value
        state.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    return corrupt


def _card_without_id(state: Path) -> None:
    data = json.loads(state.read_text(encoding="utf-8"))
    data["matches"] = [["results", "вывоз", 2026, {"title": "Вывоз"}]]
    state.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


@pytest.mark.parametrize(
    ("corrupt", "level"),
    [
        pytest.param(Path.unlink, logging.WARNING, id="missing"),
        pytest.param(_set_version, logging.WARNING, id="other_version"),
        pytest.param(_truncate, logging.ERROR, id="truncated"),
        pytest.param(_record_field(1, "2026"), logging.ERROR, id="wrong_shape"),
        pytest.param(_record_field(0, "trailers"), logging.ERROR, id="unknown_kind"),
        pytest.param(_card_without_id, logging.ERROR, id="card_without_id"),
    ],
)
def test_unaccepted_state_reads_window(
    tmp_path: Path, corrupt: Any, level: int, caplog: pytest.LogCaptureFixture
) -> None:
    state = tmp_path / "state.json"
    save_state(state, to_filetime(NOW), {"k": {("results", "вывоз", 2026): saved_release()}}, {})
    corrupt(state)
    with caplog.at_level(logging.WARNING):
        news, feed, _, _ = make(state_path=state)
    assert [r.levelno for r in caplog.records if "state" in r.getMessage()] == [level]
    assert news.poll() == POLL_S
    assert feed.times == [filetime(WINDOW_START)]
    assert titles(news) == []


def test_state_skips_collections_without_records(tmp_path: Path) -> None:
    path = tmp_path / "state.json"
    news, *_ = make(
        page(
            collection("old", *on_trackers("Вывоз", "2026-10-01")),
            collection("k", *on_trackers("Фьорд", "2026-11-25")),
        ),
        state_path=path,
    )
    news.poll()
    assert list(json.loads(path.read_text(encoding="utf-8"))["keys"]) == ["k"]


def test_state_write_failure_fails_poll(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    state = tmp_path / "missing" / "state.json"
    news, feed, _, _ = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-25"))), state_path=state
    )
    with caplog.at_level(logging.ERROR):
        delay = news.poll()
    assert delay == RETRY_S
    assert titles(news) == ["Вывоз"]
    assert "state.json" in news.answer()["stale"]
    assert any(r.levelno == logging.ERROR for r in caplog.records)
    state.parent.mkdir()
    assert news.poll() == POLL_S
    assert news.answer()["stale"] is None
    assert state.is_file()


def test_main_reads_state_beside_env(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    env = tmp_path / ".env"
    env.write_text("TMDB_API_KEY=k" + "ey\n", encoding="utf-8")
    state = tmp_path / "state.json"
    save_state(state, to_filetime(NOW), {"k": {("results", "вывоз", 2026): saved_release()}}, {})
    with caplog.at_level(logging.INFO):
        main([], env_path=env, run=lambda _news, server: server.server_close())
    assert any(
        r.levelno == logging.INFO and "loaded" in r.getMessage() and str(state) in r.getMessage()
        for r in caplog.records
    )
    assert not any(r.levelno >= logging.WARNING for r in caplog.records)


# --- Качественная раздача ---


@pytest.mark.parametrize(
    "title",
    ["Вывоз 2026 TS 1080p", "Вывоз CAMRip", "Вывоз (TeleSynch)", "Вывоз экранка", "Вывоз tc"],
)
def test_cam_release_not_quality(title: str) -> None:
    cam = release("Вывоз", "rutor", "2026-11-01T10:00:00Z", title=title)
    news, *_ = make(page(collection("k", cam, *on_trackers("Вывоз", "2026-11-20T10:00:00Z"))))
    news.poll()
    # Экранка от 01.11 вне окна 30 дней: учти её сервис — фильма в списке бы не было.
    assert titles(news) == ["Вывоз"]


@pytest.mark.parametrize(
    ("tracker", "quality"),
    [
        ("toloka", 2160),
        ("mazepa", 1080),
        ("knaben", 1080),
        ("subsplease", 1080),
        ("bitru", 480),
        ("rutracker", 720),
    ],
)
def test_excluded_tracker_and_low_quality_not_counted(tracker: str, quality: int) -> None:
    other = release("Вывоз", tracker, "2026-11-25", quality=quality)
    news, *_ = make(
        page(collection("k", other, *on_trackers("Вывоз", "2026-11-25", TRACKERS3[:2])))
    )
    news.poll()
    assert titles(news) == []


# --- Фильм-новинка ---


@pytest.mark.parametrize("kind", ["movie", "multfilm"])
def test_movie_on_three_trackers_is_news(kind: str) -> None:
    news, *_ = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25", types=(kind,)))))
    news.poll()
    assert titles(news) == ["Вывоз"]


def test_two_trackers_not_news() -> None:
    news, *_ = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25", TRACKERS3[:2]))))
    news.poll()
    assert titles(news) == []


def test_first_quality_release_older_than_window() -> None:
    old = release("Вывоз", "rutor", "2026-10-20")
    news, *_ = make(page(collection("k", old, *on_trackers("Вывоз", "2026-12-04"))))
    news.poll()
    assert titles(news) == []


def test_film_leaves_window_without_new_collections() -> None:
    clock = Clock(datetime(2026, 12, 5, 11, tzinfo=UTC))
    news, *_ = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-05T12:00:00Z"))), clock=clock
    )
    news.poll()
    assert titles(news) == ["Вывоз"]
    clock.now = datetime(2026, 12, 5, 13, tzinfo=UTC)
    news.poll()
    assert titles(news) == []


def test_series_release_not_counted() -> None:
    serial = release("Вывоз", "rutracker", "2026-11-25", types=("serial",))
    news, *_ = make(
        page(collection("k", serial, *on_trackers("Вывоз", "2026-11-25", TRACKERS3[:2])))
    )
    news.poll()
    assert titles(news) == []


def test_old_year_and_latin_name_not_news() -> None:
    news, *_ = make(
        page(
            collection("a", *on_trackers("Вывоз", "2026-11-25", year=2024)),
            collection("b", *on_trackers("Fjord", "2026-11-25")),
            collection("c", *on_trackers("Плетёный муж", "2026-11-25", year=2025)),
        )
    )
    news.poll()
    assert titles(news) == ["Плетёный муж"]


def test_one_key_two_years_are_two_films() -> None:
    news, *_ = make(
        page(
            collection(
                "k",
                *on_trackers("Отступник", "2026-11-25", ("rutor", "kinozal"), year=2025),
                *on_trackers("Отступник", "2026-11-25", ("rutracker", "nnmclub"), year=2026),
            )
        )
    )
    news.poll()
    assert titles(news) == []


# --- Склейка вариантов фильма ---


def test_name_variants_merged() -> None:
    news, *_ = make(
        page(
            collection(
                "a", *on_trackers("Плетёный муж", "2026-11-25", ("rutor", "kinozal"), year=2025)
            ),
            collection("b", release("Плетеный  Муж!", "rutracker", "2026-11-26", year=2025)),
        )
    )
    news.poll()
    assert len(news.answer()["results"]) == 1


def test_same_tmdb_id_listed_once() -> None:
    tmdb = FakeTmdb(
        {
            ("Точка кипения", 2026): [
                {"id": 77, "title": "Точка кипения", "release_date": "2026-01-01"}
            ],
            ("Пойдём со мной", 2026): [
                {"id": 77, "title": "Пойдём со мной", "release_date": "2026-01-01"}
            ],
        }
    )
    news, *_ = make(
        page(
            collection("a", *on_trackers("Точка кипения", "2026-11-25")),
            collection("b", *on_trackers("Пойдём со мной", "2026-11-26")),
        ),
        tmdb=tmdb,
    )
    news.poll()
    assert [card["id"] for card in news.answer()["results"]] == [77]


# --- Старые раздачи ---

TED = [
    {"id": 1, "name": "Третий лишний", "original_name": "ted", "first_air_date": "2024-01-11"},
    {"id": 2, "name": "Третий лишний", "original_name": "ted 2", "first_air_date": "2026-12-17"},
]
TED_OLD = collection("a", *serial("Третий лишний", "2024-01-11", [1], original="ted"))
TED_NEW = collection("b", *serial("Третий лишний", "2026-12-18", [1], original="ted 2"))
GARFIELD = {"id": 3, "name": "Гарфилд", "original_name": "", "first_air_date": "2026-12-11"}
GARFIELDS = collection(
    "k", *serial("Гарфилд", "2025-03-10", None)[:1], *serial("Гарфилд", "2026-12-12", [1])
)


@pytest.mark.parametrize(
    ("collections", "card"),
    [((TED_OLD, TED_NEW), TED[1]), ((TED_NEW, TED_OLD), TED[1]), ((GARFIELDS,), GARFIELD)],
    ids=["old_first", "new_first", "one_collection"],
)
def test_old_namesake_does_not_hide_new_season(collections: Any, card: dict[str, Any]) -> None:
    news, *_ = make(
        page(*collections),
        tmdb=FakeTmdb(tv_answers={card["name"]: [card]}),
        clock=Clock(datetime(2026, 12, 28, tzinfo=UTC)),
    )
    news.poll()
    assert news.answer()["seasons"] == [{"season": 1, "card": card}]


def test_old_release_outside_window_rejects_season(caplog: pytest.LogCaptureFixture) -> None:
    news, feed, _, _ = make(
        page(collection("k", *serial("Титаны", "2026-11-30", [5], original="Титаны"))),
        tmdb=FakeTmdb(
            details={5000: {"seasons": [{"season_number": 5, "air_date": "2026-09-13"}]}}
        ),
        clock=Clock(datetime(2026, 12, 28, tzinfo=UTC)),
    )
    feed.base += serial("Титаны", "2026-09-15", [5], original="Titany")[:1]
    with caplog.at_level(logging.WARNING):
        news.poll()
    assert seasons_of(news) == []
    assert warned(caplog, "Титаны", "5", "2026-09-15")


def test_old_release_margin_before_film_date() -> None:
    card = {"id": 6, "title": "Вывоз", "original_title": "", "release_date": "2026-12-01"}
    lists = {}
    for created in ("2026-11-01", "2026-10-31"):
        news, feed, _, _ = make(
            page(collection("k", *on_trackers("Вывоз", "2026-12-02"))),
            tmdb=FakeTmdb({("Вывоз", 2026): [card]}),
        )
        feed.base.append(release("Вывоз", "rutor", created))
        news.poll()
        lists[created] = titles(news)
    assert lists == {"2026-11-01": [], "2026-10-31": ["Вывоз"]}


def test_expired_collection_rechecks_film() -> None:
    second = collection("b", *on_trackers("Вывоз", "2026-11-20"))
    news, _, _, clock = make(
        page(collection("a", *on_trackers("Вывоз", "2026-11-06")), second), page(), page(second)
    )
    news.poll()
    assert titles(news) == ["Вывоз"]
    clock.now = datetime(2026, 12, 7, tzinfo=UTC)
    news.poll()
    assert titles(news) == []
    clock.now += timedelta(hours=1)
    news.poll()
    assert titles(news) == []


def test_expired_first_release_rechecks_film() -> None:
    both = collection("k", *on_trackers("Вывоз", "2026-11-06"), *on_trackers("Вывоз", "2026-11-20"))
    news, _, _, clock = make(page(both), page(both))
    news.poll()
    assert titles(news) == ["Вывоз"]
    clock.now = datetime(2026, 12, 7, tzinfo=UTC)
    news.poll()
    assert titles(news) == []


def test_jacred_search_error_skips_one_film(caplog: pytest.LogCaptureFixture) -> None:
    news, feed, _, clock = make(
        page(
            collection("a", *on_trackers("Вывоз", "2026-11-25")),
            collection("b", *on_trackers("Фьорд", "2026-11-25")),
        )
    )
    feed.errors["Вывоз"] = FeedError("HTTP 500")
    with caplog.at_level(logging.ERROR):
        news.poll()
    assert titles(news) == ["Фьорд"]
    assert "HTTP 500" in news.answer()["stale"]
    assert any(r.levelno == logging.ERROR and "HTTP 500" in r.getMessage() for r in caplog.records)
    feed.errors.clear()
    clock.now += timedelta(hours=1)
    news.poll()
    assert sorted(titles(news)) == ["Вывоз", "Фьорд"]
    assert news.answer()["stale"] is None


# --- Порядок списка ---


def test_order_by_best_sid_per_tracker() -> None:
    a = [
        release("Фильм А", "rutor", "2026-11-20", sid=100),
        release("Фильм А", "rutor", "2026-11-21", sid=50),
        release("Фильм А", "kinozal", "2026-11-22", sid=10),
        release("Фильм А", "nnmclub", "2026-11-22", sid=10),
    ]
    b = on_trackers("Фильм Б", "2026-11-25", sid=40)
    c = on_trackers("Фильм В", "2026-11-05T00:00:01Z", sid=70)
    news, *_ = make(page(collection("a", *a), collection("b", *b), collection("c", *c)))
    news.poll()
    assert titles(news) == ["Фильм В", "Фильм Б", "Фильм А"]


# --- Сопоставление с TMDB ---


def test_tmdb_match_by_ru_title() -> None:
    card = {"id": 6, "title": "Вывоз", "original_title": "The Haul", "release_date": "2026-03-01"}
    tmdb = FakeTmdb({("Вывоз", 2026): [{"id": 5, "title": "Вывоз 2", "original_title": "X"}, card]})
    news, *_ = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))), tmdb=tmdb)
    news.poll()
    assert news.answer()["results"] == [card]


def test_tmdb_match_by_original_title_skips_undated() -> None:
    undated = {"id": 1, "title": "Come with Me", "original_title": "Come with Me"}
    far = {
        "id": 2,
        "title": "Come with Me",
        "original_title": "Come with Me",
        "release_date": "2023-01-01",
    }
    card = {
        "id": 3,
        "title": "Пойдём со мной",
        "original_title": "Come with Me",
        "release_date": "2025-09-10",
    }
    tmdb = FakeTmdb({("Точка кипения", 2026): [], ("Come with Me", None): [undated, far, card]})
    news, *_ = make(
        page(collection("k", *on_trackers("Точка кипения", "2026-11-25", original="Come with Me"))),
        tmdb=tmdb,
    )
    news.poll()
    assert news.answer()["results"] == [card]
    assert tmdb.calls == [("Точка кипения", 2026), ("Come with Me", None)]


def test_tmdb_not_found_warns_and_retries_after_day(caplog: pytest.LogCaptureFixture) -> None:
    tmdb = FakeTmdb({("Вывоз", 2026): [], ("The Haul", None): []})
    news, _, _, clock = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-25", original="The Haul"))), tmdb=tmdb
    )
    with caplog.at_level(logging.WARNING):
        news.poll()
    assert titles(news) == []
    warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert any("Вывоз" in m and "2026" in m for m in warnings)
    calls = len(tmdb.calls)
    clock.now += timedelta(hours=1)
    news.poll()
    assert len(tmdb.calls) == calls
    clock.now += timedelta(hours=24)
    news.poll()
    assert len(tmdb.calls) > calls


def test_tmdb_error_logs_and_marks_stale(caplog: pytest.LogCaptureFixture) -> None:
    tmdb = FakeTmdb({("Вывоз", 2026): TmdbError("HTTP 429")})
    news, _, _, clock = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))), tmdb=tmdb)
    with caplog.at_level(logging.ERROR):
        news.poll()
    answer = news.answer()
    assert answer["results"] == []
    assert "TMDB" in answer["stale"]
    assert any(r.levelno == logging.ERROR and "429" in r.getMessage() for r in caplog.records)
    del tmdb.answers[("Вывоз", 2026)]
    clock.now += timedelta(hours=1)
    news.poll()
    assert titles(news) == ["Вывоз"]
    assert news.answer()["stale"] is None


def test_tmdb_match_remembered() -> None:
    news, _, tmdb, clock = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-25"))),
        page(
            collection(
                "k", *on_trackers("Вывоз", "2026-11-25"), release("Вывоз", "lostfilm", "2026-12-05")
            )
        ),
    )
    news.poll()
    first = news.answer()["results"]
    calls = len(tmdb.calls)
    clock.now += timedelta(hours=1)
    news.poll()
    assert len(tmdb.calls) == calls
    assert news.answer()["results"] == first


# --- Сезон-новинка ---

POLAR = {"id": 70, "name": "Полярный", "original_name": "Polar", "first_air_date": "2019-01-01"}


def polar_tmdb(air_date: Any = "2026-11-19") -> FakeTmdb:
    return FakeTmdb(
        tv_answers={"Полярный": [POLAR]},
        details={70: {"id": 70, "seasons": [{"season_number": 6, "air_date": air_date}]}},
    )


@pytest.mark.parametrize("kind", ["serial", "multserial", "docuserial", "tvshow"])
def test_season_on_three_trackers_listed(kind: str) -> None:
    # relased 2019 не мешает: свежесть сезона — по createTime.
    news, *_ = make(
        page(collection("k", *serial("Полярный", "2026-11-20", [6], types=(kind,), year=2019))),
        tmdb=polar_tmdb(),
    )
    news.poll()
    assert seasons_of(news) == [("Полярный", 6)]
    assert titles(news) == []


def test_pack_counts_for_each_season() -> None:
    pack = [
        release("Следопыт", t, "2026-11-25", types=("serial",), seasons=[1, 2])
        for t in TRACKERS3[:2]
    ]
    one = release("Следопыт", "rutracker", "2026-11-25", types=("serial",), seasons=[2])
    news, *_ = make(page(collection("k", *pack, one)))
    news.poll()
    assert seasons_of(news) == [("Следопыт", 2)]


@pytest.mark.parametrize("seasons", [[], None])
def test_no_seasons_is_season_one(seasons: Any) -> None:
    news, *_ = make(page(collection("k", *serial("Окраина", "2026-11-25", seasons))))
    news.poll()
    assert seasons_of(news) == [("Окраина", 1)]


def test_season_older_than_window_not_listed() -> None:
    old = release("Полярный", "rutor", "2026-10-20", types=("serial",), seasons=[3])
    news, *_ = make(page(collection("k", old, *serial("Полярный", "2026-12-04", [3]))))
    news.poll()
    assert seasons_of(news) == []


def test_movie_and_anime_not_seasons() -> None:
    news, *_ = make(
        page(
            collection("a", *serial("Вывоз", "2026-11-25", [1], types=("movie",))),
            collection("b", *serial("Клинок", "2026-11-25", [1], types=("anime",))),
            collection("c", *serial("Outpost", "2026-11-25", [1])),
        )
    )
    news.poll()
    assert seasons_of(news) == []


# --- Сопоставление сезона с TMDB ---


@pytest.mark.parametrize(
    ("air_date", "listed"), [("2026-11-19", True), ("2025-11-20", True), ("2025-11-19", False)]
)
def test_season_confirmed_by_air_date(air_date: str, listed: bool) -> None:
    news, *_ = make(
        page(collection("k", *serial("Полярный", "2026-11-20", [6]))), tmdb=polar_tmdb(air_date)
    )
    news.poll()
    want = [{"season": 6, "card": POLAR}] if listed else []
    assert news.answer()["seasons"] == want


@pytest.mark.parametrize("old", [False, True], ids=["fresh", "old_release"])
def test_undated_last_season_listed(old: bool) -> None:
    found = {"id": 9, "name": "Следопыт", "original_name": "", "first_air_date": "2018-01-01"}
    dates = ["2018-01-01", "2020-01-01", "2022-01-01", None]
    seasons = [{"season_number": n, "air_date": d} for n, d in enumerate(dates, 1)]
    tmdb = FakeTmdb(tv_answers={"Следопыт": [found]}, details={9: {"seasons": seasons}})
    news, feed, _, _ = make(
        page(collection("k", *serial("Следопыт", "2026-11-25", [4]))), tmdb=tmdb
    )
    if old:
        feed.base += serial("Следопыт", "2026-10-20", [4])
    news.poll()
    assert news.answer()["seasons"] == ([] if old else [{"season": 4, "card": found}])


def test_old_season_rejected_and_retried_after_day(caplog: pytest.LogCaptureFixture) -> None:
    tmdb = FakeTmdb(details={5000: {"seasons": [{"season_number": 4, "air_date": "2020-03-01"}]}})
    news, _, _, clock = make(
        page(collection("k", *serial("Король Шакир", "2026-11-25", [4]))), tmdb=tmdb
    )
    with caplog.at_level(logging.WARNING):
        news.poll()
    assert seasons_of(news) == []
    assert warned(caplog, "Король Шакир", "4")
    calls = len(tmdb.tv_searches)
    clock.now += timedelta(hours=1)
    news.poll()
    assert len(tmdb.tv_searches) == calls
    clock.now += timedelta(hours=24)
    news.poll()
    assert len(tmdb.tv_searches) > calls


def test_refused_namesake_does_not_hide_new_season() -> None:
    ted, cartoon = TED
    tmdb = FakeTmdb(tv_answers={"Третий лишний": [ted], "ted": [ted]})
    news, _, _, clock = make(
        page(collection("a", *serial("Третий лишний", "2026-12-05", [1], original="ted"))),
        page(collection("b", *serial("Третий лишний", "2026-12-20", [1], original="ted 2"))),
        tmdb=tmdb,
    )
    news.poll()
    assert seasons_of(news) == []
    tmdb.tv_answers["Третий лишний"] = [ted, cartoon]
    clock.now = datetime(2026, 12, 20, 12, tzinfo=UTC)
    news.poll()
    assert news.answer()["seasons"] == [{"season": 1, "card": cartoon}]


def test_first_season_uses_first_air_date() -> None:
    okraina = {"id": 8, "name": "Окраина", "original_name": "", "first_air_date": "2026-11-24"}
    tmdb = FakeTmdb(tv_answers={"Окраина": [okraina]})
    news, *_ = make(page(collection("k", *serial("Окраина", "2026-11-25", [1]))), tmdb=tmdb)
    news.poll()
    assert news.answer()["seasons"] == [{"season": 1, "card": okraina}]
    assert tmdb.tv_calls == []


def test_pack_seasons_share_tmdb_requests() -> None:
    news, _, tmdb, _ = make(page(collection("k", *serial("Следопыт", "2026-11-25", [1, 2, 3]))))
    news.poll()
    assert seasons_of(news) == [("Следопыт", 3)]
    assert tmdb.tv_searches == ["Следопыт"]
    assert len(tmdb.tv_calls) == 1


@pytest.mark.parametrize(
    ("number", "first_air_date", "seasons"),
    [
        (2, "2026-11-01", [{"season_number": 1, "air_date": "2010-01-01"}]),
        (2, "2026-11-01", [{"season_number": 2, "air_date": None}]),
        (
            2,
            "2026-11-01",
            [
                {"season_number": 0, "air_date": "2026-10-01"},
                {"season_number": 2, "air_date": None},
            ],
        ),
        (
            2,
            "2026-11-01",
            [
                {"season_number": 1, "air_date": "2010-01-01"},
                {"season_number": 2, "air_date": None},
                {"season_number": 3, "air_date": "2026-11-01"},
            ],
        ),
        (1, None, []),
    ],
)
def test_missing_season_or_air_date_rejected(
    number: int, first_air_date: Any, seasons: list, caplog: pytest.LogCaptureFixture
) -> None:
    found = {"id": 9, "name": "Следопыт", "original_name": "", "first_air_date": first_air_date}
    tmdb = FakeTmdb(tv_answers={"Следопыт": [found]}, details={9: {"seasons": seasons}})
    news, _, _, clock = make(
        page(collection("k", *serial("Следопыт", "2026-11-25", [number]))), tmdb=tmdb
    )
    with caplog.at_level(logging.WARNING):
        news.poll()
    assert seasons_of(news) == []
    assert warned(caplog, "Следопыт", str(number))
    calls = len(tmdb.tv_searches)
    clock.now += timedelta(hours=1)
    news.poll()
    assert len(tmdb.tv_searches) == calls
    clock.now += timedelta(hours=24)
    news.poll()
    assert len(tmdb.tv_searches) > calls


def test_second_candidate_accepted() -> None:
    old = {"id": 1, "name": "Следопыт", "original_name": "", "first_air_date": "2010-01-01"}
    new = {"id": 2, "name": "Следопыт", "original_name": "", "first_air_date": "2026-01-01"}
    tmdb = FakeTmdb(
        tv_answers={"Следопыт": [old, new]},
        details={
            1: {"seasons": [{"season_number": 1, "air_date": "2010-01-01"}]},
            2: {"seasons": [{"season_number": 2, "air_date": "2026-11-22"}]},
        },
    )
    news, *_ = make(page(collection("k", *serial("Следопыт", "2026-11-25", [2]))), tmdb=tmdb)
    news.poll()
    assert news.answer()["seasons"] == [{"season": 2, "card": new}]


def test_season_match_by_original_name() -> None:
    other = {"id": 3, "name": "Другая", "original_name": "Other", "first_air_date": "2026-11-20"}
    woman = {
        "id": 9,
        "name": "Всё ещё женщина",
        "original_name": "Still a Woman",
        "first_air_date": "2026-11-20",
    }
    tmdb = FakeTmdb(tv_answers={"Все еше женшина": [other], "Still a Woman": [other, woman]})
    releases = serial("Все еше женшина", "2026-11-25", [1], original="Still a Woman")
    news, *_ = make(page(collection("k", *releases)), tmdb=tmdb)
    news.poll()
    assert news.answer()["seasons"] == [{"season": 1, "card": woman}]
    assert tmdb.tv_searches == ["Все еше женшина", "Still a Woman"]


def test_season_tmdb_error_logs_and_marks_stale(caplog: pytest.LogCaptureFixture) -> None:
    tmdb = polar_tmdb()
    good = tmdb.details[70]
    tmdb.details[70] = TmdbError("HTTP 429")
    news, _, _, clock = make(
        page(collection("k", *serial("Полярный", "2026-11-20", [6]))), tmdb=tmdb
    )
    with caplog.at_level(logging.ERROR):
        news.poll()
    answer = news.answer()
    assert answer["seasons"] == []
    assert "TMDB" in answer["stale"]
    assert any(r.levelno == logging.ERROR and "429" in r.getMessage() for r in caplog.records)
    tmdb.details[70] = good
    clock.now += timedelta(hours=1)
    news.poll()
    assert seasons_of(news) == [("Полярный", 6)]
    assert news.answer()["stale"] is None


def test_same_series_season_listed_once() -> None:
    husband = {
        "id": 5,
        "name": "Плетёный муж",
        "original_name": "Wicker Husband",
        "first_air_date": "2025-01-01",
    }
    tmdb = FakeTmdb(
        tv_answers={
            "Плетёный муж": [husband],
            "Плетеный муж: новая жизнь": [],
            "Wicker Husband": [husband],
        },
        details={5: {"seasons": [{"season_number": 2, "air_date": "2026-11-20"}]}},
    )
    other = serial("Плетеный муж: новая жизнь", "2026-11-26", [2], original="Wicker Husband")
    news, *_ = make(
        page(
            collection("a", *serial("Плетёный муж", "2026-11-25", [2])),
            collection("b", *other),
        ),
        tmdb=tmdb,
    )
    news.poll()
    assert news.answer()["seasons"] == [{"season": 2, "card": husband}]


def test_series_with_several_seasons_listed_once() -> None:
    # Наибольший номер — не первый и не последний: ответ не зависит от порядка коллекций.
    packs = [collection(f"k{n}", *serial("За день до", "2026-11-25", [n])) for n in (2, 4, 3)]
    news, *_ = make(page(*packs))
    news.poll()
    assert seasons_of(news) == [("За день до", 4)]


def test_seasons_on_different_trackers_not_summed() -> None:
    packs = [
        collection(f"k{n}", *serial("Альфа", "2026-11-25", [n], trackers=(tracker,)))
        for n, tracker in enumerate(TRACKERS3, start=1)
    ]
    news, *_ = make(page(*packs))
    news.poll()
    assert seasons_of(news) == []


# --- Порядок сезонов ---


def test_seasons_order_by_weight_then_first() -> None:
    news, *_ = make(
        page(
            collection("a", *serial("Альфа", "2026-11-10", [2], sid=100)),
            collection("b", *serial("Бета", "2026-11-20", [2], sid=100)),
            collection("c", *serial("Гамма", "2026-11-30", [2], sid=17)),
        )
    )
    news.poll()
    assert seasons_of(news) == [("Бета", 2), ("Альфа", 2), ("Гамма", 2)]


def test_series_weight_is_best_sid_over_seasons() -> None:
    def series(name: str, season: int, *sids: int) -> dict[str, Any]:
        releases = [
            release(name, t, "2026-11-25", types=("serial",), seasons=[season], sid=sid)
            for t, sid in zip(TRACKERS3, sids, strict=True)
        ]
        return collection(f"{name} {season}", *releases)

    # Альфа: лучший сезон — 210, по трекерам — 300, сумма весов сезонов — 330.
    news, *_ = make(
        page(
            series("Альфа", 2, 100, 10, 100),
            series("Альфа", 3, 10, 100, 10),
            series("Бета", 2, 100, 100, 50),
            series("Гамма", 2, 120, 100, 100),
        )
    )
    news.poll()
    assert seasons_of(news) == [("Гамма", 2), ("Альфа", 3), ("Бета", 2)]


def test_series_tie_uses_earliest_release() -> None:
    news, *_ = make(
        page(
            collection("a2", *serial("Альфа", "2026-11-10", [2])),
            collection("a3", *serial("Альфа", "2026-11-30", [3])),
            collection("b", *serial("Бета", "2026-11-20", [2])),
        )
    )
    news.poll()
    assert seasons_of(news) == [("Бета", 2), ("Альфа", 3)]


# --- Ответ со списком ---


@contextmanager
def serving(news: News) -> Iterator[str]:
    server = build_server(news, port=0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


def http_get(url: str) -> tuple[int, dict[str, str], Any]:
    try:
        with urllib.request.urlopen(url, timeout=5) as resp:
            return resp.status, dict(resp.headers), json.loads(resp.read())
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers), None


def test_news_returns_list_with_cors() -> None:
    tmdb = FakeTmdb(
        {
            ("Кит", 2026): [{"id": 11, "title": "Кит"}],
            ("Фьорд", 2026): [{"id": 22, "title": "Фьорд"}],
        },
        {"Полярный": [POLAR]},
    )
    news, *_ = make(
        page(
            collection("a", *on_trackers("Фьорд", "2026-11-25", sid=5)),
            collection("b", *on_trackers("Кит", "2026-11-25", sid=50)),
            collection("c", *serial("Полярный", "2026-11-25", [3])),
        ),
        tmdb=tmdb,
    )
    news.poll()
    with serving(news) as base:
        status, headers, body = http_get(base + "/news")
    assert status == 200
    assert headers["Access-Control-Allow-Origin"] == "*"
    assert body == {
        "stale": None,
        "results": [{"id": 11, "title": "Кит"}, {"id": 22, "title": "Фьорд"}],
        "seasons": [{"season": 3, "card": POLAR}],
    }


def test_news_empty_before_first_poll() -> None:
    news, *_ = make()
    with serving(news) as base:
        status, _, body = http_get(base + "/news")
    assert status == 200
    assert body["results"] == []
    assert body["seasons"] == []
    assert "first poll" in body["stale"]


def test_unknown_path_404() -> None:
    news, *_ = make()
    with serving(news) as base:
        status, _, _ = http_get(base + "/trailer")
    assert status == 404


def test_server_listens_on_loopback_9119(tmp_path: Path) -> None:
    env = tmp_path / ".env"
    env.write_text("TMDB_API_KEY=k" + "ey\n", encoding="utf-8")
    seen: list[Any] = []

    def run(_news: News, server: ThreadingHTTPServer) -> None:
        seen.append(server.server_address)
        server.server_close()

    main([], env_path=env, run=run)
    assert seen == [("127.0.0.1", 9119)]


# --- Устаревание видно ---


def closed_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def test_failed_poll_keeps_list_marks_stale_retries_in_5_min(
    caplog: pytest.LogCaptureFixture,
) -> None:
    news, feed, _, clock = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))))
    feed.then = HttpJacRed(f"http://127.0.0.1:{closed_port()}")
    news.poll()
    clock.now += timedelta(hours=1)
    with caplog.at_level(logging.ERROR):
        delay = news.poll()
    answer = news.answer()
    assert delay == RETRY_S == 300
    assert [c["title"] for c in answer["results"]] == ["Вывоз"]
    assert "JacRed" in answer["stale"]
    assert any(r.levelno == logging.ERROR for r in caplog.records)


def test_unexpected_poll_error_caught(caplog: pytest.LogCaptureFixture) -> None:
    news, *_ = make(
        page(collection("k", *on_trackers("Вывоз", "2026-11-25"))),
        page({"Key": "broken"}),
    )
    news.poll()
    with caplog.at_level(logging.ERROR):
        delay = news.poll()
    answer = news.answer()
    assert delay == RETRY_S
    assert titles(news) == ["Вывоз"]
    assert "poll" in answer["stale"]
    assert any(r.levelno == logging.ERROR for r in caplog.records)


def test_stale_when_last_poll_older_than_2h() -> None:
    clock = Clock(datetime(2026, 12, 5, 10, tzinfo=UTC))
    news, *_ = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))), clock=clock)
    news.poll()
    assert news.answer()["stale"] is None
    clock.now = datetime(2026, 12, 5, 12, 1, tzinfo=UTC)
    assert "10:00" in news.answer()["stale"]


def test_saved_lists_marked_stale_after_2h(tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    first, *_ = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))), state_path=state)
    first.poll()
    clock = Clock(datetime(2026, 12, 5, 10, tzinfo=UTC))
    news, feed, _, _ = make(clock=clock, state_path=state)
    feed.then = HttpJacRed(f"http://127.0.0.1:{closed_port()}")
    news.poll()
    clock.now = datetime(2026, 12, 5, 11, 59, tzinfo=UTC)
    news.poll()
    assert news.answer()["stale"] is None
    assert titles(news) == ["Вывоз"]
    clock.now = datetime(2026, 12, 5, 12, 1, tzinfo=UTC)
    answer = news.answer()
    assert "first poll" in answer["stale"]
    assert "JacRed" in answer["stale"]
    assert titles(news) == ["Вывоз"]


def test_no_collections_48h_marks_stale() -> None:
    news, _, _, clock = make(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))))
    news.poll()
    clock.now += timedelta(hours=47)
    news.poll()
    assert news.answer()["stale"] is None
    clock.now += timedelta(hours=2)
    news.poll()
    assert "48" in news.answer()["stale"]


# --- Ключ TMDB ---


@pytest.mark.parametrize("content", ["OTHER=1\n", "TMDB_API_KEY=\n", None])
def test_missing_key_exits_nonzero(
    tmp_path: Path, content: str | None, caplog: pytest.LogCaptureFixture
) -> None:
    env = tmp_path / ".env"
    if content is not None:
        env.write_text(content, encoding="utf-8")
    ran: list[Any] = []
    with caplog.at_level(logging.ERROR), pytest.raises(SystemExit) as exc:
        main([], env_path=env, run=lambda *a: ran.append(a))
    assert exc.value.code not in (0, None)
    assert ran == []
    assert any(
        r.levelno == logging.ERROR and "TMDB_API_KEY" in r.getMessage() for r in caplog.records
    )


SECRET = "0123456789" + "abcdef0123456789abcdef"


@contextmanager
def tmdb_stub(status: int, body: bytes) -> Iterator[tuple[str, list[str]]]:
    paths: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            paths.append(self.path)
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}", paths
    finally:
        server.shutdown()
        server.server_close()


@pytest.mark.parametrize(("status", "body"), [(429, b"{}"), (500, b"oops"), (200, b"not json")])
def test_key_not_in_error_log(status: int, body: bytes, caplog: pytest.LogCaptureFixture) -> None:
    with tmdb_stub(status, body) as (base, paths):
        feed = FakeFeed(page(collection("k", *on_trackers("Вывоз", "2026-11-25"))))
        news = News(feed, HttpTmdb(SECRET, base), Clock())
        with caplog.at_level(logging.DEBUG):
            news.poll()
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert errors
    assert SECRET not in caplog.text
    query = parse_qs(urlsplit(paths[0]).query)
    assert urlsplit(paths[0]).path == "/search/movie"
    assert query["api_key"] == [SECRET]
    assert query["language"] == ["ru-RU"]
    assert query["query"] == ["Вывоз"]
    assert query["year"] == ["2026"]
    assert "TMDB" in news.answer()["stale"]


@pytest.mark.parametrize(
    ("method", "arg"), [("page", 1), ("search", "Вывоз")], ids=["page", "search"]
)
def test_jacred_adapter_maps_refused_connection(method: str, arg: Any) -> None:
    with pytest.raises(FeedError):
        getattr(HttpJacRed(f"http://127.0.0.1:{closed_port()}"), method)(arg)


# Раздачи из ответа приставки на «Титаны», 2026-12-28 (design.md torrent-news-namesakes, решение 2).
FOUND_TITANS = [
    {
        "tracker": "ultradox",
        "title": "Титаны (5 сезон) [+1 серия] [Оригинал] [1080p]",
        "sid": 1,
        "createTime": "2026-09-15T18:23:00Z",
        "name": "Титаны",
        "originalname": "Titany",
        "relased": 2026,
        "quality": 1080,
        "seasons": [5],
        "types": ["serial"],
    },
    {
        "tracker": "rutracker",
        "title": "Титаны / Teen Titans / Сезон: 5 / 13 серий [2005-2006, США, DVDRip, Sub]",
        "sid": 2,
        "createTime": "2011-01-05T22:33:00",
        "name": "Титаны",
        "originalname": "Teen Titans",
        "relased": 2005,
        "quality": 480,
        "seasons": [5],
        "types": ["multserial"],
    },
]


def test_jacred_adapter_search() -> None:
    with tmdb_stub(200, json.dumps(FOUND_TITANS).encode()) as (base, paths):
        found = HttpJacRed(base).search("Титаны")
    assert urlsplit(paths[0]).path == "/api/v1.0/torrents"
    assert parse_qs(urlsplit(paths[0]).query) == {"search": ["Титаны"], "exact": ["true"]}
    records = collection_releases(found, NOW, None, WINDOW_START)
    assert {key: record.sids for key, record in records.items()} == {
        ("seasons", "титаны", 5): {"ultradox": 1}
    }
    with tmdb_stub(200, b"{}") as (base, _), pytest.raises(FeedError):
        HttpJacRed(base).search("Титаны")


def test_tmdb_tv_adapter_paths() -> None:
    body = json.dumps({"results": [{"id": 70}], "id": 70, "seasons": []}).encode()
    with tmdb_stub(200, body) as (base, paths):
        tmdb = HttpTmdb(SECRET, base)
        assert tmdb.search_tv("Полярный") == [{"id": 70}]
        assert tmdb.tv(70)["id"] == 70
    search, details = (urlsplit(p) for p in paths)
    assert (search.path, details.path) == ("/search/tv", "/tv/70")
    assert parse_qs(search.query) == {
        "api_key": [SECRET],
        "language": ["ru-RU"],
        "query": ["Полярный"],
    }
    assert parse_qs(details.query) == {"api_key": [SECRET], "language": ["ru-RU"]}


def test_tmdb_tv_adapter_error_hides_key(caplog: pytest.LogCaptureFixture) -> None:
    with tmdb_stub(429, b"{}") as (base, _), caplog.at_level(logging.DEBUG):
        tmdb = HttpTmdb(SECRET, base)
        with pytest.raises(TmdbError) as search:
            tmdb.search_tv("Полярный")
        with pytest.raises(TmdbError) as details:
            tmdb.tv(70)
    assert SECRET not in str(search.value) + str(details.value) + caplog.text
