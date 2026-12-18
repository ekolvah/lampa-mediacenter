## Context

Причина и наблюдения — proposal.md, «Why». Что уже есть:

- Плагин после сборки «Трейлеры» хранит в `lastReport` запрос сервиса этой карточки (`params`), первый
  ролик и `tmdb_videos`; из него жалоба `POST /report` берёт запрос (`plugins/kp-reactions-fix.js`,
  `finish` и `reportTrailer`).
- Сервис кладёт новый запрос в `lampa-requests` в одном фоновом потоке `dataset-feed`
  (`FeedingFinder._feed`); ключ запроса — `film_key(film_fields(query))`, его же сервис считает по
  `input.film` элементов датасета (`LangfuseDataset.known`, полный список постранично, сверка с
  `meta.totalItems`).
- `trailer_search.text.has_cyrillic(s)` — `re.search(r"[а-яё]", s, re.IGNORECASE)` (v0.3.2). Модуль
  сервиса библиотеку не импортирует: импорт только в `main()`, тесты идут без неё.

## Standard approach

- Прогресс просмотра во внешнем плеере. Стандарта нет: Android не сообщает вызвавшему приложению,
  сколько видео отыграло внешнее приложение, а YouTube IFrame Player API
  (https://developers.google.com/youtube/iframe_api_reference) работает только для плеера внутри
  страницы, которого в этом сетапе нет. Доступный сигнал — уход и возврат страницы: Page Visibility API
  (https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API), `visibilitychange` и
  `document.visibilityState`; на приставке он приходит (proposal.md, наблюдения).
- Запись разметки в датасет. Langfuse: upsert по `id` — `POST /api/public/dataset-items`
  (https://langfuse.com/docs/evaluation/experiments/data-model, «Dataset items are upserted on their
  id»); не переданные поля сохраняются (proposal.md, наблюдения). Текущее состояние — из списка
  `GET /api/public/dataset-items?datasetName=…`, а не `GET …/{id}` (proposal.md, наблюдения). Лимит datasets на Hobby —
  100 запросов в минуту (https://langfuse.com/faq/all/api-limits).
- Слабая разметка по неявному сигналу и её снятие жалобой — обычная схема implicit feedback; в
  `ekolvah/trailer-search` она уже принята: `seen` слабее `correct`/`trap` владельца, и каждый id из
  `seen` обязан быть в пуле элемента (issue 44, PR 45).

## Goals / Non-Goals

Goals: отметка ставится без участия владельца и только там, где схема датасета её примет; ответ
плагину и поиск не ждут Langfuse.

Non-Goals:
- Мерить реальное время воспроизведения: только время вне Lampa.
- Снимать отметку иначе, чем жалобой; править `correct`/`trap`.
- Разметка без ключей Langfuse или запроса, которого нет в датасете: элемент не создаётся.
- Снятие отметки жалобой без `GITHUB_TOKEN`: `/report` тогда отвечает 503 и ничего не делает.

## Decisions

### 1. Плагин: обёртка `Lampa.Android.openYoutube` и `visibilitychange`

При старте плагин один раз оборачивает `Lampa.Android.openYoutube`: обёртка всегда вызывает исходную
функцию с теми же аргументами, а запуск `{video_id, params: lastReport.params, launched: Date.now()}`
запоминает, только если `lastReport` есть (до первой собранной карточки он `null` — запуск без
отметки). `document` `visibilitychange`: `hidden` в пределах `SEEN_LAUNCH_MS = 10000` после запуска
засекает `hidden_at`; `visible` при `Date.now() - hidden_at >= SEEN_MIN_MS = 60000` шлёт `POST /seen`
(`Lampa.Reguest().silent`, тело и таймаут — как у `reportTrailer`: `Object.assign({}, params,
{video_id})`, `REPORT_TIMEOUT_MS`). Любой `visible` и запуск, не ушедший в фон за 10 с, сбрасывают
запомненное. Неудача — `console.warn` с `params.title` и `xhrReason(xhr)`, без Noty: отметка — фон, а не действие владельца. Нет `Lampa.Android.openYoutube` — одно
`console.warn` при старте.

Время — из `Date.now()` в обработчиках: таймеры в фоне стоят (proposal.md, наблюдения). Окно 10 с
отсекает уход в фон кнопкой Home после запуска, который не открыл плеер (SmartTube ушёл в фон за
0,12 с).

Альтернативы:
- Перехват клика в списке «Трейлеры» — зависит от вёрстки Lampa; `openYoutube` — точка, через которую
  ролик уходит в SmartTube при любом источнике нажатия.
- Сверять карточку активной активности с `lastReport` (как пункт «Неверный трейлер») — сервис и так
  отбросит ролик, которого нет в пуле запроса (решение 3); лишняя проверка — лишний код.
- Порог «досмотра» по длительности ролика — её у плагина нет; выбор владельца — «Вне Lampa ≥ N
  секунд», N = 60.

### 2. Сервис: `POST /seen` в тот же поток `dataset-feed`

`parse_seen(raw) -> (query, video_id)` — `parse_query` плюс обязательный непустой `video_id` (иначе
`BadRequest` → 400); это начало нынешнего `parse_report`, и `parse_report` вызывает `parse_seen`, а не
повторяет его.
Ответ `202` сразу. `FeedingFinder.mark_seen(query, video_id)` и `.unmark_seen(query, video_id)` ставят
задачу в тот же однопоточный `ThreadPoolExecutor`, что и `_feed`: отметка, пришедшая после поиска,
выполняется после его пополнения (сценарий «Отметка сразу после пополнения»), и две записи одного
элемента не перекрываются. Без ключей Langfuse объекта разметки нет — `/seen` отвечает 503, как
`/report` без токена.

Отдельного Protocol нет: внешний сервис — Langfuse, он уже за `RequestDataset` (§II), а тесты HTTP и
жалобы берут настоящий `FeedingFinder` над двойником `FakeDataset`. `with_dataset_feed` возвращает
пару `(finder, marks)`: `marks` — тот же `FeedingFinder` или `None` без ключей; решение «ключей нет»
принимается один раз, там, где их читают. `main` отдаёт `marks` в `build_server` и `Reporter`.

Альтернатива — отдельный поток или синхронная запись в обработчике: первое ломает порядок с
пополнением, второе держит плагин на Langfuse (таймаут 15 с).

### 3. Чтение элемента и upsert только `expectedOutput`

`RequestDataset` получает `item(key) -> DatasetItem | None` и `set_expected(item_id, expected)`.
`LangfuseDataset.item` читает тот же полный список, что `known()` (общий постраничный обход со сверкой
`totalItems`), и возвращает первый элемент с этим `film_key`; совпадений больше одного — WARNING.
`DatasetItem` — `id`, `candidates` (`input.candidates`), `expected` (`expectedOutput` или `{}`).
`set_expected` шлёт `{"datasetName", "id", "expectedOutput"}` без `input` и `metadata` — Langfuse
их сохраняет.

Правила (`FeedingFinder._mark`), по порядку, каждый отказ — INFO с причиной и `report_key`:
1. элемента нет — WARNING;
2. `correct` в `expected` — «owner label»;
3. `video_id` нет среди `candidates` — «not in pool»;
4. `title` этого кандидата без кириллицы — «no cyrillic»;
5. уже в `seen` — «already seen»;
иначе `expected | {"seen": seen + [video_id]}`. `_unmark`: элемент найден и ролик в `seen` →
`expected | {"seen": seen без него}`, пустой список остаётся; иначе ничего. Исключение в задаче —
`log.exception` (ERROR) с `report_key`, задача не повторяется: следующая отметка того же ролика
пройдёт снова.

`has_cyrillic` передаётся в `FeedingFinder` параметром: тесты дают свою функцию, а `main` —
`_has_cyrillic`, которая импортирует `trailer_search.text.has_cyrillic` при вызове (модуль по-прежнему
грузится без библиотеки). Альтернатива — копия регулярки в модуле с тестом совпадения, как у
`read_env`: библиотеки нет ни локально, ни в CI, тест совпадения всегда пропускался бы, и копия
расходилась бы с правилом оценки молча.

Альтернативы:
- `GET …/dataset-items/{id}` — устаревшая версия (proposal.md, Why), и id всё равно надо найти по `film`.
- Кэш элементов в памяти — разметку владелец меняет в UI Langfuse; устаревший `expectedOutput` в
  кэше затёр бы его `correct`.

### 4. Жалоба снимает отметку до исхода жалобы

`Reporter(tracker, versions, now, marks=None)`: после успешного `parse_report` и до `_found` —
`marks.unmark_seen(report.query, report.video_id)`. Ролик, на который пожаловались, неверен при любом
исходе: `409`/`410` говорят только, что сервис уже не может завести issue с тем же пулом. Неверное
тело (400) отметку не трогает.

## Risks / Trade-offs

- [Владелец меняет `expectedOutput` между чтением и записью — запись сервиса затрёт его правку] →
  окно — доли секунды на событие, которое случается несколько раз в вечер; версии элемента у
  Langfuse нет, условной записи API не даёт. Принято.
- [Время вне Lampa ≠ время просмотра: пауза или выход из SmartTube в меню дают отметку] → `seen` по
  схеме слабее `correct`, неверная отметка снимается жалобой, а отметка без кириллицы и вне пула не
  ставится.
- [Полное чтение датасета на каждую отметку и жалобу: ⌈N/100⌉ GET + 1 POST] → событий — единицы в
  день против лимита 100 в минуту; цена записана в `docs/external-quotas.md`.
- [`Lampa.Android.openYoutube` исчезнет или переименуется в новой Lampa] → WARNING при старте;
  `tests/live/kp-trailers/preflight.js` уже падает без неё.
- [Элемент дублирован руками] → берётся первый, WARNING с ключом.

## Migration Plan

Порядок: сервис, потом плагин — плагин со старым сервисом получит 404 на `/seen` и только
`console.warn`. С разрешения пользователя, когда на приставке ничего не смотрят: снапшот, `adb push`
нового `trailer_service.py`, перезапуск сервиса (раздел «Запуск» `docs/jacred-on-ugoos.md`), плагин на
sha ветки, рестарт Lampa. Откат: предыдущий `trailer_service.py` и плагин из снапшота; поставленные
отметки остаются в датасете, их снимает владелец в UI Langfuse.
