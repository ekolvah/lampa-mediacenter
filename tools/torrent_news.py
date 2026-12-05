"""Сервис новинок на торрентах на приставке (spec torrent-news-service, design.md решения 1–6).

Раз в час читает изменения локального JacRed (`/sync/fdb/torrents`, нужен `opensync`) и
отбирает фильмы, у которых за 30 дней появились первые качественные раздачи на 3+ трекерах.
Сопоставляет их с TMDB и отдаёт `GET /news` → `{"stale": null | причина, "results": [карточка
TMDB, …]}` по убыванию раздающих. Слушает только 127.0.0.1:9119, клиент — плагин Lampa
`kp-reactions-fix` на той же приставке. Состояние только в памяти.

Ключ TMDB — `TMDB_API_KEY` в `.env` рядом со скриптом. Запуск в chroot:
`/usr/bin/python3 /opt/torrent-news/torrent_news.py` (tools/start.d/torrent-news.sh), подробности —
docs/jacred-on-ugoos.md.
"""

import argparse
import json
import logging
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urlencode, urlsplit

HOST = "127.0.0.1"
PORT = 9119
POLL_S = 60 * 60
RETRY_S = 5 * 60
WINDOW = timedelta(days=30)
MIN_TRACKERS = 3
MIN_QUALITY = 1080
EXCLUDED_TRACKERS = frozenset({"knaben", "subsplease", "toloka", "mazepa"})
FILM_TYPES = frozenset({"movie", "multfilm"})
NOT_FOUND_RETRY = timedelta(days=1)
STALE_POLL = timedelta(hours=2)
STALE_COLLECTIONS = timedelta(hours=48)
JACRED_TIMEOUT_S = 60
TMDB_TIMEOUT_S = 10

_CAM = re.compile(
    r"\b(?:cam|camrip|ts|tsrip|telesync|telesynch|tc|telecine|экранка)\b", re.IGNORECASE
)
_CYRILLIC = re.compile(r"[а-яё]", re.IGNORECASE)
_NOT_ALNUM = re.compile(r"[\W_]+")
_FILETIME_EPOCH = datetime(1601, 1, 1, tzinfo=UTC)

log = logging.getLogger("torrent_news")


class FeedError(Exception):
    """JacRed не ответил, ответил не 200 или телом не JSON."""


class TmdbError(Exception):
    """Поиск TMDB не удался: сеть, статус не 200, тело не JSON."""


class JacRedFeed(Protocol):
    def page(self, time: int) -> dict[str, Any]: ...


class TmdbSearch(Protocol):
    def search(self, query: str, year: int | None) -> list[dict[str, Any]]: ...


def to_filetime(moment: datetime) -> int:
    """FileTime JacRed: сотни наносекунд от 1601-01-01 UTC."""
    return (moment - _FILETIME_EPOCH) // timedelta(microseconds=1) * 10


