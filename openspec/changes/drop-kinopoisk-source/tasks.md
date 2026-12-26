## 0. Delivery start

- [x] 0.1 `agent-process start_change drop-kinopoisk-source --planner Claude --implementer Claude`
  (tracking issue 209), дальше работа в `.claude/worktrees/drop-kinopoisk-source`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: двойник ядра без источника `KP`, `main`, `list` и `full` —
  у `tmdb`; двойник CUB для запроса рейтинга.
- [x] 1.2 Там же: новые и переписанные тесты из карты ниже; тесты требований, которых больше нет
  (`resolveTitle`, `resolveKpId`, ряды новинок, KP-история, закладки), удалить.
- [x] 1.3 `tests/js/live-lib.test.js`: двойник счётчика проверок сезона — у `tmdb`, а не у `KP`.
  `agent-process check_red tests/test_plugin_js.py::test_plugin_js`. Коммит RED.

## 2. Главная на `tmdb`

`tests/test_plugin_js.py` — один тест на все JS-файлы, он зелёный только после 4.1. До этого задачу
проверяют её тесты по именам из карты: `node --test --test-name-pattern="<образец>"
tests/js/kp-reactions-fix.test.js`; ниже дан образец.

- [x] 2.1 `plugins/kp-reactions-fix.js`: обёртка `tmdb.main` — четыре своих ряда, штатные
  подгрузкой через общий фильтр, `tmdb.list` для «Ещё» рядов
  торрентов, `tmdb.__season_checks` вместо `KP.__season_checks` (design.md, решения 1, 2). Образец:
  `main (starts|scroll)|stock|rows first without|recs row (capped|picks)|recs tv more|no tv recs|missing recomends|empty main|torrent news (failed|timeout|empty|stale|row first|requested)|torrent seasons (row|missing)|torrent rows`.
- [x] 2.2 Удалить ряды «Сейчас смотрят», «Топ новинок», жанровые и их память, проход по KP-истории
  (`kpWatched`, `spec.history`, `INCOMPLETE`), `loadRows`, `fill`, `MIN_FIRST`, `waiter`, ожидание источника `KP` при запуске. Образец: `late patch` и образец 2.1.
  Коммит группы.

## 3. Карточка, скрытие, рейтинг

- [x] 3.1 `patchSourceCards`: память открытых фильмов по TMDB id, сериалов — по TMDB id и `imdb_id`, без `resolveKpId`; скрытие и
  проверка сезона без поиска пары; удалить `KP.full`, `enrich`, `resolveTitle`, `resolveKpId`,
  `searchByTitle`, `pickMatch`, `titles`, `normalizeTitle`, `cleanTitle`, `isTvCard` и ветки источника
  `KP`. `isTv`, `isTvAny` и `isSeries` остаются раздельными, без веток `KP` (решение 4). Образец:
  `opened|hidden|series memory|history series|season checks|record with old|series with|recs row (hides|fills|all)|torrent news (skips|keeps|all)|torrent seasons (keeps|watched|next)|no cub.full`.
- [x] 3.2 Метка сезона — по id карточки. Образец:
  `repeat visible|same card id|tv details failed|core source card badge|missing card hook`.
- [x] 3.3 Удалить схлопывание закладок (`oneCardPerImdb`, `patchFavorites`). Проверка:
  `grep -nE "oneCardPerImdb|patchFavorites" plugins/kp-reactions-fix.js` пуст.
- [x] 3.4 Рейтинг: запрос к CUB из `onFull`, метка в `e.body` (решение 3). Запрос — до
  раннего `return` при карточке без кнопки «Смотреть». Образец: `kp rating`.
- [x] 3.5 Шапка плагина и комментарии со ссылками на переименованные требования.
  Проверка: `grep -nE "sources\.KP|'KP'|isTvCard|resolveTitle|resolveKpId" plugins/kp-reactions-fix.js`
  пуст; `node --test tests/js/kp-reactions-fix.test.js` зелёный целиком. Коммит группы.

## 4. Живые проверки

- [x] 4.1 `tests/live/lib.js` (`waitHome` — источник `tmdb` и от двух рядов; `seasonChecksDone` и `listOf` —
  `sources.tmdb`; `loadMain` — `tmdb.main`, цикл подгрузки остаётся, нужного ряда нет — ошибка
  проверки с его именем; `kpKeys` удалить),
  `tests/live/lib.sh` (`settled_step` удалить), `tests/live/hide-cards/`: Главная и карточки — `tmdb`.
  Проверка: `python -m pytest tests/test_plugin_js.py` — с этой задачи зелёный весь.
