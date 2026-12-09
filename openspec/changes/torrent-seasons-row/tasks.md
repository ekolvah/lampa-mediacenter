## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-seasons-row --planner Claude --implementer Claude`
  (tracking issue 157), дальше работа в `.claude/worktrees/torrent-seasons-row`.

## 1. RED

- [ ] 1.1 `tests/test_torrent_news.py`: двойник `FakeTmdb` получает `search_tv(query)` и
  `tv(series_id)` со счётчиком вызовов (решение 5), помощник раздачи сериала с `seasons`. Тесты
  сервиса по таблице «Scenario → test map»; тесты ряда фильмов не меняются.
- [ ] 1.2 `tests/js/kp-reactions-fix.test.js`: в двойнике ответ сервиса по умолчанию
  `{ stale: null, results: [], seasons: [] }`, `seasons: []` в `newsOf` и в ответе «kp rows
  replaced» (он же проверяет место ряда сезонов при непустом `seasons`), тест «torrent news failed:
  noty and error» на `{}` — один Noty на оба ряда; константы `SEASONS_ROW`, `SEASONS_LIST =
  'torrent_seasons'`, `SEASONS_OPENED = 'kp_torrent_seasons_opened'`. Тесты ряда фильмов и памяти
  `kp_opened_movies` (#161) не меняются. Тесты по таблице на
  помощниках `row`, `fullList`, `openSource`, `c.main()`, `setsOf`, `warnedWith`.
- [ ] 1.3 `agent-process check_red tests/test_torrent_news.py tests/test_plugin_js.py::test_plugin_js`,
  коммит RED.

## 2. Сервис

- [ ] 2.1 `tools/torrent_news.py`: запись `Releases` и вид списка `Kind` (решение 3): отбор,
  ключ записи, поиск, ключ склейки; виды «фильмы» (нынешнее поведение) и «сезоны» (`SERIES_TYPES` =
  `serial`, `multserial`, `docuserial`, `tvshow`; пак — каждому сезону, пустой `seasons` — 1).
  Один проход коллекции с `_quality`; память записей и сопоставлений по виду, `_merged` чистит обе.
  Проверка: `python -m pytest tests/test_torrent_news.py`.
- [ ] 2.2 `HttpTmdb._get` и `search_tv`/`tv` (решение 5); `_search` с полями вида; сопоставление
  сезона: дата сезона 1 из `first_air_date`, 2+ из `tv/{id}`, порог −60 дней, перебор кандидатов,
  окончательный отказ по старой дате, кэш запросов на один `_rebuild` (решение 4). Проверка:
  `python -m pytest tests/test_torrent_news.py`.
- [ ] 2.3 `answer()` отдаёт `seasons: [{season, card}]`, пустой до первого опроса; общий `stale`.
  Проверка: `python -m pytest tests/test_torrent_news.py`. Коммит группы.

## 3. Плагин

- [ ] 3.1 `plugins/kp-reactions-fix.js`: описания торрент-рядов (решение 6); `fetchNews` хранит
  весь ответ; строитель торрент-рядов и `torrentList(spec)` вместо `newsRows`/`newsList`; источник
  `mainPortion` между `rows.build` и `recsRows`; `listHandlers` по `url` описаний.
- [ ] 3.2 Память `kp_torrent_seasons_opened` (решение 7): чтение с `console.warn` на не массив,
  запись из обёртки `full` при методе `tv`. Абзац шапки плагина про ряд сезонов.
  Проверка: `node --test tests/js/kp-reactions-fix.test.js`. Коммит группы.

## 4. Живая проверка и доки

- [ ] 4.1 `tests/live/torrent-news/more.js` принимает поле ответа и `url` ряда, новый
  `tests/live/torrent-news/opened.js` — открытый сезон (решение 8); `tests/live/torrent-news.sh`
  запускает `more` для обоих рядов и шаг `opened`, `home` проверяет место ряда сезонов; `service.sh` проверяет `seasons` (целый
  `season`, у карточки `id` и `name`). `tests/live/lib.js`: `SEASONS_URL = 'torrent_seasons'`;
  `tests/live/kp-history-recs/main-recs.js`: ряды рекомендаций за последним из «Сейчас смотрят»,
  `NEWS_URL` и `SEASONS_URL`. Проверка: `node --check tests/live/kp-history-recs/main-recs.js`, `bash -n tests/live/torrent-news.sh`,
  `node --check tests/live/torrent-news/opened.js tests/live/torrent-news/more.js`.
- [ ] 4.2 docs/jacred-on-ugoos.md (сервис новинок: поле `seasons`, `tv/{id}`) и
  docs/lampa-config-review.md (описание плагина: ряд сезонов, ключ `kp_torrent_seasons_opened`).
  Проверка: `python scripts/ci_check.py --only links`. Коммит группы.

## 5. Verify

- [ ] 5.1 `/simplify`, коммит его правок.
- [ ] 5.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 6. Deliver

- [ ] 6.1 `agent-process archive_change torrent-seasons-row`, `gh pr create --draft --title "feat:
  torrent-seasons-row" --body-file <report>` (живая проверка в теле — ожидает разрешения
  пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 6.2 После архива, без отметки в репозитории; только после разрешения пользователя: снапшот
  `<дата>_torrent-seasons-row` (прежний `/opt/torrent-news/torrent_news.py` и sha плагина),
  замена файла сервиса и перезапуск, подключение плагина на sha ветки, перезапуск Lampa,
  `bash tests/live/torrent-news.sh`, `bash tests/live/main-recs.sh`, по CLAUDE.md — рестарт процесса и `screencap` Главной. Вывод —
  комментарием в PR. Только если всё зелёное: `gh pr ready <PR>`, затем
  `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Тесты Python — `tests/test_torrent_news.py`, тесты JS — `tests/js/kp-reactions-fix.test.js`
(узел `tests/test_plugin_js.py::test_plugin_js`), живые — `tests/live/torrent-news.sh` (задача 6.2).

| Capability | Scenario | Test |
| --- | --- | --- |
| torrent-news-service | Новый сезон на трёх трекерах | `test_season_on_three_trackers_listed` |
| torrent-news-service | Пак засчитан каждому сезону | `test_pack_counts_for_each_season` |
| torrent-news-service | Без номера — первый сезон | `test_no_seasons_is_season_one` |
| torrent-news-service | Сезон старше 30 дней | `test_season_older_than_window_not_listed` |
| torrent-news-service | Фильм и аниме не в счёт | `test_movie_and_anime_not_seasons` |
| torrent-news-service | Сезон подтверждён | `test_season_confirmed_by_air_date` |
| torrent-news-service | Старый сезон отсеян | `test_old_season_rejected_not_retried` |
| torrent-news-service | Первый сезон без tv/{id} | `test_first_season_uses_first_air_date` |
| torrent-news-service | Сезоны пака — один поиск | `test_pack_seasons_share_tmdb_requests` |
| torrent-news-service | Сезона нет в TMDB | `test_missing_season_or_air_date_rejected` |
| torrent-news-service | Подходит второй кандидат | `test_second_candidate_accepted` |
| torrent-news-service | Найден по оригинальному названию | `test_season_match_by_original_name` |
| torrent-news-service | Ошибка TMDB при проверке сезона | `test_season_tmdb_error_logs_and_marks_stale` |
| torrent-news-service | Два названия, один сезон | `test_same_series_season_listed_once` |
| torrent-news-service | Тяжёлый сезон первым | `test_seasons_order_by_weight_then_first` |
| torrent-news-service | Список отдан | `test_news_returns_list_with_cors` (дополнен `seasons`) |
| torrent-news-service | Список ещё не собран | `test_news_empty_before_first_poll` (дополнен `seasons`) |
| torrent-news-service | Только loopback | `test_server_listens_on_loopback_9119` (без изменений) |
| torrent-news-service | Новинки на приставке | live, шаг `service` |
| kp-main-torrent-seasons-row | Ряд за «Новинками на торрентах» | «torrent seasons row after news» |
| kp-main-torrent-seasons-row | Ряд без ряда фильмов | «torrent seasons row without news row» |
| kp-main-torrent-seasons-row | Сериал из истории в ряду | «torrent seasons keeps watched series» |
| kp-main-torrent-seasons-row | Ряд на приставке | live, шаги `home` и `more` ряда сезонов |
| kp-main-torrent-seasons-row | Последняя страница сезонов | «torrent seasons more last page» |
| kp-main-torrent-seasons-row | Сервис не ответил | «torrent rows service failed: one noty» |
| kp-main-torrent-seasons-row | Ответ не того вида для обоих рядов | «torrent news failed: noty and error» (один Noty на оба ряда) |
| kp-main-torrent-seasons-row | В ответе нет сезонов | «torrent seasons missing: noty, news row stays» |
| kp-main-torrent-seasons-row | Открытый сезон уходит из ряда | «torrent seasons opened leaves row» |
| kp-main-torrent-seasons-row | Следующий сезон снова в ряду | «torrent seasons next season back» |
| kp-main-torrent-seasons-row | Фильм с тем же id не запоминается | «torrent seasons opened movie not remembered» |
| kp-main-torrent-seasons-row | Открытый сезон на приставке | live, шаг `opened` ряда сезонов |
| kp-main-new-release-rows | Ряды kp_source заменены | «kp rows replaced» (дополнен рядом сезонов) |
| kp-main-new-release-rows | Запрос ряда | без изменений: «new release row url» |
| kp-main-new-release-rows | «Ещё» ряда новинок | без изменений: «list page is batch of five» |
| kp-main-new-release-rows | Первая порция дополнена | «short first portion padded» (без изменений, `seasons` пуст) |
| kp-main-new-release-rows | Рядов нет совсем | «empty main calls onerror» (без изменений, `seasons` пуст) |
| kp-main-recommendations | Два ряда за «Сейчас смотрят» | «recs rows after now watching» (без изменений, `seasons` пуст) |
| kp-main-recommendations | Ряд «Сейчас смотрят» без новинок | «recs rows keep place of hidden row» (без изменений, `seasons` пуст) |
| kp-main-recommendations | Рядов «Сейчас смотрят» нет | «recs rows first without now watching» (без изменений, `seasons` пуст) |
| kp-main-recommendations | Не больше 40 карточек | «recs row capped at 40, pages counted» (без изменений) |
| kp-main-recommendations | «Ещё» ряда сериалов | «recs tv more opens core screen» (без изменений) |
| kp-main-recommendations | Проход закончился после прихода порции | «main waits for history pass» (без изменений) |
| kp-main-recommendations | Проход уже закончился | «main not delayed after pass» (без изменений) |
| kp-main-recommendations | Проход не успел | «recs incomplete after deadline» (без изменений) |
| kp-main-recommendations | Открытый фильм не в ряду | «recs row hides opened film» (без изменений) |
| kp-main-recommendations | Все фильмы открыты | «recs row all opened: no row, warn» (без изменений) |
| kp-main-recommendations | Ряды на приставке | live, `tests/live/main-recs.sh` (задача 6.2) |
