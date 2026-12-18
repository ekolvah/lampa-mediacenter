"""HTTP-сервис трейлеров на приставке (spec trailer-search-service, design.md решения 2–5).

`GET /trailer?title=…&original_title=…&year=…&season=…&series=0|1` → русский трейлер с YouTube,
выбранный библиотекой `trailer-search`: 200 с роликом или `video_id: null` (и когда вместо сезона
`season` нашёлся только другой), 400 на неверный запрос и на профиль, отвергнутый библиотекой,
502 при неудачном поиске (с ERROR в логе). Успешные ответы кэшируются в памяти на 24 часа.

`POST /report` — жалоба плагина «Неверный трейлер»: issue в `ekolvah/trailer-search` с кейсом
golden set (пул кандидатов поиска, `correct: null`). Токен GitHub — `GITHUB_TOKEN` в `.env`;
без него `/report` отвечает 503.

Новый запрос с непустым пулом в фоне уходит в датасет Langfuse `lampa-requests`. Ключи —
`LANGFUSE_PUBLIC_KEY` и `LANGFUSE_SECRET_KEY` в `.env`; без них пополнения нет, в логе WARNING.

`POST /seen` — плагин досмотрел ролик вне Lampa: сервис отвечает 202 сразу, а в фоне дописывает
ролик в `expectedOutput.seen` элемента запроса — если у элемента нет разметки владельца (`correct`),
ролик есть в пуле и его название с кириллицей. Жалоба `/report` эту отметку снимает. Без ключей
Langfuse `/seen` отвечает 503.

Слушает только 127.0.0.1:9118 — клиент один, плагин Lampa на той же приставке.

Запуск в chroot: `/opt/trailer-search/venv/bin/python /opt/trailer-search/trailer_service.py`
(tools/start.d/trailer-search.sh). Библиотека импортируется только в `main()`, поэтому модуль
и его тесты грузятся без неё.
"""

import argparse
import http.client
import importlib.metadata
import json
import logging
import threading
import time
import urllib.error
import urllib.request
from base64 import b64encode
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import parse_qs, quote, urlsplit

HOST = "127.0.0.1"
PORT = 9118
CACHE_TTL_S = 24 * 60 * 60
ENV_PATH = Path("/opt/trailer-search/.env")
ISSUES_API = "https://api.github.com/repos/ekolvah/trailer-search/issues"
GITHUB_TIMEOUT_S = 5
MAX_BODY = 64 * 1024  # тело жалобы: пул TMDB-видео — единицы КБ
REPORT_LABEL = "wrong-trailer"
REPORT_LABELS = ("bug", REPORT_LABEL)
SHOWN = ("service", "tmdb", "tmdb-season")
CANDIDATE_FIELDS = ("video_id", "title", "channel", "description", "published_at")
FILM_FIELDS = ("ru_title", "original_title", "year", "season", "series")
DATASET_ITEMS_API = "https://cloud.langfuse.com/api/public/dataset-items"
DATASET = "lampa-requests"
DATASET_PAGE = 100
LANGFUSE_TIMEOUT_S = 15  # отправка в фоне, приставку не держит
LANGFUSE_KEYS = ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY")

log = logging.getLogger("trailer_service")


@dataclass(frozen=True)
class TrailerQuery:
    title: str
    original_title: str
    year: int | None
    season: int | None = None
    series: bool | None = None


@dataclass(frozen=True)
class TrailerAnswer:
    video_id: str | None
    title: str | None
    confidence: float
    reason: str


@dataclass(frozen=True)
class Found:
    """Ответ поиска и пул кандидатов, из которого он выбран (поля кандидата golden set)."""

    answer: TrailerAnswer
    candidates: tuple[dict[str, str], ...] = ()


class SearchFailed(Exception):
    """Поиск на YouTube не удался — это не «ролик не найден»."""


class BadRequest(ValueError):
    """Запрос без `title`, с нечисловым `year`, `season` не от 1, `series` не 0/1 или с профилем,
    который библиотека отвергла (`ValueError` конструктора `FilmProfile`)."""


class TrailerFinder(Protocol):
    def find(self, query: TrailerQuery) -> Found: ...


