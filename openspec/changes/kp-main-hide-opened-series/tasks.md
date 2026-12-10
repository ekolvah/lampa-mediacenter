## 0. Delivery start

- [x] 0.1 `agent-process start_change kp-main-hide-opened-series --planner Claude --implementer Claude`
  (tracking issue 159), дальше работа в `.claude/worktrees/kp-main-hide-opened-series`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: константа `SERIES = 'kp_opened_series'`; новая только
  опция двойника `series` (память в `store`). Остальное — существующие двойники: `quota` для «Память
  не записана», `opts.pages(url, page)` и `calls.list` для рядов `TV_SERIES`, `GENT_CARD` и
  `calls.tv` для сезона TMDB, `openSource(c, …, { id, method: 'tv', imdb_id })` для `tmdb`/`cub`.
  Тесты по таблице «Scenario → test map». Тесты памяти `kp_torrent_seasons_opened` «torrent seasons
  opened by cub remembered, rest of key dropped», «… opened movie not remembered», «… opened again: no
  write», «… opened before answer: no write», «… memory corrupt: warn» удаляются; «torrent seasons
  keeps watched series», «… opened leaves row» и «… next season back» переписываются на новую память.
  Карточки `tmdb` в тестах проверки сезона — как у сервиса новинок: `name`/`original_name`, без `title`
  и `imdb_id`.
- [x] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Память и правило

- [x] 2.1 `plugins/kp-reactions-fix.js`: `SERIES_KEY`; `editSeries(fn)` по образцу `editSeen()` на
  `readIds()` / `writeIds()`; `rememberSeries(ids, season)` через неё — поиск записи по общему id, слияние `ids`, `s`/`n` по требованию «Память
  открытых сериалов», запись в конец, лимит 300 (решение 1). Проверка: тесты «Память открытых
  сериалов» зелёные (`node --test tests/js/kp-reactions-fix.test.js`).
- [x] 2.2 `trailerSeason()` отдаёт и сырой сезон `lastSeason()`; запись в `ready()` обёртки `full`
  `tmdb`/`cub` вместо `rememberSeasons()` и в колбэке `resolveTitle()` обёртки `KP.full` для
  `isTvCard` (решение 2). Проверка: тот же прогон.
- [x] 2.3 Удаление `kp_torrent_seasons_opened` при запуске; удалить `readSeasonsOpened()`,
  `rememberSeasons()`, `seasonKey()` (решение 6). Проверка: тест «Старый ключ удалён» зелёный.
- [x] 2.4 `hiddenSet()`: ветка сериалов по требованию «Скрытый сериал» — память, история `tmdb`/`cub`
  с наибольшим `number_of_seasons` в том же цикле, KP-история, найденные тайтлы KP-истории (решение 3).
  Проверка: тесты «Скрытый сериал» зелёные. Коммит группы.

## 3. Сезоны и ряды

- [ ] 3.1 Проверка сезона: `isHidden`, скрыв сериал, ставит его в очередь своей сборки (без повторов);
  очередь по одному спрашивает сезон — `lastSeason({ method: 'tv', id })` у `tmdb`/`cub`, `lastEpisode()`
  у `KP`, которому для записи `ids` нужен ещё id найденного тайтла (сейчас `lastEpisode()` его не отдаёт), каждый ответ пишется `editSeries()` по «Сезону скрытого
  сериала», неудача — `console.warn` с названием и причиной (решение 4). Проверка: тесты «Сезон
  скрытого сериала» зелёные, среди них ряд, догруженный `loadRows()`.
- [ ] 3.2 `filterRows()`: скрытые отсекаются до `orderByNovelty()` (решение 4). Проверка: тесты
  `now-watching-new-releases` и «Новый сезон в „Сейчас смотрят сериалы“» зелёные.
- [ ] 3.3 `loadRows()`: добор следующей страницы и у `TV_SERIES`/`MINI_SERIES`; рекомендации
  сериалов — `isHidden` до `shuffle().slice(0, 40)`; ряд торрент-сезонов — `isHidden` на карточках после
  `tmdbCards()` (решение 5). Шапка плагина — абзац о памяти открытых сериалов. Проверка: весь
  `node --test tests/js/kp-reactions-fix.test.js` зелёный. Коммит группы.

