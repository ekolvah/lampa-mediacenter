"""Сервис новинок на торрентах на приставке (spec torrent-news-service, design.md решения 1–6).

Раз в час читает изменения локального JacRed (`/sync/fdb/torrents`, нужен `opensync`) и
отбирает фильмы и сезоны сериалов, у которых за 30 дней появились первые качественные раздачи на
3+ трекерах. Сопоставляет их с TMDB (сезон — по дате выхода, правило в `_season`), отсеивает те,
у которых в базе JacRed есть старые раздачи (`_old_release`), и отдаёт
`GET /news` → `{"stale": null | причина, "results": [карточка TMDB, …],
"seasons": [{"season": номер, "card": карточка сериала TMDB}, …]}` по убыванию раздающих.
Слушает только 127.0.0.1:9119, клиент — плагин Lampa `kp-reactions-fix` на той же приставке.
Курсор, записи окна и их карточки TMDB после каждого удачного опроса — в `state.json` рядом с
`.env`: рестарт сразу отдаёт списки из файла и продолжает с курсора, файл другой версии скрипта
или битый не принимается (design.md torrent-news-state и torrent-news-boot).

Ключ TMDB — `TMDB_API_KEY` в `.env` рядом со скриптом. Запуск в chroot:
`/usr/bin/python3 /opt/torrent-news/torrent_news.py` (tools/start.d/torrent-news.sh), подробности —
docs/jacred-on-ugoos.md.
"""

import argparse
import hashlib
import json
import logging
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterable, Iterator, Sequence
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
# Первая пауза повтора, пока списки не собраны: JacRed поднимается позже сервиса.
FIRST_RETRY_S = 5
WINDOW = timedelta(days=30)
MIN_TRACKERS = 3
MIN_QUALITY = 1080
EXCLUDED_TRACKERS = frozenset({"knaben", "subsplease", "toloka", "mazepa"})
FILM_TYPES = frozenset({"movie", "multfilm"})
SERIES_TYPES = frozenset({"serial", "multserial", "docuserial", "tvshow"})
SEASON_LEAD = timedelta(days=365)
# Насколько раньше даты выхода в TMDB может появиться раздача самого тайтла, а не тёзки.
RELEASE_LEAD = timedelta(days=30)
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
# Версия файла состояния — хеш самого скрипта (design.md torrent-news-state, решение 2).
VERSION = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()

log = logging.getLogger("torrent_news")


class FeedError(Exception):
    """JacRed не ответил, ответил не 200 или телом не JSON."""


class TmdbError(Exception):
    """Запрос к TMDB не удался: сеть, статус не 200, тело не JSON."""


class JacRedFeed(Protocol):
    def page(self, time: int) -> dict[str, Any]: ...

    def search(self, name: str) -> list[dict[str, Any]]: ...


class TmdbSearch(Protocol):
    def search(self, query: str, year: int | None) -> list[dict[str, Any]]: ...

    def search_tv(self, query: str) -> list[dict[str, Any]]: ...

    def tv(self, series_id: int) -> dict[str, Any]: ...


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


@dataclass
class Releases:
    """Учтённые раздачи одной записи списка: первая качественная и лучший `sid` по трекерам.

    `tag` — год фильма или номер сезона (design.md torrent-seasons-row, решение 3); у записи из
    нескольких сезонов — наибольший (design.md torrent-seasons-one-card, решение 2)."""

    name: str
    original: str
    tag: int
    first: datetime
    sids: dict[str, int] = field(default_factory=dict)

    def add(self, other: "Releases") -> None:
        self.tag = max(self.tag, other.tag)
        self.first = min(self.first, other.first)
        self.original = self.original or other.original
        for tracker, sid in other.sids.items():
            self.sids[tracker] = max(sid, self.sids.get(tracker, sid))

    def copy(self) -> "Releases":
        return Releases(self.name, self.original, self.tag, self.first, dict(self.sids))

    @property
    def weight(self) -> int:
        return sum(self.sids.values())


@dataclass(frozen=True)
class Miss:
    """Запись не попадает в список; через сутки она проверяется снова."""

    reason: str


