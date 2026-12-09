## Why

Медиацентр зависит от внешних сервисов с лимитами (issue #160). Нигде не записано, сколько стоит
в запросах каждый наш сценарий и какой у нас запас. Новые фичи (#158: добор карточек в рядах)
оцениваются вслепую. Исчерпание лимита выглядит как поломка: пустые ряды, нет рейтинга, нет
трейлеров.

Наблюдения при подготовке плана (2026-12-08):

- **API Кинопоиска отвечает на исчерпание квоты 402, а `kp_source` уходит на прокси только при
  429/451.** В OpenAPI сервиса (https://kinopoiskapiunofficial.tech/documentation/api/openapi.json,
  ответы `/api/v2.2/films/{id}`): `402` — «Превышен лимит запросов(или дневной, или общий)»,
  `429` — «Общий лимит - 25 запросов в секунду». В `get()` плагина
  (https://nb557.github.io/plugins/kp_source.js, скачан 2026-12-08) прокси
  `cors.kp556.workers.dev` с другим ключом включается при
  `a.status == 429 || a.status == 451 || a.status == 0 && a.statusText !== 'timeout'`, иначе
  `onerror(a, c)`. Значит, когда кончается суточная квота общего ключа, запросы KP падают без
  обхода до сброса квоты. `docs/lampa-config-review.md` (~стр. 294) говорит, что от этого спасает
  прокси-фолбэк. Оговорка: вывод верен, только если 402 доходит до страницы с CORS-заголовками;
  иначе браузер отдаёт плагину `status 0`, а при нём прокси включается. Наблюдение 2026-12-08:
  `curl -i -H 'Origin: http://lampa.mx' -H 'X-API-KEY: <неверный>'
  https://kinopoiskapiunofficial.tech/api/v2.2/films/301` → `401` с
  `Access-Control-Allow-Origin: *`; что 402 несёт те же заголовки — допущение до первого 402 в
  данных.
- **Остаток квоты виден только своему ключу:** `GET /api/v1/api_keys/{apiKey}` (тот же OpenAPI).
- **TMDB: суточной квоты нет.** https://developer.themoviedb.org/docs/rate-limiting: лимит
  «somewhere in the 40 requests per second range», при превышении — `429`.
- **`localStorage`: 5 МиБ на origin, при превышении `QuotaExceededError`.**
  https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria.
- **Разовый замер не отвечает на вопрос.** Замер #158 (24 GET к API на полную Главную) сделан
  разовым скриптом по CDP; ключи `kp_source` общие, квоту выедает чужой трафик, и 402 случится без
  нашей правки. Нужен постоянный сигнал.
- **Готовый приёмник и SDK есть: Grafana Faro работает в WebView приставки** (проба 2026-12-09,
  подробности — design.md, решения 2–5). В стеке Grafana Cloud пользователя включён Frontend
  Observability (`grafana-kowalski-app` 1.81.0), источник `grafanacloud-logs` (Loki) на месте;
  приложения Faro (и URL сборщика) ещё нет.

## What Changes

- Новый плагин `plugins/request-telemetry.js`: при загрузке сразу перехватывает fetch и XHR страницы,
  грузит закреплённый Faro SDK с проверкой целостности (SRI) и шлёт в Grafana Cloud каждый запрос
  Lampa к внешнему хосту — метод, хост, путь без строки запроса, статус, длительность — и экран
  Lampa, на котором он сделан. URL сборщика — в `Lampa.Storage`, не в репозитории. Нет URL или не
  загрузился SDK — WARNING/ERROR в консоли, Lampa работает.
- Подключение на приставке первым в списке `plugins`, по конвенции снапшотов; приложение Faro в
  Grafana Cloud заводит пользователь.
- Дашборд Grafana Cloud: 402/429 Кинопоиска, его прокси и TMDB, события телеметрии за 48 ч, расход
  Кинопоиска за сутки, разбивки по хосту, статусу и экрану. Оповещений нет — решение пользователя.
- Новый документ `docs/external-quotas.md`: для каждого сервиса — лимит со ссылкой на
  первоисточник, наш расход по сценариям и экранам (из данных Faro), что видно при исчерпании, как
  обнаружить; запросы LogQL панелей дашборда. Сервисы вне WebView (TMDB у сервиса новинок,
  синхронизация JacRed, `yt-dlp`) — ссылками на записанные факты и счётчики в логах.
- `docs/lampa-config-review.md`: строка о риске KP — 402 обхода не имеет; новый плагин — в
  таблице плагинов.
- Меры при малом запасе (свой ключ Кинопоиска, кеш ответов) — по результатам, отдельными issues.

## Capabilities

### New Capabilities

- `request-telemetry`: отправка в Grafana Faro каждого запроса Lampa к внешнему хосту (метод,
  хост, путь, статус, экран) с видимым отказом при отсутствии настройки или загрузки.

### Modified Capabilities

нет

## Impact

Добавляются:

- `plugins/request-telemetry.js`
- `tests/js/request-telemetry.test.js`
- `tests/live/request-telemetry.sh`, `tests/live/request-telemetry/started.js`
- `docs/external-quotas.md`

Правятся:

- `CLAUDE.md` — строка о `docs/external-quotas.md` в списке документов
- `docs/lampa-config-review.md` — строка о риске KP (~стр. 294: ссылка на стр. ~270 и новый док),
  строка о `request-telemetry.js` в таблице плагинов (~стр. 135)

Удаляемых файлов нет. На приставке меняется список `plugins` и добавляется ключ
`request_telemetry_url` в `Lampa.Storage` — со снапшотом по docs/snapshots-convention.md. В
Grafana Cloud добавляются приложение Faro (заводит пользователь) и дашборд.
Новых зависимостей в репозитории нет: SDK грузится в WebView с jsDelivr по закреплённой версии и
хешу.
