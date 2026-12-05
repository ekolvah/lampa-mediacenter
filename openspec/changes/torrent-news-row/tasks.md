## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-news-row --planner Claude --implementer Claude`
  (tracking issue 142), дальше работа в `.claude/worktrees/torrent-news-row`.

## 1. RED

- [ ] 1.1 Заглушка `tools/torrent_news.py`: `JacRedFeed` и `TmdbSearch` как `typing.Protocol`,
  публичные функции и точка входа, каждая бросает `NotImplementedError`. Без неё тесты падают на
  сборке, а это не RED.
- [ ] 1.2 `tests/test_torrent_news.py`: двойники в памяти для `JacRedFeed` (очередь страниц или
  исключение на вызов, запись запрошенных `time`), `TmdbSearch` (ответы по паре `(query, year)`,
  исключение для «ошибки», счётчик вызовов) и часы-функция; лог — через `caplog`. Помощник собирает
  страницу так, как её отдаёт JacRed (design.md, Context): `{nextread, collections: [{Key, Value:
  {time, fileTime, torrents: {<url>: {trackerName, types, url, title, sid, createTime, name,
  originalname, relased, quality}}}}]}`, поля фильма у каждой раздачи. Тесты — по таблице
  «Scenario → test map» для `torrent-news-service`; HTTP-тесты поднимают сервер на свободном порту,
  как `tests/test_trailer_service.py`. `tests/test_ci_check.py`: отдельный тест
  `test_api_key_in_url_is_a_finding` — строка с `api_key=<32 hex>` в URL даёт находку с меткой
  «ключ API в URL» и без значения ключа (design.md, решение 2).
- [ ] 1.3 `tests/js/kp-reactions-fix.test.js`: двойник `Lampa.Reguest.silent` отвечает на
  `http://127.0.0.1:9119/news` опцией `news` (объект ответа или `{ status, statusText }` — ошибка),
  запросы пишутся в `calls.news`. По умолчанию — `{stale: null, results: []}`, чтобы
  существующие тесты первой порции не менялись. Помощник `newsFilms(n)` делает `n` TMDB-объектов с
  id 1..n. Тесты — по таблице для `kp-main-torrent-news-row` и изменённым сценариям
  `kp-main-new-release-rows` и `kp-main-recommendations`; у существующих тестов этих сценариев
  меняется только ожидание порядка рядов.
- [ ] 1.4 `agent-process check_red tests/test_torrent_news.py tests/test_plugin_js.py::test_plugin_js
  tests/test_ci_check.py::test_api_key_in_url_is_a_finding`, коммит RED.

## 2. JacRed на приставке

- [ ] 2.1 Снапшот `<дата>_jacred-opensync-loopback` по docs/snapshots-convention.md (`init.conf`).
  До правки повторить проверки design.md, решение 1: в `/proc/net/tcp` у `0x239D` нет установленных
  соединений не с `127.0.0.1`. Поставить `"opensync": true`, `"listenip": "127.0.0.1"`, перезапустить
  JacRed (`start.d/jacred.sh`). Проверка:
  `curl 'http://127.0.0.1:9117/sync/fdb/torrents?time=<now−1d FileTime>'` на приставке отдаёт
  коллекции; запрос со значением `fileTime` последней коллекции как `time` отдаёт следующую порцию
  без повторов, `nextread` ведёт себя как в sync.mdx; одна коллекция ответа имеет вид из design.md,
  Context (`Key`, `Value.torrents` — словарь по url, поля фильма у раздачи), иначе остановиться и
  поправить помощник 1.2 и решение 4; `curl http://192.168.10.5:9117/` с компьютера — отказ; поиск
  раздач в Lampa работает. Наблюдения — в `NOTES.md` снапшота.

## 3. Сервис

- [ ] 3.1 `tools/torrent_news.py`: реализации `JacRedFeed`/`TmdbSearch` на `urllib` с таймаутами
  60 с и 10 с, часы-функция, отбор раздач по их собственным полям, группировка по `name` + `relased`
  внутри и между `Key`, склейка, порядок (решения 3–5). Проверка: тесты `torrent-news-service` по
  критериям, склейке и порядку зелёные.
- [ ] 3.2 Опрос по курсору со страницами, состояние в памяти: замена фильмов `Key` новой коллекцией,
  пересчёт списка и уход из окна после каждого опроса, повтор через 5 минут после сбоя, перехват
  любой ошибки опроса с ERROR (решения 3, 4). Проверка: тесты опроса, окна и ошибок опроса зелёные.