@dataclass(frozen=True)
class Issue:
    number: int
    url: str
    labels: tuple[str, ...]


class Rejected(Exception):
    """Жалоба не принята: пул для неё не годится (410, 409)."""

    def __init__(self, status: int, error: str) -> None:
        super().__init__(error)
        self.status = status
        self.error = error


class TrackerFailed(Exception):
    """GitHub не ответил, ответил ошибкой или не тем, что ждали."""


class IssueTracker(Protocol):
    def find_or_create(
        self, key: str, title: str, body: str, labels: tuple[str, ...]
    ) -> tuple[Issue, bool]:
        """Открытый issue с ключом `key` или новый; второе — заведён ли он сейчас."""
        ...


def _int_param(
    params: dict[str, list[str]], name: str, minimum: int, maximum: int | None = None
) -> int | None:
    raw = params.get(name, [""])[0].strip()
    if not raw:
        return None
    value = int(raw) if raw.isdecimal() else None
    if value is None or value < minimum or (maximum is not None and value > maximum):
        bounds = f">= {minimum}" if maximum is None else f"in {minimum}..{maximum}"
        raise BadRequest(f"{name} must be an integer {bounds}, got {raw!r}")
    return value


def parse_query(raw: str) -> TrailerQuery:
    params = parse_qs(raw)
    title = params.get("title", [""])[0].strip()
    if not title:
        raise BadRequest("title is required")
    original = params.get("original_title", [""])[0].strip()
    series = _int_param(params, "series", 0, maximum=1)
    return TrailerQuery(
        title,
        original,
        _int_param(params, "year", 0),
        _int_param(params, "season", 1),
        None if series is None else bool(series),
    )


@dataclass(frozen=True)
class Report:
    query: TrailerQuery
    video_id: str
    shown: str
    tmdb_videos: list[Any]
    source: str
    id: str


def parse_seen(raw: str) -> tuple[TrailerQuery, str]:
    """Тело `POST /seen`: параметры `/trailer` и досмотренный ролик (design.md, решение 2)."""
    query = parse_query(raw)
    video_id = parse_qs(raw).get("video_id", [""])[0].strip()
    if not video_id:
        raise BadRequest("video_id is required")
    return query, video_id


def parse_report(raw: str) -> Report:
    """Тело `POST /report`: параметры `/trailer` и показанный ролик (design.md, решение 2)."""
    query, video_id = parse_seen(raw)
    params = parse_qs(raw)

    def field(name: str) -> str:
        return params.get(name, [""])[0].strip()

    shown = field("shown")
    if shown not in SHOWN:
        raise BadRequest(f"shown must be one of {', '.join(SHOWN)}, got {shown!r}")
    try:
        tmdb_videos = json.loads(field("tmdb_videos") or "[]")
    except ValueError as err:
        raise BadRequest(f"tmdb_videos is not JSON: {err}") from err
    if not isinstance(tmdb_videos, list):
        raise BadRequest("tmdb_videos must be a JSON list")
    return Report(query, video_id, shown, tmdb_videos, field("source"), field("id"))


def report_key(query: TrailerQuery) -> str:
    def part(value: object) -> str:
        if value is None:
            return ""
        return str(int(value)) if isinstance(value, bool) else str(value)

    fields = (query.title, query.original_title, query.year, query.season, query.series)
    return "|".join(part(value) for value in fields)


def issue_title(report: Report) -> str:
    query = report.query
    title = f"Неверный трейлер: «{query.title}»"
    if query.year is not None:
        title += f" ({query.year})"
    if query.season is not None:
        title += f", сезон {query.season}"
    return title if report.shown == "service" else title + " (TMDB)"


def film_fields(query: TrailerQuery) -> dict[str, Any]:
    """`film` кейса golden set и элемента датасета: `season` и `series` — только заданные."""
    film: dict[str, Any] = {
        "ru_title": query.title,
        "original_title": query.original_title,
        "year": query.year,
    }
    if query.season is not None:
        film["season"] = query.season
    if query.series is not None:
        film["series"] = query.series
    return film


