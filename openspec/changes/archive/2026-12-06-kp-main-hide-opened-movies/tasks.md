## 0. Delivery start

- [x] 0.1 `agent-process start_change kp-main-hide-opened-movies --planner Claude --implementer Claude`
  (tracking issue 147), дальше работа в `.claude/worktrees/kp-main-hide-opened-movies`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: опция `opened` двойника кладёт `kp_opened_movies` в
  `store` и заменяет `newsOpened`; константа `OPENED = 'kp_opened_movies'`; «Память не записана» —
  существующая опция `quota: [OPENED]`. Открытие KP-карточки — `KP.full` двойника с ответом
  `{ imdb_id }` и найденным тайтлом `resolveTitle`; `tmdb`/`cub` — `openSource(c, …, { id, method,
  imdb_id })`. Ряды новинок `type=FILM`: двойник отвечает по `page` и считает запросы URL. Тесты по
  таблице «Scenario → test map»; тесты «torrent news opened …» памяти `kp_torrent_news_opened`
  удаляются, «torrent news opened card leaves row» переписывается на новую память.
- [x] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Память и правило

- [x] 2.1 `plugins/kp-reactions-fix.js`: `OPENED_KEY`; `readOpened()` из `readNewsOpened()` —
  чтение ключа без кэша, `console.warn` на не массив; `rememberOpened(ids)` — добавить
  новые id в конец, лимит 600, `Storage.set` только при изменении, `console.warn` с именем ошибки
  на сбой, как в `mergeRecs()` (решение 1). Проверка: тесты «Память открытых фильмов» зелёные
  (`node --test tests/js/kp-reactions-fix.test.js`).
- [x] 2.2 Запись: обёртка `KP.full` — в колбэке `resolveTitle()`, только `!isTvCard`; обёртка `full`
  `tmdb`/`cub` — в `ready()` на месте `markNewsOpened()`, метод `movie` (решение 2). Проверка: тот же
  прогон.
- [x] 2.3 Перенос `kp_torrent_news_opened` при запуске и удаление ключа; удалить `NEWS_OPENED_KEY`,
  `readNewsOpened()`, `markNewsOpened()` (`newsCards` остаётся), поправить текст `console.error` в
  `patchSourceCards()` (решение 6). Проверка: тесты «Перенос памяти
  новинок» зелёные.
- [x] 2.4 `watchedSet()` расширен до правила «Скрытый фильм»: id `KP` и `imdb_id` истории, память
  открытых; сериалы не скрываются (решение 3). Проверка: тесты «Скрытый фильм» зелёные. Коммит
  группы.

## 3. Ряды

- [x] 3.1 Набор строится один раз на сборку после ожидания прохода по KP-истории и идёт с `shown` в `mainPortion()`/`loadRows()`,
  `newsRows()`, `recsRow()`; `admit(card)` в местах сборки: «Сейчас смотрят фильмы» после
  `orderByNovelty()` без новых запросов, рекомендации фильмов до `shuffle().slice(0, 40)`, новинки
  на торрентах вместо старой памяти; пустой ряд отбрасывается один раз с `console.warn` (решения 3–5).
  Шапка плагина — абзацы «Новинки на торрентах» и про память открытых. Проверка: тесты
  `now-watching-new-releases`, `kp-main-recommendations`, `kp-main-torrent-news-row` зелёные.
- [x] 3.2 `loadRows()`: ряды `type=FILM` — добор следующей страницы через `fetchPage()` под тем же
  `wait.pending`, на последней странице без добора, ошибка или таймаут → `console.warn` (решение 4).
  Проверка: весь `node --test tests/js/kp-reactions-fix.test.js` зелёный. Коммит группы.

## 4. Живая проверка и доки

- [x] 4.1 `tests/live/lib.js`: `enter()` и `loadMain()` (решение 7). `tests/live/opened-movies.sh` по
  образцу `tests/live/main-recs.sh` (`lib.sh`, перезапуск Lampa, DevTools forward) и шаг
  `tests/live/opened-movies/rows.js`; `kp_opened_movies` и `kp_now_watching_seen` восстанавливаются
  в `finally`. Из
  `tests/live/torrent-news.sh` убрать шаг `opened` (список `all`, шапка, сообщение о неизвестном
  шаге), удалить `tests/live/torrent-news/opened.js`. Проверка: `bash -n tests/live/opened-movies.sh
  tests/live/torrent-news.sh`, `node --check tests/live/opened-movies/rows.js tests/live/lib.js`.
- [x] 4.2 `docs/lampa-config-review.md`, описание плагина: ряды фильмов Главной KP скрывают открытые
  и просмотренные фильмы (ключ `kp_opened_movies`, только на этом устройстве, «Ещё» — всё);
  упоминание `kp_torrent_news_opened` убрать. Проверка: `python scripts/ci_check.py --only links`.
  Коммит группы.

## 5. Verify

- [x] 5.1 `/simplify`, коммит его правок.
- [x] 5.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 6. Deliver