- [ ] 3.3 Сопоставление с TMDB в два шага с запоминанием и повтором «не найден» через сутки, без URL
  в логе (решение 2). Проверка: тесты TMDB и «Ключ не в логе» зелёные.
- [ ] 3.4 `GET /news` на `127.0.0.1:9119` с `Access-Control-Allow-Origin: *` (решение 3), пустой
  список до первого опроса, 404, `stale` в момент ответа (решение 6), проверка ключа при старте (§VI), шапка модуля со ссылкой на
  docs/jacred-on-ugoos.md. Проверка: `python -m pytest tests/test_torrent_news.py`
  зелёный.
- [ ] 3.5 `tools/start.d/torrent-news.sh` по образцу `trailer-search.sh`: `/usr/bin/python3
  /opt/torrent-news/torrent_news.py` через `chroot-start.sh`. Проверка: `bash -n`.
- [ ] 3.6 `scripts/ci_check.py`: шаблон `api_key=` в `_DEVICE_SECRET_PATTERNS` (решение 2);
  docs/quality-gates.md: `api_key=` в строке гейта `secrets` (строка 41) и в абзаце о своих шаблонах
  (строка 73). Проверка: `python -m pytest tests/test_ci_check.py` зелёный. Коммит группы.

## 4. Плагин

- [ ] 4.1 `plugins/kp-reactions-fix.js`: общий `isWatched(id, tv)` из сборки набора в `recsGet`;
  порядок первой порции одним списком источников (NOW_WATCHING, новинки на торрентах, рекомендации);
  запрос `/news` в `mainPortion` как `wait.pending`, фильтр `isWatched(id, false)`, ожидание прохода
  по KP-истории для обоих рядов и « · неполный», `source: 'tmdb'`, сбой при ожидании 5 с
  (решение 7). Проверка: тесты ряда и
  изменённых сценариев зелёные.
- [ ] 4.2 «Ещё»: перехват `KP.list` — таблица «url → обработчик» для NOW_WATCHING и `torrent_news`;
  страницы по 20 из последнего ответа в переменной модуля, при пустой переменной — один запрос
  `/news`, ошибка в `onerror` и `console.error`; `source: 'tmdb'` ставит один разбор ответа `/news`,
  общий для ряда и «Ещё»; нарезка — общий с `recsPage` помощник (решения 7, 8). Проверка: тесты
  «Ещё» зелёные, в «torrent news more last page» и «torrent news more fetches once when empty»
  у карточек страницы `source === 'tmdb'`.
- [ ] 4.3 Сбой, пустой список, « · устарел» (решение 7), абзац «Новинки на торрентах» в шапке
  плагина. Проверка: `node --test tests/js/kp-reactions-fix.test.js` зелёный. Коммит группы.

## 5. Живые проверки и доки

- [ ] 5.1 `isTv`, `recKey` и `kpKeys` переезжают из `tests/live/kp-history-recs/lib.js` в
  `tests/live/lib.js`, чтобы ими пользовались оба каталога шагов. `tests/live/torrent-news.sh` на
  `tests/live/lib.sh`, шаги `home.js` и `more.js` — на `lines()` и `waitHome()` из `tests/live/lib.js`:
  - `service`: `tests/live/torrent-news/service.sh` через `adb shell` проверяет `/sync/fdb/torrents`
    с курсором «сейчас минус сутки» и `GET /news` по сценарию «Новинки на приставке»;
  - `lan`: `curl --max-time 5 http://192.168.10.5:9117/` с компьютера должен завершиться отказом;
  - `home` (`home.js`): после `restart_lampa` первая порция Главной KP по сценарию «Ряд на
    приставке», ни одной карточки из истории `tmdb`/`cub` и `kpKeys()`; «wait:» при « · неполный»
    повторяется вторым заходом, как в `main-recs.sh`;
  - `more` (`more.js`): 1-я страница «Ещё» совпадает с первыми 20 `results` ответа сервиса.

  Проверка: `bash -n tests/live/torrent-news.sh`, `node --check` для `home.js` и `more.js`.
- [ ] 5.2 `tests/live/kp-history-recs/main-recs.js`, проверка 1: рекомендации ищутся за последним
  рядом «Сейчас смотрят» или рядом с `url` `torrent_news`, если он есть (delta «Ряды на
  приставке» `kp-main-recommendations`). Проверка: `node --check`.
