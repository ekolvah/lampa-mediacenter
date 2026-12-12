## 0. Delivery start

- [x] 0.1 `agent-process start_change trailer-report-button --planner Claude --implementer Claude`
  (tracking issue 189), дальше работа в `.claude/worktrees/trailer-report-button`.

## 1. RED

- [x] 1.1 `tests/test_trailer_service.py`: двойник `IssueTracker` в памяти (заведённые issue, открытые,
  режим отказа), двойник ретривера с пулом, `post()` рядом с `get()` (тот же разбор `HTTPError`).
  Тесты сервиса по таблице «Scenario → test map».
- [x] 1.2 `tests/js/kp-reactions-fix.test.js`: двойник `Lampa.Reguest().silent` принимает `post_data`
  и пишет его в `calls`. Тесты пункта по таблице.
- [x] 1.3 `agent-process check_red tests/test_trailer_service.py tests/test_plugin_js.py::test_plugin_js`,
  коммит RED.

## 2. Сервис: пул и жалоба

- [x] 2.1 `RecordingRetriever` (кандидаты целиком), `Found(answer, candidates)` в
  `LibraryFinder`/`CachedFinder`; `/trailer` отдаёт только `answer` (design.md, решение 1).
  `LibraryFinder` получает ретривер вместо замыкания `find` — существующие `test_library_adapter_*`
  переводятся на новую сигнатуру в той же задаче. Проверка: `pytest tests/test_trailer_service.py -k
  "cache or library or found"`.
- [x] 2.2 `IssueTracker.find_or_create`, `Issue`, `TrackerFailed`, `GithubIssues` с маркером
  (design.md, решение 3); `issue_body()`, заголовок, версии при старте (решение 6). Проверка:
  `pytest tests/test_trailer_service.py -k "report or body or github"`.
- [x] 2.3 `do_POST /report` через `Handler._send`: `parse_query` тела + `video_id`/`shown`/`tmdb_videos`/
  `source`/`id`; для `shown=tmdb|tmdb-season` — поиск через `CachedFinder` (design.md, решение 1a);
  400/201/200/409/410/502/503, `labels_dropped` (design.md, решения 1–2); `read_token(.env)` и WARNING без токена (решение 5). Проверка: `pytest
  tests/test_trailer_service.py`; коммит группы.

## 3. Плагин: пункт «Неверный трейлер»

- [x] 3.1 `serviceParams()`; `ruTrailer` строит URL через `$.param(serviceParams(…))`; `trailers()`
  ведёт `lastReport` для любого первого ролика (`shown`, `tmdb_videos`); пункт на `options` по `e.link.card`; `reportTrailer()` с `Noty`, `console.warn`
  и общим `xhrReason()` (design.md, решения 2 и 7). Проверка: `node --test tests/js/kp-reactions-fix.test.js`;
  коммит группы.
- [x] 3.2 `tests/live/kp-trailers/report-menu.js` и шаг в `tests/live/kp-trailers.sh`. На помощниках
  `lib.js`: `openCard(kpCard(5512124))` и `openCard(sourceCard('tmdb', …))` для TMDB-карточки с
  трейлером от сервиса (выбрать при реализации через `serviceFirst`); `askService` перевести на `$.param` вместе с
  3.1. Вызвать `options` и найти «Неверный трейлер». Пункт не выбирается: жалоба настоящая.
  Проверка: `bash -n tests/live/kp-trailers.sh`; коммит.

## 4. Доки

- [ ] 4.1 `docs/jacred-on-ugoos.md`, «Сервис трейлеров»: `POST /report`, `GITHUB_TOKEN=<токен>` в
  `/opt/trailer-search/.env` (fine-grained PAT, Issues read/write только на `ekolvah/trailer-search`,
  создаёт пользователь), `adb push` `.env`, метка `wrong-trailer`, 503 без токена.
  `docs/external-quotas.md`: GitHub REST — 2 запроса на жалобу, лимит 5000/ч для PAT. Проверка:
  `python scripts/ci_check.py --only links`; коммит.

