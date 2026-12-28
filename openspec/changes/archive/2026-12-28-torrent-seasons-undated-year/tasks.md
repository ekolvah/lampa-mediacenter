## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-seasons-undated-year --planner Claude --implementer
  Claude` (tracking issue 212), дальше работа в `.claude/worktrees/torrent-seasons-undated-year`
  (`EnterWorktree`).

## 1. RED

- [x] 1.1 `tests/test_torrent_news.py` по таблице ниже:
  - `test_season_confirmed_by_air_date`: граница — 2025-11-20 подходит, 2025-11-19 нет;
  - `test_undated_last_season_listed`: сезоны 1–3 с датами, 4-й с `air_date` `null`, раздача 4-го;
  - `test_missing_season_or_air_date_rejected`: добавить случаи «2-й без даты между 1-м и 3-м с датами»
    и «дата есть только у сезона 0».
- [x] 1.2 `agent-process check_red` с node ids `test_season_confirmed_by_air_date[2025-11-20-True]` и
  `test_undated_last_season_listed`, коммит RED. Остальные зелёные и до правки (сторожат design.md,
  решения 1 и 2) и сюда не входят.

## 2. Сервис

- [x] 2.1 `tools/torrent_news.py`: design.md, решения 1–4; докстринги и текст причины в логе. Проверка:
  `python -m pytest tests/test_torrent_news.py`.
- [x] 2.2 `docs/jacred-on-ugoos.md`, «Новинки на торрентах»: порог и сезон без даты. Проверка:
  `python scripts/ci_check.py --only links`; коммит группы.

## 3. Verify

- [x] 3.1 `/simplify`, коммит его правок.
- [x] 3.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 4. Приставка

- [x] 4.1 Снапшот по docs/snapshots-convention.md (`torrent_news.py` и
  `state.json` из `/data/debian/opt/torrent-news/`),
  `adb push tools/torrent_news.py`, перезапуск сервиса (docs/jacred-on-ugoos.md), дождаться конца
  первого опроса (~20 мин). Проверка: `bash tests/live/torrent-news.sh service home more`, а в
  `seasons` есть шесть сериалов из design.md (решения 1 и 2), пока они в окне (вышли пять: у «Титанов» 5 нашлась
  раздача старше окна), и нет отсеянных из
  решения 1; итог — в `NOTES.md` снапшота и в отчёт PR.

## 5. Deliver

- [x] 5.1 `agent-process archive_change torrent-seasons-undated-year`, `gh pr create --title "fix:
  torrent-seasons-undated-year" --body-file <report>` (issue — простой ссылкой),
  `agent-process wait_for_pr <PR>`; автослияние после одобрения включает `auto-merge.yml`.

## Scenario → test map

Тесты — `tests/test_torrent_news.py`, capability — `torrent-news-service`.

| Scenario | Test |
| --- | --- |
| Сезон подтверждён | `test_season_confirmed_by_air_date` |
| Раздачи через месяцы после выхода | `test_season_confirmed_by_air_date` (изменён) |
| Старый сезон отсеян | `test_old_season_rejected_not_retried` |
| Новый сезон без даты | `test_undated_last_season_listed` (новый) |
| Сезон без даты в середине | `test_missing_season_or_air_date_rejected` (изменён) |
| Первый сезон без tv/{id} | `test_first_season_uses_first_air_date` |
| Сезоны пака — один поиск | `test_pack_seasons_share_tmdb_requests` |
| Сезона нет в TMDB | `test_missing_season_or_air_date_rejected` (изменён) |
| Подходит второй кандидат | `test_second_candidate_accepted` |
| Найден по оригинальному названию | `test_season_match_by_original_name` |
| Ошибка TMDB при проверке сезона | `test_season_tmdb_error_logs_and_marks_stale` |
| Два названия, один сезон | `test_same_series_season_listed_once` |
| Несколько сезонов одного сериала | `test_series_with_several_seasons_listed_once` |
| Сезоны на разных трекерах не складываются | `test_seasons_on_different_trackers_not_summed` |
