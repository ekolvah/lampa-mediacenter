"""Тесты сервиса новинок на торрентах — tools/torrent_news.py (spec torrent-news-service).

JacRed и TMDB — двойники в памяти за `JacRedFeed`/`TmdbSearch`, часы подставные (design.md,
решение 3). Страница двойника JacRed собрана так, как её отдаёт `/sync/fdb/torrents`: поля фильма
у каждой раздачи (design.md, Context). HTTP-адаптеры проверяются на локальном сервере.
"""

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
    RETRY_S,
    FeedError,
    HttpJacRed,
    HttpTmdb,
    News,
    TmdbError,
    build_server,
    main,
    to_filetime,
)

NOW = datetime(2026, 12, 5, tzinfo=UTC)
# FileTime эпохи Unix — независимая от реализации опора для перевода дат.
UNIX_FILETIME = 116444736000000000
TRACKERS3 = ("rutor", "kinozal", "nnmclub")


def release(name: str, tracker: str, created: str, **fields: Any) -> dict[str, Any]:
    """Раздача в виде `TorrentDetails` JacRed; `fields` — `year`, `quality`, `sid`, `types`,
    `title`, `original` вместо значений по умолчанию."""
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
    return {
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
    страница или вызов `then`."""

    def __init__(self, *pages: dict[str, Any] | Exception, then: Any = None) -> None:
        self.pages = list(pages)
        self.then = then
        self.times: list[int] = []

    def page(self, time: int) -> dict[str, Any]:
        self.times.append(time)
        if not self.pages:
            return self.then.page(time) if self.then else page()
        item = self.pages.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class FakeTmdb:
    """Ответы по `(query, year)`; без ответа — один результат с `title` = query и новым id."""

    def __init__(self, answers: dict[tuple[str, int | None], Any] | None = None) -> None:
        self.answers = answers or {}
        self.calls: list[tuple[str, int | None]] = []
        self.ids: dict[str, int] = {}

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


class Clock:
    def __init__(self, now: datetime = NOW) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


def make(*pages: Any, tmdb: FakeTmdb | None = None, clock: Clock | None = None) -> tuple:
    feed = FakeFeed(*pages)
    tmdb = tmdb or FakeTmdb()
    clock = clock or Clock()
    return News(feed, tmdb, clock), feed, tmdb, clock


def titles(news: News) -> list[str]:
    return [card["title"] for card in news.answer()["results"]]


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


def test_first_poll_starts_30_days_back() -> None:
    news, feed, _, _ = make()
    news.poll()
    start = datetime(2026, 11, 5, tzinfo=UTC)
    assert feed.times == [UNIX_FILETIME + int(start.timestamp()) * 10**7]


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
    news, *_ = make(page(collection("k", old, *on_trackers("Вывоз", "2026-12-04", TRACKERS3[1:]))))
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


# --- Порядок списка ---


def test_order_by_best_sid_per_tracker() -> None:
    a = [
        release("Фильм А", "rutor", "2026-11-20", sid=100),
        release("Фильм А", "rutor", "2026-11-21", sid=50),
        release("Фильм А", "kinozal", "2026-11-22", sid=10),
        release("Фильм А", "nnmclub", "2026-11-22", sid=10),
    ]
    b = on_trackers("Фильм Б", "2026-11-25", sid=40)
    c = on_trackers("Фильм В", "2026-11-01T00:00:01Z", sid=70)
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
        }
    )
    news, *_ = make(
        page(
            collection("a", *on_trackers("Фьорд", "2026-11-25", sid=5)),
            collection("b", *on_trackers("Кит", "2026-11-25", sid=50)),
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
    }


def test_news_empty_before_first_poll() -> None:
    news, *_ = make()
    with serving(news) as base:
        status, _, body = http_get(base + "/news")
    assert status == 200
    assert body["results"] == []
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


def test_jacred_adapter_maps_refused_connection() -> None:
    with pytest.raises(FeedError):
        HttpJacRed(f"http://127.0.0.1:{closed_port()}").page(1)