- [x] 4.2 Скрипты из Impact proposal.md: правки; `main-recs/rows.js` на `lines` и `waitHome` из `lib.js`;
  шаг `rating` в `kp-trailers.sh`; удалить перечисленные там. Проверка: `bash -n` каждого `.sh`,
  `node --check` каждого `.js` в `tests/live/`; `grep -rnE "sources\.KP|__history_recs" tests/live` пуст.
  Коммит группы.

## 5. Документы

- [x] 5.1 `docs/external-quotas.md`, `docs/lampa-config-review.md`, `docs/jacred-on-ugoos.md`,
  `tools/README.md`, `CLAUDE.md`: состояние без источника `KP`; квота Кинопоиска уходит, запрос рейтинга
  к CUB добавляется, у расхода TMDB на Главной пометка «замер до штатных рядов». Проверка: `python scripts/ci_check.py`. Коммит группы.

## 6. Verify

- [ ] 6.1 `/simplify`, коммит правок.
- [ ] 6.2 `openspec validate --strict --all`.
- [ ] 6.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 7. Deliver

- [ ] 7.1 `agent-process archive_change drop-kinopoisk-source`, затем
  `gh pr create --title "feat: drop-kinopoisk-source" --body-file <отчёт>`. В отчёте — tracking issue
  простой ссылкой, карта, принципы §I, §IV, §VII.
- [ ] 7.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.
- [ ] 7.3 После мержа и с разрешения пользователя — шаги на приставке (design.md, Migration Plan).

## Scenario → test map

Тесты JS — в `tests/js/kp-reactions-fix.test.js`, если не назван другой файл. Без пометки — тест есть и
не меняется; «переписан» — вход карточка или Главная `tmdb` вместо `KP`. Живые проверки — задача 7.3.

