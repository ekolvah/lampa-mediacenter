## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-news-opened --planner Claude --implementer Claude`
  (tracking issue 145), дальше работа в `.claude/worktrees/torrent-news-opened`.

## 1. RED

- [ ] 1.1 `tests/js/kp-reactions-fix.test.js`: опция `newsOpened` двойника кладёт ключ
  `kp_torrent_news_opened` в `store` (как `seen`), по умолчанию ключа нет. Константа
  `NEWS_OPENED = 'kp_torrent_news_opened'` рядом с `NEWS_LIST`. Тесты по таблице «Scenario → test
  map» на готовых помощниках: карточку открывает `openSource(c, 'tmdb' | 'cub', { id, method })`,
  Главную пересобирает `c.main()`, ряд — `row(c, NEWS_ROW)` и `recIds`, «Ещё» — `fullList(c,
  NEWS_LIST, 1)`, записи ключа — `setsOf(c, NEWS_OPENED)`, значение — `plain(c.store[NEWS_OPENED])`,
  предупреждение — `warnedWith(c, NEWS_OPENED)`.
- [ ] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Плагин

- [ ] 2.1 `plugins/kp-reactions-fix.js`: `NEWS_OPENED_KEY` и `newsCards` на уровне модуля (решение 3),
  `readNewsOpened()` с `console.warn` на не массив (решение 5), `markNewsOpened(title)` в обёртке
  `full` рядом с `markOpened` (решения 1, 2): сначала проверки метода, `newsCards` и id в ответе,
  потом чтение ключа; запись только при изменении; `console.error` раннего выхода `patchSourceCards()`
  называет и память открытых новинок. Проверка: тесты памяти зелёные
  (`node --test tests/js/kp-reactions-fix.test.js`).
- [ ] 2.2 `newsRows()` пропускает id из памяти вдобавок к `isWatched` (delta «Открытые фильмы не в
  ряду»); «Ещё» без изменений. Абзац «Новинки на торрентах» шапки плагина: память открытых и ключ.
  Проверка: `node --test tests/js/kp-reactions-fix.test.js` зелёный. Коммит группы.

## 3. Живая проверка и доки

- [ ] 3.1 `tests/live/torrent-news/opened.js` и шаг `opened` в `tests/live/torrent-news.sh` (в списке
  шагов по умолчанию после `more`, в шапке и в сообщении о неизвестном шаге) по решению 6. Проверка:
  `bash -n tests/live/torrent-news.sh`, `node --check tests/live/torrent-news/opened.js`.
- [ ] 3.2 docs/lampa-config-review.md, описание плагина: ряд пропускает и фильмы, чьи карточки
  открывали (ключ `kp_torrent_news_opened`, только на этом устройстве). Проверка:
  `python scripts/ci_check.py --only links`. Коммит группы.
## 4. Verify

- [ ] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change torrent-news-opened`, `gh pr create --draft --title "feat:
  torrent-news-opened" --body-file <report>` (живая проверка в теле — ожидает разрешения
  пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 5.2 После архива, без отметки в репозитории; **не в этой сессии**: на приставке смотрят фильм.
  Только после разрешения пользователя: снапшот `<дата>_kp-reactions-fix-<sha>`, подключение плагина
  на sha ветки, перезапуск Lampa, `bash tests/live/torrent-news.sh`, по CLAUDE.md — рестарт процесса
  и `screencap` Главной. Вывод — комментарием в PR. Только если всё зелёное: `gh pr ready <PR>`, затем
  `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Тесты JS — `tests/js/kp-reactions-fix.test.js`.

| Capability | Scenario | Test |
| --- | --- | --- |
| kp-main-torrent-news-row | Открытый из ряда фильм ушёл | «torrent news skips watched tmdb» (без изменений) |
| kp-main-torrent-news-row | Фильм, открытый из Кинопоиска | «torrent news skips watched kp» (без изменений) |
| kp-main-torrent-news-row | Сериал с тем же id не скрывает фильм | «torrent news keeps movie with tv id» (без изменений) |
| kp-main-torrent-news-row | Всё открыто | «torrent news all watched: no row» (без изменений) |
| kp-main-torrent-news-row | Проход по истории не успел | «torrent news incomplete after deadline» (без изменений) |
| kp-main-torrent-news-row | Открытая карточка уходит из ряда | «torrent news opened card leaves row» |
| kp-main-torrent-news-row | Открытая карточка в «Ещё» на месте | «torrent news opened card stays in more» |
| kp-main-torrent-news-row | Сериал с тем же id не запоминается | «torrent news opened tv not remembered» |
| kp-main-torrent-news-row | Фильм не из ответа не запоминается | «torrent news opened film outside list not remembered» |
| kp-main-torrent-news-row | В памяти только фильмы ответа | «torrent news opened memory keeps only listed» |
| kp-main-torrent-news-row | Повторное открытие не пишет | «torrent news reopen does not write» |
| kp-main-torrent-news-row | Открыт до ответа сервиса | «torrent news opened before answer not remembered» |
| kp-main-torrent-news-row | Испорченная память | «torrent news opened memory corrupt: warn» |
| kp-main-torrent-news-row | Открытый фильм на приставке | `tests/live/torrent-news.sh`, шаг `opened` (задача 5.2, ждёт разрешения) |
