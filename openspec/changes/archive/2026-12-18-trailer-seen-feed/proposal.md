## Why

Датасет `lampa-requests` пополняется сам (trailer-dataset-feed), но `expectedOutput` у новых элементов
пуст: разметить, какой ролик пула верный, можно только руками. Самый дешёвый сигнал уже есть — владелец
приставки досмотрел ролик из «Трейлеры». Схема датасета в `ekolvah/trailer-search` принимает такой
сигнал с PR 45 (issue 44 закрыт): `expectedOutput` — `{seen}` или `{correct, trap?, seen?}`, каждый id из
`seen` обязан быть в пуле элемента, а `correct`/`trap` владельца главнее `seen` (issue 200).

**Наблюдения, на которых стоит дизайн** (2026-12-18):
- Трейлер на приставке играет не Lampa, а SmartTube: `player_launch_trailers=youtube`, ролик уходит в
  `Lampa.Android.openYoutube(id)` (на этом стоит `tests/live/kp-trailers/preflight.js`). Плеера Lampa и
  iframe API нет, прогресс просмотра странице не виден.
- Живая проверка на приставке: обёртка над `openYoutube` и слушатели на `window` и `document`, карточка
  KP 5512124, OK на «Трейлер», ~25 с в SmartTube, BACK. События: `openYoutube` на 6038 мс;
  `visibilitychange` → `hidden` на 6161 мс; `visibilitychange` → `visible` на 32131 мс. `focus`, `blur`,
  `pageshow`, `pagehide`, `pause`, `resume`, `freeze` не пришли. Таймер `setInterval(…, 1000)` за ~34 с
  сработал 9 раз: пока страница скрыта, таймеры стоят, время меряется только `Date.now()` в событиях.
- `POST /api/public/dataset-items` с `id` существующего элемента — upsert: «Dataset items are upserted
  on their id» ([data model](https://langfuse.com/docs/evaluation/experiments/data-model)). Поля, которых
  нет в теле (`input`, `expectedOutput`, `metadata`), остаются прежними: `mergeItemData` в
  [dataset-items.ts](https://github.com/langfuse/langfuse/blob/main/packages/shared/src/server/repositories/dataset-items.ts),
  то же подтверждено в [discussion 11751](https://github.com/orgs/langfuse/discussions/11751).
  Обязателен только `datasetName` (`PostDatasetItemsV1Body`).
- `GET /api/public/dataset-items/{id}` мог отдавать устаревшую версию элемента, список — нет
  ([issue 17627](https://github.com/langfuse/langfuse/issues/17627), исправлено в 20060, «next OSS
  release»). Текущее состояние элемента сервис берёт из списка, который уже читает
  (`LangfuseDataset.known`).

## What Changes

- Плагин `kp-reactions-fix.js` оборачивает `Lampa.Android.openYoutube`. Если страница скрылась в
  течение 10 с после запуска и вернулась не раньше чем через 60 с, плагин шлёт сервису `POST /seen` с
  параметрами `/trailer` последней карточки и `video_id`. Неудача — предупреждение в консоли.
- Сервис трейлеров принимает `POST /seen` (`202` сразу) и в том же фоновом потоке, что пополняет
  датасет, дописывает `video_id` в `expectedOutput.seen` элемента этого запроса. Только если ролик есть
  в пуле элемента, его название содержит кириллицу (`trailer_search.text.has_cyrillic`) и у элемента нет
  `correct`.
- Жалоба «Неверный трейлер» (`POST /report`) убирает ролик из `seen`; пустой `seen` остаётся.
- Сбой Langfuse — ERROR в `run.log` с ключом запроса. Без ключей Langfuse `/seen` отвечает `503`.
- Названия и id роликов настоящих запросов в репозиторий, issue и PR не попадают: в тестах они
  вымышленные.

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

- `trailer-search-service`: «Пополнение датасета запросов» больше не запрещает менять существующий
  элемент вообще — только при пополнении; новое требование «Разметка просмотром».
- `kp-card-trailers`: новое требование «Отметка просмотра трейлера».

## Impact

- `tools/trailer_service.py`: `DatasetItem`, `RequestDataset.item()` и `.set_expected()`, их реализация
  в `LangfuseDataset` (чтение страниц общее с `known()`); `FeedingFinder.mark_seen()` и
  `.unmark_seen()`, параметр `has_cyrillic`; `parse_seen`, на котором стоит `parse_report`; маршрут
  `POST /seen` в `build_server`; `Reporter` убирает ролик из `seen`; `with_dataset_feed` возвращает
  поиск и разметку парой, `main` передаёт разметку в `build_server` и `Reporter`.
- `tests/test_trailer_dataset.py`: двойник датасета с элементами и `expectedOutput`, тесты разметки и снятия жалобой (`test_trailer_service.py` — 974 строки
  при лимите 1000, не растёт).
- `plugins/kp-reactions-fix.js`: обёртка `openYoutube`, слушатель `visibilitychange`, `POST /seen`.
- `tests/js/kp-reactions-fix.test.js`: двойники `Lampa.Android`, `document.addEventListener`,
  `Date.now`; тесты отметки.
- `docs/jacred-on-ugoos.md`, «Датасет запросов `lampa-requests`» и «Жалоба «Неверный трейлер»»:
  разметка `seen`.
- `docs/external-quotas.md`, строка Langfuse: чтение датасета и запись на каждую отметку и жалобу.
- Вне репозитория: новые `trailer_service.py` и плагин на приставке — с разрешения пользователя.
