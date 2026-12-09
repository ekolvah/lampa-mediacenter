# request-telemetry Specification

## Purpose
Плагин `plugins/request-telemetry.js` отправляет в Grafana Cloud событие о каждом запросе Lampa к
внешнему хосту, чтобы видеть расход квот внешних сервисов по экранам и ответы 402/429
(docs/external-quotas.md).

## Requirements

### Requirement: Запуск Faro
Плагин `plugins/request-telemetry.js` SHALL читать URL сборщика из `Lampa.Storage` по ключу
`request_telemetry_url`. Если URL задан, плагин SHALL добавить тег `<script>` с
`https://cdn.jsdelivr.net/npm/@grafana/faro-web-sdk@2.16.0/dist/bundle/faro-web-sdk.iife.js`,
`integrity` по закреплённому хешу и `crossorigin="anonymous"`, и после загрузки вызвать
`initializeFaro` с этим URL, приложением `lampa`, инструментом `SessionInstrumentation` и
`sessionTracking` `{enabled: true, persistent: false}`. Состояние SHALL быть в
`window.request_telemetry`: `state` — `loading` (SDK грузится), `on`, `off` или `failed`, `pending` — число накопленных
неотправленных событий.

#### Scenario: URL задан
- **WHEN** в `Lampa.Storage` лежит `request_telemetry_url` = `https://collector.example/collect/<ключ>` и тег SDK загрузился
- **THEN** в документе один тег `<script>` с закреплёнными `src` и `integrity` и `crossorigin="anonymous"`, `initializeFaro` вызван один раз с `url` `https://collector.example/collect/<ключ>`, `app.name` `lampa`, единственным инструментом — экземпляром `SessionInstrumentation`, `sessionTracking` `{enabled: true, persistent: false}`, а `window.request_telemetry.state` — `on`

#### Scenario: URL не задан
- **WHEN** ключа `request_telemetry_url` в `Lampa.Storage` нет
- **THEN** тега `<script>` не добавлено, `window.fetch` — исходная функция, в консоль ушёл WARNING с префиксом `request-telemetry: ` и словами `request_telemetry_url не задан`, а `window.request_telemetry.state` — `off`

#### Scenario: SDK не загрузился
- **WHEN** до загрузки SDK завершился один внешний запрос, затем тег SDK завершился событием `error`, затем завершился ещё один внешний запрос
- **THEN** `initializeFaro` не вызван, в консоль ушёл ERROR с префиксом `request-telemetry: ` и адресом бандла, `window.request_telemetry.state` — `failed`, а `window.request_telemetry.pending` — `0`

#### Scenario: Телеметрия на приставке
- **WHEN** плагин подключён в Lampa на приставке, `request_telemetry_url` задан, Lampa перезапущена
- **THEN** `window.request_telemetry.state` становится `on`, запрос `fetch` к `cdn.jsdelivr.net` из страницы попадает в транспорт Faro событием `request` с хостом `cdn.jsdelivr.net` и статусом `200`, а события `request` с хостом сборщика в транспорт не попадают

### Requirement: Запросы к внешним хостам
При загрузке, до SDK, плагин SHALL перехватить `window.fetch` и `XMLHttpRequest.prototype`
(`open`, `send`) и по завершении каждого запроса к внешнему хосту отправить событие `request` с
атрибутами `method`, `host`, `path`, `status` (`"0"` при отказе соединения), `ms` и `view`.
Внешний хост — не `localhost`, не `127.0.0.0/8`, не из `10/8`, `172.16/12`, `192.168/16` и не хост
сборщика. До запуска Faro события SHALL копиться и уйти в порядке завершения сразу после
`initializeFaro`. Перехват MUST NOT менять результат запроса для вызывающего.

#### Scenario: Запросы до старта Faro
- **WHEN** до загрузки SDK завершились XHR `GET https://kinopoiskapiunofficial.tech/api/v2.2/films/301?x=1` со статусом `402`, затем `fetch('https://api.themoviedb.org/3/movie/1')` со статусом `200`, а затем SDK загрузился
- **THEN** сразу после `initializeFaro` вызван `pushEvent('request', …)` дважды по порядку: первый — `method` `GET`, `host` `kinopoiskapiunofficial.tech`, `path` `/api/v2.2/films/301`, `status` `"402"` и числовая строка `ms`; второй — `host` `api.themoviedb.org`, `status` `"200"`; `window.request_telemetry.pending` — `0`

#### Scenario: Внешний ли хост
- **WHEN** проверяются адреса с хостами `localhost`, `127.0.0.1`, `10.1.2.3`, `172.16.0.1`, `172.31.255.255`, `192.168.10.5`, хостом сборщика, а также `172.15.0.1`, `172.32.0.1`, `api.themoviedb.org`
- **THEN** внешними признаны только `172.15.0.1`, `172.32.0.1` и `api.themoviedb.org`

#### Scenario: Отказ соединения
- **WHEN** Faro запущен и `fetch('https://api.themoviedb.org/3/movie/1')` отклонён с ошибкой
- **THEN** отправлено событие `request` со `status` `"0"`, а вызывающий получил ту же ошибку

### Requirement: Путь без секретов
Атрибут `path` SHALL быть путём адреса без строки запроса, в котором каждый сегмент из 20 и более
символов `[A-Za-z0-9_-]` заменён на `:token`.

#### Scenario: Токен в пути
- **WHEN** завершился запрос `GET https://beta.l-vid.online/on/js/AbCdEfGhIjKlMnOpQrStUv12?x=1`
- **THEN** событие `request` несёт `path` `/on/js/:token`

### Requirement: Экран в событиях
Атрибут `view` SHALL быть `component` активности `Lampa.Activity.active()` в момент завершения
запроса, а если активности нет — пустой строкой.

#### Scenario: Запрос на экране
- **WHEN** Faro запущен, `Lampa.Activity.active()` возвращает `{component: 'category_full'}` и завершился внешний запрос
- **THEN** событие `request` несёт `view` `category_full`

### Requirement: Полифилы Chrome 66
До добавления тега SDK плагин SHALL определить `globalThis` и `Array.prototype.flatMap`, если их
нет, и MUST NOT заменять уже существующие.

#### Scenario: Полифилы
- **WHEN** в окне нет `globalThis` и `Array.prototype.flatMap`, а `Array.prototype.flat` определён
- **THEN** после запуска плагина `globalThis` — само окно, `[1, 2].flatMap(x => [x, x])` даёт `[1, 1, 2, 2]`, а `Array.prototype.flat` — та же функция, что до запуска
