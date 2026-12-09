# Квоты внешних сервисов

Какие внешние сервисы зовёт Lampa на приставке, какой у них лимит, сколько мы расходуем, что
видно при исчерпании и как это заметить. Расход по WebView считается по данным плагина
`request-telemetry.js` (строка в таблице плагинов
[lampa-config-review.md](lampa-config-review.md)): каждое обращение к внешнему хосту уходит
событием `request` в Grafana Cloud (Frontend Observability, приложение `lampa`).

## Сервисы WebView

| Сервис (хост) | Кто зовёт | Лимит (первоисточник) | Наш расход по сценариям | Что видно при исчерпании | Как обнаружить |
| --- | --- | --- | --- | --- | --- |
| Кинопоиск, `kinopoiskapiunofficial.tech` | `kp_source.js`, `kp-reactions-fix.js` | новым ключам — 500 запросов в сутки ([главная сервиса](https://kinopoiskapiunofficial.tech/)), 25 запросов/с ([OpenAPI](https://kinopoiskapiunofficial.tech/documentation/api/openapi.json)); лимит зашитых в `kp_source.js` ключей неизвестен — его видит только владелец ключа | Главная после рестарта 27 (`/films` 16, `/films/collections` 10, `/films/filters` 1); «Ещё» 0; карточка KP 5, карточка tmdb 0; поиск 1 | см. [Кинопоиск](#кинопоиск) | дашборд, панель «402/429» |
| Прокси Кинопоиска, `cors.kp556.workers.dev` | `kp_source.js` при 429/451/0 | неизвестен: у прокси свой зашитый ключ Кинопоиска, лимиты владельца прокси не опубликованы | 0 во всех сценариях | то же, что у Кинопоиска | дашборд, панель «402/429» |
| TMDB | движок Lampa | ~40 запросов/с, при превышении `429` ([rate limiting](https://developer.themoviedb.org/docs/rate-limiting)); суточной квоты нет | Главная 27; «Ещё» 1; карточка tmdb 5, карточка KP 0; поиск 10 и ещё 3 у зеркала `tmdb.cub.best` | запрос падает с `429` | дашборд, панель «402/429» |
| `localStorage` WebView | движок и плагины | 5 МиБ на origin, сверх — `QuotaExceededError` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)) | 1 136 652 символа в 161 ключе на Главной (на 2026-11-21 — 0.43M); из них `kp_recs_movie` и `kp_recs_tv` — по 0.39M | запись в `Lampa.Storage` не сохраняется | замер через `tools/cdp.py` |

Замер 2026-12-09, плагин `request-telemetry.js` @7e57471, одна сессия на приставке: Главная KP
после рестарта до 18-го ряда, «Ещё» у «Сейчас смотрят фильмы», карточка KP и карточка tmdb, поиск
«Дюна»; экран — атрибут `view` события (компонент активной активности Lampa: `main`,
`category_full`, `full`; поиск — оверлей, его запросы идут с `view` экрана под ним). Прочие хосты за ту
же сессию: `cub.best` (аккаунт, реакции, реклама) — 13 на Главной и 2–4 на карточку;
`beta.l-vid.online` — 7 на Главной и 1 на карточку или поиск, из них `/api/auth/whoami` и
`/api/user/info` отвечают `429` почти при каждом старте; `lampa.mx/personal.lampa` — `404` на
каждый старт. Heap WebView на Главной — 11.9 МБ.

## Запас

- **Кинопоиск.** Холодная Главная — 27 запросов, карточка KP — 5, поиск — 1. Вечер на 3 запуска,
  20 карточек и 5 поисков — ~190 запросов: треть суточной квоты нового ключа. Ключ общий с
  остальными пользователями `kp_source.js` и его лимит неизвестен, поэтому запас по нашим
  цифрам не оценить; `402` видно на дашборде.
- **TMDB.** Суточной квоты нет; пик — 10 запросов на поиск, далеко от ~40/с.
- **`localStorage`.** 1.14M символов из ~5M; за 18 дней рост с 0.43M, почти целиком
  `kp_recs_*`. При таком темпе потолок не близок, но рост стоит ограничить.
- **Grafana Cloud.** Бесплатный уровень — 50 ГБ логов в месяц с хранением 14 дней и 50 тыс.
  сессий Frontend Observability в месяц ([тарифы](https://grafana.com/pricing/)). Сессия замера —
  242 события, 233 КБ: даже 10 таких сессий в день — ~70 МБ в месяц.

Вывод на 2026-12-09: запас достаточен, мер нет. Единственный растущий расход — `kp_recs_*` в
`localStorage`; ограничить его — отдельной задачей, если при следующем замере рост продолжится.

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

Что видно при `402`: запросы `kp_source.js` тихие (`network.silent`, `kp_source.js` стр. 86–102),
уведомления нет. Ряд Главной KP, у которого не пришла ни одна страница, не показывается
([kp-reactions-fix.js:811](../plugins/kp-reactions-fix.js#L811)); если не собрался ни один ряд,
Главная KP получает ошибку вместо рядов ([kp-reactions-fix.js:1259](../plugins/kp-reactions-fix.js#L1259));
карточка KP не открывается — ошибка `kp_source` уходит движку как есть
([kp-reactions-fix.js:647](../plugins/kp-reactions-fix.js#L647)). Номера строк `kp_source.js` — по
[nb557.github.io/plugins/kp_source.js](https://nb557.github.io/plugins/kp_source.js) на 2026-12-09.

Остаток квоты API показывает только по своему ключу (`GET /api/v1/api_keys/{apiKey}`). Общими
ключами `kp_source` его не запрашиваем: это использование чужого ключа в обход плагина.

## Сервисы вне WebView

- Синхронизация JacRed, сервисы трейлеров и новинок, их `run.log` и счётчики ошибок —
  [jacred-on-ugoos.md](jacred-on-ugoos.md). Лимит сервера синхронизации в
  [README JacRed](https://github.com/jacred-fdb/jacred) не указан.
- `yt-dlp` (трейлеры): YouTube ограничивает гостевые сессии ~300 видео в час, сверх — «This
  content isn't available, try again later»
  ([вики yt-dlp, раздел YouTube](https://github.com/yt-dlp/yt-dlp/wiki/Extractors)).
- `429` TMDB у сервиса новинок — [спека torrent-news-service](../openspec/specs/torrent-news-service/spec.md);
  ~40 запросов/с и ~100 поисков на старт —
  [design torrent-news-row](../openspec/changes/archive/2026-12-05-torrent-news-row/design.md).

Поток по `run.log` с перезагрузки 2026-12-08 22:02 до 2026-12-09 06:30 (логи живут до перезагрузки,
сутки целиком не набираются): JacRed — один цикл синхронизации, 822952 торрента за 56 мин, без
отказов сервера; сервис новинок — 8 опросов, ни одного `429` TMDB, одна ошибка `Connection refused`
от JacRed в первую секунду после старта; сервис трейлеров — ни одной ошибки.

## Телеметрия и дашборд

Плагин включается ключом `request_telemetry_url` в `Lampa.Storage` со значением
`<URL сборщика>` (выдаёт приложение Faro в Grafana Cloud). Без ключа плагин пишет WARNING и ничего
не шлёт; если SDK не загрузился — ERROR, Lampa работает как обычно. Состояние —
`window.request_telemetry.state`: `loading`, `on`, `off` или `failed`. Откат — убрать запись
плагина из `plugins` и ключ из `Lampa.Storage` через `tools/cdp.py`.

Оповещений нет: расход смотрят на дашборде Grafana Cloud «Lampa: квоты внешних сервисов»
(uid `lampa-quotas`), когда это нужно. Панели и их LogQL (метки `app_id="626"`, `kind="event"`;
поля события — после `| logfmt`):

- **Кинопоиск, запросов за 24 ч** — светофор: жёлтый от 300, красный от 450 (лимит нового
  ключа — 500):

  ```logql
  sum(count_over_time({app_id="626", kind="event"} | logfmt | event_name="request"
    | event_data_host="kinopoiskapiunofficial.tech" [24h]))
  ```

- **402/429 Кинопоиска, прокси, TMDB за период** — красный при > 0. `beta.l-vid.online` сюда не
  входит: его `429` на `/api/auth/*` и `/api/user/info` приходит почти при каждом старте и с
  квотами не связан:

  ```logql
  sum(count_over_time({app_id="626", kind="event"} | logfmt | event_name="request"
    | event_data_status=~"402|429"
    | event_data_host=~"kinopoiskapiunofficial.tech|cors.kp556.workers.dev|api.themoviedb.org" [$__range]))
  ```

- **Событий телеметрии за 48 ч** — красный при 0: телеметрия молчит (приставка выключена,
  недоступен jsDelivr, неверный URL или CORS-origin, исчерпан бесплатный уровень):

  ```logql
  sum(count_over_time({app_id="626"}[48h]))
  ```

- **Запросы по хостам** и **ответы не 2xx по хостам и статусам** — столбцы во времени,
  `sum by (event_data_host)` и `sum by (event_data_host, event_data_status)` с
  `| event_data_status!~"2.."` по `[$__auto]`.
- **Расход за период по экрану, хосту и статусу** — таблица:

  ```logql
  sum by (event_data_view, event_data_host, event_data_status) (count_over_time({app_id="626", kind="event"}
    | logfmt | event_name="request" [$__range]))
  ```

По путям одного хоста — в Explore, `sum by (event_data_path)` с фильтром `| event_data_host="<хост>"`.