## 4. Живая проверка и доки

- [ ] 4.1 `tests/live/opened-movies/rows.js`: ключ памяти и проверка id в памяти — параметром
  (`kp_opened_series` — id внутри `ids` записей), карточка открывается с её `source` и `method` по
  типу, в списке рядов «Топ новинок: сериалы» и «Новые сезоны на торрентах».
  `tests/live/opened-series.sh` — обёртка с `DIR=tests/live/opened-movies` и шагом `rows` по этим двум
  рядам (решение «Новых скриптов нет»). Из `tests/live/torrent-news.sh` убрать шаг `opened` (список `all`, шапка, сообщение о
  неизвестном шаге), удалить `tests/live/torrent-news/opened.js`. Проверка: `bash -n
  tests/live/opened-series.sh tests/live/opened-movies.sh tests/live/torrent-news.sh`,
  `node --check tests/live/opened-movies/rows.js`.
- [ ] 4.2 `docs/lampa-config-review.md`, описание плагина: ряды сериалов Главной KP скрывают открытые
  и просмотренные сериалы до нового сезона (ключ `kp_opened_series`, только на этом устройстве, «Ещё»
  — всё); упоминание `kp_torrent_seasons_opened` убрать. Проверка:
  `python scripts/ci_check.py --only links`. Коммит группы.

## 5. Verify

- [ ] 5.1 `/simplify`, коммит его правок.
- [ ] 5.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 6. Deliver