@dataclass(frozen=True)
class Kind:
    """Вид списка (решение 3): поле ответа, отбор раздачи, поля TMDB и поиск записи."""

    field: str
    tags: Callable[[dict[str, Any], tuple[int, int]], tuple[int, ...]]
    fields: tuple[str, str]
    label: str
    # Элемент ответа из карточки TMDB и `tag` записи.
    entry: Callable[[dict[str, Any], int], dict[str, Any]]


def _film_years(release: dict[str, Any], years: tuple[int, int]) -> tuple[int, ...]:
    """Фильм-новинка по собственным полям раздачи (spec: два требования)."""
    if FILM_TYPES.intersection(release.get("types") or ()) and release.get("relased") in years:
        return (release["relased"],)
    return ()


def _season_numbers(release: dict[str, Any], _years: tuple[int, int]) -> tuple[int, ...]:
    """Сезоны сериала: пак — каждому своему сезону, без номера — сезон 1 (решение 2)."""
    if not SERIES_TYPES.intersection(release.get("types") or ()):
        return ()
    return tuple(release.get("seasons") or (1,))


FILMS = Kind("results", _film_years, ("title", "original_title"), "year", lambda card, _: card)
SEASONS = Kind(
    "seasons",
    _season_numbers,
    ("name", "original_name"),
    "season",
    lambda card, season: {"season": season, "card": card},
)
KINDS = (FILMS, SEASONS)

RecordKey = tuple[str, str, int]


def _quality(release: dict[str, Any]) -> bool:
    """Раздача качественная, с русским названием (spec: общие требования к раздаче)."""
    return (
        (release.get("quality") or 0) >= MIN_QUALITY
        and release.get("trackerName") not in EXCLUDED_TRACKERS
        and not _CAM.search(release.get("title") or "")
        and bool(_CYRILLIC.search(release.get("name") or ""))
    )


def collection_releases(
    torrents: Iterable[dict[str, Any]],
    now: datetime,
    since: datetime | None,
    until: datetime | None = None,
) -> dict[RecordKey, Releases]:
    """Записи по видам из раздач с `createTime` от `since` до `until`: в одной коллекции бывают
    разные годы и сезоны, а под одним названием — старые раздачи тёзки."""
    years = (now.year, now.year - 1)
    records: dict[RecordKey, Releases] = {}
    for release in torrents:
        if not _quality(release):
            continue
        created = _created(release["createTime"])
        if (since and created < since) or (until and created >= until):
            continue
        for kind in KINDS:
            for tag in kind.tags(release, years):
                one = Releases(
                    release["name"],
                    release.get("originalname") or "",
                    tag,
                    created,
                    {release["trackerName"]: release.get("sid") or 0},
                )
                key = (kind.field, _norm(one.name), tag)
                if key in records:
                    records[key].add(one)
                else:
                    records[key] = one
    return records


def save_state(
    path: Path,
    cursor: int,
    by_key: dict[str, dict[RecordKey, Releases]],
    matches: "dict[RecordKey, dict[str, Any] | NotFound]",
) -> None:
    """Курсор, записи окна и найденные карточки атомарно в `path` (design.md torrent-news-state,
    решения 1 и 3; torrent-news-boot, решение 1).

    Запись — `[вид, tag, name, original, first ISO, {трекер: sid}]`, карточка — `[вид,
    нормализованное название, tag, карточка TMDB]`; ошибка не ловится."""
    keys = {
        key: [
            [kind, r.tag, r.name, r.original, r.first.isoformat(), r.sids]
            for (kind, _, _), r in records.items()
        ]
        for key, records in by_key.items()
    }
    cards = [[*key, card] for key, card in matches.items() if isinstance(card, dict)]
    data = json.dumps(
        {"version": VERSION, "cursor": cursor, "keys": keys, "matches": cards},
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("wb") as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())
    os.replace(tmp, path)
    log.info("state saved: %d records, %d bytes", sum(map(len, by_key.values())), len(data))


def _typed(value: Any, kind: type) -> Any:
    # `type is`, не `isinstance`: `True` — не `int` для файла состояния.
    if type(value) is not kind:  # pylint: disable=unidiomatic-typecheck
        raise ValueError(f"expected {kind.__name__}, got {value!r}")
    return value


