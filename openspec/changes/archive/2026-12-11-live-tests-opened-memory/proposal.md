## Why

Два живых теста падают на приставке одинаково на ветке `kp-main-hide-opened-series` (`@8e0d680`) и на
`main` (`@5590df1`), 2026-12-10. Это не регрессия плагина: оба теста зависят от памяти открытых
тайтлов пользователя. Наблюдения записаны в NOTES.md снапшота
`2026-12-10_kp-reactions-fix-kp-main-hide-opened-series`.

**`bash tests/live/now-watching.sh`**, шаг `new-first-check` с `OPENED = true`, падает с «нет в ряду
фильмов» (KP_7029820, TMDB-тайтл `movie/1401459`). Причина: предыдущий шаг (`OPENED = false`)
открывает карточку TMDB-тайтла через `tmdb.full`. Обёртка `tmdb.full` в `plugins/kp-reactions-fix.js`
делает две вещи:

- сразу снимает новизну (`markOpened`);
- после ответа пишет в `kp_opened_movies` tmdb id и `imdb_id` фильма (`rememberOpened`, строка 675).

KP-карточка с тем же `imdb_id` на следующей сборке скрыта (spec kp-main-opened-movies, «Скрытый
фильм»), и тест не находит её в ряду. В спеке now-watching-new-releases два требования об открытой
карточке расходятся:

- «Новые карточки первыми» и его сценарии «Открытая карточка», «Открыта карточка TMDB»: фильм «на
  месте по порядку коллекции»;
- «Новинки в штатных рядах», сценарий «Открытый фильм не в ряду»: фильма в ряду нет.

После kp-main-hide-opened-movies открытие пишет память открытых. Поэтому «на месте» остаётся только
для фильма, которого память не скрывает: id и `imdb_id` в ней нет, например запись не удалась.

Ещё одна проблема: шаг оставляет оба id в памяти пользователя. Фильм пропадает из рядов Главной, хотя
пользователь его не открывал.

**`bash tests/live/torrent-news.sh home`** падает с «"Новинки на торрентах": карточек 0». Снимок того же
прогона через `cdp.py`:

- `KP.main` собрал ряд `torrent_news` из 12 карточек;
- в DOM у этого ряда 0 `.card`, у остальных рядов по 7–8.

Из 76 фильмов ответа `/news` в `kp_opened_movies` 63, в истории 2. Оставшиеся 11 убирает
`plugins/torrent-quality-badge.js`: у них нет раздач под фильтр качества. Бейдж убирает их из
`line.data.results` отрисованного ряда (spec card-torrent-filter, «Результаты ряда кончились»: остаётся
«Ещё»). Тест же считает карточки как раз по отрисованному `line.data.results`. Поэтому он проверяет
не данные плагина, а пересечение с памятью открытых и с фильтром раздач. Оно сужается с каждым
открытым фильмом: 12-09 оставалась 1 карточка, 12-10 — 0.

## What Changes

- `tests/live/lib.js`: помощник `keepStorage(keys, fn)` — снять ключи `localStorage`, выполнить
  `fn`, вернуть ключи в `finally`. Тот же шаблон, что в `tests/live/opened-movies/rows.js`.
- `tests/live/now-watching/new-first-check.js`, `OPENED = false`:
  - дождаться ответа `tmdb.full`;
  - вернуть `kp_opened_movies` и `kp_opened_series` к значениям до открытия (`keepStorage`).

  Шаг проверяет новизну, а не скрытие, и не оставляет следов в памяти пользователя. Скрытие проверяет
  `tests/live/opened-movies.sh`. Шаг `OPENED = true` не меняется.
- `tests/live/torrent-news/home.js`:
  - число карточек, их источник и отсутствие в истории проверяются по данным плагина — `loadMain` при
    пустых `kp_opened_movies` и `kp_opened_series`;
  - память открытых и `kp_now_watching_seen` возвращаются через `keepStorage`;
  - порядок рядов, заголовок и «Ещё» по-прежнему проверяются на экране.
- `tests/live/opened-movies/rows.js`: ряд с экрана берётся, только если в нём есть карточки. Иначе
  используется существующая ветка `loadMain` — ряд плагина до фильтра раздач. Тот же класс ошибки:
  пустая на экране «Новинки на торрентах» роняет ROW 1.
- Delta к now-watching-new-releases: «на месте» — только для карточки, которую не скрывает память
  открытых. Поведение плагина не меняется.

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

- `now-watching-new-releases`: требование «Новые карточки первыми» уточняет, что «на месте» — для
  не скрытой карточки.

## Impact

- Правятся:
  - `tests/live/lib.js`;
  - `tests/live/now-watching/new-first-check.js`;
  - `tests/live/opened-movies/rows.js`;
  - `tests/live/torrent-news/home.js`.
- Delta: `openspec/changes/live-tests-opened-memory/specs/now-watching-new-releases/spec.md`.
- Плагины, юнит-тесты и доки не меняются. Шаги в `docs/` не описаны. Шаги `tests/live/*.sh` не
  меняются.