def film_key(film: dict[str, Any]) -> str:
    """Ключ запроса датасета: одинаков для `film_fields` и для `film` прочитанного элемента."""
    return json.dumps([film.get(name) for name in FILM_FIELDS], ensure_ascii=False)


def issue_body(report: Report, found: Found, versions: dict[str, str], now: datetime) -> str:
    """Сводка и кейс golden set (`tests/fixtures/trailer_golden.json`) с `correct: null`."""
    query = report.query
    answer = found.answer
    pick = f"https://youtu.be/{answer.video_id}" if answer.video_id else "ничего"
    choice = "Выбор сервиса" if report.shown == "service" else "Сервис выбрал бы"
    case = {
        "film": film_fields(query),
        "correct": None,
        "candidates": list(found.candidates),
        "note": (f"report: {now:%Y-%m-%d %H:%M} UTC, показан {report.video_id} ({report.shown})"),
        "tmdb_videos": report.tmdb_videos,
    }
    lines = [
        f"Показан: https://youtu.be/{report.video_id} ({report.shown})",
        f"{choice} {pick}, confidence {answer.confidence}, reason: {answer.reason}",
        f"Запрос: `{report_key(query)}` (title|original_title|year|season|series)",
        f"Карточка: {report.source}:{report.id}",
        "Версии: " + ", ".join(f"{name} {version}" for name, version in versions.items()),
        "",
        "```json",
        json.dumps(case, ensure_ascii=False, indent=2),
        "```",
    ]
    return "\n".join(lines)


def _json_request(
    url: str, headers: dict[str, str], payload: dict[str, Any] | None
) -> urllib.request.Request:
    """GET, с `payload` — POST с JSON в теле."""
    if payload is None:
        return urllib.request.Request(url, headers=headers)
    return urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={**headers, "Content-Type": "application/json"},
    )


def _call_json(
    urlopen: Callable[..., Any],
    req: urllib.request.Request,
    timeout: float,
    failed: type[Exception],
    body_in_error: bool = False,
) -> Any:
    """JSON ответа; любой отказ — `failed`, с `body_in_error` в тексте и начало тела ответа."""
    url = req.full_url
    try:
        with urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
    except (
        urllib.error.URLError,
        TimeoutError,
        ConnectionError,
        http.client.HTTPException,
    ) as err:
        detail = ""
        if body_in_error and isinstance(err, urllib.error.HTTPError):
            detail = ": " + err.read(500).decode("utf-8", errors="replace")
        raise failed(f"{req.get_method()} {url}: {err}{detail}") from err
    try:
        return json.loads(raw)
    except ValueError as err:
        raise failed(f"{req.get_method()} {url}: not JSON: {raw[:200]!r}") from err


class GithubIssues:
    """Issues `ekolvah/trailer-search` через REST: свой issue жалобы ищется по маркеру с ключом
    в теле среди открытых с меткой `wrong-trailer` (design.md, решение 3)."""

    def __init__(self, token: str, urlopen: Callable[..., Any] = urllib.request.urlopen) -> None:
        self._token = token
        self._urlopen = urlopen
        # «Поиск, затем создание» не атомарно, а сервер многопоточный: две одновременные
        # жалобы с одним ключом завели бы два issue.
        self._lock = threading.Lock()

    def find_or_create(
        self, key: str, title: str, body: str, labels: tuple[str, ...]
    ) -> tuple[Issue, bool]:
        with self._lock:
            return self._find_or_create(key, title, body, labels)

    def _find_or_create(
        self, key: str, title: str, body: str, labels: tuple[str, ...]
    ) -> tuple[Issue, bool]:
        # Ключ закодирован: «-->» из названия не закроет комментарий раньше времени.
        marker = f"<!-- trailer-report: {quote(key)} -->"
        # Только первые 100 открытых жалоб: больше их не копится, разбор идёт по мере прихода.
        listed = self._call(f"{ISSUES_API}?labels={REPORT_LABEL}&state=open&per_page=100")
        if not isinstance(listed, list):
            raise TrackerFailed(f"issue list is not a list: {str(listed)[:200]}")
        for item in listed:
            # Pull request — тоже issue в REST; маркер в его описании — не жалоба.
            if (
                isinstance(item, dict)
                and "pull_request" not in item
                and marker in (item.get("body") or "")
            ):
                return _issue(item), False
        payload = {"title": title, "body": f"{body}\n\n{marker}", "labels": list(labels)}
        return _issue(self._call(ISSUES_API, payload)), True

    def _call(self, url: str, payload: dict[str, Any] | None = None) -> Any:
        headers = {
            "Authorization": f"Bearer {self._token}",
            "Accept": "application/vnd.github+json",
        }
        req = _json_request(url, headers, payload)
        return _call_json(self._urlopen, req, GITHUB_TIMEOUT_S, TrackerFailed)


