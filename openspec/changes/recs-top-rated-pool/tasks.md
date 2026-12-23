## 0. Delivery start

- [x] 0.1 `agent-process start_change recs-top-rated-pool --planner Claude --implementer Claude`
  (tracking issue 206), дальше работа в `.claude/worktrees/recs-top-rated-pool`.

## 1. RED

- [ ] 1.1 `tests/js/kp-reactions-fix.test.js`: новые тесты из карты ниже. Пул виден как вход
  `Lampa.Arrays.shuffle`: тест подменяет её записывающей копией и собирает Главную ещё раз (`c.main()`).
  В обоих новых тестах рейтинг убывает вдоль `recs`, лучший фильм первый: двойник отдаёт список с конца,
  и при обратном порядке тесты прошли бы без сортировки.
  `agent-process check_red tests/test_plugin_js.py::test_plugin_js`. Коммит RED.

## 2. Отбор

- [ ] 2.1 `plugins/kp-reactions-fix.js`: `REC_POOL`; в `recsRow` сортировка `results` по убыванию
  `vote_average` и `Lampa.Arrays.shuffle(results.slice(0, REC_POOL)).slice(0, REC_ROW_LIMIT)`
  (design.md, решения 1–3).
  Проверка: `python -m pytest tests/test_plugin_js.py`.
- [ ] 2.2 `docs/lampa-config-review.md`, строка плагина: «до 40 случайных тайтлов» → «до 40 случайных из
  200 лучших по рейтингу TMDB». Проверка: `python scripts/ci_check.py`.
  Коммит группы.

## 3. Verify

- [ ] 3.1 `/simplify`, коммит правок.
- [ ] 3.2 `openspec validate --strict --all`.
- [ ] 3.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 4. Deliver

- [ ] 4.1 `agent-process archive_change recs-top-rated-pool`, затем
  `gh pr create --title "feat: recs-top-rated-pool" --body-file <отчёт>`. В отчёте — tracking issue
  простой ссылкой, карта, принципы §I, §VII.
- [ ] 4.2 `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`. Не больше трёх раундов
  правок по ревью.
- [ ] 4.3 После мержа и с разрешения пользователя — шаги на приставке (design.md, Migration Plan).

## Scenario → test map

Все тесты JS — в `tests/js/kp-reactions-fix.test.js`; без пометки — существующие, не меняются.

| Spec | Scenario | Test |
|---|---|---|
| kp-main-recommendations | Два ряда за «Сейчас смотрят» | «recs rows after now watching» |
| kp-main-recommendations | Ряд «Сейчас смотрят» без новинок | «recs rows keep place of hidden row» |
| kp-main-recommendations | Рядов «Сейчас смотрят» нет | «recs rows first without now watching» |
| kp-main-recommendations | Не больше 40 карточек | «recs row capped at 40, pages counted» |
| kp-main-recommendations | Ряд из 200 лучших | «recs row picks from 200 top rated» (новый) |
| kp-main-recommendations | «Ещё» ряда сериалов | «recs tv more opens core screen» |
| kp-main-recommendations | Проход закончился после прихода порции | «main waits for history pass» |
| kp-main-recommendations | Проход уже закончился | «main not delayed after pass» |
| kp-main-recommendations | Проход не успел | «recs incomplete after deadline» |
| kp-main-recommendations | Открытый фильм не в ряду | «recs row hides opened film» |
| kp-main-recommendations | Открытый сериал не в ряду | «recs row hides opened series» |
| kp-main-recommendations | Лучшие фильмы открыты | «recs row fills pool after hiding» (новый) |
| kp-main-recommendations | Все фильмы открыты | «recs row all opened: no row, warn» |
| kp-main-recommendations | Ряды на приставке | `tests/live/main-recs.sh`, задача 4.3 |
