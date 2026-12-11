## 0. Delivery start

- [x] 0.1 `agent-process start_change live-tests-opened-memory --planner Claude --implementer Claude`
  (tracking issue 180), дальше работа в `.claude/worktrees/live-tests-opened-memory`.

## 1. RED

- [x] 1.1 no RED: правятся только живые тесты и формулировка спеки, pytest-теста нет. Воспроизведение
  описано в proposal.md, раздел Why. На приставке оба скрипта падают на текущем `main`:
  - `now-watching.sh`: «нет в ряду фильмов» на `new-first-check`, `OPENED = true`;
  - `torrent-news.sh home`: «карточек 0».

## 2. now-watching

- [x] 2.1 `tests/live/lib.js`: `keepStorage(keys, fn)` по design.md, решение 1.
- [x] 2.2 `tests/live/now-watching/new-first-check.js` по design.md, решение 2:
  - открытие тайтла внутри `keepStorage(['kp_opened_movies', 'kp_opened_series'], …)`;
  - ожидание тайтла `t` — до 5 с, ответа `tmdb.full` — до 12 с;
  - нет ответа → `Live.check` с причиной (возможная поздняя запись в память);
  - обновить комментарий шага.

  Проверка. Спросить пользователя, ничего ли не воспроизводится на приставке. Затем:
  - `bash tests/live/now-watching.sh` → OK;
  - `kp_opened_movies` до и после прогона совпадает (`cdp.py`).

  Коммит группы.

## 3. torrent-news home

- [x] 3.1 `tests/live/torrent-news/home.js` по design.md, решение 3:
  - экранная часть без изменений;
  - карточки обоих рядов — по `loadMain` с пустыми памятями открытых;
  - `keepStorage` по обеим памятям и `kp_now_watching_seen`;
  - обновить комментарий шага.

- [x] 3.2 `tests/live/opened-movies/rows.js:47` по design.md, решение 5: фильтр строки дополняется
  условием `&& l.data.results.length`.

  Проверка (3.1 и 3.2):
  - `bash tests/live/torrent-news.sh home` → OK;
  - `bash tests/live/opened-movies.sh` и `bash tests/live/opened-series.sh` → OK: они ловят то, что шаг
    больше не доказывает (design.md, решение 3);
  - `kp_opened_movies`, `kp_opened_series` и `kp_now_watching_seen` до и после совпадают;
  - по CLAUDE.md — рестарт процесса Lampa и screencap Главной.

  Коммит группы.

## 4. Verify

- [x] 4.1 `/simplify`, коммит правок.
- [x] 4.2 `openspec validate --strict --all`.
- [x] 4.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [x] 5.1 `agent-process archive_change live-tests-opened-memory`, затем
  `gh pr create --title "test: live-tests-opened-memory" --body-file <отчёт>`. В отчёте — ссылка на
  tracking issue простой ссылкой.
- [ ] 5.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.

## Scenario → test map

| Спек | Сценарий | Тест |
|---|---|---|
| now-watching-new-releases | Новая карточка первой | «new card first» (без изменений), `tests/live/now-watching.sh`, шаг `new-first-check` (`OPENED = false`) |
| now-watching-new-releases | Две новые карточки | «newest appearance first» (без изменений) |
| now-watching-new-releases | Новые в одну сборку | «same build keeps collection order» (без изменений) |
| now-watching-new-releases | Пять дней прошли | «new card back after five days» (без изменений) |
| now-watching-new-releases | Открытая карточка | «opened card back in place» (без изменений) |
| now-watching-new-releases | Открыта карточка TMDB | «opened tmdb card back in place» (без изменений), `tests/live/now-watching.sh`, шаг `new-first-check` (`OPENED = true`) |
| now-watching-new-releases | Другой тип с тем же id | «opened tmdb card back in place» (без изменений) |
| now-watching-new-releases | Тайтл TMDB не найден | «no tmdb title warns, kp open still works» (без изменений) |
| now-watching-new-releases | Полный список без подъёма | «full list keeps collection order» (без изменений) |
| kp-main-torrent-news-row | Ряд на приставке (не в delta: проверяется правленым шагом) | `tests/live/torrent-news.sh home` |
| kp-main-opened-movies | Открытый фильм уходит из рядов (не в delta: проверяется правленым шагом) | `tests/live/opened-movies.sh`, шаг `rows` |