def _issue(item: Any) -> Issue:
    try:
        labels = tuple(str(label["name"]) for label in item["labels"])
        return Issue(int(item["number"]), str(item["html_url"]), labels)
    except (KeyError, TypeError, ValueError) as err:
        raise TrackerFailed(f"unexpected issue in GitHub answer: {str(item)[:200]}") from err


class DatasetFailed(Exception):
    """Langfuse не ответил, ответил ошибкой или не тем, что ждали."""


@dataclass(frozen=True)
class DatasetItem:
    """Элемент датасета: `candidates` — `input.candidates`, `expected` — `expectedOutput` или `{}`."""

    id: str
    candidates: tuple[dict[str, Any], ...]
    expected: dict[str, Any]


class RequestDataset(Protocol):
    def known(self) -> set[str]:
        """Ключи (`film_key`) всех запросов датасета."""
        ...

    def add(self, film: dict[str, Any], candidates: Sequence[dict[str, str]]) -> None: ...

    def item(self, key: str) -> DatasetItem | None:
        """Первый элемент с ключом `key`; None — такого нет."""
        ...

    def set_expected(self, item_id: str, expected: dict[str, Any]) -> None:
        """Upsert только `expectedOutput` элемента: `input` и `metadata` Langfuse сохраняет."""
        ...


class LangfuseDataset:
    """Датасет `lampa-requests` через REST Langfuse (design.md, решение 1)."""

    def __init__(
        self,
        public_key: str,
        secret_key: str,
        urlopen: Callable[..., Any] = urllib.request.urlopen,
    ) -> None:
        self._auth = "Basic " + b64encode(f"{public_key}:{secret_key}".encode()).decode()
        self._urlopen = urlopen

    def known(self) -> set[str]:
        return {key for key, _ in self._keyed()}

    def add(self, film: dict[str, Any], candidates: Sequence[dict[str, str]]) -> None:
        # Без `id`: с ним повторный POST перезаписал бы элемент вместе с разметкой.
        item = {"film": film, "candidates": list(candidates)}
        self._call(DATASET_ITEMS_API, {"datasetName": DATASET, "input": item})

    def item(self, key: str) -> DatasetItem | None:
        matches = [raw for found, raw in self._keyed() if found == key]
        if not matches:
            return None
        first = matches[0]
        if len(matches) > 1:
            log.warning(
                "dataset %s has %d items for %s, using %s", DATASET, len(matches), key, first["id"]
            )
        expected = first.get("expectedOutput")
        if expected is not None and not isinstance(expected, dict):
            # Запись поверх такой разметки стёрла бы её.
            raise DatasetFailed(f"item {first['id']} expectedOutput is not an object: {expected!r}")
        candidates = first["input"].get("candidates") or ()
        return DatasetItem(str(first["id"]), tuple(candidates), expected or {})

    def set_expected(self, item_id: str, expected: dict[str, Any]) -> None:
        # Upsert по `id`: непереданные `input` и `metadata` Langfuse оставляет как были.
        payload = {"datasetName": DATASET, "id": item_id, "expectedOutput": expected}
        self._call(DATASET_ITEMS_API, payload)

    def _keyed(self) -> Iterator[tuple[str, Any]]:
        """Пары (ключ запроса, элемент) для элементов с запросом фильма."""
        for raw in self._items():
            film = _item_film(raw)
            if film is not None:
                yield film_key(film), raw

    def _items(self) -> list[Any]:
        """Все элементы датасета, постранично, со сверкой с `meta.totalItems`."""
        items: list[Any] = []
        page = 1
        while True:
            answer = self._call(
                f"{DATASET_ITEMS_API}?datasetName={DATASET}&page={page}&limit={DATASET_PAGE}"
            )
            try:
                data, total = list(answer["data"]), int(answer["meta"]["totalItems"])
            except (KeyError, TypeError, ValueError) as err:
                raise DatasetFailed(f"unexpected item list: {str(answer)[:200]}") from err
            items.extend(data)
            if len(items) >= total:
                return items
            if not data:
                # По неполному списку запросы датасета сошли бы за новые, а элемент — за пропавший.
                raise DatasetFailed(f"read {len(items)} of {total} items")
            page += 1

    def _call(self, url: str, payload: dict[str, Any] | None = None) -> Any:
        req = _json_request(url, {"Authorization": self._auth}, payload)
        # Без тела отказ по схеме датасета неотличим от прочих 400.
        return _call_json(self._urlopen, req, LANGFUSE_TIMEOUT_S, DatasetFailed, body_in_error=True)


