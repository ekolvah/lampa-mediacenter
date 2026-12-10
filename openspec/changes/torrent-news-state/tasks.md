## 0. Delivery start

- [x] 0.1 `agent-process start_change torrent-news-state --planner Claude --implementer Claude`
  (tracking issue 174), дальше работа в `.claude/worktrees/torrent-news-state` (`EnterWorktree`).

## 1. RED

- [ ] 1.1 Заглушка в `tools/torrent_news.py`: константа `VERSION`, функции `load_state(path)` и
  `save_state(path, cursor, by_key)`, бросающие `NotImplementedError`; `News(feed, tmdb, clock,
  state_path=None)` принимает путь и пока не использует. Без неё тесты падают на сборке, а это не RED.
- [ ] 1.2 `tests/test_torrent_news.py`: помощник `make(..., state_path=None)`; файл состояния — в
  `tmp_path`, «другая версия» — файл с `version`, не равной `VERSION`; ошибка записи — путь внутри
  несуществующего каталога. `test_unaccepted_state_reads_window` параметризован: `missing` и
  `other_version` проверяют WARNING, `truncated`, `wrong_shape` и `unknown_kind` — ERROR; во всех
  случаях первый запрос — «сейчас минус 30 дней». `test_restart_resumes_from_saved_cursor`
  проверяет и новый поиск «Вывоза» в двойнике TMDB. Тесты — по таблице «Scenario → test map» ниже.
- [ ] 1.3 `agent-process check_red` с node ids новых тестов, коммит RED.

## 2. Файл состояния

- [ ] 2.1 `save_state` (design.md, решения 1 и 3): записи вида из решения 1, `json.dumps` с
  `ensure_ascii=False` и компактными разделителями, временный `state.json.tmp`, `flush` +
  `os.fsync`, `os.replace`; INFO с числом записей и размером. `_poll` вызывает его после блока под
  `_lock`, ошибку не ловит. Проверка:
  `pytest tests/test_torrent_news.py -k "restart_resumes or write_failure"`.
- [ ] 2.2 `load_state` и конструктор `News` (решение 4): сборка записей в один `try/except`,
  явные проверки типов и вида записи, присваивание только после успеха; WARNING — нет файла или
  другая версия, ERROR — остальное; курсор при загрузке — `max(cursor, to_filetime(clock() -
  WINDOW))`, `_poll` не меняется. Проверка:
  `pytest tests/test_torrent_news.py -k "state or window"`.
- [ ] 2.3 `main()`: `VERSION` — SHA-256 байтов скрипта, `state_path = env.parent / "state.json"`
  (решения 2 и 5), докстринг модуля. Проверка: `pytest tests/test_torrent_news.py`; коммит группы.

## 3. Приставка и документ

- [ ] 3.1 `tests/live/torrent-news/restart.sh` и шаг `restart` в `tests/live/torrent-news.sh`,
  не в наборе шагов по умолчанию (решение 6). Проверка: `bash -n` обоих файлов и
  `bash tests/live/torrent-news.sh` без аргументов не запускает `restart`.
- [ ] 3.2 `docs/jacred-on-ugoos.md`, раздел «Новинки на торрентах»: вместо «состояние только в
  памяти» — файл `state.json`, что в нём, когда сервис его не принимает и читает 30 дней (после
  деплоя скрипта), что ошибка записи — неудачный опрос. Проверка:
  `python scripts/ci_check.py --only links`; коммит группы.
- [ ] 3.3 Снапшот по docs/snapshots-convention.md (`/data/debian/opt/torrent-news/torrent_news.py`),
  `adb push tools/torrent_news.py`, рестарт сервиса; дождаться первого полного опроса
  (`bash tests/live/torrent-news.sh service`) и появления `state.json`. Проверка:
  `bash tests/live/torrent-news.sh restart service` — `stale` = `null` с непустыми `results` и `seasons`
  не дольше 300 с; время и размер файла (INFO записи в `run.log`) — в отчёт PR и `NOTES.md`
  снапшота.

## 4. Verify

- [ ] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change torrent-news-state`, `gh pr create --title "feat:
  torrent-news-state" --body-file <report>` (issue #174 — простой ссылкой), `gh pr merge <PR>
  --auto --squash`, `agent-process wait_for_pr <PR>`.

## Scenario → test map

Тесты — `tests/test_torrent_news.py`.

| Capability | Scenario | Test |
| --- | --- | --- |
| torrent-news-service | Чтение страницами | `test_poll_reads_pages_until_nextread_false` |
| torrent-news-service | Первый запуск | `test_first_poll_starts_30_days_back`, `test_unaccepted_state_reads_window[missing]` |
| torrent-news-service | Рестарт продолжает с курсора | `test_restart_resumes_from_saved_cursor`, `test_main_reads_state_beside_env` |
| torrent-news-service | Сохранённый курсор старше окна | `test_saved_cursor_older_than_window_clamped` |
| torrent-news-service | Битый файл состояния | `test_unaccepted_state_reads_window[truncated]`, `[wrong_shape]`, `[unknown_kind]` |
| torrent-news-service | Файл другой версии скрипта | `test_unaccepted_state_reads_window[missing]`, `[other_version]` |
| torrent-news-service | Файл не записался | `test_state_write_failure_fails_poll` |
| torrent-news-service | Рестарт на приставке | n/a: живая проверка, `bash tests/live/torrent-news.sh restart service` (задача 3.3) |
