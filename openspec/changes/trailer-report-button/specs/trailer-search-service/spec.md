## ADDED Requirements

### Requirement: Жалоба на трейлер
Сервис SHALL принимать `POST /report` с телом `application/x-www-form-urlencoded`: параметры запроса
`/trailer` (`title`, `original_title`, `year`, `season`, `series`) с теми же правилами проверки,
показанный `video_id`, `shown` (`service`, `tmdb` или `tmdb-season`), `tmdb_videos` (JSON-список видео
TMDB карточки), а также `source` и `id` карточки.
По жалобе сервис SHALL заводить issue в `ekolvah/trailer-search` с метками `bug` и `wrong-trailer`.
Тело issue MUST содержать ссылку на ролик, его `confidence` и `reason`, версии `trailer-search` и
`yt-dlp`, `source:id` карточки и JSON-кейс в формате `tests/fixtures/trailer_golden.json` с
`correct: null` и `tmdb_videos` из жалобы. Для `shown=service` в кейсе MUST быть пул кандидатов, из
которого выбран ответ `/trailer`. Для `shown=tmdb` и `tmdb-season` сервис SHALL выполнить поиск по
запросу жалобы. Тогда в кейсе MUST быть его пул, а тело MUST назвать ролик TMDB, на который
жалуются, и ролик, который выбрал бы сервис.

#### Scenario: Жалоба заводит issue
- **WHEN** `/trailer` для «Зверь» 2026 выбрал ролик из пула трёх кандидатов, и пришёл `POST /report` с этим запросом и `video_id`
- **THEN** в `ekolvah/trailer-search` заведён issue с метками `bug` и `wrong-trailer`, в его теле есть запрос, ссылка на ролик, `confidence`, `reason`, три кандидата, версии библиотек, ссылка на карточку и кейс golden set с этими тремя кандидатами и `correct: null`, а ответ HTTP 201 с номером и ссылкой

#### Scenario: Жалоба на ролик TMDB
- **WHEN** приходит `POST /report` с `shown=tmdb`, `video_id` ролика TMDB и видео TMDB карточки
- **THEN** сервис ищет по запросу, заводит issue, в теле которого ролик TMDB, выбор сервиса и кейс golden set с пулом поиска и `tmdb_videos`, ответ HTTP 201

#### Scenario: Поиск при жалобе на TMDB не удался
- **WHEN** приходит жалоба с `shown=tmdb`, а поиск YouTube завершился ошибкой
- **THEN** issue всё равно заводится с пустым пулом и причиной ошибки в теле, в логе WARNING, ответ HTTP 201

#### Scenario: Повторная жалоба
- **WHEN** на тот же запрос уже есть открытый issue с меткой `wrong-trailer`, и приходит ещё одна жалоба
- **THEN** новый issue не заводится, ответ HTTP 200 с номером и ссылкой открытого

#### Scenario: Ответа нет в кэше
- **WHEN** жалоба с `shown=service` пришла на запрос, которого в кэше нет (сервис перезапущен или прошли сутки)
- **THEN** ответ HTTP 410 `{"error": "pool expired"}`, поиск не запускается, issue не заводится

#### Scenario: Жалоба на другой ролик
- **WHEN** у жалобы `shown=service`, но её `video_id` не совпадает с `video_id` ответа в кэше на этот запрос
- **THEN** ответ HTTP 409 `{"error": "pick changed"}`, issue не заводится

#### Scenario: GitHub отбросил метку
- **WHEN** issue заведён, но в ответе GitHub нет метки `wrong-trailer`
- **THEN** ответ HTTP 201 с номером, ссылкой и `"labels_dropped": true`, в логе WARNING

#### Scenario: GitHub недоступен
- **WHEN** GitHub отвечает ошибкой или не отвечает
- **THEN** ответ HTTP 502, в логе ERROR с ключом запроса

#### Scenario: Нет токена
- **WHEN** сервис запущен без `GITHUB_TOKEN` в `.env`
- **THEN** при старте пишется WARNING, `POST /report` отвечает HTTP 503, `GET /trailer` отвечает как раньше

#### Scenario: Неверная жалоба
- **WHEN** в теле нет `title` или `video_id`, `year` не число, `shown` не из списка или `tmdb_videos` не JSON-список
- **THEN** ответ HTTP 400, issue не заводится

#### Scenario: Жалобу читает страница Lampa
- **WHEN** жалоба пришла с заголовком `Origin: http://lampa.mx`
- **THEN** ответ (201, 200, 400, 409, 410, 502 или 503) несёт `Access-Control-Allow-Origin: *`