def _item_film(item: Any) -> dict[str, Any] | None:
    """`film` элемента датасета; None — элемент добавлен руками с ошибкой и ни с чем не совпадёт."""
    try:
        film = item["input"]["film"]
    except (KeyError, TypeError):
        film = None
    if isinstance(film, dict):
        return film
    name = item.get("id") if isinstance(item, dict) else item
    log.warning("dataset %s item %r has no film, skipped", DATASET, name)
    return None


class FeedingFinder:
    """Поиск, который в фоне добавляет новый запрос и его пул в датасет (design.md, решения 2–4).

    Поток один: «проверить, затем добавить» идёт по очереди, и одновременные поиски не дают дубля.
    """

    def __init__(
        self,
        finder: TrailerFinder,
        dataset: RequestDataset,
        has_cyrillic: Callable[[str], bool],
    ) -> None:
        self._finder = finder
        self._dataset = dataset
        self._has_cyrillic = has_cyrillic
        self._known: set[str] | None = None
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dataset-feed")

    def find(self, query: TrailerQuery) -> Found:
        found = self._finder.find(query)
        if found.candidates:
            self._worker.submit(self._feed, query, found.candidates)
        else:
            log.info("empty pool, request not sent to dataset: key=%r", report_key(query))
        return found

    def mark_seen(self, query: TrailerQuery, video_id: str) -> None:
        """В фоне дописать досмотренный ролик в `seen` элемента запроса (design.md, решение 3)."""
        self._worker.submit(self._label, self._mark, query, video_id)

    def unmark_seen(self, query: TrailerQuery, video_id: str) -> None:
        """В фоне убрать ролик из `seen` элемента запроса (design.md, решение 4)."""
        self._worker.submit(self._label, self._unmark, query, video_id)

    def close(self) -> None:
        """Дождаться начатых отправок."""
        self._worker.shutdown()

    def _feed(self, query: TrailerQuery, candidates: tuple[dict[str, str], ...]) -> None:
        film = film_fields(query)
        key = film_key(film)
        try:
            if self._known is None:
                self._known = self._dataset.known()
            if key in self._known:
                return
            self._dataset.add(film, candidates)
            self._known.add(key)
        except Exception as err:
            # Граница потока: дальше исключение осталось бы в непрочитанном Future. Ключи
            # читаются заново: при таймауте POST элемент мог создаться.
            self._known = None
            log.exception("request not added to dataset: key=%r: %s", report_key(query), err)
            return
        log.info("request added to dataset: key=%r", report_key(query))

    @staticmethod
    def _label(
        change: Callable[[TrailerQuery, str], None], query: TrailerQuery, video_id: str
    ) -> None:
        try:
            change(query, video_id)
        except Exception as err:
            # Граница потока, как в `_feed`; задача не повторяется — пройдёт следующая отметка.
            log.exception(
                "seen label not changed: key=%r video_id=%r: %s", report_key(query), video_id, err
            )

    def _mark(self, query: TrailerQuery, video_id: str) -> None:
        key = report_key(query)
        found = self._dataset.item(film_key(film_fields(query)))
        if found is None:
            log.warning(
                "seen not marked, request not in dataset: key=%r video_id=%r", key, video_id
            )
            return
        reason = self._skip_reason(found, video_id)
        if reason is not None:
            log.info("seen not marked, %s: key=%r video_id=%r", reason, key, video_id)
            return
        self._dataset.set_expected(found.id, found.expected | {"seen": [*_seen(found), video_id]})
        log.info("seen marked: key=%r video_id=%r", key, video_id)

    def _skip_reason(self, found: DatasetItem, video_id: str) -> str | None:
        if "correct" in found.expected:
            return "owner label"
        titles = [c.get("title") for c in found.candidates if c.get("video_id") == video_id]
        if not titles:
            return "not in pool"
        if not self._has_cyrillic(str(titles[0] or "")):
            return "no cyrillic"
        if video_id in _seen(found):
            return "already seen"
        return None

    def _unmark(self, query: TrailerQuery, video_id: str) -> None:
        found = self._dataset.item(film_key(film_fields(query)))
        seen = _seen(found) if found is not None else []
        if found is None or video_id not in seen:
            return
        rest = [seen_id for seen_id in seen if seen_id != video_id]
        self._dataset.set_expected(found.id, found.expected | {"seen": rest})
        log.info("seen unmarked by report: key=%r video_id=%r", report_key(query), video_id)


