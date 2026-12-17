"""Тесты пополнения датасета запросов Langfuse — tools/trailer_service.py
(spec trailer-search-service, требование «Пополнение датасета запросов»).

Langfuse и YouTube не нужны: датасет, `urlopen` и поиск — двойники в памяти. Фильмы и id роликов
вымышленные: настоящих запросов приставки здесь быть не должно.
"""

import base64
import http.client
import io
import json
import logging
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

from trailer_service import (  # noqa: E402
    BadRequest,
    DatasetFailed,
    FeedingFinder,
    Found,
    LangfuseDataset,
    SearchFailed,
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


class FakeDataset:
    """Датасет в памяти: `known_failures` и `add_failures` бросаются по очереди (None — вызов
    проходит), `gate` — `known` отвечает, только когда событие взведено."""

    def __init__(
        self,
        films: Sequence[dict[str, Any]] = (),
        known_failures: Sequence[Exception | None] = (),
        add_failures: Sequence[Exception | None] = (),
        gate: threading.Event | None = None,
    ) -> None:
        self.items: list[tuple[dict[str, Any], list[dict[str, str]]]] = [(f, []) for f in films]
        self.known_failures = list(known_failures)
        self.add_failures = list(add_failures)
        self.gate = gate
        self.reads = 0

    def known(self) -> set[str]:
        self.reads += 1
        if self.gate is not None:
            assert self.gate.wait(timeout=10)
        self._fail(self.known_failures)
        return {film_key(film) for film, _ in self.items}

    def add(self, film: dict[str, Any], candidates: Sequence[dict[str, str]]) -> None:
        self._fail(self.add_failures)
        self.items.append((film, list(candidates)))

    @staticmethod
    def _fail(failures: list[Exception | None]) -> None:
        failure = failures.pop(0) if failures else None
        if failure is not None:
            raise failure

    def films(self) -> list[dict[str, Any]]:
        return [film for film, _ in self.items]


@contextmanager
def serving(finder: TrailerFinder) -> Iterator[str]:
    server = build_server(finder, lambda: 0.0, port=0)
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
    feed = FeedingFinder(StubFinder(FOUND), dataset)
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
    feed = FeedingFinder(StubFinder(FOUND), dataset)
    assert feed.find(QUERY) == FOUND
    feed.close()
    assert dataset.items == [(FILM, [])]


def test_feed_parallel_misses_add_one_item() -> None:
    dataset = FakeDataset()
    feed = FeedingFinder(StubFinder(FOUND, threading.Barrier(2)), dataset)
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
    feed = FeedingFinder(StubFinder(FOUND), dataset)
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
    feed = FeedingFinder(StubFinder(EMPTY), dataset)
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
    feed = FeedingFinder(StubFinder(failure), dataset)
    with serving(feed) as base:
        assert get(base + path_of(QUERY))[0] == status
    feed.close()
    assert (dataset.items, dataset.reads) == ([], 0)


def test_feed_answer_does_not_wait() -> None:
    gate = threading.Event()
    dataset = FakeDataset(gate=gate)
    feed = FeedingFinder(StubFinder(FOUND), dataset)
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
    feed = FeedingFinder(StubFinder(FOUND), dataset)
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
    feed = FeedingFinder(StubFinder(FOUND), dataset)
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
        finder = with_dataset_feed(StubFinder(FOUND), env, urlopen)
    [warning] = messages(caplog, logging.WARNING)
    assert all(name in warning for name in missing)
    assert not any(name in warning for name in present)
    assert "-fake" not in warning
    assert finder.find(QUERY) == FOUND
    assert urlopen.requests == []


def test_with_dataset_feed_keys_send(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    env = tmp_path / "service.env"
    env.write_text(f"GITHUB_TOKEN=<токен>\n{PUBLIC}=pk-fake\n{SECRET}=sk-fake\n", encoding="utf-8")
    urlopen = FakeUrlopen(page([], 0), {"id": "new-item"})
    with caplog.at_level(logging.WARNING):
        finder = with_dataset_feed(StubFinder(FOUND), env, urlopen)
        assert finder.find(QUERY) == FOUND
        assert isinstance(finder, FeedingFinder)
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