def _from_filetime(value: int) -> datetime:
    return _FILETIME_EPOCH + timedelta(microseconds=value // 10)


def _norm(text: str | None) -> str:
    return _NOT_ALNUM.sub(" ", (text or "").lower().replace("ё", "е")).strip()


def _created(value: str) -> datetime:
    # `createTime` бывает и с `Z`, и без него — оба вида UTC (design.md, Context).
    moment = datetime.fromisoformat(value)
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


FilmKey = tuple[str, int]


@dataclass
class Film:
    """Учтённые раздачи одного фильма: первая качественная и лучший `sid` по трекерам."""

    name: str
    original: str
    year: int
    first: datetime
    sids: dict[str, int] = field(default_factory=dict)

    def add(self, other: "Film") -> None:
        self.first = min(self.first, other.first)
        self.original = self.original or other.original
        for tracker, sid in other.sids.items():
            self.sids[tracker] = max(sid, self.sids.get(tracker, sid))

    @property
    def weight(self) -> int:
        return sum(self.sids.values())


def _counted(release: dict[str, Any], years: tuple[int, int]) -> bool:
    """Раздача качественная и её собственные поля — фильм-новинка (spec: два требования)."""
    return (
        (release.get("quality") or 0) >= MIN_QUALITY
        and release.get("trackerName") not in EXCLUDED_TRACKERS
        and not _CAM.search(release.get("title") or "")
        and bool(FILM_TYPES.intersection(release.get("types") or ()))
        and release.get("relased") in years
        and bool(_CYRILLIC.search(release.get("name") or ""))
    )


def collection_films(torrents: dict[str, Any], now: datetime) -> dict[FilmKey, Film]:
    """Фильмы одной коллекции: в одном `Key` бывают разные годы (design.md, решение 4)."""
    years = (now.year, now.year - 1)
    films: dict[FilmKey, Film] = {}
    for release in torrents.values():
        if not _counted(release, years):
            continue
        one = Film(
            release["name"],
            release.get("originalname") or "",
            release["relased"],
            _created(release["createTime"]),
            {release["trackerName"]: release.get("sid") or 0},
        )
        key = (_norm(one.name), one.year)
        if key in films:
            films[key].add(one)
        else:
            films[key] = one
    return films


@dataclass
class NotFound:
    at: datetime


def _year(card: dict[str, Any]) -> int | None:
    date = card.get("release_date") or ""
    return int(date[:4]) if date[:4].isdigit() else None


class News:
    """Опрос JacRed, отбор, сопоставление с TMDB и ответ `/news` (design.md, решения 4–6)."""

    def __init__(self, feed: JacRedFeed, tmdb: TmdbSearch, clock: Callable[[], datetime]) -> None:
        self._feed = feed
        self._tmdb = tmdb
        self._clock = clock
        self._lock = threading.Lock()
        self._cursor: int | None = None
        self._by_key: dict[str, dict[FilmKey, Film]] = {}
        self._matches: dict[FilmKey, dict[str, Any] | NotFound] = {}
        self._results: list[dict[str, Any]] = []
        self._last_ok: datetime | None = None
        self._failure: str | None = None
        self._tmdb_error: str | None = None

    def poll(self) -> float:
        """Один опрос; возвращает паузу до следующего. Любая ошибка — ERROR и `stale` (§IV)."""
        try:
            self._poll()
        except FeedError as err:
            self._failed(f"JacRed poll failed: {err}")
            return RETRY_S
        except Exception as err:  # noqa: BLE001 — непредвиденное видно как stale, цикл живёт (решение 3)
            self._failed(f"poll failed: {err!r}")
            return RETRY_S
        return POLL_S

    def _failed(self, reason: str) -> None:
        log.error("%s", reason)
        with self._lock:
            self._failure = reason

    def _poll(self) -> None:
        now = self._clock()
        cursor = self._cursor if self._cursor is not None else to_filetime(now - WINDOW)
        changed: dict[str, dict[FilmKey, Film]] = {}
        collections = 0
        while True:
            answer = self._feed.page(cursor)
            for item in answer["collections"]:
                value = item["Value"]
                # Коллекция приходит целиком: она заменяет фильмы своего `Key` (решение 4).
                changed[item["Key"]] = collection_films(value["torrents"], now)
                cursor = value["fileTime"]
                collections += 1
            if not answer["nextread"]:
                break
        self._by_key.update(changed)
        self._cursor = cursor
        results, tmdb_error = self._rebuild(now)
        log.info("poll: %d collections, %d films in list", collections, len(results))
        with self._lock:
            self._results = results
            self._tmdb_error = tmdb_error
            self._failure = None
            self._last_ok = now

    def _merged(self, now: datetime) -> list[Film]:
        """Склейка по названию через все `Key`; вышедшие из окна уходят из памяти."""
        merged: dict[FilmKey, Film] = {}
        for films in self._by_key.values():
            for key, film in films.items():
                if key in merged:
                    merged[key].add(film)
                else:
                    merged[key] = Film(
                        film.name, film.original, film.year, film.first, dict(film.sids)
                    )
        expired = {key for key, film in merged.items() if film.first < now - WINDOW}
        for films in self._by_key.values():
            for key in expired.intersection(films):
                del films[key]
        for key in expired:
            self._matches.pop(key, None)
        self._by_key = {k: films for k, films in self._by_key.items() if films}
        return [
            film
            for key, film in merged.items()
            if key not in expired and len(film.sids) >= MIN_TRACKERS
        ]

    def _rebuild(self, now: datetime) -> tuple[list[dict[str, Any]], str | None]:
        by_id: dict[Any, tuple[dict[str, Any], Film]] = {}
        tmdb_error = None
        for film in self._merged(now):
            error = None
            try:
                card = self._match(film, now)
            except TmdbError as err:
                card, error = None, f"TMDB search failed for {film.name!r} ({film.year}): {err}"
            if error:
                # Следующий опрос ищет фильм снова: ошибка не запоминается (spec).
                log.error("%s", error)
                tmdb_error = error
            if card is None:
                continue
            if card["id"] in by_id:
                by_id[card["id"]][1].add(film)
            else:
                by_id[card["id"]] = (card, film)
        ranked = sorted(
            by_id.values(), key=lambda pair: (pair[1].weight, pair[1].first), reverse=True
        )
        return [card for card, _ in ranked], tmdb_error

    def _match(self, film: Film, now: datetime) -> dict[str, Any] | None:
        key = (_norm(film.name), film.year)
        known = self._matches.get(key)
        if isinstance(known, dict):
            return known
        if known is not None and now - known.at < NOT_FOUND_RETRY:
            return None
        card = self._search(film)
        if card is None:
            log.warning("TMDB: no match for %r (%s)", film.name, film.year)
            self._matches[key] = NotFound(now)
        else:
            self._matches[key] = card
        return card

    def _search(self, film: Film) -> dict[str, Any] | None:
        """Два шага сопоставления (spec: «Сопоставление с TMDB»)."""
        name, original = _norm(film.name), _norm(film.original)
        for card in self._tmdb.search(film.name, film.year):
            if _norm(card.get("title")) == name or (
                original and _norm(card.get("original_title")) == original
            ):
                return card
        if not original:
            return None
        for card in self._tmdb.search(film.original, None):
            year = _year(card)
            titles = (_norm(card.get("original_title")), _norm(card.get("title")))
            if original in titles and year is not None and abs(year - film.year) <= 1:
                return card
        return None

    def answer(self) -> dict[str, Any]:
        """Ответ `/news`; `stale` считается сейчас, а не опросом (решение 6)."""
        now = self._clock()
        with self._lock:
            reasons = []
            if self._last_ok is None:
                reasons.append("first poll not finished")
            elif now - self._last_ok > STALE_POLL:
                reasons.append(f"last poll at {self._last_ok:%Y-%m-%d %H:%M} UTC, over 2 h ago")
            if self._failure:
                reasons.append(self._failure)
            if self._tmdb_error:
                reasons.append(self._tmdb_error)
            if self._last_ok is not None and self._cursor is not None:
                last = _from_filetime(self._cursor)
                if now - last > STALE_COLLECTIONS:
                    reasons.append(
                        f"no JacRed collections for over 48 h (last {last:%Y-%m-%d %H:%M} UTC)"
                    )
            return {"stale": "; ".join(reasons) or None, "results": list(self._results)}


def _get_json(url: str, timeout: int) -> Any:
    """GET → JSON; `OSError`/`ValueError` наружу. URL в исключение не попадает."""
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            body = resp.read()
    except urllib.error.HTTPError as err:
        raise OSError(f"HTTP {err.code}") from None
    except urllib.error.URLError as err:
        raise OSError(str(err.reason)) from None
    try:
        return json.loads(body)
    except ValueError:
        raise ValueError("answer is not JSON") from None


class HttpJacRed:
    def __init__(self, base: str = "http://127.0.0.1:9117") -> None:
        self._base = base

    def page(self, time: int) -> dict[str, Any]:
        try:
            data = _get_json(f"{self._base}/sync/fdb/torrents?time={time}", JACRED_TIMEOUT_S)
        except (OSError, ValueError) as err:
            raise FeedError(str(err)) from None
        if not isinstance(data, dict):
            raise FeedError("answer is not an object")
        return data


class HttpTmdb:
    def __init__(self, key: str, base: str = "https://api.themoviedb.org/3") -> None:
        self._key = key
        self._base = base

    def search(self, query: str, year: int | None) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"api_key": self._key, "language": "ru-RU", "query": query}
        if year is not None:
            params["year"] = year
        # В URL ключ: ни URL, ни исходное исключение в лог не уходят (решение 2).
        try:
            data = _get_json(f"{self._base}/search/movie?{urlencode(params)}", TMDB_TIMEOUT_S)
        except (OSError, ValueError) as err:
            raise TmdbError(str(err)) from None
        return list(data["results"])