def _seen(found: DatasetItem) -> list[Any]:
    return list(found.expected.get("seen") or [])


class CachedFinder:
    """Кэш успешных ответов (и с роликом, и с `video_id: null`); `SearchFailed` не кэшируется."""

    def __init__(self, finder: TrailerFinder, clock: Callable[[], float], ttl_s: float) -> None:
        self._finder = finder
        self._clock = clock
        self._ttl_s = ttl_s
        self._lock = threading.Lock()
        self._entries: dict[TrailerQuery, tuple[float, Found]] = {}

    def cached(self, query: TrailerQuery) -> Found | None:
        """Ответ из кэша без поиска; None — нет или устарел."""
        with self._lock:
            hit = self._entries.get(query)
        if hit and self._clock() - hit[0] < self._ttl_s:
            return hit[1]
        return None

    def find(self, query: TrailerQuery) -> Found:
        found = self.cached(query)
        if found is not None:
            return found
        found = self._finder.find(query)
        with self._lock:
            self._entries[query] = (self._clock(), found)
        return found


class Reporter:
    """`POST /report`: пул кандидатов из кэша (или поиск — для ролика TMDB) → issue в трекере."""

    def __init__(
        self,
        tracker: IssueTracker,
        versions: dict[str, str],
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
        marks: FeedingFinder | None = None,
    ) -> None:
        self._tracker = tracker
        self._versions = versions
        self._now = now
        self._marks = marks

    def report(self, cached: CachedFinder, raw: str) -> tuple[int, dict[str, Any]]:
        try:
            report = parse_report(raw)
            if self._marks is not None:
                # Жалоба на ролик — отказ от его отметки, каким бы ни был её исход (решение 4).
                self._marks.unmark_seen(report.query, report.video_id)
            found = self._found(cached, report)
        except BadRequest as err:
            return 400, {"error": "bad request", "detail": str(err)}
        except Rejected as err:
            return err.status, {"error": err.error}
        key = report_key(report.query)
        body = issue_body(report, found, self._versions, self._now())
        try:
            issue, created = self._tracker.find_or_create(
                key, issue_title(report), body, REPORT_LABELS
            )
        except TrackerFailed as err:
            log.exception("trailer report not filed: key=%r: %s", key, err)
            return 502, {"error": "tracker failed", "detail": str(err)}
        answer: dict[str, Any] = {"number": issue.number, "url": issue.url}
        if created and REPORT_LABEL not in issue.labels:
            log.warning(
                "issue #%d filed without label %s (labels %s): key=%r",
                issue.number,
                REPORT_LABEL,
                issue.labels,
                key,
            )
            answer["labels_dropped"] = True
        return (201 if created else 200), answer

    @staticmethod
    def _found(cached: CachedFinder, report: Report) -> Found:
        query = report.query
        if report.shown == "service":
            found = cached.cached(query)
            if found is None:
                raise Rejected(410, "pool expired")
            if found.answer.video_id != report.video_id:
                raise Rejected(409, "pick changed")
            return found
        # Ролик TMDB: что выбрал бы сервис, ищется сейчас (design.md, решение 1a).
        try:
            return cached.find(query)
        except SearchFailed as err:
            log.warning(
                "report on tmdb trailer for %r: search failed, filing empty pool: %s",
                query.title,
                err,
            )
            return Found(TrailerAnswer(None, None, 0.0, f"search failed: {err}"))


