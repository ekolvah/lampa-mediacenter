## 0. Delivery start

- [x] 0.1 `agent-process start_change kp-card-trailer-first --planner Claude --implementer Claude`
  (tracking issue 150), дальше работа в `.claude/worktrees/kp-card-trailer-first`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: `trailer after torrent` → `trailer first, torrent
  after` (`after[0]` — «Трейлер», `after[1]` — «Торренты»); `torrent button first, opens torrents`
  → `torrent button opens torrents` (кнопка через `c.button`, не `after[0]`); в `no button without
  trailers` — одна кнопка, «Торренты».
- [x] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Порядок кнопок (решение 1)

- [x] 2.1 `plugins/kp-reactions-fix.js`, `onFull`: `[trailerButton(e.body, name),
  torrentButton(e.body)]`; комментарий `trailerButton` («Трейлер» первая). Проверка:
  `node --test tests/js/kp-reactions-fix.test.js` зелёный.
- [x] 2.2 `docs/lampa-config-review.md`, строка `kp-reactions-fix.js`: «Трейлер» первая, «Торренты»
  за ней, без «Трейлера» — первые. Коммит группы.

## 3. Живая проверка от «Трейлер» (решение 2)

- [x] 3.1 `tests/live/kp-trailers/lib.js`, `openCard`: ждёт фокус на `.button--kp-trailer`, текст
  ошибки и комментарий — «Трейлер». `tests/live/kp-trailers.sh`: `play_trailer_button` — только OK и
  `trailer_plays`, шаг `button-focus` и файл `tests/live/kp-trailers/button-focus.js` удалить (фокус
  проверил `openCard`); комментарии `play_first_trailer`, `play_trailer_button` и блока «Зверь» —
  фокус на «Трейлер»; блок «1+1» — `play_trailer_button`, затем `DPAD_RIGHT,DPAD_CENTER`, шаг
  `torrents-open`, BACK; строка change в шапке. Проверка: `bash -n tests/live/kp-trailers.sh`,
  `grep -rn "button-focus\|фокус на «Торренты»" tests/live/` пуст. Коммит группы.

## 4. Verify

- [ ] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all`.
- [ ] 4.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change kp-card-trailer-first`, `gh pr create --draft --title
  "feat: kp-card-trailer-first" --body-file <отчёт>` (issue простой ссылкой; живая проверка в теле —
  ожидает разрешения пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 5.2 После архива, без отметки в репозитории. Только после разрешения пользователя, когда на
  приставке ничего не смотрят и не идёт живая проверка 147: если `origin/main` ушёл вперёд (например,
  влита 147) — сначала rebase ветки на `origin/main`, push и `agent-process wait_for_pr <PR>`, чтобы
  пин не потерял чужие правки плагина; затем снапшот `<дата>_kp-reactions-fix-<sha>`, пин плагина на
  sha ветки, `bash tests/live/kp-trailers.sh`, по CLAUDE.md — рестарт процесса и `screencap`
  карточки. Вывод — комментарием в PR. Только если зелёное: `gh pr ready <PR>`, затем
  `gh pr merge <PR> --auto --squash`.
- [ ] 5.3 Финальный пин — Migration Plan из design.md. Когда в `origin/main` есть и этот PR, и
  change 147 (`kp-main-hide-opened-movies`), либо 147 закрыт без слияния, и с теми же условиями, что
  в 5.2 (разрешение пользователя, на приставке ничего не смотрят, не идёт живая проверка 147):
  снапшот, пин плагина на sha `origin/main`, рестарт Lampa, `bash tests/live/kp-trailers.sh` →
  `OK: kp-trailers`. Если 147 ещё не влит — 5.3 ждёт его слияния.

## Scenario → test map

Тесты JS — `tests/js/kp-reactions-fix.test.js`. Живые — ждут задачи 5.2.

| Capability | Scenario | Test |
| --- | --- | --- |
| card-buttons | Торренты одним нажатием | «torrent button opens torrents» (переименован), «trailer first, torrent after» |
| card-buttons | Без трейлеров | «no button without trailers» (дополнен) |
| card-buttons | Торренты выключены | «no torrent button without enabled source» (без изменений) |
| card-buttons | Торренты с пульта | `bash tests/live/kp-trailers.sh`, блок «1+1», шаг `torrents-open` |
| kp-card-trailers | Первый ролик списка | «trailer first, torrent after», «button plays first item via engine onSelect» (без изменений) |
| kp-card-trailers | Без торрентов | «trailer first without torrents» (без изменений) |
| kp-card-trailers | Список пуст | «empty list shows list, warning» (без изменений) |
| kp-card-trailers | Трейлеров нет | «no button without trailers» (дополнен) |
| kp-card-trailers | Трейлер одним нажатием с пульта | `bash tests/live/kp-trailers.sh`, блок «Зверь», шаги `open-card-no-imdb` (фокус в `openCard`), `playing` |
| kp-card-trailers | Русский трейлер последнего сезона | «last season 2: service asked with season despite ru video, its video first» (без изменений) |
| kp-card-trailers | Объявленный сезон не считается | «last season from last episode, not number of seasons» (без изменений) |
| kp-card-trailers | Трейлер сезона из TMDB | «service gave nothing: newest TMDB season trailer first, warning» (без изменений) |
| kp-card-trailers | Видео сезона нет | «no season trailer, error or timeout: TMDB videos, warning» (без изменений) |
| kp-card-trailers | Сведения о сериале не получены | «tv details error: film behaviour, warning with id» (без изменений) |
| kp-card-trailers | Трейлер последнего сезона с пульта | `bash tests/live/kp-trailers.sh`, блок «Джентльмены» |
| kp-card-trailers | Русский трейлер карточки TMDB | «tmdb and cub card: service video first, no title search» (без изменений) |
| kp-card-trailers | Последний сезон карточки TMDB | «tmdb series season 2: service asked with season» (без изменений) |
| kp-card-trailers | Источник без full | «no cub.full: one error, tmdb card as is, KP card unchanged» (без изменений) |
| kp-card-trailers | Русский трейлер карточки TMDB с пульта | `bash tests/live/kp-trailers.sh`, блок «Чёрный лотос» |
| kp-card-trailers | Ролик сервиса без тайтла | «no title: service video only, no tmdb videos or reactions» (без изменений) |
| kp-card-trailers | Сервис ролик не дал без тайтла | «no title, service gave nothing: answer as is, warning» (без изменений) |
| kp-card-trailers | Трейлер без тайтла с пульта | `bash tests/live/kp-trailers.sh`, блок «KP без TMDB-тайтла» |
