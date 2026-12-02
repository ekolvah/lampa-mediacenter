## 0. Delivery start

- [x] 0.1 `agent-process start_change kp-new-rows-rotation --planner Claude --implementer Claude`
  (tracking issue 134), дальше работа в `.claude/worktrees/kp-new-rows-rotation`.

## 1. RED

- [x] 1.1 Тесты из карты ниже в `tests/js/kp-reactions-fix.test.js`. Двойник в `load()`:
  - опция `random` — массив чисел, которые по очереди отдаёт `Math.random` контекста `vm`
    (`Math: Object.assign(Object.create(Math), { random })`); по умолчанию `0` — страница 1, чтобы
    старые тесты рядов новинок не меняли ожиданий.
  Старые тесты, которые ждут `fetchPage(url, 1)` у ряда новинок, остаются зелёными на `random: 0`.
- [x] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Случайная страница (решение 1)

- [x] 2.1 `ROTATE_PAGES = 5`; в `loadRows` страница `1 + floor(random × N)`, N — `min(5,
  srcPages[url])`; ответ пишет `total_pages` в `srcPages[url]`; ответ с `total_pages` меньше
  выбранной и не меньше 1 — второй `fetchPage` со страницей `total_pages`, его `wait.pending()`
  берётся в колбэке первого ответа до отпускания слота, ответ первого запроса тогда в `answers[i]`
  не пишется, результат второго — в тот же `answers[i]`.
  Проверка: `node --test tests/js/kp-reactions-fix.test.js`, тесты «random page used», «short row
  repicks page», «repick failure warns», «known total pages narrows pick», «new release row url». Коммит группы.

## 3. Скрытие открытых карточек — снято

- [x] 3.1 Скрытие открытых карточек снято решением владельца при ревью PR #135 (design.md,
  Non-Goals): код, тесты и требование «Без открытых карточек» удалены, требование — изменением
  `kp-new-rows-drop-hiding`. Проверка: `node --test tests/js/kp-reactions-fix.test.js`. Коммит.

## 4. Доки

- [x] 4.1 Шапка `plugins/kp-reactions-fix.js` (абзац «Источник KP»: случайная страница), строка `kp-reactions-fix.js` в таблице плагинов `docs/lampa-config-review.md` —
  текущее состояние, старое удалить. Коммит.

## 5. Живая проверка

- [x] 5.1 Новый шаг `step rotation` в `tests/live/main-rows.sh` и `tests/live/main-rows/rotation.js`
  — «Ротация на приставке»: 5 раз собрать первую порцию подгрузки Главной KP и проверить, что
  наборы `id` «Топ новинок: фильмы» не все одинаковы.
- [x] 5.2 Снапшот пина по `docs/snapshots-convention.md`, пин `kp-reactions-fix.js` на sha ветки,
  `bash tests/live/main-rows.sh` → OK, `bash tests/live/now-watching.sh` → OK,
  `bash tests/live/main-recs.sh` → OK; затем `screencap` Главной, прокрученной до рядов новинок
  (процесс уже перезапущен скриптом). Коммит.

## 6. Verify

- [x] 6.1 `/simplify`, коммит его правок.
- [x] 6.2 `openspec validate --strict --all`.
- [x] 6.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 7. Deliver

- [x] 7.1 `agent-process archive_change kp-new-rows-rotation`, затем
  `gh pr create --title "feat: kp-new-rows-rotation" --body-file <отчёт>` (issue простой ссылкой),
  `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`.
- [ ] 7.2 После merge — Migration Plan из design.md, затем `bash tests/live/main-rows.sh` → OK.

## Scenario → test map

Все тесты, кроме живых шагов, — в `tests/js/kp-reactions-fix.test.js`.

| Спек | Сценарий | Тест |
|---|---|---|
| kp-main-new-release-rows | Ряды kp_source заменены | «kp rows replaced» (без изменений) |
| kp-main-new-release-rows | Запрос ряда | «new release row url» (без изменений) |
| kp-main-new-release-rows | «Ещё» ряда новинок | «new release row url» (без изменений) |
| kp-main-new-release-rows | Главная на приставке | `tests/live/main-rows.sh`, шаг `rows` |
| kp-main-new-release-rows | Ротация на приставке | `tests/live/main-rows.sh`, шаг `rotation` |
| kp-main-new-release-rows | Выбрана 3-я страница | «random page used» |
| kp-main-new-release-rows | Страниц меньше выбранной | «short row repicks page» |
| kp-main-new-release-rows | Повторный запрос не прошёл | «repick failure warns» |
| kp-main-new-release-rows | Число страниц уже известно | «known total pages narrows pick» |