def handle_seen(marks: FeedingFinder | None, raw: str) -> tuple[int, dict[str, Any]]:
    """`POST /seen`: 202 сразу, отметка — в фоне (design.md, решение 2)."""
    if marks is None:
        return 503, {"error": "no dataset"}
    try:
        query, video_id = parse_seen(raw)
    except BadRequest as err:
        return 400, {"error": "bad request", "detail": str(err)}
    marks.mark_seen(query, video_id)
    return 202, {}


def build_server(
    finder: TrailerFinder,
    clock: Callable[[], float],
    port: int = PORT,
    reporter: Reporter | None = None,
    marks: FeedingFinder | None = None,
) -> ThreadingHTTPServer:
    cached = CachedFinder(finder, clock, CACHE_TTL_S)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            url = urlsplit(self.path)
            if url.path != "/trailer":
                self._send(404, {"error": "not found", "detail": url.path})
                return
            try:
                query = parse_query(url.query)
                found = cached.find(query)
            except BadRequest as err:
                self._send(400, {"error": "bad request", "detail": str(err)})
                return
            except SearchFailed as err:
                log.exception(
                    "search failed: title=%r original_title=%r year=%s season=%s series=%s: %s",
                    query.title,
                    query.original_title,
                    query.year,
                    query.season,
                    query.series,
                    err,
                )
                self._send(502, {"error": "search failed", "detail": str(err)})
                return
            self._send(200, asdict(found.answer))

        def do_POST(self) -> None:
            url = urlsplit(self.path)
            header = self.headers.get("Content-Length") or "0"
            if not (header.isascii() and header.isdigit()) or int(header) > MAX_BODY:
                self._send(400, {"error": "bad request", "detail": f"Content-Length {header!r}"})
                return
            raw = self.rfile.read(int(header)).decode("utf-8", errors="replace")
            if url.path == "/seen":
                self._send(*handle_seen(marks, raw))
            elif url.path != "/report":
                self._send(404, {"error": "not found", "detail": url.path})
            elif reporter is None:
                self._send(503, {"error": "no token"})
            else:
                self._send(*reporter.report(cached, raw))

        def _send(self, status: int, body: dict[str, Any]) -> None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            # Без него WebView не отдаёт ответ странице Lampa (http://lampa.mx): status 0.
            # «*» — сервис только на loopback и отдаёт публичные данные YouTube.
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 — сигнатура базового класса
            log.info("%s %s", self.address_string(), format % args)

    return ThreadingHTTPServer((HOST, port), Handler)


class _RecordingRetriever:
    """Ретривер библиотеки, который запоминает пул кандидатов одного поиска."""

    def __init__(self, inner: Any) -> None:
        self._inner = inner
        self.candidates: tuple[dict[str, str], ...] = ()

    def search_candidates(self, profile: Any) -> Any:
        pool = self._inner.search_candidates(profile)
        self.candidates += tuple(
            {name: getattr(c, name, "") for name in CANDIDATE_FIELDS} for c in pool
        )
        return pool