def build_server(news: News, port: int = PORT) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if urlsplit(self.path).path != "/news":
                self._send(404, {"error": "not found"})
                return
            self._send(200, news.answer())

        def _send(self, status: int, body: dict[str, Any]) -> None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            # Без него WebView не отдаёт ответ странице Lampa (http://lampa.mx): status 0.
            # «*» — сервис только на loopback и отдаёт публичные данные TMDB.
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 — сигнатура базового класса
            log.info("%s %s", self.address_string(), format % args)

    return ThreadingHTTPServer((HOST, port), Handler)


def read_key(env_path: Path) -> str | None:
    if not env_path.is_file():
        return None
    for line in env_path.read_text(encoding="utf-8").splitlines():
        name, sep, value = line.partition("=")
        if sep and name.strip() == "TMDB_API_KEY":
            return value.strip() or None
    return None


def _poll_forever(news: News) -> None:
    while True:
        time.sleep(news.poll())


def _run(news: News, server: ThreadingHTTPServer) -> None:
    threading.Thread(target=_poll_forever, args=(news,), daemon=True).start()
    try:
        server.serve_forever()
    finally:
        server.server_close()


def main(
    argv: Sequence[str] | None = None,
    env_path: Path | None = None,
    run: Callable[[News, ThreadingHTTPServer], None] | None = None,
) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    env = env_path or Path(__file__).resolve().parent / ".env"
    key = read_key(env)
    if key is None:
        log.error("TMDB_API_KEY is missing or empty in %s", env)
        sys.exit(1)
    news = News(HttpJacRed(), HttpTmdb(key), lambda: datetime.now(UTC))
    server = build_server(news, args.port)
    log.info("listening on %s:%s", server.server_address[0], server.server_address[1])
    (run or _run)(news, server)


if __name__ == "__main__":
    main()
