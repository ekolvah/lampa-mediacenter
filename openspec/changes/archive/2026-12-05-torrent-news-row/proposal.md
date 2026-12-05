## Why

Ряды Главной KP «Сейчас смотрят фильмы» и «Сейчас смотрят сериалы» берут состав из коллекции
Кинопоиска, а она обновляется редко. Фильм выходит в цифре, раздачи уже есть на трекерах, но в Lampa
его ещё долго не видно. Источник свежих раздач уже стоит на приставке: локальный JacRed раз в сутки
синхронизирует базу всех трекеров с `syncapi` (docs/jacred-on-ugoos.md). Нет способа спросить у
базы, что в ней появилось нового, и показать это на Главной.

**Наблюдения** записаны в #142 (замер 2026-12-05). Ниже то, на чём стоит этот план.

- В JacRed 3.7.2 на приставке есть `GET /sync/fdb/torrents?time=<FileTimeUtc>`. Он отдаёт тайтлы,
  изменённые после `time`, со всеми раздачами тайтла. Страница вмещает около 2000 раздач (≈4,7 МБ,
  ≈2 с).
- Эндпоинт работает только при `opensync: true`. Сейчас в `/opt/jacred/init.conf` стоят
  `"opensync": false` и `"listenip": "any"`, и `curl 'http://127.0.0.1:9117/sync/fdb/torrents?time=0'`
  отвечает `{"nextread":false,"collections":[]}`.
- Внешних клиентов у JacRed сейчас нет. В `/proc/net/tcp` у порта 9117 (`0x239D`) есть только сокет
  LISTEN, установленных соединений нет.
- Новинку определяет первая раздача 1080p+ без CAM/TS у фильма текущего или прошлого года с русским
  названием. Первая раздача тайтла вообще в основном шум. За 30 дней на 3+ трекерах таких фильмов
  98, за 14 дней 35, то есть около 17 в неделю.
- Сопоставление с TMDB по русскому названию и году находит 7 фильмов из 11. Поиск по оригинальному
  названию с годом ±1 добавляет ещё 3.
- История Lampa ограничена 100 записями: в app.min.js v1996077 стоит
  `Favorite.add('history', movie, 100)`. Сейчас в синхронизированной истории 116 записей: tmdb 54,
  KP 55, cub 7.

## Standard approach

- **Чтение изменений JacRed.** У JacRed есть штатный API синхронизации:
  https://github.com/jacred-fdb/jacred/blob/main/docs/api-reference/sync.mdx. По этой документации
  клиент повторяет запрос, пока `nextread`, и передаёт `fileTime` последней записи. Реализация в
  `Controllers/SyncController.cs` (`FdbTorrents`), https://github.com/jacred-fdb/jacred, при
  `!opensync || time==0` отвечает пустым списком. Тот же API используют другие экземпляры JacRed,
  когда синхронизируются друг с другом. Поэтому сервис читает его, а не внутренние файлы
  `Data/fdb` и `masterDb.bz`.
