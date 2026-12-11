## Why

Живой шаг `bash tests/live/torrent-news.sh home` (`tests/live/torrent-news/home.js`) оставляет в
`kp_opened_series` пользователя запись, которую тот не делал, и сериал пропадает с Главной
(issue 184). Это причина 3 из change `live-tests-keep-storage`: проверка сезона пишет память после
возврата ключей. PR 183 закрыл её только в `tests/live/opened-movies/rows.js`.

**Воспроизведение** (issue 184, 2026-12-11, приставка, плагин на sha `main` без счётчика): снимки
`kp_opened_movies`, `kp_opened_series`, `kp_now_watching_seen` через `tools/cdp.py`. Сразу после
`torrent-news.sh home` (OK) все три равны чистому состоянию. Через 30 с без действий в
`kp_opened_series` **+1 запись** `{ids:[KP_…, tmdb], s:1, n:1}`, два других ключа равны.

**Причина.**
- Шаг внутри `keepStorage` очищает обе памяти открытых и зовёт `loadMain`.
- Сборка с пустой памятью скрывает сериалы KP-истории и ставит их в очередь проверки сезона
  (`seasonCheck`, `plugins/kp-reactions-fix.js`).
- `keepStorage` возвращает ключи сразу после `loadMain`. Ответ TMDB приходит позже, и `recordSeason`
  дописывает запись (spec `kp-main-opened-series`, «Сезон скрытого сериала»).
- `home.js` не ждёт `KP.__season_checks`, а `keepStorage` (`tests/live/lib.js`) о нём не знает.

**Открытый вопрос issue закрыт наблюдением** 2026-12-11, плагин на sha `8e0d680`. Из
`kp_opened_series` убраны 7 записей, среди них `{ids:["KP_12928878",330797]}` (330797 — `330797:tv` в
`KP.__history_recs`). Главная собрана на экране без шага: перезагрузкой страницы и `restart_lampa`.
Через 15, 41 и ~90 с новых записей нет. Память возвращена из бэкапа побайтно. Утечка — ошибка шага,
не штатная запись сезона. Пять записей «после рестарта» из issue не воспроизвелись.

## What Changes

- `keepStorage` (`tests/live/lib.js`) ждёт нуля `KP.__season_checks` до снимка и до возврата
  ключей. Правила падения — design.md, решение 1.
- Ожидание переезжает в `tests/live/lib.js` из `tests/live/opened-movies/rows.js`. `rows.js`
  остаётся без своей копии. `home.js` получает ожидание через `keepStorage`, без своего кода.
- Поведение плагина не меняется; в нём правится только комментарий счётчика.

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

Нет: правится только живая проверка, поведение плагина то же (`skip_specs: true`).

## Impact

- `tests/live/lib.js`: ожидание счётчика внутри `keepStorage`.
- `tests/live/opened-movies/rows.js`: своя копия ожидания удалена, комментарий шага.
- `tests/live/torrent-news/home.js`: комментарий шага.
- `plugins/kp-reactions-fix.js`: комментарий счётчика указывает на `keepStorage` вместо `rows.js`.
- `tests/js/live-lib.test.js`: новый.
- `docs/` не меняются.
- Приставка: живой проверке нужен плагин по sha `main` (design.md, решение 2).