- [ ] 6.1 `agent-process archive_change kp-main-hide-opened-series`, `gh pr create --draft --title
  "feat: kp-main-hide-opened-series" --body-file <report>` (живая проверка в теле — ожидает
  разрешения пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 6.2 После архива, без отметки в репозитории. Только после разрешения пользователя и когда на
  приставке ничего не смотрят (не перезапускать Lampa во время просмотра): снапшот
  `<дата>_kp-reactions-fix-<sha>`, подключение плагина на sha ветки, перезапуск Lampa,
  `bash tests/live/opened-series.sh`, `bash tests/live/torrent-news.sh`,
  `bash tests/live/now-watching.sh`, `bash tests/live/main-recs.sh`, по CLAUDE.md — рестарт процесса
  и `screencap` Главной. Вывод — комментарием в PR. Только если всё зелёное: `gh pr ready <PR>`,
  затем `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Тесты JS — `tests/js/kp-reactions-fix.test.js`. Живые — ждут задачи 6.2.

| Capability | Scenario | Test |
| --- | --- | --- |
| kp-main-opened-series | Открыт сериал из Кинопоиска | «opened kp series remembered» |
| kp-main-opened-series | Открыт сериал tmdb | «opened tmdb series remembered, no extra request» |
| kp-main-opened-series | Первый сезон | «opened series season 1 remembered» |
| kp-main-opened-series | Сезон не получен | «opened series without season: null» |
| kp-main-opened-series | Повторное открытие | «opened series again resets s, moves last» |
| kp-main-opened-series | Повторное открытие без сезона | «opened series again without season: s from n» |
| kp-main-opened-series | Один сериал — одна запись | «opened series merged by imdb» |
| kp-main-opened-series | Фильм не запоминается | «opened film not in series memory» |
| kp-main-opened-series | Ошибка карточки не запоминается | «opened series full error not remembered» |
| kp-main-opened-series | Не больше 300 | «series memory capped at 300» |
| kp-main-opened-series | Испорченная память | «series memory corrupt: warn» |
| kp-main-opened-series | Память не записана | «series memory not saved warns» |
| kp-main-opened-series | Старый ключ удалён | «seasons opened key removed at start» |
| kp-main-opened-series | Сериал из KP-истории по id | «KP history series hidden by id» |
| kp-main-opened-series | Сериал, найденный для KP-истории | «series found for KP history hidden, season recorded» |
| kp-main-opened-series | Открыт в одном источнике — скрыт в другом | «series opened in one source hides the other» |
| kp-main-opened-series | Новый сезон — не скрыт | «series with newer season not hidden» |
| kp-main-opened-series | Без сезона — скрыт | «series without season hidden» |
| kp-main-opened-series | Просмотрен — скрыт | «history series hidden by id and imdb» |
| kp-main-opened-series | Фильм с тем же id не скрыт | «film with series id not hidden» |
| kp-main-opened-series | Новый сезон замечен после сборки | «hidden series in lazy row checked, back next build» |
| kp-main-opened-series | Новый сезон в «Сейчас смотрят сериалы» | «now watching hidden series back first next build» |
| kp-main-opened-series | Сериал из истории получает запись | «history series record from number_of_seasons» |
| kp-main-opened-series | Сериал из истории без числа сезонов | «history series without seasons count: first season» |
| kp-main-opened-series | Карточку открыли во время проверки | «series opened during season check: both kept» |
| kp-main-opened-series | Тайтл скрытого не найден | «hidden series title not found: warn, memory kept» |
| kp-main-opened-series | Сезон скрытого не получен | «hidden series season failed: warn, memory kept» |
| kp-main-opened-series | Открытый сериал уходит из рядов | `bash tests/live/opened-series.sh` (ряды «Топ новинок: сериалы» и «Новые сезоны на торрентах») |
| now-watching-new-releases | Штатный ряд показывает новинки | «original row filtered in place» (без изменений) |
| now-watching-new-releases | Остальные ряды не тронуты | «other rows unchanged» (без изменений) |
| now-watching-new-releases | Ещё остаётся | «more button kept» (без изменений) |
| now-watching-new-releases | Новинки со следующих страниц | «new items from later pages» (без изменений) |
| now-watching-new-releases | Открытый фильм не в ряду | «now watching hides opened film» (без изменений) |
| now-watching-new-releases | Открытый сериал не в ряду | «now watching hides opened series» |
| now-watching-new-releases | Новинок нет | «empty row skipped, warning» (без изменений) |
| now-watching-new-releases | Ряды на приставке | `bash tests/live/now-watching.sh`, шаг `rows` (без изменений) |
| kp-main-new-release-rows | Скрытый фильм заменён следующим | «film row refills hidden from next page» (без изменений) |
| kp-main-new-release-rows | Скрытый сериал заменён следующим | «series row refills hidden from next page» |
| kp-main-new-release-rows | Последняя страница без добора | «film row last page: no refill» (без изменений) |
| kp-main-new-release-rows | Скрытого нет — запрос один | «film row without hidden: one request» (без изменений) |
| kp-main-new-release-rows | Добор не пришёл | «film row refill failed: warn» (без изменений) |
| kp-main-new-release-rows | Добор не успел | «film row refill timeout: row kept, warn» (без изменений) |
| kp-main-new-release-rows | Все фильмы ряда скрыты | «film row all hidden: no row, warn» (без изменений) |
| kp-main-new-release-rows | «Ещё» без фильтра | «film row more unfiltered» (без изменений) |
| kp-main-recommendations | Проход закончился после прихода порции | «main waits for history pass» (без изменений) |
| kp-main-recommendations | Проход уже закончился | «main not delayed after pass» (без изменений) |
| kp-main-recommendations | Проход не успел | «recs incomplete after deadline» (без изменений) |
| kp-main-recommendations | Открытый фильм не в ряду | «recs row hides opened film» (без изменений) |
| kp-main-recommendations | Открытый сериал не в ряду | «recs row hides opened series» |
| kp-main-recommendations | Все фильмы открыты | «recs row all opened: no row, warn» (без изменений) |
| kp-main-recommendations | Ряды на приставке | `bash tests/live/main-recs.sh` (без изменений) |
| kp-main-torrent-seasons-row | Ряд за «Новинками на торрентах» | «torrent seasons row after news» (без изменений) |
| kp-main-torrent-seasons-row | Ряд без ряда фильмов | «torrent seasons row without news row» (без изменений) |
| kp-main-torrent-seasons-row | Сериал из истории в ряду | «torrent seasons keeps watched series» (переписан) |
| kp-main-torrent-seasons-row | Сериал из истории до нового сезона | «torrent seasons watched series back after season check» |
| kp-main-torrent-seasons-row | Открытый сезон уходит из ряда | «torrent seasons opened leaves row» (переписан) |
| kp-main-torrent-seasons-row | Следующий сезон снова в ряду | «torrent seasons next season back» (переписан) |
| kp-main-torrent-seasons-row | Ряд на приставке | `bash tests/live/torrent-news.sh`, шаги `home` и `more` (без изменений) |