- **Поиск в TMDB.** Используется `search/movie` с `query`, `year` и `language`. Ограничения TMDB:
  около 40 запросов в секунду, на перегрузку ответ `429`, суточной квоты нет
  (https://developer.themoviedb.org/docs/rate-limiting). Некоммерческое использование бесплатно при
  указании источника (https://developer.themoviedb.org/docs/faq).
- **Готовое решение: none found.** Искали так:
  - `gh search code "sync/fdb/torrents"`. Клиенты этого API — `lampac-nextgen/lampac`
    (`Modules/JacRed/Engine/SyncCron.cs`), `YouROK/Torrs` (`db/dbsync.go`), `Sheinices/CrabIndex`,
    `trinity-aml/jacred-go`. Все они зеркалят базу целиком, а списка новинок не строит ни один.
  - `gh search repos "lampa plugin"` и `"lampa jacred"` (2026-12-05). Нашлись каталоги и
    плагины-источники (онлайн-балансеры, аниме, дорамы). Ряда свежих раздач из своего JacRed среди
    них нет.
- **Сервис рядом с плагином.** Образец — `tools/trailer_service.py`: `ThreadingHTTPServer` на
  loopback, внешние службы за `typing.Protocol`, автозапуск через `start.d/`.

## What Changes

- Новый сервис `tools/torrent_news.py` в Debian-chroot приставки. Он слушает `127.0.0.1:9119` и
  стартует через `tools/start.d/torrent-news.sh`.
- Сервис раз в час забирает у JacRed изменения с прошлого опроса, а при старте читает всё окно 30
  дней. По каждому фильму он держит в памяти дату первой качественной раздачи и число раздающих по
  трекерам, затем сопоставляет фильмы с TMDB своим ключом (design.md, решения 1–6).
- Сервис отдаёт `GET /news`: TMDB-карточки новинок за 30 дней на 3+ трекерах по убыванию суммы
  раздающих, с признаком устаревания.
- JacRed на приставке переходит на `opensync: true` и `listenip: 127.0.0.1`. Это правка конфигурации
  устройства и делается по конвенции снапшотов.
- Ключ TMDB лежит на приставке в `/opt/torrent-news/.env`. Его копируют туда из git-ignored `.env`
  репозитория командой `adb push`, ни в репозиторий, ни в логи ключ не попадает.
- `plugins/kp-reactions-fix.js` показывает в первой порции Главной KP ряд «Новинки на торрентах»
  сразу за «Сейчас смотрят сериалы». В ряду первые 20 фильмов списка, которых нет в истории.
  «Ещё» показывает весь список страницами по 20 и открытые фильмы не скрывает.
- Решения по открытым вопросам #142 записаны в design.md: N = 3 трекера, ряд из 20 фильмов, опрос раз
  в час, окно 30 дней. Правило «новое — первым» из #79 этому ряду не нужно, он и так свежий.
  Общее правило поиска TMDB (#54) не расширяется, у сервиса своё правило.

## Capabilities

### New Capabilities
- `torrent-news-service`: сервис на приставке, который собирает список новинок на торрентах из
  локального JacRed и сопоставляет их с TMDB.
- `kp-main-torrent-news-row`: ряд «Новинки на торрентах» на Главной KP и его «Ещё».

### Modified Capabilities
- `kp-main-new-release-rows`: в первую порцию Главной добавляется ряд «Новинки на торрентах». Меняются
  требования «Ряды новинок вместо рядов kp_source» и «Короткая первая порция».
- `kp-main-recommendations`: ряды рекомендаций теперь стоят за новым рядом, а не сразу за «Сейчас
  смотрят». Меняются требования «Ряды рекомендаций на Главной KP» и «Без просмотренного в рядах».

## Impact

- Добавлены файлы:
  - `tools/torrent_news.py`
  - `tools/start.d/torrent-news.sh`
  - `tests/test_torrent_news.py`
  - `tests/live/torrent-news.sh`
  - `tests/live/torrent-news/service.sh`, `tests/live/torrent-news/home.js`, `tests/live/torrent-news/more.js`
- Изменены файлы:
  - `plugins/kp-reactions-fix.js`
  - `tests/js/kp-reactions-fix.test.js`
  - `tests/live/kp-history-recs/main-recs.js`: рекомендации теперь стоят за рядом новинок на торрентах
  - `tests/live/lib.js`, `tests/live/kp-history-recs/lib.js`: `isTv`, `recKey`, `kpKeys` переезжают в общий `lib.js`
  - `scripts/ci_check.py`, `tests/test_ci_check.py`: шаблон `api_key=` в гейте `secrets`
  - `docs/quality-gates.md`: шаблон `api_key=` в описании гейта `secrets`
  - `docs/jacred-on-ugoos.md`: `opensync` и `listenip`, новый сервис, ключ TMDB, откат
  - `docs/lampa-config-review.md`: описание плагина
  - `CLAUDE.md`: строка о сервисе в списке документов
- Удалённых файлов нет. Новых Python-зависимостей нет, сервис использует только stdlib.
- Новый внешний домен: сервис ходит в `api.themoviedb.org`, куда Lampa на приставке уже ходит
  напрямую (spec `tmdb-access`).
- На устройстве:
  - правится `/opt/jacred/init.conf`;
  - добавляются `/opt/torrent-news/` и `/data/debian/root/start.d/torrent-news.sh`;
  - подключение плагина переводится на новый sha.
