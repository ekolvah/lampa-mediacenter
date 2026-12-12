# trailer-search-service Specification

## Purpose
Сервис на приставке (`127.0.0.1:9118`) находит на YouTube русский трейлер по названию и году карточки, чтобы `kp-reactions-fix.js` поставил его первым в «Трейлеры», когда у TMDB русского видео нет; ошибки поиска видны, ответы кэшируются, сервис поднимается сам после перезагрузки.

## Requirements

### Requirement: Поиск трейлера по названию
Сервис SHALL отвечать на `GET /trailer` с параметрами `title` (обязателен), `original_title`,
`year`, `season` и `series` (необязательны) JSON-объектом с полями `video_id`, `title`, `confidence` и
`reason`. Ролик SHALL выбираться библиотекой `trailer-search`. Если подходящего ролика нет, ответ
SHALL быть HTTP 200 с `video_id: null` и причиной в `reason`. С `season` подходит только ролик этого
сезона. Если библиотека взамен выбрала ролик другого сезона, ответ SHALL быть HTTP 200 с
`video_id: null`, а `reason` MUST сохранять причину библиотеки. `series=1` SHALL искать трейлер
сериала, `series=0` — трейлер фильма; без `series` тип SHALL считаться неизвестным, как до появления
параметра. Запрос, который библиотека отвергает как противоречивый (`season` с `series=0`),
SHALL получать HTTP 400 без поиска. Сервис SHALL слушать только `127.0.0.1`. Каждый ответ MUST нести
`Access-Control-Allow-Origin: *`, чтобы его читала страница Lampa.

#### Scenario: Ответ читает страница Lampa
- **WHEN** запрос пришёл с заголовком `Origin: http://lampa.mx`
- **THEN** ответ (200, 400, 404 или 502) несёт `Access-Control-Allow-Origin: *`

#### Scenario: Ролик найден
- **WHEN** приходит `GET /trailer?title=Зверь&original_title=The Beast&year=2026`, и поиск выбрал ролик
- **THEN** ответ HTTP 200, `video_id` и `title` этого ролика, `confidence` и `reason` выбора

#### Scenario: Ролик не найден
- **WHEN** поиск прошёл, но ни один ролик не подошёл
- **THEN** ответ HTTP 200, `video_id: null`, в `reason` причина

#### Scenario: Нет названия
- **WHEN** приходит запрос без `title` или с `year`, который не число
- **THEN** ответ HTTP 400 с описанием ошибки, поиска нет

#### Scenario: Трейлер сезона найден
- **WHEN** приходит `GET /trailer?title=Джентльмены&original_title=The Gentlemen&year=2024&season=2`, и поиск выбрал ролик 2-го сезона
- **THEN** поиск идёт с сезоном 2, ответ HTTP 200 с `video_id` и `title` этого ролика

#### Scenario: Трейлера сезона нет
- **WHEN** запрос пришёл с `season=2`, а поиск отдал ролик другого сезона взамен
- **THEN** ответ HTTP 200, `video_id: null`, в `reason` причина библиотеки с пометкой о замене

#### Scenario: Неверный сезон
- **WHEN** приходит запрос с `season`, который не целое число от 1
- **THEN** ответ HTTP 400 с описанием ошибки, поиска нет

#### Scenario: Тип карточки
- **WHEN** приходит `GET /trailer?title=Огонь&original_title=Огонь&year=2025` с `series=1`, с `series=0` или без `series`
- **THEN** поиск идёт как поиск сериала, фильма или с неизвестным типом соответственно

#### Scenario: Неверный тип
- **WHEN** приходит запрос с `series`, отличным от `0` и `1`, или с `season` вместе с `series=0`
- **THEN** ответ HTTP 400 с описанием ошибки, поиска нет

### Requirement: Ошибка поиска видна
Ошибка поиска на YouTube SHALL NOT выглядеть как «ролик не найден». Она MUST давать HTTP 502
с полями `error` и `detail` и запись уровня ERROR в лог сервиса.

#### Scenario: YouTube отказал
- **WHEN** поиск на YouTube завершился ошибкой (например, YouTube счёл запрос ботом)
- **THEN** ответ HTTP 502 с `error` и текстом ошибки в `detail`, в логе ERROR с названием и годом

### Requirement: Кэш ответов
Успешный ответ (с роликом или с `video_id: null`) SHALL кэшироваться в памяти на 24 часа по
`title`, `original_title`, `year`, `season` и `series`. Ошибка поиска SHALL NOT кэшироваться.

#### Scenario: Повторный запрос
- **WHEN** тот же запрос приходит повторно в течение 24 часов после успешного ответа
- **THEN** ответ совпадает с первым, поиска на YouTube нет

#### Scenario: Кэш истёк
- **WHEN** тот же запрос приходит позже чем через 24 часа
- **THEN** поиск на YouTube идёт заново

#### Scenario: Повтор после ошибки
- **WHEN** первый запрос получил HTTP 502, и тот же запрос приходит снова
- **THEN** поиск на YouTube идёт заново

#### Scenario: Другой сезон
- **WHEN** после успешного ответа на запрос без `season` приходит запрос с тем же названием и годом и `season=2`
- **THEN** поиск на YouTube идёт заново, с сезоном 2

#### Scenario: Другой тип
- **WHEN** после успешного ответа на запрос с `series=0` приходит тот же запрос с `series=1`
- **THEN** поиск на YouTube идёт заново, как поиск сериала

### Requirement: Автозапуск
После загрузки приставки сервис SHALL подниматься сам, общим boot-хуком сервисов chroot.
Запуск SHALL быть идемпотентным, а неудачный старт MUST быть виден в логе boot-хука строкой
с именем сервиса и кодом возврата.

#### Scenario: После перезагрузки
- **WHEN** приставка перезагружена
- **THEN** `GET http://127.0.0.1:9118/trailer?title=Зверь&year=2026` на приставке отвечает HTTP 200, а в логе boot-хука есть строки `rc=0` для JacRed и для сервиса трейлеров

#### Scenario: Повторный запуск
- **WHEN** скрипт запуска вызван, когда сервис уже работает
- **THEN** второй экземпляр не поднимается, скрипт печатает `already running` и выходит с кодом 0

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
