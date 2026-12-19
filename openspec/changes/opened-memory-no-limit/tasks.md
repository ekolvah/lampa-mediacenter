## 0. Delivery start

- [x] 0.1 `agent-process start_change opened-memory-no-limit --planner Claude --implementer Claude`
  (tracking issue 204), дальше работа в `.claude/worktrees/opened-memory-no-limit`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: `opened memory capped at 600` и
  `series memory capped at 300` заменить тестами из карты ниже, по 1000 записей в памяти.
  `agent-process check_red tests/test_plugin_js.py::test_plugin_js`. Коммит RED.

## 2. Лимиты

- [ ] 2.1 `plugins/kp-reactions-fix.js`: убрать `OPENED_LIMIT`, `SERIES_LIMIT`, оба `slice` и
  `writeOpened()` (design.md, решения 1–3); комментарии ключей — без лимита. Проверки:
  - `python -m pytest tests/test_plugin_js.py`;
  - `grep -nE "OPENED_LIMIT|SERIES_LIMIT|writeOpened" plugins/kp-reactions-fix.js` ничего не находит.
- [ ] 2.2 `docs/lampa-config-review.md`: в строке плагина убрать «последние 600» и «последние 300».
  `docs/external-quotas.md`, «Запас»: в пункте `localStorage`, в выводе и в строке
  `localStorage` таблицы «Сервисы WebView» — замер 2026-12-19 и общий
  рост памяти открытых (~0,4 млн символов в год) вместо «единственный растущий расход — `kp_recs_*`».
  Проверка: `python scripts/ci_check.py`. Коммит группы.

## 3. Verify

- [ ] 3.1 `/simplify`, коммит правок.
- [ ] 3.2 `openspec validate --strict --all`.
- [ ] 3.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 4. Deliver

- [ ] 4.1 `agent-process archive_change opened-memory-no-limit`, затем
  `gh pr create --title "fix: opened-memory-no-limit" --body-file <отчёт>`. В отчёте — tracking issue
  простой ссылкой, карта, принципы §I, §IV, §V, §VII.
- [ ] 4.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.
- [ ] 4.3 После мержа и с разрешения пользователя — шаги на приставке (design.md, Migration Plan).

## Scenario → test map

Все тесты — в `tests/js/kp-reactions-fix.test.js`; без пометки — существующие, не меняются.

| Spec | Scenario | Test |
|---|---|---|
| kp-main-opened-movies | Открыт фильм из Кинопоиска | «opened kp film remembered» |
| kp-main-opened-movies | Открыт фильм tmdb | «opened tmdb film remembered» |
| kp-main-opened-movies | Фильм Кинопоиска выбран по году | «opened tmdb film: kp id by year» |
| kp-main-opened-movies | Сериал Кинопоиска не берётся для фильма | «opened tmdb film: kp series not taken» |
| kp-main-opened-movies | Фильма нет в Кинопоиске | «opened tmdb film not in kp: warn» |
| kp-main-opened-movies | Поиск не ответил | «opened tmdb film: kp search timeout warns» |
| kp-main-opened-movies | Источника KP нет | «opened cub film without KP source: warn» |
| kp-main-opened-movies | Повторное открытие не пишет | «opened same film again: no write» |
| kp-main-opened-movies | Фильм без imdb и без тайтла | «opened kp film without imdb and title» |
| kp-main-opened-movies | Сериал не запоминается | «opened tv not remembered» |
| kp-main-opened-movies | Ошибка карточки не запоминается | «opened full error not remembered» |
| kp-main-opened-movies | Старые id не вытесняются | «opened memory not evicted» (новый) |
| kp-main-opened-movies | Испорченная память | «opened memory corrupt: warn» |
| kp-main-opened-movies | Память не записана | «opened memory not saved warns» |
| kp-main-opened-series | Открыт сериал из Кинопоиска | «opened kp series remembered» |
| kp-main-opened-series | Открыт сериал tmdb | «opened tmdb series remembered, no extra request» |
| kp-main-opened-series | Название с кавычками | «opened tmdb series with quotes gets kp id» |
| kp-main-opened-series | Сериала нет в Кинопоиске | «opened tmdb series not in kp: warn» |
| kp-main-opened-series | Первый сезон | «opened series season 1 remembered» |
| kp-main-opened-series | Сезон не получен | «opened series without season: null» |
| kp-main-opened-series | Повторное открытие | «opened series again resets s, moves last» |
| kp-main-opened-series | Повторное открытие без сезона | «opened series again without season: s from n» |
| kp-main-opened-series | Один сериал — одна запись | «opened series merged by imdb» |
| kp-main-opened-series | Две записи одного сериала сливаются | «opened tmdb series folds two records» |
| kp-main-opened-series | Две записи сливаются без сезона | «opened tmdb series folds two records without season» |
| kp-main-opened-series | Фильм не запоминается | «opened film not in series memory» |
| kp-main-opened-series | Ошибка карточки не запоминается | «opened series full error not remembered» |
| kp-main-opened-series | Старые записи не вытесняются | «series memory not evicted» (новый) |
| kp-main-opened-series | Испорченная память | «series memory corrupt: warn» |
| kp-main-opened-series | Память не записана | «series memory not saved warns» |
| kp-main-opened-series | Старый ключ удалён | «seasons opened key removed at start» |