class LibraryFinder:
    """Адаптер `trailer-search`: `find_trailer(FilmProfile, retriever) -> TrailerPick`, `error_cls`
    → `SearchFailed`, `ValueError` конструктора профиля (противоречивый запрос) → `BadRequest`.
    Пул кандидатов поиска записывается в `Found.candidates`.

    Ролик другого сезона вместо запрошенного — не ответ: `video_id: null` с причиной библиотеки.
    """

    def __init__(
        self,
        retriever: Any,
        find: Callable[[Any, Any], Any],
        profile_cls: Callable[..., Any],
        error_cls: type[Exception],
    ) -> None:
        self._retriever = retriever
        self._find = find
        self._profile_cls = profile_cls
        self._error_cls = error_cls

    def find(self, query: TrailerQuery) -> Found:
        try:
            profile = self._profile_cls(
                query.title,
                query.original_title,
                query.year,
                season=query.season,
                series=query.series,
            )
        except ValueError as err:
            raise BadRequest(str(err)) from err
        recorder = _RecordingRetriever(self._retriever)
        try:
            pick = self._find(profile, recorder)
        except self._error_cls as err:
            raise SearchFailed(str(err)) from err
        # Замену сезона v0.2.0 отдаёт только текстом reason; структурно — ekolvah/trailer-search#9.
        if query.season is not None and pick.reason.endswith(f"; season {query.season} fallback"):
            log.warning(
                "no season %d trailer for %r, not answering with %r: %s",
                query.season,
                query.title,
                pick.title,
                pick.reason,
            )
            return Found(TrailerAnswer(None, None, 0.0, pick.reason), recorder.candidates)
        answer = TrailerAnswer(pick.video_id, pick.title, pick.confidence, pick.reason)
        return Found(answer, recorder.candidates)


def _library() -> TrailerFinder:
    from trailer_search import FilmProfile, TrailerRetrievalError, find_trailer
    from trailer_search.ytdlp import YtDlpRetriever

    # deadline_s=8 < таймаута плагина 10 с: при зависшем YouTube сервис успевает ответить 502
    # (design.md, решение 7).
    retriever = YtDlpRetriever(socket_timeout=4, deadline_s=8)
    return LibraryFinder(retriever, find_trailer, FilmProfile, TrailerRetrievalError)


def read_env(env_path: Path, name: str) -> str | None:
    # Копия torrent_news.read_key: сервисы деплоятся по одному файлу в разные каталоги chroot;
    # одинаковость парсеров держит test_read_env_matches_torrent_news_parser.
    if not env_path.is_file():
        return None
    for line in env_path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip() == name:
            return value.strip() or None
    return None


def with_dataset_feed(
    finder: TrailerFinder,
    env_path: Path,
    has_cyrillic: Callable[[str], bool],
    urlopen: Callable[..., Any] = urllib.request.urlopen,
) -> tuple[TrailerFinder, FeedingFinder | None]:
    """Поиск с пополнением датасета и разметка просмотром; без ключей Langfuse — сам `finder`,
    разметки нет (None) и WARNING."""
    keys = {name: read_env(env_path, name) or "" for name in LANGFUSE_KEYS}
    missing = ", ".join(name for name, value in keys.items() if not value)
    if missing:
        log.warning("no %s in %s: requests are not added to dataset %s", missing, env_path, DATASET)
        return finder, None
    public_key, secret_key = keys.values()
    feeding = FeedingFinder(finder, LangfuseDataset(public_key, secret_key, urlopen), has_cyrillic)
    return feeding, feeding


def _has_cyrillic(text: str) -> bool:
    from trailer_search.text import has_cyrillic

    return bool(has_cyrillic(text))


def _versions() -> dict[str, str]:
    versions = {}
    for name in ("trailer-search", "yt-dlp"):
        try:
            versions[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            log.warning("package %s not installed, issue bodies say so", name)
            versions[name] = "not installed"
    return versions


def _serve(server: ThreadingHTTPServer) -> None:
    try:
        server.serve_forever()
    finally:
        server.server_close()


def main(
    argv: Sequence[str] | None = None,
    finder: TrailerFinder | None = None,
    run: Callable[[ThreadingHTTPServer], None] | None = None,
) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--env", type=Path, default=ENV_PATH)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    token = read_env(args.env, "GITHUB_TOKEN")
    if token is None:
        log.warning("no GITHUB_TOKEN in %s: POST /report answers 503", args.env)
    searcher, marks = with_dataset_feed(finder or _library(), args.env, _has_cyrillic)
    server = build_server(
        searcher,
        time.monotonic,
        args.port,
        Reporter(GithubIssues(token), _versions(), marks=marks) if token else None,
        marks,
    )
    log.info("listening on %s:%s", server.server_address[0], server.server_address[1])
    (run or _serve)(server)


if __name__ == "__main__":
    main()