def _kind_field(value: Any) -> str:
    if value not in {kind.field for kind in KINDS}:
        raise ValueError(f"unknown kind {value!r}")
    return str(value)


def load_state(
    path: Path,
) -> tuple[int, dict[str, dict[RecordKey, Releases]], dict[RecordKey, dict[str, Any]]] | None:
    """Курсор, записи и карточки TMDB из файла этой версии скрипта или `None` (решение 4).

    Нет файла или другая версия — WARNING, остальное — ERROR; сервис не падает."""
    try:
        data = json.loads(path.read_bytes())
        if data["version"] != VERSION:
            log.warning("state %s is from another script version, reading the window", path)
            return None
        cursor = _typed(data["cursor"], int)
        by_key: dict[str, dict[RecordKey, Releases]] = {}
        for key, rows in _typed(data["keys"], dict).items():
            records: dict[RecordKey, Releases] = {}
            for row in _typed(rows, list):
                kind, tag, name, original, first, sids = _typed(row, list)
                record = Releases(
                    _typed(name, str),
                    _typed(original, str),
                    _typed(tag, int),
                    _created(_typed(first, str)),
                    {_typed(t, str): _typed(sid, int) for t, sid in _typed(sids, dict).items()},
                )
                records[(_kind_field(kind), _norm(record.name), record.tag)] = record
            by_key[key] = records
        matches: dict[RecordKey, dict[str, Any]] = {}
        for row in _typed(data["matches"], list):
            kind, name, tag, card = _typed(row, list)
            _typed(_typed(card, dict)["id"], int)
            matches[(_kind_field(kind), _typed(name, str), _typed(tag, int))] = card
    except FileNotFoundError:
        log.warning("state %s missing, reading the window", path)
        return None
    except (OSError, ValueError, TypeError, KeyError):
        # Трейсбек с причиной: файл не читается, не JSON или не того вида.
        log.exception("state %s not accepted, reading the window", path)
        return None
    log.info("state loaded from %s: %d records", path, sum(map(len, by_key.values())))
    return cursor, by_key, matches


@dataclass
class NotFound:
    at: datetime


def _year(card: dict[str, Any]) -> int | None:
    date = card.get("release_date") or ""
    return int(date[:4]) if date[:4].isdigit() else None


def _date(value: Any) -> datetime | None:
    try:
        return _created(value)
    except (TypeError, ValueError):
        return None


