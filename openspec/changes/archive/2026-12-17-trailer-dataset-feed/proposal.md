## Why

Датасет Langfuse `lampa-requests` — запросы приставки, на которых `trailer-compare` в
`ekolvah/trailer-search` сравнивает версии выбора трейлера. Сейчас он пополняется вручную: 22 элемента,
новые запросы приставки в него не попадают. Пул кандидатов при этом живёт только в памяти сервиса, а
выдача YouTube меняется, и собрать его позже нельзя (issue 196).

**Наблюдения, на которых стоит дизайн** (2026-12-17):
- Порядок с обновлением библиотеки снят: пин `tools/trailer-search.requirements.txt` — v0.3.2 (41e2d80),
  `pip list` в venv на приставке — `trailer-search 0.3.2`.
- Из chroot `curl https://cloud.langfuse.com/api/public/health` — HTTP 200 за 0,95 с.
- `GET /api/public/dataset-items` отдаёт только `ACTIVE`: `listDatasetItemsForApi` ставит фильтр
  `status: "ACTIVE"`
  ([publicDatasetService.ts, d95a411, строка 531](https://github.com/langfuse/langfuse/blob/d95a411737bd6010cf20243d78f938e18506fc88/web/src/features/datasets/server/publicDatasetService.ts#L531)).
- `POST /api/public/dataset-items` без `id` создаёт новый элемент, с `id` — перезаписывает
  ([OpenAPI](https://cloud.langfuse.com/generated/api/openapi.yml)). Без `id` отсутствующий
  `expectedOutput` проверяется как `null` (`normalizeUndefinedToNull: !input.id`, тот же файл, строка
  664). `null` схема датасета допускает: он у 19 из 22 элементов.
- Все 22 элемента имеют `film` с `ru_title`, `original_title`, `year`, `series`, у 9 есть `season`:
  ключ запроса из них собирается.
- Плагин шлёт три одинаковых запроса за ~100 мс (`run.log` приставки). В логе второй и третий попали
  в кэш, но кэш не запрещает два одновременных поиска одного запроса.

## What Changes

- После успешного поиска, которого не было в кэше, сервис трейлеров в фоне добавляет запрос и пул
  кандидатов в `lampa-requests`, если такого запроса там нет. Ответ приставке этого не ждёт.
- Запрос с пустым пулом не отправляется: сравнивать на нём нечего (design.md, решение 4).
- Ключи Langfuse — отдельные от CI, в `/opt/trailer-search/.env`. Без них сервис работает как раньше и
  пишет WARNING при старте.

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

- `trailer-search-service`: новое требование «Пополнение датасета запросов».

## Impact

- `tools/trailer_service.py`: `film_fields` (вынесен из `issue_body`), `film_key`, `RequestDataset`
  (Protocol), `LangfuseDataset`, `FeedingFinder`, `with_dataset_feed`; `read_token(env_path)` →
  `read_env(env_path, name)`; `main`.
- `tests/test_trailer_dataset.py` (новый): двойники датасета и `urlopen`, тесты по карте сценариев.
- `tests/test_trailer_service.py`: тест парсера `.env` переходит на `read_env`.
- `docs/jacred-on-ugoos.md`, «Сервис трейлеров» и строка `.env` в таблице: пополнение датасета, ключи.
- `docs/external-quotas.md`, «Сервисы вне WebView»: Langfuse.
- Вне репозитория: ключ Langfuse создаёт и кладёт в `.env` пользователь; новый `trailer_service.py` на
  приставке — с разрешения пользователя.
