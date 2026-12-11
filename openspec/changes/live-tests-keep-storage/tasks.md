## 0. Delivery start

- [x] 0.1 `agent-process start_change live-tests-keep-storage --planner Claude --implementer Claude`
  (tracking issue 182), дальше работа в `.claude/worktrees/live-tests-keep-storage`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: четыре теста `season checks: …` по delta
  `kp-main-opened-series` (карта ниже);
  `agent-process check_red tests/test_plugin_js.py::test_plugin_js`. Коммит RED.

## 2. Плагин

- [ ] 2.1 Счётчик `KP.__season_checks` в `seasonCheck` (`plugins/kp-reactions-fix.js`), design.md,
  решение 2. Проверка: `python -m pytest tests/test_plugin_js.py`. Коммит группы.

## 3. Живой тест

- [ ] 3.1 `tests/live/opened-movies/rows.js` внутри `keepStorage(KEYS, …)` и ожидание нуля счётчика
  (design.md, решения 1 и 3); пауза в `restart_lampa`, копии в `now-watching.sh` и
  `kp-history-recs.sh` убраны (решение 4). Проверка: `node --check` склейки `tests/live/lib.js` +
  `rows.js`, `bash -n tests/live/*.sh`.
- [ ] 3.2 Прогон на приставке (`adb connect 192.168.10.5:5555`):
  - снапшот по `docs/snapshots-convention.md`, плагин — по sha ветки (`cdp.py`, ключ `plugins`);
  - снимки `kp_opened_movies`, `kp_opened_series`, `kp_now_watching_seen` до прогона;
  - `bash tests/live/opened-movies.sh`, сразу `bash tests/live/opened-series.sh` → оба OK;
  - снимки сразу и через 30 с после прогона совпадают со снимками до;
  - прежний sha плагина; по CLAUDE.md — рестарт процесса Lampa и `screencap` Главной.

  Коммит группы.

## 4. Verify

- [ ] 4.1 `/simplify`, коммит правок.
- [ ] 4.2 `openspec validate --strict --all`.
- [ ] 4.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change live-tests-keep-storage`, затем
  `gh pr create --title "fix: live-tests-keep-storage" --body-file <отчёт>`. В отчёте — tracking
  issue простой ссылкой.
- [ ] 5.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.

## Scenario → test map

| Спек | Сценарий | Тест |
|---|---|---|
| kp-main-opened-series | Проверка ждёт ответа | `tests/js/kp-reactions-fix.test.js`: `season checks: counted until answered` |
| kp-main-opened-series | Проверки двух сборок | `tests/js/kp-reactions-fix.test.js`: `season checks: counted across builds` |
| kp-main-opened-series | Тайтл не найден | `tests/js/kp-reactions-fix.test.js`: `season checks: title not found counted out` |
| kp-main-opened-series | Проверка не удалась | `tests/js/kp-reactions-fix.test.js`: `season checks: failed answer counted out` |
| kp-main-opened-series | Открытый сериал уходит из рядов (без delta: правится шаг, который его проверяет) | `tests/live/opened-series.sh`, шаг `rows` |
| kp-main-opened-movies | Открытый фильм уходит из рядов (без delta: правится шаг, который его проверяет) | `tests/live/opened-movies.sh`, шаг `rows` |
