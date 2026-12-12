## Context

Наблюдения о меню «…», API библиотеки, формате golden set и правах GitHub записаны в proposal.md,
раздел Why. Сервис `tools/trailer_service.py` — stdlib-HTTP на `127.0.0.1:9118`. Ответы `/trailer`
кэшируются в памяти на 24 часа (`CachedFinder`). Список «Трейлеры» собирает функция `trailers()` в
`plugins/kp-reactions-fix.js`: ролик сервиса через `ruTrailer()`, запасной вариант — ролик сезона из
TMDB через `seasonTrailer()`.

## Goals / Non-Goals

**Goals:** одно нажатие пульта на любом первом трейлере (сервиса или TMDB) заводит issue, из
которого в `trailer-search` сразу пишется RED-кейс golden set. В кейсе пул YouTube и видео TMDB, как в
существующих кейсах фикстуры.

**Non-Goals:** выбор «правильного» ролика с пульта (поле `correct` заполняет тот, кто чинит). Изменение
того, когда плагин спрашивает сервис, а когда берёт ролик TMDB. Жалобы на TMDB дают данные для этого
решения, само решение — отдельное изменение. Закрытие issue из Lampa.

## Standard approach

- Заводить issue — GitHub REST «Create an issue» (https://docs.github.com/en/rest/issues/issues#create-an-issue).
  Права — fine-grained PAT, Issues read/write
  (https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).
  Готового клиента не берём: два вызова через `urllib.request` дешевле новой зависимости (§VII).
- Запрос из WebView — штатный `Lampa.Reguest().silent(url, ok, err, post_data)`. В `app.min.js`
  (строки 44360–44362) объект `post_data` уходит как `data.type = 'POST'; data.data = post_data` в
  `$.ajax`. jQuery по умолчанию кодирует объект как `application/x-www-form-urlencoded`
  (https://api.jquery.com/jquery.ajax/, `contentType` и `processData`). По правилам CORS
  (https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS#simple_requests) это «простой»
  запрос без preflight: хватает `Access-Control-Allow-Origin: *` в ответе, как у `/trailer`.
- Пункт в меню «…» — событие `full`/`options`, как пункт «Смотреть» (archive
  `2026-11-18-torrents-button`, design.md, решение 4).
- Готового плагина Lampa для жалоб нет и быть не может: адресат — наша библиотека и наш сервис.
  В `app.min.js` механизма жалоб для плагинов нет: `report`/`complain` встречаются, но не для плагинов.

## Decisions

### 1. Пул кандидатов записывается обёрткой ретривера

`LibraryFinder.find` на каждый вызов создаёт `RecordingRetriever(inner)`. Его `search_candidates`
зовёт настоящий ретривер и сохраняет список целиком: в кейсах фикстуры у кандидатов есть и
`description` (130 из 158), эвристика его читает. Затем `find_trailer(profile, recording)`.
Получается `Found(answer, candidates)`: `CachedFinder` хранит его целиком, `/trailer` отдаёт только
`answer` (ответ `/trailer` не меняется). Используется только публичный `TrailerRetriever` (`Protocol`
библиотеки).

Если `video_id` жалобы не совпадает с `video_id` ответа в кэше, `/report` отвечает 409 `{"error":
"pick changed"}`: пул в кэше относится к другому выбору, и кейс golden set был бы неверным.

Альтернативы:
- Снимать пул заново в момент жалобы. Отклонено: выдача YouTube меняется, и пул уже не тот, на котором
  ошибся выбор. Поэтому при промахе кэша `/report` отвечает 410 `{"error": "pool expired"}` и не ищет
  заново. Повторное открытие карточки снова наполнит кэш, и жалобу можно отправить ещё раз.
- Журнал выборов на диске (переживает перезапуск). Отклонён: жалоба отправляется сразу после
  просмотра, а промах кэша — редкость. Журнал добавим, если промахи начнут попадаться.
- Вызвать `HeuristicStrategy` напрямую. Отклонено: её нет в `__all__` библиотеки.

Цена: кэш хранит до ~20 кандидатов (~300 Б каждый) на запрос, то есть несколько КБ на карточку за
сутки.

### 1a. Жалоба на ролик TMDB: поиск в момент жалобы

Если первым стоит ролик TMDB (`shown=tmdb` или `tmdb-season`), сервис этот фильм обычно не
спрашивался, и пула нет. Тогда `/report` вызывает тот же `CachedFinder.find` по запросу жалобы:
кэш используется, если ответ в нём есть, иначе это обычный поиск, и он попадёт в кэш. Здесь свежий пул
— не подмена: выбор сделал не сервис. Пул показывает, что выбрал бы сервис вместо TMDB. 409 и 410
к таким жалобам не применяются. Если поиск упал (`SearchFailed`, `tools/trailer_service.py:198`), issue всё равно заводится:
пул пустой, в теле причина, в логе WARNING (§IV). Жалоба на TMDB ценна и без пула.

`tmdb_videos` присылает плагин: это видео TMDB карточки в полях фикстуры (`key`, `iso_639_1`, `type`,
`official`, `site`, `name`), одной JSON-строкой в поле формы. Сервис проверяет, что это JSON-список,
иначе 400.

### 2. Жалоба — form-urlencoded, разбор тем же `parse_query`

Тело `POST /report` — те же параметры, что у `GET /trailer`, плюс `video_id`, `shown`,
`tmdb_videos`, `source`, `id`. Сервис
разбирает тело `parse_query`: правила проверки одни, и ключ кэша совпадает с ключом исходного запроса
по построению. Плагин собирает параметры одним объектом и кодирует его `$.param` для строки запроса
`/trailer`. Тот же объект уходит в `/report` как `post_data`, а его кодирует тот же jQuery. Так
кодировка совпадает на обоих путях. JSON-тело отклонено: нужен preflight `OPTIONS` и свой разбор
(Standard approach). Непрозрачный ключ жалобы в ответе `/trailer` тоже отклонён: он меняет контракт
`/trailer` ради того, что `parse_query` даёт даром.

### 3. GitHub за `IssueTracker` (§II), дедупликация внутри него

`IssueTracker(Protocol)` — один метод: `find_or_create(key, title, body, labels) -> (Issue, created)`.
`Issue` — это `number`, `url` и `labels` (метки из ответа GitHub, решение 4). Маркер дедупликации — забота адаптера. `GithubIssues(token)` дописывает
к телу `<!-- trailer-report: <key> -->`, где ключ — `title|original_title|year|season|series`. Перед
созданием он читает `GET /repos/ekolvah/trailer-search/issues?labels=wrong-trailer&state=open&per_page=100`,
пропускает элементы с `pull_request` (proposal.md, Why) и ищет маркер. Совпадение даёт `created=False`,
и `/report` отвечает 200. Search API отклонён: индекс отстаёт, и две жалобы подряд дали бы дубль.
Больше 100 открытых жалоб означает, что их никто не разбирает. Тогда дубль — меньшая беда, отдельной
обработки нет.

Транспорт — `urllib.request` с `Authorization: Bearer`, `Accept: application/vnd.github+json` и
таймаутом 5 с. Ошибки перехватываются тем же набором, что в `HttpTransport._post`
(`tools/torrserver.py`): `URLError`, `TimeoutError`, `ConnectionError`, `http.client.HTTPException`.
Туда же HTTP не 2xx и неразборчивый JSON. Всё это становится `TrackerFailed`. Обработчик `/report`
пишет ERROR с ключом жалобы и отвечает 502 (§III). В тестах — двойник в памяти.

### 4. Метка `wrong-trailer` заводится заранее

Документация не говорит, создаёт ли `POST …/issues` несуществующую метку (proposal.md, Why). Поэтому
метку один раз заводит `gh label create wrong-trailer --repo ekolvah/trailer-search`, с разрешения
пользователя (tasks.md, задача 6.2). Токен владельца репозитория — с push-доступом, так что метки не
отбрасываются. Даёт ли fine-grained PAT с правом Issues read/write ставить метки, документация прямо не
говорит, а отброшенная метка молча отключила бы дедупликацию насовсем. Поэтому `GithubIssues`
сравнивает метки в ответе `POST` с запрошенными. Если `wrong-trailer` нет, `/report` всё равно отвечает
201 (issue заведён), но добавляет `"labels_dropped": true` и пишет WARNING (§IV). Плагин показывает это
в `Noty`. Создавать метку из сервиса отклонено: лишний вызов API и код ради одного раза.

### 5. Токен в `.env`, без токена — 503

`/opt/trailer-search/.env`, строка `GITHUB_TOKEN=<токен>`. Читает `read_token(env)` — копия `read_key`
из `tools/torrent_news.py` с другим именем поля. Импортировать оттуда нельзя: на приставку в
`/opt/trailer-search` кладётся только `trailer_service.py`. Без токена сервис стартует, пишет WARNING,
а `/report` отвечает 503 `{"error": "no token"}`. Трейлеры от жалоб не зависят, поэтому падать при
старте нельзя: так сломались бы трейлеры (в отличие от сервиса новинок, где ключ нужен для основной
работы).

### 6. Тело issue

Заголовок: `Неверный трейлер: «<title>» (<year>)[, сезон N]`, для `shown=tmdb`/`tmdb-season` — с
припиской `(TMDB)`. Тело собирает чистая функция
`issue_body(report, found, versions, now)`. Оно состоит из двух частей:
- строка сводки: показанный `https://youtu.be/<id>` и откуда он (`shown`); выбор сервиса с
  `confidence` и `reason` (для TMDB — «выбрал бы» или причина сбоя поиска); версии; `source:id` карточки;
- блок ```json с кейсом golden set: `film` (`ru_title`, `original_title`, `year`, плюс `season`/`series`,
  если заданы), `correct: null`, `candidates`, `note: "report: <дата UTC>, показан <id> (<shown>)"`, `tmdb_videos` из
  жалобы.

Таблиц запроса и пула нет: JSON содержит то же самое, а для RED-теста нужен именно он. Версии
`trailer-search` и `yt-dlp` читаются через `importlib.metadata` один раз при старте и передаются
в `issue_body`.

### 7. Плагин: одна последняя жалоба

Параметры запроса сервиса строит отдельная чистая функция `serviceParams(movie, tv, season)`. Её зовут и
`ruTrailer`, и `trailers()`, даже когда сервис не спрашивался. `trailers()` перед `done()` пишет
`lastReport = {key, params, video_id, shown, tmdb_videos}`, где `key = (movie.source || 'tmdb') + ':' +
movie.id`, `video_id` и `shown` — ролик, который Lampa покажет первым, и его происхождение, `tmdb_videos` —
видео TMDB карточки в полях фикстуры. Если роликов нет, `lastReport = null`. Меню «…» относится к
открытой карточке, поэтому хватает одного слота. Карту по карточкам с ограничением и вытеснением
отклонили.

Первым Lampa показывает не `results[0]` ответа TMDB, а ролик по своим ключам сортировки: язык
`tmdb_lang`, затем самый новый `published_at`. На эти ключи уже опирается `putFirst`
(`plugins/kp-reactions-fix.js:566`). Поэтому первый ролик выбирает одна чистая функция
`shownFirst(list)` с тем же ключом, и `putFirst` строится на ней же. Взять `results[0]` отклонено: так
заводится issue на ролик, на который не жаловались, и ответ всё равно 201.

На `options`: `var card = e.link && e.link.card` (proposal.md, Why). Если `lastReport.key` совпадает с
ключом карточки, в конец `e.options` встаёт `{title: 'Неверный трейлер', onSelect}`. Пункт идёт после
«Смотреть», который ставится `unshift`. `onSelect` шлёт
`Lampa.Reguest().silent(TRAILER_REPORT, ok, err, Object.assign({}, params, {video_id, shown,
tmdb_videos: JSON.stringify(tmdb_videos), source, id}))` с таймаутом `REPORT_TIMEOUT_MS` = 25 000. Это
поиск для жалобы на TMDB (до 8 с) плюс два вызова GitHub по 5 с. Ответ ok — `Noty` «Жалоба: issue
#N» (при `labels_dropped` — с припиской «без метки»). Ошибка — `Noty` «Жалоба не отправлена: <причина>» и
`console.warn('kp-reactions-fix: trailer report failed', name, reason)`. Причину собирает
`xhrReason(xhr)`, вынесенный из `err` в `ruTrailer`.

Совпадает ли `e.link.card` с `result.movie` по `source`/`id`, юнит-тест показать не может. Это
проверяет живой шаг `report-menu.js` на двух карточках: KP (`kpCard(5512124)`) и TMDB
(`sourceCard('tmdb', …)`).

## Risks / Trade-offs

- Дрейф Lampa: событие `options` или `link.card` поменялись. Пункт пропадает молча, как и «Смотреть».
  Ловят пользователь и `bash tests/live/kp-trailers.sh` при следующей правке плагина (тот же компромисс,
  что в `torrents-button`).
- Токен на приставке. PAT ограничен одним репозиторием и правом Issues: при утечке можно только
  заводить и править issue в `trailer-search`. В репозиторий токен не попадает (`.env` в chroot, в доке
  заглушка `<токен>`).
- Спам: жалобу можно отправить только с loopback, клиент один.

## Migration / Rollback

Откат — старые `trailer_service.py` и плагин. `.env` с токеном без нового кода ни на что не влияет.
Метку `wrong-trailer` можно оставить. Новый сервис без токена ведёт себя как старый, кроме 503 на
`/report`.