## 5. Verify

- [ ] 5.1 `/simplify`, коммит его правок.
- [ ] 5.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 6. Deliver

- [ ] 6.1 `agent-process archive_change trailer-report-button`, `gh pr create --draft --title
  "feat: trailer-report-button" --body-file <report>` (живая проверка в теле — ожидает разрешения
  пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 6.2 После архива, без отметки в репозитории. Пользователь создаёт PAT и кладёт его в `.env`
  на приставке (инструкция — `docs/jacred-on-ugoos.md`). С разрешения пользователя:
  `gh label create wrong-trailer --repo ekolvah/trailer-search` (design.md, решение 4).
- [ ] 6.3 Только с разрешения пользователя и когда на приставке ничего не смотрят: снапшот
  `<дата>_trailer-report-<sha>`, `adb push` нового `trailer_service.py`, перезапуск сервиса, плагин на
  sha ветки, перезапуск Lampa. Затем `bash tests/live/kp-trailers.sh` и одна настоящая жалоба с пульта
  на заведомо неверный трейлер: issue с метками `bug` и `wrong-trailer`, полным телом и кейсом golden
  set; вторая жалоба отвечает тем же номером. По CLAUDE.md — рестарт процесса и `screencap`. Тестовый
  issue закрыть, если это не настоящая ошибка. Вывод — комментарием в PR. Только если всё зелёное:
  `gh pr ready <PR>`, затем `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Python — `tests/test_trailer_service.py`, JS — `tests/js/kp-reactions-fix.test.js`.

| Сценарий | Тест |
|---|---|
| trailer-search-service / Жалоба заводит issue | `test_report_creates_issue_with_pool`, `test_issue_body_has_golden_case`, `test_library_adapter_records_pool` (пул целиком, с `description`; `test_issue_body_has_golden_case` проверяет, что `description` попал в кейс) |
| trailer-search-service / Повторная жалоба | `test_report_duplicate_returns_open_issue`, `test_github_find_or_create_skips_pull_requests` |
| trailer-search-service / Жалоба на ролик TMDB | `test_report_tmdb_searches_and_files`, `test_issue_body_tmdb_names_both` |
| trailer-search-service / Поиск при жалобе на TMDB не удался | `test_report_tmdb_search_error_files_empty_pool` |
| trailer-search-service / Ответа нет в кэше | `test_report_cache_miss_410_no_search` |
| trailer-search-service / Жалоба на другой ролик | `test_report_pick_mismatch_409` |
| trailer-search-service / GitHub отбросил метку | `test_report_labels_dropped_warns`, `test_github_issues_reads_labels` |
| trailer-search-service / GitHub недоступен | `test_report_tracker_failure_502_logged`, `test_github_issues_maps_errors` (параметризация по набору исключений) |
| trailer-search-service / Нет токена | `test_report_without_token_503`, `test_main_without_token_warns` |
| trailer-search-service / Неверная жалоба | `test_report_bad_body_400` |
| trailer-search-service / Жалобу читает страница Lampa | `test_cors_any_origin` (параметризация дополнена `/report`) |
| kp-card-trailers / Жалоба с пульта | «trailer report: sends query and card, shows issue number» (параметризация 201, 200 и 201 с `labels_dropped` → «без метки» в `Noty`) |
| kp-card-trailers / Трейлер TMDB | «trailer report: tmdb trailer sends shown=tmdb and tmdb_videos» (параметризован списком, где порядок TMDB не совпадает с порядком на экране), «… tmdb season fallback sends shown=tmdb-season» |
| kp-card-trailers / Трейлеров нет | «trailer report: no menu item without trailers» |
| kp-card-trailers / Жалоба не доставлена | «trailer report: failure shows reason and warns» (параметризация 502 и таймаут) |
| kp-card-trailers / Пункт в меню на приставке | live: `tests/live/kp-trailers/report-menu.js`, KP и TMDB (задача 6.3) |
