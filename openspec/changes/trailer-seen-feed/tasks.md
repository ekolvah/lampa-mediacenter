## 0. Delivery start

- [x] 0.1 `agent-process start_change trailer-seen-feed --planner Claude --implementer Claude`
  (tracking issue 200), дальше работа в `.claude/worktrees/trailer-seen-feed`.

## 1. RED

- [x] 1.1 `tools/trailer_service.py`: заглушки с `NotImplementedError` для `DatasetItem`,
  `parse_seen`, `FeedingFinder.mark_seen`/`unmark_seen`, `LangfuseDataset.item`/`set_expected`; новые
  параметры `has_cyrillic` (`FeedingFinder`, `with_dataset_feed`), `marks` (`build_server`,
  `Reporter`), `with_dataset_feed` возвращает пару. Иначе тесты падают на импорте, и RED не засчитывается.
- [x] 1.2 `tests/test_trailer_dataset.py`: `FakeDataset` хранит элементы с `id`, `candidates` и
  `expected` и пишет вызовы `set_expected`; HTTP и жалоба идут через настоящий `FeedingFinder` над
  `FakeDataset`; `FakeTracker` и `post()` — импортом из `tests/test_trailer_service.py`, не копией. Тесты сервиса по таблице «Scenario → test map». Названия и id
  роликов вымышленные: репозиторий публичный.
- [x] 1.3 `tests/js/kp-reactions-fix.test.js`: двойники `Lampa.Android.openYoutube` (пишет вызовы в
  `calls`), `document.addEventListener` и `document.visibilityState`, `FakeDate.now()` от
  изменяемых часов `calls.clock` — расширение имеющихся `FakeDate` и `document`; ветка `/seen` в
  двойнике `Reguest.silent` рядом с `REPORT_URL` (иначе запрос молча получит ответ `/trailer`);
  `opts.drop` убирает `Android.openYoutube`. Тесты плагина по таблице.
- [x] 1.4 `check_red` получает точные node id новых тестов из таблицы (уже зелёные тесты файла не
  передавать — с ними RED не засчитается; шаблонов pytest в node id не понимает, фигурные скобки
  раскрывает bash):
  `agent-process check_red tests/test_trailer_dataset.py::{test_mark_adds_seen,test_mark_skips_already_seen,test_mark_skips_no_cyrillic,test_mark_skips_not_in_pool,test_mark_skips_owner_label,test_mark_missing_item_warns,test_mark_after_feed_sees_new_item,test_mark_failure_logged,test_unmark_keeps_owner_labels_and_empty_seen,test_unmark_not_seen_writes_nothing,test_report_unmarks_whatever_outcome,test_dataset_item_finds_by_film,test_dataset_item_duplicate_warns,test_dataset_set_expected_posts_id_and_expected_only,test_seen_bad_request,test_seen_without_marks_503,test_seen_cors} tests/test_plugin_js.py::test_plugin_js`.
  Коммит RED.

## 2. Сервис: отметка и снятие

- [x] 2.1 Общий постраничный обход списка со сверкой `totalItems` для `known()` и `item(key)`;
  `DatasetItem`; `item` — первый элемент с ключом, несколько — WARNING; `set_expected` шлёт `id` и
  `expectedOutput` без `input` (design.md, решение 3). Проверка: `pytest tests/test_trailer_dataset.py
  -k test_dataset`.
- [x] 2.2 `FeedingFinder.mark_seen`/`unmark_seen` в поток `dataset-feed`, правила `_mark` по порядку
  решения 3 с INFO/WARNING, `_unmark`, ERROR на границе потока, `has_cyrillic` параметром. Проверка:
  `pytest tests/test_trailer_dataset.py -k "test_mark or test_unmark"`.
- [x] 2.3 `parse_seen` и `parse_report` поверх него, `POST /seen` в `build_server` (202/400/503/404 и CORS через
  `_send`), `Reporter(..., marks)` снимает отметку после `parse_report` (решения 2 и 4);
  `with_dataset_feed(finder, env, has_cyrillic) -> (finder, marks)`, `_has_cyrillic` с импортом при
  вызове, `main` передаёт `marks` в `build_server` и `Reporter`. Docstring модуля — про `/seen`. Проверка: `pytest
  tests/test_trailer_dataset.py tests/test_trailer_service.py`; коммит группы.

## 3. Плагин: отчёт о просмотре

- [ ] 3.1 `TRAILER_SEEN`, `SEEN_LAUNCH_MS = 10000`, `SEEN_MIN_MS = 60000`; обёртка
  `Lampa.Android.openYoutube` (WARNING без неё; исходный вызов всегда, запуск запоминается только при
  `lastReport`), слушатель `visibilitychange`, `sendSeen()` с
  телом и таймаутом как у `reportTrailer`, `console.warn` с `xhrReason` без Noty (design.md, решение 1). Проверка: `node --test
  tests/js/kp-reactions-fix.test.js`; коммит группы.

## 4. Доки