- [ ] 5.3 docs/jacred-on-ugoos.md: `opensync` и `listenip 127.0.0.1` в описании JacRed; раздел
  «Новинки на торрентах»: что делает сервис, что после старта ряд появляется через первый опрос,
  где лежит `.env` (как класть ключ `adb push`), автозапуск, что значат `stale` и Noty в Lampa, откат. docs/lampa-config-review.md:
  описание плагина. CLAUDE.md: строка о сервисе в описании docs/jacred-on-ugoos.md. Проверка:
  `python scripts/ci_check.py --only links`. Коммит группы.

## 6. Выкатка

- [ ] 6.1 Снапшот `<дата>_torrent-news-service`; `adb push tools/torrent_news.py` и
  `adb push .env` в `/data/debian/opt/torrent-news/`, `tools/start.d/torrent-news.sh` в
  `/data/debian/root/start.d/`, запуск. Проверка: в логе сервиса нет ERROR, нет значения ключа.
- [ ] 6.2 Во время начальной загрузки (~30 страниц) снимать `ps -o rss` процесса сервиса и
  `free`; пик RSS, время загрузки (столько после перезагрузки приставки нет ряда) и, после
  ближайшего суточного синка JacRed, число страниц и коллекций первого опроса — в `NOTES.md`
  снапшота. Если пик больше 150 МБ — остановиться
  и вернуть вопрос в design.md, решение 4. Проверка: шаг `service` `tests/live/torrent-news.sh`
  зелёный.
- [ ] 6.3 Снапшот `<дата>_kp-reactions-fix-<sha>`, подключение плагина на sha ветки, перезапуск Lampa.
  Проверка: `bash tests/live/torrent-news.sh` и `bash tests/live/main-recs.sh` зелёные; по
  CLAUDE.md — рестарт процесса и `screencap` Главной (вёрстка ряда).

## 7. Verify

- [ ] 7.1 `/simplify`, коммит его правок.
- [ ] 7.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 8. Deliver

- [ ] 8.1 `agent-process archive_change torrent-news-row`, `gh pr create --title "feat:
  torrent-news-row" --body-file <report>`, `gh pr merge <PR> --auto --squash`,
  `agent-process wait_for_pr <PR>`.

## Scenario → test map

Тесты Python — `tests/test_torrent_news.py`, тесты JS — `tests/js/kp-reactions-fix.test.js`.