class News:
    """Опрос JacRed, отбор, сопоставление с TMDB и ответ `/news` (design.md, решения 4–6)."""

    def __init__(
        self,
        feed: JacRedFeed,
        tmdb: TmdbSearch,
        clock: Callable[[], datetime],
        state_path: Path | None = None,
    ) -> None:
        self._feed = feed
        self._state_path = state_path
        self._tmdb = tmdb
        self._clock = clock
        self._lock = threading.Lock()
        self._cursor: int | None = None
        self._by_key: dict[str, dict[RecordKey, Releases]] = {}
        self._matches: dict[RecordKey, dict[str, Any] | NotFound] = {}
        self._lists: dict[str, list[dict[str, Any]]] = {kind.field: [] for kind in KINDS}
        self._tv_searches: dict[str, list[dict[str, Any]]] = {}
        self._tv: dict[int, dict[str, Any]] = {}
        self._last_ok: datetime | None = None
        self._failure: str | None = None
        self._match_error: str | None = None
        self._first_retry = FIRST_RETRY_S
        self._started = now = clock()
        loaded = load_state(state_path) if state_path is not None else None
        if loaded is not None:
            # Курсор не раньше окна: эквивалентно чистому старту (решение 4).
            cursor, self._by_key, matches = loaded
            self._matches.update(matches)
            self._cursor = max(cursor, to_filetime(now - WINDOW))
            self._expire(now)
            self._lists, _ = self._rebuild(now, search=False)

    def poll(self) -> float:
        """Один опрос; возвращает паузу до следующего. Любая ошибка — ERROR и `stale` (§IV)."""
        try:
            self._poll()
        except FeedError as err:
            return self._failed(f"JacRed poll failed: {err}")
        except Exception as err:  # noqa: BLE001 — непредвиденное видно как stale, цикл живёт (решение 3)
            return self._failed(f"poll failed: {type(err).__name__}: {err}")
        return POLL_S

    def _failed(self, reason: str) -> float:
        """Причина в лог и `stale`; пауза до повтора (design.md torrent-news-boot, решение 3)."""
        log.error("%s", reason)
        with self._lock:
            self._failure = reason
        if self._last_ok is not None:
            return RETRY_S
        delay = self._first_retry
        self._first_retry = min(delay * 2, RETRY_S)
        return delay

    def _poll(self) -> None:
        now = self._clock()
        # До чтения страниц: перечитанная коллекция приходит уже без старых раздач
        # (design.md torrent-news-namesakes, решение 4).
        self._expire(now)
        cursor = self._cursor if self._cursor is not None else to_filetime(now - WINDOW)
        changed: dict[str, dict[RecordKey, Releases]] = {}
        collections = 0
        while True:
            answer = self._feed.page(cursor)
            for item in answer["collections"]:
                value = item["Value"]
                # Коллекция приходит целиком: она заменяет записи своего `Key` (решение 4).
                changed[item["Key"]] = collection_releases(
                    value["torrents"].values(), now, now - WINDOW
                )
                cursor = value["fileTime"]
                collections += 1
            if not answer["nextread"]:
                break
        # Пустая коллекция заменяет прежние записи своего `Key`, но сама не хранится.
        self._by_key = {k: records for k, records in (self._by_key | changed).items() if records}
        self._cursor = cursor
        lists, match_error = self._rebuild(now)
        log.info(
            "poll: %d collections, %d films and %d seasons in list",
            collections,
            len(lists[FILMS.field]),
            len(lists[SEASONS.field]),
        )
        with self._lock:
            self._lists = lists
            self._match_error = match_error
            self._failure = None
            self._last_ok = now
        if self._state_path is not None:
            # Вне `_lock`: запись на eMMC не задерживает `/news`; ошибка — неудачный опрос.
            save_state(self._state_path, cursor, self._by_key, self._matches)

    def _expire(self, now: datetime) -> None:
        """Записи коллекций, чья первая раздача вышла из окна, забываются вместе с карточкой."""
        for records in self._by_key.values():
            for key in [k for k, record in records.items() if record.first < now - WINDOW]:
                del records[key]
                if isinstance(self._matches.get(key), dict):
                    del self._matches[key]

    def _merged(self) -> dict[RecordKey, Releases]:
        """Склейка по названию через все `Key`; карточки исчезнувших записей забываются."""
        merged: dict[RecordKey, Releases] = {}
        for records in self._by_key.values():
            for key, record in records.items():
                if key in merged:
                    merged[key].add(record)
                else:
                    merged[key] = record.copy()
        self._matches = {key: match for key, match in self._matches.items() if key in merged}
        return {key: record for key, record in merged.items() if len(record.sids) >= MIN_TRACKERS}

    def _rebuild(
        self, now: datetime, search: bool = True
    ) -> tuple[dict[str, list[dict[str, Any]]], str | None]:
        """Списки и ошибка сопоставления; без `search` — только по известным карточкам, без запросов."""
        kinds = {kind.field: kind for kind in KINDS}
        by_id: dict[str, dict[Any, tuple[dict[str, Any], Releases]]] = {f: {} for f in kinds}
        match_error = None
        # Ответы `search/tv` и `tv/{id}` живут один `_rebuild`: пак стоит один поиск (решение 5).
        self._tv_searches, self._tv = {}, {}
        for key, record in self._merged().items():
            kind = kinds[key[0]]
            error = None
            try:
                card = self._match(key, kind, record, now, search)
            except (TmdbError, FeedError) as err:
                source = "TMDB" if isinstance(err, TmdbError) else "JacRed search"
                card, error = (
                    None,
                    f"{source} failed for {record.name!r} ({kind.label} {record.tag}): {err}",
                )
            if error:
                # Следующий опрос ищет запись снова: ошибка не запоминается (spec).
                log.error("%s", error)
                match_error = error
            if card is None:
                continue
            same = by_id[kind.field]
            if card["id"] in same:
                same[card["id"]][1].add(record)
            else:
                same[card["id"]] = (card, record)
        lists = {
            name: [
                kinds[name].entry(card, record.tag)
                for card, record in sorted(
                    pairs.values(), key=lambda pair: (pair[1].weight, pair[1].first), reverse=True
                )
            ]
            for name, pairs in by_id.items()
        }
        return lists, match_error

    def _match(
        self, key: RecordKey, kind: Kind, record: Releases, now: datetime, search: bool
    ) -> dict[str, Any] | None:
        known = self._matches.get(key)
        if isinstance(known, dict):
            return known
        if not search:
            return None
        if known is not None and now - known.at < NOT_FOUND_RETRY:
            return None
        found = self._season(record) if kind is SEASONS else self._film(record)
        if not isinstance(found, Miss):
            card, released = found
            old = self._old_release(key, record, released, now)
            if old is None:
                self._matches[key] = card
                return card
            found = Miss(f"old release {old:%Y-%m-%d}, TMDB id {card['id']}")
        log.warning("not listed %r (%s %s): %s", record.name, kind.label, record.tag, found.reason)
        self._matches[key] = NotFound(now)
        return None

    def _old_release(
        self, key: RecordKey, record: Releases, released: datetime | None, now: datetime
    ) -> datetime | None:
        """Дата старой раздачи той же записи в базе JacRed; раздача задолго до выхода — тёзки."""
        since = released - RELEASE_LEAD if released else None
        found = collection_releases(self._feed.search(record.name), now, since, now - WINDOW)
        return found[key].first if key in found else None

    def _named(
        self,
        record: Releases,
        fields: tuple[str, str],
        search: Callable[[str, int | None], list[dict[str, Any]]],
        near: Callable[[dict[str, Any]], bool],
    ) -> Iterator[dict[str, Any]]:
        """Кандидаты в два шага (spec: «Сопоставление с TMDB»); второй — только по требованию."""
        title, original_title = fields
        name, original = _norm(record.name), _norm(record.original)
        for card in search(record.name, record.tag):
            if _norm(card.get(title)) == name or (
                original and _norm(card.get(original_title)) == original
            ):
                yield card
        if not original:
            return
        for card in search(record.original, None):
            titles = (_norm(card.get(original_title)), _norm(card.get(title)))
            if original in titles and near(card):
                yield card

    def _film(self, record: Releases) -> tuple[dict[str, Any], datetime | None] | Miss:
        def near(card: dict[str, Any]) -> bool:
            year = _year(card)
            return year is not None and abs(year - record.tag) <= 1

        card = next(self._named(record, FILMS.fields, self._tmdb.search, near), None)
        return Miss("no match") if card is None else (card, _date(card.get("release_date")))

    def _season(self, record: Releases) -> tuple[dict[str, Any], datetime | None] | Miss:
        """Дата сезона в TMDB — не раньше чем за `SEASON_LEAD` до первой раздачи.

        Сезон без даты подходит, если идёт после всех сезонов с датой: TMDB заводит новый сезон
        раньше, чем заполняет дату (design.md torrent-seasons-undated-year).
        """
        limit = record.first - SEASON_LEAD
        old = None
        for card in self._named(record, SEASONS.fields, self._search_tv, lambda _: True):
            dates = self._air_dates(card, record.tag)
            aired = dates.get(record.tag)
            last = max((n for n, date in dates.items() if date), default=0)
            undated_last = record.tag in dates and 0 < last < record.tag
            if undated_last or (aired and aired >= limit):
                return card, aired
            old = old or aired
        if old is not None:
            return Miss(f"aired {old:%Y-%m-%d}, over {SEASON_LEAD.days} days before first release")
        return Miss("no match with air date")

    def _search_tv(self, query: str, _tag: int | None) -> list[dict[str, Any]]:
        if query not in self._tv_searches:
            self._tv_searches[query] = self._tmdb.search_tv(query)
        return self._tv_searches[query]

    def _air_dates(self, card: dict[str, Any], number: int) -> dict[int, datetime | None]:
        """Даты сезонов сериала; для 1-го сезона хватает карточки поиска, без `tv/{id}`."""
        if number == 1:
            return {1: _date(card.get("first_air_date"))}
        if card["id"] not in self._tv:
            self._tv[card["id"]] = self._tmdb.tv(card["id"])
        seasons = self._tv[card["id"]].get("seasons") or ()
        return {s.get("season_number", 0): _date(s.get("air_date")) for s in seasons}

    def answer(self) -> dict[str, Any]:
        """Ответ `/news`; `stale` считается сейчас, а не опросом (решение 6)."""
        now = self._clock()
        with self._lock:
            lists = {name: list(items) for name, items in self._lists.items()}
            if self._last_ok is None and any(lists.values()) and now - self._started <= STALE_POLL:
                # Списки из файла состояния: JacRed после перезагрузки поднимается позже сервиса,
                # отказы видны в логе (design.md torrent-news-boot, решение 2).
                return {"stale": None} | lists
            reasons = []
            if self._last_ok is None:
                reasons.append("first poll not finished")
            elif now - self._last_ok > STALE_POLL:
                reasons.append(f"last poll at {self._last_ok:%Y-%m-%d %H:%M} UTC, over 2 h ago")
            if self._failure:
                reasons.append(self._failure)
            if self._match_error:
                reasons.append(self._match_error)
            if self._last_ok is not None and self._cursor is not None:
                last = _from_filetime(self._cursor)
                if now - last > STALE_COLLECTIONS:
                    reasons.append(
                        f"no JacRed collections for over 48 h (last {last:%Y-%m-%d %H:%M} UTC)"
                    )
            return {"stale": "; ".join(reasons) or None} | lists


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

    def _get(self, path: str, params: dict[str, Any], kind: type) -> Any:
        try:
            data = _get_json(f"{self._base}{path}?{urlencode(params)}", JACRED_TIMEOUT_S)
        except (OSError, ValueError) as err:
            raise FeedError(str(err)) from None
        if not isinstance(data, kind):
            raise FeedError(f"answer is not a {kind.__name__}")
        return data

    def page(self, time: int) -> dict[str, Any]:
        return dict(self._get("/sync/fdb/torrents", {"time": time}, dict))

    def search(self, name: str) -> list[dict[str, Any]]:
        """Все раздачи с этим названием: без `exact` ответ обрезан (design.md
        torrent-news-namesakes, решение 2). Трекер назван иначе, чем в ленте."""
        found = self._get("/api/v1.0/torrents", {"search": name, "exact": "true"}, list)
        return [release | {"trackerName": release["tracker"]} for release in found]


