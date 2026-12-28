## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-news-namesakes --planner Claude --implementer Claude`
  (tracking issue 214), дальше работа в `.claude/worktrees/torrent-news-namesakes` (`EnterWorktree`).

## 1. RED

- [ ] 1.1 `tests/test_torrent_news.py` по таблице ниже. Двойник `FakeFeed` получает `search(name)`: он
  отдаёт без отбора раздачи отданных страниц и `base` (база JacRed шире окна), исключение для
  названия бросает `_raise_or()`. Адаптер — `test_jacred_adapter_search` на заглушке `tmdb_stub()`:
  с двумя раздачами из design.md, решение 2: путь, `exact=true`, `collection_releases()` находит в ответе
  5-й сезон только по первой; ответ не списком — `FeedError`; отказ соединения — параметр
  `test_jacred_adapter_maps_refused_connection`. В `test_first_quality_release_older_than_window` и
  `test_season_older_than_window_not_listed` свежие раздачи — на всех `TRACKERS3`, чтобы отсеять запись
  могла только старая.
- [ ] 1.2 `agent-process check_red` с node ids новых тестов, кроме `test_expired_first_release_rechecks_film`:
  он от регресса и зелёный до правки. Коммит RED.

## 2. Сервис

- [ ] 2.1 `tools/torrent_news.py`: design.md, решения 1–6. Проверка:
  `python -m pytest tests/test_torrent_news.py`.
- [ ] 2.2 `docs/jacred-on-ugoos.md`, «Новинки на торрентах»: проверка старых раздач, причина в `stale`,
  ~30 минут первого опроса. Проверка: `python scripts/ci_check.py --only links`; коммит группы.

## 3. Verify

- [ ] 3.1 `/simplify`, коммит его правок.
- [ ] 3.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 4. Приставка

- [ ] 4.1 После согласия пользователя: снапшот по docs/snapshots-convention.md (`torrent_news.py` и
  `state.json` из `/data/debian/opt/torrent-news/`), `adb push tools/torrent_news.py`, перезапуск
  сервиса (docs/jacred-on-ugoos.md), конец первого опроса. Проверка:
  `bash tests/live/torrent-news.sh service home more`; в `seasons` есть «Третий лишний» 1 (id 291074) и
  «Гарфилд» 1 (255834), пока они в окне, и нет «Титанов» 5; итог — в `NOTES.md` снапшота и в отчёт PR.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change torrent-news-namesakes`, `gh pr create --title "fix:
  torrent-news-namesakes" --body-file <report>` (issue — простой ссылкой),
  `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`.

## Scenario → test map

Тесты — `tests/test_torrent_news.py`, capability — `torrent-news-service`.

| Scenario | Test |
| --- | --- |
| Новый сериал с названием старого | `test_old_namesake_does_not_hide_new_season` (новый) |
| Тёзка в той же коллекции | `test_old_namesake_does_not_hide_new_season` (новый) |
| Тот же сезон под другим написанием | `test_old_release_outside_window_rejects_season` (новый) |
| Раздача до даты выхода | `test_old_release_margin_before_film_date` (новый) |
| Сезон без даты со старой раздачей | `test_undated_last_season_listed` (новый параметр) |
| Первая коллекция вышла из окна | `test_expired_collection_rechecks_film` (новый) |
| Первая раздача вышла из окна | `test_expired_first_release_rechecks_film` (новый) |
| Ошибка поиска в JacRed | `test_jacred_search_error_skips_one_film` (новый) |
| Новинка после отказа старому тёзке | `test_refused_namesake_does_not_hide_new_season` (новый) |
| Новинка на трёх трекерах | `test_movie_on_three_trackers_is_news` |
| Мало трекеров | `test_two_trackers_not_news` |
| Первая качественная раздача старше 30 дней | `test_first_quality_release_older_than_window` |
| Фильм вышел из окна | `test_film_leaves_window_without_new_collections` |
| Раздача сериала не в счёт | `test_series_release_not_counted` |
| Старый год, нет русского названия | `test_old_year_and_latin_name_not_news` |
| Два года под одним ключом | `test_one_key_two_years_are_two_films` |
| Найден по русскому названию | `test_tmdb_match_by_ru_title` |
| Найден по оригинальному названию | `test_tmdb_match_by_original_title_skips_undated` |
| Не найден | `test_tmdb_not_found_warns_and_retries_after_day` |
| Ошибка TMDB | `test_tmdb_error_logs_and_marks_stale` |
| Найденное не ищется повторно | `test_tmdb_match_remembered` |
| JacRed не отвечает | `test_failed_poll_keeps_list_marks_stale_retries_in_5_min` |
| Непредвиденная ошибка опроса | `test_unexpected_poll_error_caught` |
| Опрос завис | `test_stale_when_last_poll_older_than_2h` |
| Изменений нет двое суток | `test_no_collections_48h_marks_stale` |
| Списки из файла без удачного опроса | `test_saved_lists_marked_stale_after_2h` |
| Новый сезон на трёх трекерах | `test_season_on_three_trackers_listed` |
| Пак засчитан каждому сезону | `test_pack_counts_for_each_season` |
| Без номера — первый сезон | `test_no_seasons_is_season_one` |
| Сезон старше 30 дней | `test_season_older_than_window_not_listed` |
| Фильм и аниме не в счёт | `test_movie_and_anime_not_seasons` |
| Сезон подтверждён | `test_season_confirmed_by_air_date` |
| Раздачи через месяцы после выхода | `test_season_confirmed_by_air_date` |
| Новый сезон без даты | `test_undated_last_season_listed` |
| Сезон без даты в середине | `test_missing_season_or_air_date_rejected` |
| Старый сезон отсеян | `test_old_season_rejected_and_retried_after_day` (переписан `test_old_season_rejected_not_retried`) |
| Первый сезон без tv/{id} | `test_first_season_uses_first_air_date` |
| Сезоны пака — один поиск | `test_pack_seasons_share_tmdb_requests` |
| Сезона нет в TMDB | `test_missing_season_or_air_date_rejected` |
| Подходит второй кандидат | `test_second_candidate_accepted` |
| Найден по оригинальному названию | `test_season_match_by_original_name` |
| Ошибка TMDB при проверке сезона | `test_season_tmdb_error_logs_and_marks_stale` |
| Два названия, один сезон | `test_same_series_season_listed_once` |
| Несколько сезонов одного сериала | `test_series_with_several_seasons_listed_once` |
| Сезоны на разных трекерах не складываются | `test_seasons_on_different_trackers_not_summed` |