- [ ] 4.1 `docs/jacred-on-ugoos.md`, «Датасет запросов `lampa-requests`»: элемент меняется только
  отметкой `seen` (условия, порог 60 с вне Lampa, что видно в `run.log`); «Жалоба «Неверный трейлер»»:
  жалоба снимает отметку, без токена — нет. `docs/external-quotas.md`, строка Langfuse: ⌈N/100⌉ GET +
  1 POST на отметку и жалобу. Проверка: `python scripts/ci_check.py --only links`; коммит.

## 5. Verify

- [ ] 5.1 `/simplify`, коммит его правок.
- [ ] 5.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 6. Deliver

- [ ] 6.1 `agent-process archive_change trailer-seen-feed`, `gh pr create --draft --title
  "feat: trailer-seen-feed" --body-file <report>`, `agent-process wait_for_pr <PR>`. Названия и id из
  настоящих запросов в PR не писать.
- [ ] 6.2 После архива, без отметки в репозитории. С разрешения пользователя и когда на приставке ничего
  не смотрят: развёртывание по design.md, Migration Plan. `bash
  tests/live/kp-trailers.sh` зелёный. Затем пользователь с пульта запускает из «Трейлеры» русский
  ролик сервиса и смотрит его ≥ 60 с: в `run.log` `POST /seen` 202 и INFO о записи, у элемента в
  Langfuse `expectedOutput.seen` с этим роликом, `input` прежний. Второй запуск < 60 с — `/seen` нет.
  По CLAUDE.md — рестарт процесса и `screencap`. Итог без названий и id — комментарием в PR. Если всё
  зелёное: `gh pr ready <PR>`, `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Тесты сервиса — `tests/test_trailer_dataset.py`, плагина — `tests/js/kp-reactions-fix.test.js`
(запускает `tests/test_plugin_js.py::test_plugin_js`).

trailer-search-service / Пополнение датасета запросов — сценарии прежние, тесты прежние:

| Сценарий | Тест |
|---|---|
| Новый запрос | `test_feed_adds_new_request`, `test_dataset_add_posts_item` |
| Запрос уже в датасете | `test_feed_skips_known_request`, `test_dataset_known_reads_all_pages`, `test_dataset_known_skips_item_without_film` |
| Два одновременных поиска | `test_feed_parallel_misses_add_one_item` |
| Другой сезон или тип | `test_feed_season_and_type_are_new_requests` |
| Пустой пул | `test_feed_skips_empty_pool` |
| Поиск не удался | `test_feed_search_error_sends_nothing` |
| Langfuse отвечает медленно | `test_feed_answer_does_not_wait` |
| Langfuse недоступен | `test_feed_failure_logged_answer_ok`, `test_feed_rereads_known_after_failure`, `test_dataset_errors_raise` |
| Датасет прочитан не целиком | `test_dataset_known_incomplete_raises` (обход страниц у `known` и `item` общий) |
| Нет ключей | `test_with_dataset_feed_no_keys_warns`, `test_with_dataset_feed_keys_send`, `test_main_without_langfuse_keys_warns` |

trailer-search-service / Разметка просмотром:

| Сценарий | Тест |
|---|---|
| Досмотрен русский ролик из пула | `test_mark_adds_seen`, `test_dataset_set_expected_posts_id_and_expected_only` (тело без `input`), `test_dataset_item_finds_by_film` |
| Уже отмечен | `test_mark_skips_already_seen` |
| Название без кириллицы | `test_mark_skips_no_cyrillic` |
| Ролик не из пула | `test_mark_skips_not_in_pool` |
| Есть разметка владельца | `test_mark_skips_owner_label` |
| Запроса нет в датасете | `test_mark_missing_item_warns`, `test_dataset_item_duplicate_warns` |
| Отметка сразу после пополнения | `test_mark_after_feed_sees_new_item` |
| Жалоба убирает отметку | `test_unmark_keeps_owner_labels_and_empty_seen`, `test_report_unmarks_whatever_outcome` (параметризация: 409, 410, 502) |
| Жалоба на неотмеченный ролик | `test_unmark_not_seen_writes_nothing` |
| Сбой Langfuse при отметке | `test_mark_failure_logged` (параметризация: чтение, запись) |
| Неверная отметка | `test_seen_bad_request` (параметризация: нет `title`, нет `video_id`, `year` не число) |
| Отметка без ключей | `test_seen_without_marks_503` |
| Отметку читает страница Lampa | `test_seen_cors` (параметризация 202, 400, 503: проверяет и код ответа, и `Access-Control-Allow-Origin` — заголовок один ставится и на 404) |

kp-card-trailers / Отметка просмотра трейлера:

| Сценарий | Тест |
|---|---|
| Ролик досмотрен | `отметка: ролик вне Lampa ≥ 60 с — POST /seen с запросом карточки` |
| Ролик закрыт рано | `отметка: возврат через 30 с — без /seen` |
| Плеер не открылся | `отметка: фон позже 10 с после запуска — без /seen` |
| Запуск без собранной карточки | `отметка: запуск до первой карточки — плеер открыт, без /seen` |
| Отметка не доставлена | `отметка: отказ сервиса — console.warn без Noty` |
| Нет внешнего плеера | `отметка: без Android.openYoutube — одно предупреждение` |