class HttpTmdb:
    def __init__(self, key: str, base: str = "https://api.themoviedb.org/3") -> None:
        self._key = key
        self._base = base

    def _get(self, path: str, params: dict[str, Any]) -> Any:
        query = urlencode({"api_key": self._key, "language": "ru-RU"} | params)
        # В URL ключ: ни URL, ни исходное исключение в лог не уходят (решение 2).
        try:
            return _get_json(f"{self._base}{path}?{query}", TMDB_TIMEOUT_S)
        except (OSError, ValueError) as err:
            raise TmdbError(str(err)) from None

    def search(self, query: str, year: int | None) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"query": query}
        if year is not None:
            params["year"] = year
        return list(self._get("/search/movie", params)["results"])

    def search_tv(self, query: str) -> list[dict[str, Any]]:
        return list(self._get("/search/tv", {"query": query})["results"])

    def tv(self, series_id: int) -> dict[str, Any]:
        return dict(self._get(f"/tv/{series_id}", {}))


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
    news = News(HttpJacRed(), HttpTmdb(key), lambda: datetime.now(UTC), env.parent / "state.json")
    server = build_server(news, args.port)
    log.info("listening on %s:%s", server.server_address[0], server.server_address[1])
    (run or _run)(news, server)


if __name__ == "__main__":
    main()
