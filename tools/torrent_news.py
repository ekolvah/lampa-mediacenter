"""Сервис новинок на торрентах (spec torrent-news-service) — заглушка RED."""

from collections.abc import Callable, Sequence
from datetime import datetime
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any, Protocol

HOST = "127.0.0.1"
PORT = 9119
POLL_S = 60 * 60
RETRY_S = 5 * 60


class FeedError(Exception):
    """JacRed не ответил, ответил не 200 или телом не JSON."""


class TmdbError(Exception):
    """Поиск TMDB не удался: сеть, статус не 200, тело не JSON."""


class JacRedFeed(Protocol):
    def page(self, time: int) -> dict[str, Any]: ...


class TmdbSearch(Protocol):
    def search(self, query: str, year: int | None) -> list[dict[str, Any]]: ...


def to_filetime(moment: datetime) -> int:
    raise NotImplementedError


class News:
    def __init__(self, feed: JacRedFeed, tmdb: TmdbSearch, clock: Callable[[], datetime]) -> None:
        raise NotImplementedError

    def poll(self) -> float:
        raise NotImplementedError

    def answer(self) -> dict[str, Any]:
        raise NotImplementedError


class HttpJacRed:
    def __init__(self, base: str = "http://127.0.0.1:9117") -> None:
        raise NotImplementedError

    def page(self, time: int) -> dict[str, Any]:
        raise NotImplementedError


class HttpTmdb:
    def __init__(self, key: str, base: str = "https://api.themoviedb.org/3") -> None:
        raise NotImplementedError

    def search(self, query: str, year: int | None) -> list[dict[str, Any]]:
        raise NotImplementedError


def build_server(news: News, port: int = PORT) -> ThreadingHTTPServer:
    raise NotImplementedError


def main(
    argv: Sequence[str] | None = None,
    env_path: Path | None = None,
    run: Callable[[News, ThreadingHTTPServer], None] | None = None,
) -> None:
    raise NotImplementedError


if __name__ == "__main__":
    main()
