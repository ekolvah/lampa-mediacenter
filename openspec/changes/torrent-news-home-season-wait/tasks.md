## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-news-home-season-wait --planner Claude --implementer Claude`
  (tracking issue 184), дальше работа в `.claude/worktrees/torrent-news-home-season-wait`.

## 1. RED

- [x] 1.1 `tests/js/live-lib.test.js`: `tests/live/lib.js` в `node:vm` по образцу `load()` из
  `tests/js/kp-reactions-fix.test.js`: двойники `localStorage`, `Lampa.Storage.set/get`,
  `Lampa.Api.sources.KP` (`lib.js` читает `window.localStorage`: в контексте нужен `window`), а также `setTimeout` и `Date` контекста, чтобы таймаут 10 с `Live.waitFor`
  проходил без реального ожидания. Тесты — из карты ниже. Glob `tests/js/*.test.js` в
  `tests/test_plugin_js.py` подхватывает файл сам.
  `agent-process check_red tests/test_plugin_js.py::test_plugin_js`. Коммит RED.

## 2. `keepStorage`

- [x] 2.1 `seasonChecksDone` переезжает из `rows.js` в `tests/live/lib.js` как есть, с текстами
  причин. `keepStorage` ждёт его до снимка и в `finally` до возврата (design.md, решение 1). Из
  `tests/live/opened-movies/rows.js` удаляются свой помощник и его вызовы, в заголовках `rows.js` и
  `torrent-news/home.js` — комментарий. Комментарий `KP.__season_checks` в
  `plugins/kp-reactions-fix.js` указывает на `keepStorage` (`tests/live/lib.js`). Проверки:
  - `python -m pytest tests/test_plugin_js.py`;
  - `grep -n seasonChecksDone tests/live/opened-movies/rows.js` ничего не находит.

  Коммит группы.

## 3. Живая проверка

- [ ] 3.1 Прогон на приставке (`adb connect 192.168.10.5:5555`):
  - снапшот по `docs/snapshots-convention.md`, плагин — по sha `main` (design.md, решение 2;
    `cdp.py`, ключ `plugins`);
  - снимки `kp_opened_movies`, `kp_opened_series`, `kp_now_watching_seen` до прогона;
  - `bash tests/live/torrent-news.sh home` → OK; снимки сразу и через 30 с совпадают со снимками до;
  - `bash tests/live/opened-series.sh` (`rows.js`), затем `bash tests/live/now-watching.sh`
    (`new-first-check.js`, бюджет после рестарта) → OK. Последний рестарт `now-watching.sh` — тот,
    что требует CLAUDE.md; после него `screencap` Главной.

  Коммит `tasks.md` с тиком.

## 4. Verify

- [ ] 4.1 `/simplify`, коммит правок.
- [ ] 4.2 `openspec validate --strict --all`.
- [ ] 4.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change torrent-news-home-season-wait`, затем
  `gh pr create --title "fix: torrent-news-home-season-wait" --body-file <отчёт>`. В отчёте —
  tracking issue простой ссылкой, карта, принципы §I, §IV, §V.
- [ ] 5.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.

## Scenario → test map

Delta-спеков нет (`skip_specs: true`). Тесты закрывают решение 1 design.md.

| Что | Тест |
|---|---|
| Снимок и возврат после проверок сезона (issue 184; сборка на экране) | `tests/js/live-lib.test.js`: `keepStorage: snapshot and restore wait for season checks` |
| Плагин без счётчика | `tests/js/live-lib.test.js`: `keepStorage: no season counter fails before step` |
| Проверки не закончились до снимка: шаг не запускается | `tests/js/live-lib.test.js`: `keepStorage: pending checks before snapshot skip step` |
| Шаг прошёл, проверки не закончились после него: падение с числом, ключи возвращены | `tests/js/live-lib.test.js`: `keepStorage: pending checks after step fail and restore` |
| Падение шага не перекрывается | `tests/js/live-lib.test.js`: `keepStorage: step error wins over pending checks` |
| Шаг не оставляет записей (kp-main-torrent-news-row, «Ряд на приставке», без delta) | `tests/live/torrent-news.sh`, шаг `home`, задача 3.1 |