| Capability | Scenario | Test |
| --- | --- | --- |
| torrent-news-service | Чтение страницами | `test_poll_reads_pages_until_nextread_false` |
| torrent-news-service | Первый запуск | `test_first_poll_starts_30_days_back` |
| torrent-news-service | Экранка не в счёт | `test_cam_release_not_quality` |
| torrent-news-service | Исключённый трекер и низкое качество не в счёт | `test_excluded_tracker_and_low_quality_not_counted` |
| torrent-news-service | Новинка на трёх трекерах | `test_movie_on_three_trackers_is_news` |
| torrent-news-service | Мало трекеров | `test_two_trackers_not_news` |
| torrent-news-service | Первая качественная раздача старше 30 дней | `test_first_quality_release_older_than_window` |
| torrent-news-service | Фильм вышел из окна | `test_film_leaves_window_without_new_collections` |
| torrent-news-service | Раздача сериала не в счёт | `test_series_release_not_counted` |
| torrent-news-service | Старый год, нет русского названия | `test_old_year_and_latin_name_not_news` |
| torrent-news-service | Два года под одним ключом | `test_one_key_two_years_are_two_films` |
| torrent-news-service | Варианты названия с «ё» | `test_name_variants_merged` |
| torrent-news-service | Разные названия, один TMDB-тайтл | `test_same_tmdb_id_listed_once` |
| torrent-news-service | Вес по лучшей раздаче трекера | `test_order_by_best_sid_per_tracker` |
| torrent-news-service | Найден по русскому названию | `test_tmdb_match_by_ru_title` |
| torrent-news-service | Найден по оригинальному названию | `test_tmdb_match_by_original_title_skips_undated` |
| torrent-news-service | Не найден | `test_tmdb_not_found_warns_and_retries_after_day` |
| torrent-news-service | Ошибка TMDB | `test_tmdb_error_logs_and_marks_stale` |
| torrent-news-service | Найденное не ищется повторно | `test_tmdb_match_remembered` |
| torrent-news-service | Список отдан | `test_news_returns_list_with_cors` |
| torrent-news-service | Список ещё не собран | `test_news_empty_before_first_poll`, `test_unknown_path_404` |
| torrent-news-service | Только loopback | `test_server_listens_on_loopback_9119` |
| torrent-news-service | JacRed не отвечает | `test_failed_poll_keeps_list_marks_stale_retries_in_5_min` |
| torrent-news-service | Непредвиденная ошибка опроса | `test_unexpected_poll_error_caught` |
| torrent-news-service | Опрос завис | `test_stale_when_last_poll_older_than_2h` |
| torrent-news-service | Изменений нет двое суток | `test_no_collections_48h_marks_stale` |
| torrent-news-service | Нет ключа | `test_missing_key_exits_nonzero` |
| torrent-news-service | Ключ не в логе | `test_key_not_in_error_log` |
| torrent-news-service | Снаружи JacRed недоступен | `tests/live/torrent-news.sh`, шаг `lan` |
| torrent-news-service | Изменения отдаются на приставке | `tests/live/torrent-news.sh`, шаг `service` |
| torrent-news-service | Новинки на приставке | `tests/live/torrent-news.sh`, шаг `service` |
| kp-main-torrent-news-row | Ряд за «Сейчас смотрят» | «torrent news row after now watching» |
| kp-main-torrent-news-row | Запрос к сервису | «torrent news requested once» |
| kp-main-torrent-news-row | Открытый из ряда фильм ушёл | «torrent news skips watched tmdb» |
| kp-main-torrent-news-row | Фильм, открытый из Кинопоиска | «torrent news skips watched kp» |
| kp-main-torrent-news-row | Сериал с тем же id не скрывает фильм | «torrent news keeps movie with tv id» |
| kp-main-torrent-news-row | Всё открыто | «torrent news all watched: no row» |
| kp-main-torrent-news-row | Проход по истории не успел | «torrent news incomplete after deadline» |
| kp-main-torrent-news-row | Последняя страница | «torrent news more last page» |
| kp-main-torrent-news-row | Открытый фильм в «Ещё» на месте | «torrent news more keeps watched» |
| kp-main-torrent-news-row | «Ещё» без ответа в памяти | «torrent news more fetches once when empty» |
| kp-main-torrent-news-row | «Ещё» без ответа, сервис не ответил | «torrent news more fetch failed: onerror» |
| kp-main-torrent-news-row | Сервис не ответил | «torrent news failed: noty and error» |
| kp-main-torrent-news-row | Сервис не ответил за 5 с | «torrent news timeout: noty and error» |
| kp-main-torrent-news-row | Ответ не того вида | «torrent news failed: noty and error» (`{}`) |
| kp-main-torrent-news-row | Пустой список | «torrent news empty: warn only» |
| kp-main-torrent-news-row | Список устарел | «torrent news stale title» |
| kp-main-torrent-news-row | Ряд на приставке | `tests/live/torrent-news.sh`, шаги `home`, `more` |
| kp-main-new-release-rows | Ряды kp_source заменены | «kp rows replaced» (ожидание по delta) |
| kp-main-new-release-rows | Запрос ряда | «new release row url» (без изменений) |
| kp-main-new-release-rows | «Ещё» ряда новинок | «new release row url» (без изменений) |
| kp-main-new-release-rows | Первая порция дополнена | «short first portion padded» (без изменений: `news` по умолчанию пуст) |
| kp-main-new-release-rows | Рядов нет совсем | «empty main calls onerror» (без изменений: `news` по умолчанию пуст) |
| kp-main-recommendations | Два ряда за «Сейчас смотрят» | «recs rows after now watching» (без изменений: `news` по умолчанию пуст) |
| kp-main-recommendations | Ряд «Сейчас смотрят» без новинок | «recs rows keep place of hidden row» (ожидание по delta) |
| kp-main-recommendations | Рядов «Сейчас смотрят» нет | «recs rows first without now watching» (без изменений: `news` по умолчанию пуст) |
| kp-main-recommendations | Не больше 40 карточек | «recs row capped at 40, pages counted» (без изменений) |
| kp-main-recommendations | «Ещё» ряда сериалов | «recs tv more opens core screen» (без изменений) |
| kp-main-recommendations | Проход закончился после прихода порции | «main waits for history pass», «two mains wait for one pass» (без изменений) |
| kp-main-recommendations | Проход уже закончился | «main not delayed after pass» (без изменений) |
| kp-main-recommendations | Проход не успел | «recs incomplete after deadline» (без изменений) |
| kp-main-recommendations | Ряды на приставке | `tests/live/main-recs.sh`, шаг `main-recs` (ожидание по delta, задача 5.2) |
