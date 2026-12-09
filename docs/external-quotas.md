# Квоты внешних сервисов

Какие внешние сервисы зовёт Lampa на приставке, какой у них лимит, сколько мы расходуем, что
видно при исчерпании и как это заметить. Расход по WebView считается по данным плагина
`request-telemetry.js` (строка в таблице плагинов
[lampa-config-review.md](lampa-config-review.md)): каждое обращение к внешнему хосту уходит
событием `request` в Grafana Cloud (Frontend Observability, приложение `lampa`).

## Сервисы WebView

| Сервис (хост) | Кто зовёт | Лимит (первоисточник) | Наш расход по сценариям | Что видно при исчерпании | Как обнаружить |
| --- | --- | --- | --- | --- | --- |
| Кинопоиск, `kinopoiskapiunofficial.tech` | `kp_source.js`, `kp-reactions-fix.js` | <лимит> | <замер> | <по коду> | оповещение «Квота» |
| Прокси Кинопоиска, `cors.kp556.workers.dev` | `kp_source.js` при 429/451/0 | <лимит> | <замер> | <по коду> | оповещение «Квота» |
| TMDB | движок Lampa | ~40 запросов/с, при превышении `429` ([rate limiting](https://developer.themoviedb.org/docs/rate-limiting)); суточной квоты нет | <замер> | <по коду> | оповещение «Квота» |
| `localStorage` WebView | движок и плагины | 5 МиБ на origin, сверх — `QuotaExceededError` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)) | <замер> | <по коду> | замер через `tools/cdp.py` |

Сценарии: Главная, «Ещё», карточка, поиск; экран — атрибут `view` события (компонент активной
активности Lampa).

## Кинопоиск

Ключи API зашиты в `kp_source.js` и общие для всех его пользователей: квоту выедает и чужой
трафик, поэтому 402 может случиться без нашей правки.

На исчерпание квоты (дневной или общей) API отвечает `402`, на превышение 25 запросов/с — `429`
([OpenAPI](https://kinopoiskapiunofficial.tech/documentation/api/openapi.json), ответы
`/api/v2.2/films/{id}`). `kp_source.js` уходит на прокси `cors.kp556.workers.dev` с другим ключом
только при `429`, `451` или `status 0` (не таймаут); на `402` запрос падает без обхода до сброса
квоты. Оговорка: это верно, если `402` приходит с CORS-заголовками — иначе браузер отдаёт плагину
`status 0`, и прокси включается. Ответ `401` того же API несёт `Access-Control-Allow-Origin: *`;
для `402` это допущение до первого `402` в данных телеметрии.

Остаток квоты API показывает только по своему ключу (`GET /api/v1/api_keys/{apiKey}`). Общими
ключами `kp_source` его не запрашиваем: это использование чужого ключа в обход плагина.

## Сервисы вне WebView

- Синхронизация JacRed, сервисы трейлеров и новинок, их `run.log` и счётчики ошибок —
  [jacred-on-ugoos.md](jacred-on-ugoos.md).
- `429` TMDB у сервиса новинок — [спека torrent-news-service](../openspec/specs/torrent-news-service/spec.md);
  ~40 запросов/с и ~100 поисков на старт —
  [design torrent-news-row](../openspec/changes/archive/2026-12-05-torrent-news-row/design.md).

## Оповещения и запросы

Плагин включается ключом `request_telemetry_url` в `Lampa.Storage` со значением
`<URL сборщика>` (выдаёт приложение Faro в Grafana Cloud). Без ключа плагин пишет WARNING и ничего
не шлёт; если SDK не загрузился — ERROR, Lampa работает как обычно. Состояние —
`window.request_telemetry.state`: `loading`, `on`, `off` или `failed`. Откат — убрать запись
плагина из `plugins` и ключ из `Lampa.Storage` через `tools/cdp.py`.

Оповещения Grafana Cloud:

- **«Квота»** — события `request` со `status` `402` или `429` от любого хоста за 15 мин, порог > 0,
  хост — метка оповещения:

  ```logql
  <запрос>
  ```

- **«Нет данных»** — ни одного события приложения `lampa` за 48 ч (мёртвая телеметрия: недоступный
  jsDelivr, неверный URL или CORS-origin, исчерпанный бесплатный уровень). Пустой результат и
  ошибка запроса переводят правило в Alerting:

  ```logql
  <запрос>
  ```

Разбивка расхода по экрану, хосту и статусу (Explore):

```logql
<запрос>
```
