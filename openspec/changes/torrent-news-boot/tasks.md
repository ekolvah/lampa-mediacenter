## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-news-boot --planner Claude --implementer Claude`
  (tracking issue 191), дальше работа в `.claude/worktrees/torrent-news-boot` (`EnterWorktree`).

## 1. RED

- [x] 1.1 Заглушка в `tools/torrent_news.py`, чтобы тесты падали на проверке, а не на сборке:
  `save_state` принимает `matches` и не пишет его, `load_state` возвращает третьим пустой словарь.
- [x] 1.2 `tests/test_torrent_news.py` по таблице ниже. Вызовы `save_state` в существующих тестах
  получают `matches`; `test_saved_cursor_older_than_window_clamped` сохраняет карточки обеих записей и
  проверяет списки ещё до `poll()`; `test_unaccepted_state_reads_window` получает случай
  `card_without_id` (присваивает `data["matches"]` целиком: под заглушкой поля в файле нет); `test_restart_resumes_from_saved_cursor` ждёт, что поиска «Вывоза» нет. Сверх таблицы —
  `test_state_drops_card_of_gone_record`: после первого опроса карточка фильма в файле есть,
  после второго, где коллекция пришла без его раздач, её нет.
- [x] 1.3 `agent-process check_red` с node ids новых тестов и тех, где изменилось ожидание (из
  `test_unaccepted_state_reads_window` — только `[card_without_id]`), коммит RED. Тесты, где
  изменился лишь вызов `save_state`, остаются зелёными и сюда не входят.

## 2. Сервис

- [x] 2.1 Карточки в `state.json` (design.md, решение 1): `save_state` пишет найденные карточки,
  `load_state` проверяет и возвращает их, `_merged` оставляет в `_matches` только записи окна;
  докстринги функций и модуля.
  Проверка: `pytest tests/test_torrent_news.py -k "unaccepted or drops_card or resumes or tmdb_fails or write_failure"`.
- [x] 2.2 Списки при старте (решение 2): конструктор собирает `_lists` через `_rebuild` только по
  известным карточкам; `answer()` до первого удачного опроса не помечает непустые списки 2 часа от
  старта. Проверка: `pytest tests/test_torrent_news.py -k "restart or saved or empty_before_first_poll"`.
- [x] 2.3 Пауза повтора (решение 3) в `poll()`. Проверка: `pytest tests/test_torrent_news.py`;
  коммит группы.

## 3. Приставка и документ

- [x] 3.1 `tests/live/torrent-news/restart.sh`: первый ответ `/news` после рестарта — с непустыми
  `results` и `seasons`, конец первого опроса — по новому inode `state.json` (прежний
  снимается после остановки сервиса), затем `stale` = `null`
  (решение 4); комментарии в нём и в `tests/live/torrent-news.sh`. Проверка:
  `bash -n` обоих файлов.
- [x] 3.2 `docs/jacred-on-ugoos.md`, раздел «Новинки на торрентах» и строка таблицы о `state.json`:
  карточки TMDB в файле, списки сразу после старта без пометки (до 2 часов без удачного опроса), паузы повтора. Проверка:
  `python scripts/ci_check.py --only links`; коммит группы.
- [ ] 3.3 Снапшот по docs/snapshots-convention.md (`/data/debian/opt/torrent-news/torrent_news.py`),
  `adb push tools/torrent_news.py`, рестарт сервиса, дождаться первого полного опроса (~20 мин).
  Проверка: `bash tests/live/torrent-news.sh restart service`.
- [ ] 3.4 С согласия пользователя (приставка может быть занята) перезагрузить её. Проверка: оба ряда
  есть в первой сборке Главной без « · устарел» (`python tools/screen.py lampa`), а в `run.log` первый удачный опрос
  начался не позже чем через 2T + 5 с после старта сервиса, где T — время готовности JacRed. Времена
  — в отчёт PR и `NOTES.md` снапшота.

## 4. Verify

- [x] 4.1 `/simplify`, коммит его правок; если он изменил `tools/torrent_news.py` — повторить 3.3.
- [ ] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.
- [x] 4.3 Скан секретов порциями в `scripts/ci_check.py` (добавлено в ходе работы, proposal.md,
  Impact). Проверка: `pytest tests/test_ci_check.py`, `python scripts/ci_check.py`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change torrent-news-boot`, `gh pr create --title "fix:
  torrent-news-boot" --body-file <report>` (issue — простой ссылкой), `gh pr merge <PR> --auto
  --squash`, `agent-process wait_for_pr <PR>`.

## Scenario → test map

Тесты — `tests/test_torrent_news.py`.

| Capability | Scenario | Test |
| --- | --- | --- |
| torrent-news-service | Чтение страницами | `test_poll_reads_pages_until_nextread_false` |
| torrent-news-service | Первый запуск | `test_first_poll_starts_30_days_back` |
| torrent-news-service | JacRed поднялся позже сервиса | `test_failed_first_poll_backs_off` (новый) |
| torrent-news-service | Список отдан | `test_news_returns_list_with_cors` |
| torrent-news-service | Список ещё не собран | `test_news_empty_before_first_poll` |
| torrent-news-service | Только loopback | `test_server_listens_on_loopback_9119` |
| torrent-news-service | Новинки на приставке | n/a: живая проверка, `bash tests/live/torrent-news.sh service` (задача 3.3) |
| torrent-news-service | JacRed не отвечает | `test_failed_poll_keeps_list_marks_stale_retries_in_5_min` |
| torrent-news-service | Непредвиденная ошибка опроса | `test_unexpected_poll_error_caught` |
| torrent-news-service | Опрос завис | `test_stale_when_last_poll_older_than_2h` |
| torrent-news-service | Изменений нет двое суток | `test_no_collections_48h_marks_stale` |
| torrent-news-service | Списки из файла без удачного опроса | `test_saved_lists_marked_stale_after_2h` (новый) |
| torrent-news-service | Рестарт продолжает с курсора | `test_restart_resumes_from_saved_cursor` (изменён) |
| torrent-news-service | Списки сразу после рестарта | `test_restart_serves_saved_lists` (новый) |
| torrent-news-service | TMDB не отвечает после рестарта | `test_restart_keeps_cards_when_tmdb_fails` (новый) |
| torrent-news-service | Сохранённый курсор старше окна | `test_saved_cursor_older_than_window_clamped` (изменён) |
| torrent-news-service | Битый файл состояния | `test_unaccepted_state_reads_window[truncated]`, `[wrong_shape]`, `[unknown_kind]`, `[card_without_id]` (новый случай) |
| torrent-news-service | Файл другой версии скрипта | `test_unaccepted_state_reads_window[missing]`, `[other_version]` |
| torrent-news-service | Файл не записался | `test_state_write_failure_fails_poll` |
| torrent-news-service | Рестарт на приставке | n/a: живая проверка, `bash tests/live/torrent-news.sh restart` (задача 3.3) |