| Spec | Scenario | Test |
|---|---|---|
| card-buttons | Торренты одним нажатием | «torrent button opens torrents», «trailer first, torrent after» |
| card-buttons | Без трейлеров | «no button without trailers» |
| card-buttons | Торренты выключены | «no torrent button without enabled source» |
| card-buttons | Торренты с пульта | `tests/live/kp-trailers.sh` |
| card-buttons | Смотреть убран из строки | «play removed» |
| card-buttons | Смотреть в меню «…» | «watch item first in options, emits watch» |
| card-buttons | Нет кнопки «Смотреть» | «no play button, warning» |
| card-buttons | Смотреть из «…» с пульта | `tests/live/kp-trailers.sh` |
| card-ratings | Иностранный фильм | «kp rating by id» (новый) |
| card-ratings | Русский фильм | «kp rating of russian title by search» (новый) |
| card-ratings | Сериал | «kp rating of cub series» (новый) |
| card-ratings | В поиске другой тайтл с тем же названием | «kp rating skips same title with other id» (новый) |
| card-ratings | Рейтинга нет | «no kp rating: no label, no warning» (новый) |
| card-ratings | Карточка не ждёт рейтинг | «card opens before kp rating answer» (новый) |
| card-ratings | Рейтинг на приставке | `tests/live/kp-trailers.sh` |
| card-ratings | Ошибка запроса | «kp rating request failed: warn» (новый) |
| card-ratings | Ответа нет 5 с | «kp rating timeout: warn» (новый) |
| card-ratings | Ответ не того вида | «kp rating malformed answer: warn» (новый) |
| card-ratings | Нет места для метки | «no kp rating label in card: warn» (новый) |
| card-season-badge | Повторный показ | «repeat visible no new request» (переписан) |
| card-season-badge | Одновременные карточки одного сериала | «same card id two cards one request» (переписан) |
| card-season-badge | Сбой запроса сведений | «tv details failed grey badge once» (переписан) |
| card-season-badge | Нет хука карточки | «missing card hook fails visibly» |
| card-season-badge | Карточка tmdb или cub в «Избранном» | «core source card badge without search», `tests/live/season-badge.sh` |
| card-torrent-filter | Карточка TMDB без жанров | «tmdb card without genres is checked» |
| card-torrent-filter | Проверка карточки не началась | «parser throws keep cards and do not stall queue» |
| card-torrent-filter | Очередь на приставке | `tests/live/hide-cards.sh` |
| kp-card-trailers | Видео не пришли | «empty videos, service gave nothing: no trailers, warning» |
| kp-card-trailers | Запуск трейлера пультом | `tests/live/kp-trailers.sh` |
| kp-card-trailers | В TMDB есть русское видео | «ru video in TMDB: no service request» |
| kp-card-trailers | Русский трейлер найден на YouTube | «en-only videos: service video first» |
| kp-card-trailers | Видео TMDB пустые, трейлер найден | «empty or missing videos: service video only» |
| kp-card-trailers | Сервис ролик не дал | «service null, error or timeout: TMDB videos, warning» |
| kp-card-trailers | Русский трейлер с пульта | `tests/live/kp-trailers.sh` |
| kp-card-trailers | Тип карточки в запросе | «service asked with card type» |
| kp-card-trailers | Первый ролик списка | «trailer first, torrent after», «button plays first item via engine onSelect» |
| kp-card-trailers | Без торрентов | «trailer first without torrents» |
| kp-card-trailers | Список пуст | «empty list shows list, warning» |
| kp-card-trailers | Трейлеров нет | «no button without trailers» |
| kp-card-trailers | Трейлер одним нажатием с пульта | `tests/live/kp-trailers.sh` |
| kp-card-trailers | Русский трейлер последнего сезона | «last season 2: service asked with season despite ru video, its video first» |
| kp-card-trailers | Объявленный сезон не считается | «last season from last episode, not number of seasons» |
| kp-card-trailers | Трейлер сезона из TMDB | «service gave nothing: newest TMDB season trailer first, warning» |
| kp-card-trailers | Видео сезона нет | «no season trailer, error or timeout: TMDB videos, warning» |
| kp-card-trailers | Сведения о сериале не получены | «tv details error: film behaviour, warning with id» |
| kp-card-trailers | Трейлер последнего сезона с пульта | `tests/live/kp-trailers.sh` |
| kp-card-trailers | Русский трейлер карточки TMDB | «tmdb and cub card: service video first, no title search» |
| kp-card-trailers | Последний сезон карточки TMDB | «tmdb series season 2: service asked with season» |
| kp-card-trailers | Источник без full | «no cub.full: one error, tmdb card as is» (переписан) |
| kp-card-trailers | Русский трейлер карточки TMDB с пульта | `tests/live/kp-trailers.sh` |
| kp-card-trailers | Жалоба с пульта | «trailer report: sends query and card, shows issue number» |
| kp-card-trailers | Трейлер TMDB | «trailer report: tmdb trailer sends shown=tmdb and tmdb_videos» |
| kp-card-trailers | Трейлеров нет | «no button without trailers» |
| kp-card-trailers | Жалоба не доставлена | «trailer report: failure shows reason and warns» |
| kp-card-trailers | Пункт в меню на приставке | `tests/live/kp-trailers.sh` |
| kp-main-opened-movies | Открытый фильм уходит из рядов | `tests/live/opened-movies.sh` |
| kp-main-opened-movies | Открыт — скрыт | «recs row hides opened film» (переписан) |
| kp-main-opened-movies | Просмотрен — скрыт | «torrent news skips watched tmdb» (переписан) |
| kp-main-opened-movies | Сериал не скрывается | «opened tv card not hidden» (переписан) |
| kp-main-opened-movies | Открыт фильм tmdb | «opened tmdb film remembered» (переписан) |
| kp-main-opened-movies | Повторное открытие не пишет | «opened same film again: no write» (переписан) |
| kp-main-opened-movies | Сериал не запоминается | «opened tv not remembered» (переписан) |
| kp-main-opened-movies | Ошибка карточки не запоминается | «opened full error not remembered» (переписан) |
| kp-main-opened-movies | Старые id не вытесняются | «opened memory not evicted» (переписан) |
| kp-main-opened-movies | Испорченная память | «opened memory corrupt: warn» (переписан) |
| kp-main-opened-movies | Память не записана | «opened memory not saved warns» (переписан) |
| kp-main-opened-series | Открытый сериал уходит из рядов | `tests/live/opened-series.sh` |
| kp-main-opened-series | Запись, сделанная прежде из Кинопоиска, скрывает | «record with old kp id hides tmdb series» (новый) |
| kp-main-opened-series | Новый сезон — не скрыт | «series with newer season not hidden» (переписан) |
| kp-main-opened-series | Без сезона — скрыт | «series without season hidden» (переписан) |
| kp-main-opened-series | Просмотрен — скрыт | «history series hidden by id» (новый) |
| kp-main-opened-series | Фильм с тем же id не скрыт | «film with series id not hidden» (переписан) |
| kp-main-opened-series | Новый сезон замечен после сборки | «hidden series in lazy row checked, back next build» (переписан) |
| kp-main-opened-series | Сериал из истории получает запись | «history series record from number_of_seasons» (переписан) |
| kp-main-opened-series | Сериал из истории без числа сезонов | «history series without seasons count: first season» (переписан) |
| kp-main-opened-series | Карточку открыли во время проверки | «series opened during season check: both kept» (переписан) |
| kp-main-opened-series | Сезон скрытого не получен | «hidden series season failed: warn, memory kept» (переписан) |
| kp-main-opened-series | Проверка ждёт ответа | «season checks: counted until answered» (переписан) |
| kp-main-opened-series | Проверки двух сборок | «season checks: counted across builds» (переписан) |
| kp-main-opened-series | Проверка не удалась | «season checks: failed answer counted out» (переписан) |
| kp-main-opened-series | Открыт сериал tmdb | «opened tmdb series remembered, no extra request» (переписан) |
| kp-main-opened-series | Первый сезон | «opened series season 1 remembered» (переписан) |
| kp-main-opened-series | Сезон не получен | «opened series without season: null» (переписан) |
| kp-main-opened-series | Повторное открытие | «opened series again resets s, moves last» (переписан) |
| kp-main-opened-series | Повторное открытие без сезона | «opened series again without season: s from n» (переписан) |
| kp-main-opened-series | Один сериал — одна запись | «opened series merged by imdb» (переписан) |
| kp-main-opened-series | Две записи одного сериала сливаются | «opened tmdb series folds two records» (переписан) |
| kp-main-opened-series | Две записи сливаются без сезона | «opened tmdb series folds two records without season» (переписан) |
| kp-main-opened-series | Фильм не запоминается | «opened film not in series memory» (переписан) |
| kp-main-opened-series | Ошибка карточки не запоминается | «opened series full error not remembered» (переписан) |
| kp-main-opened-series | Старые записи не вытесняются | «series memory not evicted» (переписан) |
| kp-main-opened-series | Испорченная память | «series memory corrupt: warn» (переписан) |
| kp-main-opened-series | Память не записана | «series memory not saved warns» (переписан) |
| kp-main-opened-series | Старый ключ удалён | «seasons opened key removed at start» (переписан) |
| kp-main-recommendations | Нет рекомендаций сериалов | «no tv recs warns» (переписан) |
| kp-main-recommendations | Нет функции рекомендаций ядра | «missing recomends get fails visibly» (переписан) |
| kp-main-recommendations | Сериалы не вытесняют фильмы | «recs lists keep movies when core writes series» |
| kp-main-recommendations | Не больше 500 в списке типа | «recs list capped at 500 per type» |
| kp-main-recommendations | Список не записан | «recs list not saved warns» |
| kp-main-recommendations | Тайтл снова пришёл от ядра | «recs repeated title moves to end» |
| kp-main-recommendations | Первый запуск | «recs lists seeded from core list» |
| kp-main-recommendations | Перезапуск | «recs lists merged on restart» |
| kp-main-recommendations | Испорченный сохранённый список | «recs broken stored list warns» |
| kp-main-recommendations | Просмотренное не отдаётся | «recs get drops watched» |
| kp-main-recommendations | Тот же id у другого типа | «recs get keeps other type with watched id» |
| kp-main-recommendations | Страницы экрана рекомендаций | «recs page slices list» |
| kp-main-recommendations | Списки на приставке | `tests/live/main-recs.sh` |
| kp-main-recommendations | Четыре ряда первыми | «main starts with four rows» (новый) |
| kp-main-recommendations | Рядов торрентов нет | «recs rows first without torrent rows» (новый) |
| kp-main-recommendations | Не больше 40 карточек | «recs row capped at 40, pages counted» (переписан) |
| kp-main-recommendations | Ряд из 200 лучших | «recs row picks from 200 top rated» (переписан) |
| kp-main-recommendations | «Ещё» ряда сериалов | «recs tv more opens core screen» (переписан) |
| kp-main-recommendations | Прокрутка вниз | «main scroll loads stock portions in order» (новый) |
| kp-main-recommendations | Своих рядов нет | «stock portion first when no own rows» (новый) |
| kp-main-recommendations | Открытое скрыто в штатном ряду | «stock row hides opened film and series» (новый) |
| kp-main-recommendations | Продолжить просмотр | «stock watching rows kept as is» (новый) |
| kp-main-recommendations | Один ряд рекомендаций фильмов | «stock recomend_watch dropped» (новый) |
| kp-main-recommendations | Порция опустела | «stock portion all hidden: next one» (новый) |
| kp-main-recommendations | Штатные ряды кончились | «stock rows ended: reject, no warning» (новый) |
| kp-main-recommendations | Штатных рядов нет | «stock main failed: own rows stay, warn» (новый) |
| kp-main-recommendations | Штатные ряды на приставке | `tests/live/main-recs.sh` |
| kp-main-recommendations | Открытый фильм не в ряду | «recs row hides opened film» (переписан) |
| kp-main-recommendations | Открытый сериал не в ряду | «recs row hides opened series» (переписан) |
| kp-main-recommendations | Лучшие фильмы открыты | «recs row fills pool after hiding» (переписан) |
| kp-main-recommendations | Все фильмы открыты | «recs row all opened: no row, warn» (переписан) |
| kp-main-recommendations | Ряды на приставке | `tests/live/main-recs.sh` |
| kp-main-recommendations | Главная открыта раньше плагина | «late patch, noty» (переписан) |
| kp-main-recommendations | Все ряды пусты | «empty main calls onerror» (переписан) |
| kp-main-torrent-news-row | Сервис не ответил | «torrent news failed: noty and error» (переписан) |
| kp-main-torrent-news-row | Сервис не ответил за 5 с | «torrent news timeout: noty and error» (переписан) |
| kp-main-torrent-news-row | Ответ не того вида | «torrent news failed: noty and error» (переписан) |
| kp-main-torrent-news-row | Пустой список | «torrent news empty: warn only» (переписан) |
| kp-main-torrent-news-row | Список устарел | «torrent news stale title» (переписан) |
| kp-main-torrent-news-row | Ряд первый | «torrent news row first» (новый) |
| kp-main-torrent-news-row | Запрос к сервису | «torrent news requested once» (переписан) |
| kp-main-torrent-news-row | Ряд на приставке | `tests/live/torrent-news.sh` |
| kp-main-torrent-news-row | Открытый из ряда фильм ушёл | «torrent news skips watched tmdb» (переписан) |
| kp-main-torrent-news-row | Открытая карточка уходит из ряда | «torrent news opened card leaves row» (переписан) |
| kp-main-torrent-news-row | Сериал с тем же id не скрывает фильм | «torrent news keeps movie with tv id» (переписан) |
| kp-main-torrent-news-row | Всё открыто | «torrent news all watched: no row» (переписан) |
| kp-main-torrent-seasons-row | Ряд за «Новинками на торрентах» | «torrent seasons row after news» (переписан) |
| kp-main-torrent-seasons-row | Ряд без ряда фильмов | «torrent seasons row without news row» (переписан) |
| kp-main-torrent-seasons-row | Сериал из истории в ряду | «torrent seasons keeps watched series» (переписан) |
| kp-main-torrent-seasons-row | Сериал из истории до нового сезона | «torrent seasons watched series back after season check» (переписан) |
| kp-main-torrent-seasons-row | Открытый сезон уходит из ряда | «torrent seasons opened leaves row» (переписан) |
| kp-main-torrent-seasons-row | Следующий сезон снова в ряду | «torrent seasons next season back» (переписан) |
| kp-main-torrent-seasons-row | Ряд на приставке | `tests/live/torrent-news.sh` |
| kp-main-torrent-seasons-row | Сервис не ответил | «torrent rows service failed: one noty» (переписан) |
| kp-main-torrent-seasons-row | Ответ не того вида для обоих рядов | «torrent news failed: noty and error» (переписан) |
| kp-main-torrent-seasons-row | В ответе нет сезонов | «torrent seasons missing: noty, news row stays» (переписан) |
