## Why

Карточки источника `KP` не открываются, а ряды Главной, собранные из Кинопоиска, пустеют: его API
(`kinopoiskapiunofficial.tech`) перестал отвечать. Источник не нужен: смотрят только торренты, новинки
приходят с торрент-серверов, рекомендации — из истории просмотров.

**Воспроизведение** (2026-12-26, плагин @cfaf370, приставка): закладка «Айда!» `KP_7283766` — `KP.full`
заканчивается `onerror` (status 0, timeout) через 40 007 мс. Прямой запрос к API не получает ответа ни с
приставки, ни с ПК, ни с 8 узлов check-host.net; TMDB с приставки отвечает за 164 мс. Телеметрия: 82
оборванных запроса к API за 23–25 декабря и 46 за 26-е, ответов 402, 403 и 429 нет — это не бан и не квота.

**Причина.** Всё, что делает источник `KP`, держится на одном стороннем API без замены: карточка — до 7
последовательных запросов по 20 с, ряды Главной — его списки, id тайтла — его же (`KP_<n>`). Чтобы один
фильм из двух источников считался одним, плагин ищет пары через тот же API. Тайтлы при этом есть в TMDB:
сухая сверка сопоставила 88 из 88 KP-карточек закладок и истории.

## What Changes

- Главную строит источник `tmdb`: «Новинки на торрентах», «Новые сезоны на торрентах», «Рекомендуем
  посмотреть фильмы», «Рекомендуем посмотреть сериалы». Под ними при прокрутке идут
  штатные ряды Lampa («Сейчас смотрят», «Сегодня в тренде» и дальше) без открытого и просмотренного.
- **BREAKING** Прежних рядов «Сейчас смотрят», «Топ новинок» и жанровых рядов новинок больше нет: это списки
  Кинопоиска.
- Открытая карточка `tmdb` или `cub` показывает рейтинг Кинопоиска, если он есть у CUB. Карточка его не
  ждёт: метка появляется, когда пришёл ответ.
- Плагин не обращается к источнику `KP`: ни карточка, ни ряды, ни поиск пары, ни рекомендации по
  KP-истории, ни схлопывание закладок. Скрытие открытого работает по TMDB id.
- Данные на приставке переносятся один раз: закладки и история `KP` — на карточки TMDB, реакции — на
  ключи TMDB id, память открытого дополняется TMDB id. После переноса `kp_source.js` выключается.
- План заменяет прежний план этой же задачи, `kp-card-without-kinopoisk`: без карточек `KP` он не нужен.

## Capabilities

### New Capabilities
- `card-ratings`: рейтинг Кинопоиска на открытой карточке TMDB.

### Modified Capabilities
- `kp-main-new-release-rows`: удаляется.
- `now-watching-new-releases`: удаляется.
- `kp-history-recommendations`: удаляется.
- `favorites-across-sources`: удаляется.
- `kp-main-recommendations`: Главная источника `tmdb`: свои ряды, под ними штатные; без прохода по
  KP-истории.
- `kp-main-torrent-news-row`: ряд первый на Главной.
- `kp-main-torrent-seasons-row`: сценарии без Главной `KP`.
- `kp-main-opened-movies`: память и скрытие без поиска Кинопоиска.
- `kp-main-opened-series`: то же для сериалов.
- `kp-card-trailers`: трейлеры карточек `tmdb` и `cub`, без поиска тайтла.
- `card-season-badge`: сезон по id карточки, без поиска тайтла.
- `card-buttons`, `card-torrent-filter`: живые сценарии на карточках и Главной TMDB.

## Impact

Правятся:
- `plugins/kp-reactions-fix.js`
- `tests/js/kp-reactions-fix.test.js`, `tests/js/live-lib.test.js`
- `tests/live/lib.js`, `tests/live/lib.sh`
- `tests/live/main-recs.sh`, `tests/live/kp-trailers.sh`, `tests/live/kp-trailers/lib.js`,
  `tests/live/kp-trailers/open-card.js`, `tests/live/kp-trailers/open-card-season.js`
- `tests/live/opened-movies.sh`, `tests/live/opened-movies/rows.js`, `tests/live/opened-series.sh`
- `tests/live/season-badge.sh`, `tests/live/season-badge/bookmarks.js`, `tests/live/season-badge/home.js`,
  `tests/live/season-badge/lib.js`
- `tests/live/torrent-news.sh`, `tests/live/torrent-news/home.js`
- `tests/live/hide-cards/lib.js`, `tests/live/hide-cards/queue-cold.js`
- `docs/external-quotas.md`, `docs/lampa-config-review.md`, `docs/jacred-on-ugoos.md`, `tools/README.md`,
  `CLAUDE.md`

Добавляются:
- `tests/live/main-recs/rows.js` (вместо `tests/live/kp-history-recs/main-recs.js`),
  `tests/live/main-recs/stock.js`
- `tests/live/kp-trailers/rating.js`, шаг `kp-trailers.sh`

Удаляются:
- `tests/live/favorites.sh`, `tests/live/favorites/one-card.js`
- `tests/live/kp-history-recs.sh`, `tests/live/kp-history-recs/*`
- `tests/live/now-watching.sh`, `tests/live/now-watching/*`
- `tests/live/main-rows.sh`, `tests/live/main-rows/*`
- `tests/live/kp-trailers/open-card-no-imdb.js`, `tests/live/kp-trailers/open-card-no-title.js`

На приставке: ссылка на плагин, `source`, закладки и история, `mine_reactions`, `kp_opened_movies`,
`kp_opened_series`, `kp_now_watching_seen`, список плагинов. В Grafana: дашборд `lampa-quotas`
(design.md, Migration Plan).