- [x] 6.1 `agent-process archive_change kp-main-hide-opened-movies`, `gh pr create --draft --title
  "feat: kp-main-hide-opened-movies" --body-file <report>` (живая проверка в теле — ожидает
  разрешения пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 6.2 После архива, без отметки в репозитории. Только после разрешения пользователя и когда на
  приставке ничего не смотрят: снапшот `<дата>_kp-reactions-fix-<sha>`, подключение плагина на sha
  ветки, перезапуск Lampa, `bash tests/live/opened-movies.sh`, `bash tests/live/main-recs.sh`,
  `bash tests/live/now-watching.sh`, `bash tests/live/torrent-news.sh`, по CLAUDE.md — рестарт
  процесса и `screencap` Главной. Вывод — комментарием в PR. Только если всё зелёное:
  `gh pr ready <PR>`, затем `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Тесты JS — `tests/js/kp-reactions-fix.test.js`. Живые — ждут задачи 6.2.

| Capability | Scenario | Test |
| --- | --- | --- |
| kp-main-opened-movies | Открыт фильм из Кинопоиска | «opened kp film remembered» |
| kp-main-opened-movies | Открыт фильм tmdb | «opened tmdb film remembered» |
| kp-main-opened-movies | Повторное открытие не пишет | «opened same film again: no write» |
| kp-main-opened-movies | Фильм без imdb и без тайтла | «opened kp film without imdb and title» |
| kp-main-opened-movies | Сериал не запоминается | «opened tv not remembered» |
| kp-main-opened-movies | Ошибка карточки не запоминается | «opened full error not remembered» |
| kp-main-opened-movies | Не больше 600 | «opened memory capped at 600» |
| kp-main-opened-movies | Испорченная память | «opened memory corrupt: warn» |
| kp-main-opened-movies | Память не записана | «opened memory not saved warns» |
| kp-main-opened-movies | Ключ перенесён | «news opened key migrated» |
| kp-main-opened-movies | Испорченный старый ключ | «news opened key corrupt: warn, removed» |
| kp-main-opened-movies | Перенос не записан | «news opened key not saved: kept, warn» |
| kp-main-opened-movies | Открыт в tmdb — скрыт в KP | «opened in tmdb hides kp card» |
| kp-main-opened-movies | Открыт в KP — скрыт в tmdb | «opened in kp hides tmdb card» |
| kp-main-opened-movies | Просмотрен — скрыт | «history hides kp card by imdb» |
| kp-main-opened-movies | Без imdb не сопоставить | «kp card without imdb stays» |
| kp-main-opened-movies | Сериал не скрывается | «opened tv card not hidden» |
| kp-main-opened-movies | Открытый фильм уходит из рядов | `bash tests/live/opened-movies.sh`, шаг `rows` |
| kp-main-torrent-news-row | Открытый из ряда фильм ушёл | «torrent news skips watched tmdb» (без изменений) |
| kp-main-torrent-news-row | Открытая карточка уходит из ряда | «torrent news opened card leaves row» (переписан) |
| kp-main-torrent-news-row | Фильм, открытый из Кинопоиска | «torrent news skips watched kp» (без изменений) |
| kp-main-torrent-news-row | Сериал с тем же id не скрывает фильм | «torrent news keeps movie with tv id» (без изменений) |
| kp-main-torrent-news-row | Всё открыто | «torrent news all watched: no row» (без изменений) |
| kp-main-torrent-news-row | Проход по истории не успел | «torrent news incomplete after deadline» (без изменений) |
| now-watching-new-releases | Штатный ряд показывает новинки | «original row filtered in place» (без изменений) |
| now-watching-new-releases | Остальные ряды не тронуты | «other rows unchanged» (без изменений) |
| now-watching-new-releases | Ещё остаётся | «more button kept» (без изменений) |
| now-watching-new-releases | Новинки со следующих страниц | «new items from later pages» (без изменений) |
| now-watching-new-releases | Открытый фильм не в ряду | «now watching hides opened film» |
| now-watching-new-releases | Новинок нет | «empty row skipped, warning» (без изменений) |
| now-watching-new-releases | Ряды на приставке | `bash tests/live/now-watching.sh`, шаг `rows` (без изменений) |
| kp-main-recommendations | Проход закончился после прихода порции | «main waits for history pass» (без изменений) |
| kp-main-recommendations | Проход уже закончился | «main not delayed after pass» (без изменений) |
| kp-main-recommendations | Проход не успел | «recs incomplete after deadline» (без изменений) |
| kp-main-recommendations | Открытый фильм не в ряду | «recs row hides opened film» |
| kp-main-recommendations | Все фильмы открыты | «recs row all opened: no row, warn» |
| kp-main-recommendations | Ряды на приставке | `bash tests/live/main-recs.sh` (без изменений) |
| kp-main-new-release-rows | Скрытый фильм заменён следующим | «film row refills hidden from next page» |
| kp-main-new-release-rows | Последняя страница без добора | «film row last page: no refill» |
| kp-main-new-release-rows | Скрытого нет — запрос один | «film row without hidden: one request» |
| kp-main-new-release-rows | Добор не пришёл | «film row refill failed: warn» |
| kp-main-new-release-rows | Добор не успел | «film row refill timeout: row kept, warn» |
| kp-main-new-release-rows | Все фильмы ряда скрыты | «film row all hidden: no row, warn» |
| kp-main-new-release-rows | «Ещё» без фильтра | «film row more unfiltered» |
