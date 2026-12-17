## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-seasons-one-card --planner Claude --implementer Claude`
  (tracking issue 194), дальше работа в `.claude/worktrees/torrent-seasons-one-card`
  (`EnterWorktree`).

## 1. RED

- [x] 1.1 `tests/test_torrent_news.py` по таблице ниже:
  - `test_series_with_several_seasons_listed_once`: коллекции сезонов в порядке 2, 4, 3 (наибольший
    не первый и не последний), одна запись, `season` 4;
  - `test_series_weight_is_best_sid_over_seasons`: наибольшие `sid` трекеров — у разных сезонов; рядом
    два сериала с весом между лучшим сезоном и общим весом и между общим весом и суммой весов;
  - `test_series_tie_uses_earliest_release`: у сериала с двумя сезонами первая раздача одного раньше,
    другого позже, чем у второго сериала того же веса; второй сериал — первым;
  - `test_pack_seasons_share_tmdb_requests`: ожидание списка — одна запись, сезон 3; проверки числа
    запросов прежние;
  - `test_seasons_on_different_trackers_not_summed`: сезоны 1, 2 и 3 на одном трекере каждый, список
    пуст.
- [x] 1.2 `agent-process check_red` с node ids первых четырёх тестов, коммит RED.
  `test_seasons_on_different_trackers_not_summed` зелёный и до правки (сторожит design.md, решение 1) и
  сюда не входит.

## 2. Сервис

- [x] 2.1 `tools/torrent_news.py`: склейка по `card["id"]`, наибольший `tag` в `Releases.add()`,
  элемент ответа после склейки (design.md, решения 1–5); докстринги и комментарий `Kind`. Проверка:
  `python -m pytest tests/test_torrent_news.py`.
- [x] 2.2 `tests/live/torrent-news/service.sh`: повтор `card.id` в `seasons` — FAIL с этими записями.
  Проверка: `bash -n tests/live/torrent-news/service.sh`.
- [x] 2.3 `docs/jacred-on-ugoos.md`, «Новинки на торрентах»: в `seasons` одна запись на сериал, `season`
  — наибольший из прошедших отбор. Проверка: `python scripts/ci_check.py --only links`; коммит группы.

## 3. Приставка

- [x] 3.1 До правки: `bash tests/live/torrent-news.sh service` с новой проверкой. Если повторы ещё в
  окне — FAIL на них; если нет — записать это в отчёт PR.
- [x] 3.2 Снапшот по docs/snapshots-convention.md (`/data/debian/opt/torrent-news/torrent_news.py`),
  `adb push tools/torrent_news.py`, перезапуск сервиса (docs/jacred-on-ugoos.md), дождаться конца
  первого опроса (~20 мин). Проверка: `bash tests/live/torrent-news.sh service home more`; итог — в
  `NOTES.md` снапшота и в отчёт PR.
- [x] 3.3 (добавлено пользователем при реализации) `tests/live/torrent-news/more.js`: не ждать карточек с
  вердиктом `miss` плагина бейджей; пропажа без вердикта — FAIL. Проверка: шаг `more` из 3.2.

## 4. Verify

- [x] 4.1 `/simplify`, коммит его правок; если он изменил `tools/torrent_news.py` — повторить 3.2.
- [x] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [x] 5.1 `agent-process archive_change torrent-seasons-one-card`, `gh pr create --title "fix:
  torrent-seasons-one-card" --body-file <report>` (issue — простой ссылкой), `gh pr merge <PR> --auto
  --squash`, `agent-process wait_for_pr <PR>`.

## Scenario → test map

Тесты — `tests/test_torrent_news.py`, capability — `torrent-news-service`.

| Scenario | Test |
| --- | --- |
| Список отдан | `test_news_returns_list_with_cors` |
| Список ещё не собран | `test_news_empty_before_first_poll` |
| Только loopback | `test_server_listens_on_loopback_9119` |
| Новинки на приставке | n/a: живая проверка, `bash tests/live/torrent-news.sh service` (задача 3.2) |
| Сезон подтверждён | `test_season_confirmed_by_air_date` |
| Старый сезон отсеян | `test_old_season_rejected_not_retried` |
| Первый сезон без tv/{id} | `test_first_season_uses_first_air_date` |
| Сезоны пака — один поиск | `test_pack_seasons_share_tmdb_requests` (изменён) |
| Сезона нет в TMDB | `test_missing_season_or_air_date_rejected` |
| Подходит второй кандидат | `test_second_candidate_accepted` |
| Найден по оригинальному названию | `test_season_match_by_original_name` |
| Ошибка TMDB при проверке сезона | `test_season_tmdb_error_logs_and_marks_stale` |
| Два названия, один сезон | `test_same_series_season_listed_once` |
| Несколько сезонов одного сериала | `test_series_with_several_seasons_listed_once` (новый) |
| Сезоны на разных трекерах не складываются | `test_seasons_on_different_trackers_not_summed` (новый) |
| Тяжёлый сезон первым | `test_seasons_order_by_weight_then_first` |
| Вес нескольких сезонов | `test_series_weight_is_best_sid_over_seasons` (новый) |
| Равный вес и несколько сезонов | `test_series_tie_uses_earliest_release` (новый) |
