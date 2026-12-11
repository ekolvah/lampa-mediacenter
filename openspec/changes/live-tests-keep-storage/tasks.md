## 0. Delivery start

- [x] 0.1 `agent-process start_change live-tests-keep-storage --planner Claude --implementer Claude`
  (tracking issue 182), дальше работа в `.claude/worktrees/live-tests-keep-storage`.

## 1. RED

- [ ] 1.1 no RED: правится только живой тест, pytest-теста на него нет. Воспроизведение —
  наблюдательный прогон из proposal.md (Why), проверка — задача 2.1.

## 2. Шаг rows

- [ ] 2.1 `tests/live/opened-movies/rows.js` по design.md, решение 1. Проверка:
  - `node --check` склейки `tests/live/lib.js` + `rows.js`;
  - на приставке, после вопроса пользователю «ничего не воспроизводится?»:
    - снимки `kp_opened_movies`, `kp_opened_series`, `kp_now_watching_seen` через `cdp.py`;
    - `bash tests/live/opened-movies.sh` и `bash tests/live/opened-series.sh` → OK;
    - снимки сразу и через 30 с после прогона совпадают со снимками до;
    - по CLAUDE.md — рестарт процесса Lampa и `screencap` Главной.

  Коммит группы.

## 3. Verify

- [ ] 3.1 `/simplify`, коммит правок.
- [ ] 3.2 `openspec validate --strict --all`.
- [ ] 3.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 4. Deliver

- [ ] 4.1 `agent-process archive_change live-tests-keep-storage`, затем
  `gh pr create --title "test: live-tests-keep-storage" --body-file <отчёт>`. В отчёте — tracking
  issue простой ссылкой.
- [ ] 4.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.

## Scenario → test map

| Спек | Сценарий | Тест |
|---|---|---|
| kp-main-opened-series | Открытый сериал уходит из рядов (без delta: правится шаг, который его проверяет) | `tests/live/opened-series.sh`, шаг `rows` |
| kp-main-opened-movies | Открытый фильм уходит из рядов (без delta: правится шаг, который его проверяет) | `tests/live/opened-movies.sh`, шаг `rows` |
