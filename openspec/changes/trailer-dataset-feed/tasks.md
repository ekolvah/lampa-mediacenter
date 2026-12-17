## 0. Delivery start

- [x] 0.1 `agent-process start_change trailer-dataset-feed --planner Claude --implementer Claude`
  (tracking issue 196), дальше работа в `.claude/worktrees/trailer-dataset-feed`.

## 1. RED

- [x] 1.1 `tools/trailer_service.py`: заглушки с `NotImplementedError` для `film_key`, `LangfuseDataset`,
  `FeedingFinder`, `with_dataset_feed`, `read_env`; `read_token` пока остаётся. Иначе новые тесты падают
  на импорте, и RED не засчитывается.
- [x] 1.2 `tests/test_trailer_dataset.py` (новый: в `test_trailer_service.py` 974 строки при лимите 1000):
  `FakeDataset` — двойник `RequestDataset` в памяти (элементы, режим отказа, задержка ответа по
  `threading.Event`), свой двойник `urlopen`, тесты по таблице «Scenario → test map». Фильмы и id роликов
  вымышленные: репозиторий публичный.
- [x] 1.3 `agent-process check_red tests/test_trailer_dataset.py`, коммит RED.

## 2. Пополнение датасета

- [ ] 2.1 `film_fields(query)` вынести из `issue_body`, `film_key(film)` (design.md, решение 3).
  Проверка: `pytest tests/test_trailer_service.py -k issue_body`.
- [ ] 2.2 `RequestDataset`, `LangfuseDataset`: страницы по 100, сверка с `totalItems`, элемент без `film`
  — WARNING, тело ответа в тексте ошибки HTTP (решения 1 и 3). Проверка: `pytest
  tests/test_trailer_dataset.py -k test_dataset`.
- [ ] 2.3 `FeedingFinder` с одним фоновым потоком и `close()` для тестов, сброс ключей после ошибки,
  ERROR на границе потока, пустой пул — INFO (решения 2–4). Проверка: `pytest
  tests/test_trailer_dataset.py -k test_feed`.
- [ ] 2.4 `read_env(env_path, name)` вместо `read_token` (тест парсера `.env` в `test_trailer_service.py`
  переходит на него), `with_dataset_feed`, подключение в `main` (решение 5). Проверка:
  `pytest tests/test_trailer_dataset.py tests/test_trailer_service.py`; коммит группы.

## 3. Доки

- [ ] 3.1 `docs/jacred-on-ugoos.md`: что и когда уходит в `lampa-requests`, ключи
  `LANGFUSE_PUBLIC_KEY=<ключ>` и `LANGFUSE_SECRET_KEY=<ключ>` (роль Developer, отдельно от CI, создаёт
  пользователь), `adb push .env` заменяет файл целиком — в нём должны быть все три переменные,
  архивный элемент вернётся после перезапуска. `docs/external-quotas.md`: запрос на каждые 100
  элементов при первой отправке и один на новый запрос, лимит 100/мин, при исчерпании ERROR в
  `run.log`. Проверка: `python scripts/ci_check.py --only links`; коммит.

## 4. Verify

- [ ] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change trailer-dataset-feed`, `gh pr create --draft --title
  "feat: trailer-dataset-feed" --body-file <report>`, `agent-process wait_for_pr <PR>`. Названия и id из
  настоящих запросов в PR не писать.
- [ ] 5.2 После архива, без отметки в репозитории. С разрешения пользователя и когда на приставке ничего
  не смотрят: снапшот, `adb push` нового `trailer_service.py`, перезапуск; в `run.log` WARNING с именами
  двух переменных, `/trailer` отвечает.
- [ ] 5.3 Пользователь создаёт ключ Developer в Langfuse и добавляет его в `.env`; перезапуск, WARNING
  нет. Открыть карточку, которой нет в датасете: `totalItems` вырос на 1, `expectedOutput` — `null`.
  Перезапустить сервис и открыть её снова: `totalItems` прежний. Затем с разрешения пользователя
  `gh run rerun <id последнего успешного trailer-compare> -R ekolvah/trailer-search` (ручного запуска у
  workflow нет, только `pull_request`): прогон зелёный, `N` в строке лога `Lampa requests: N requests`
  равно новому `totalItems`. Если прогон старше 30 дней и не перезапускается — дождаться следующего PR в
  `ekolvah/trailer-search`. Итог без названий — комментарием в PR. Если всё зелёное: `gh pr ready <PR>`, `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Все тесты — `tests/test_trailer_dataset.py`. Требование — trailer-search-service / Пополнение датасета
запросов.

| Сценарий | Тест |
|---|---|
| Новый запрос | `test_feed_adds_new_request`, `test_dataset_add_posts_item` (тело без `expectedOutput` и `id`, Basic auth) |
| Запрос уже в датасете | `test_feed_skips_known_request`, `test_dataset_known_reads_all_pages`, `test_dataset_known_skips_item_without_film` |
| Два одновременных поиска | `test_feed_parallel_misses_add_one_item` |
| Другой сезон или тип | `test_feed_season_and_type_are_new_requests` |
| Пустой пул | `test_feed_skips_empty_pool` |
| Поиск не удался | `test_feed_search_error_sends_nothing` (параметризация `SearchFailed`, `BadRequest`) |
| Langfuse отвечает медленно | `test_feed_answer_does_not_wait` |
| Langfuse недоступен | `test_feed_failure_logged_answer_ok`, `test_feed_rereads_known_after_failure`, `test_dataset_errors_raise` (HTTP с телом ответа, сеть, не JSON) |
| Датасет прочитан не целиком | `test_dataset_known_incomplete_raises`, `test_feed_failure_logged_answer_ok` |
| Нет ключей | `test_with_dataset_feed_no_keys_warns` (параметризация: нет файла, нет одного, нет обоих), `test_with_dataset_feed_keys_send`, `test_main_without_langfuse_keys_warns` |
