## 0. Delivery start

- [x] 0.1 `agent-process start_change kp-trailer-no-title-stable-card --planner Claude --implementer Claude`
  (tracking issue 138), дальше работа в `.claude/worktrees/kp-trailer-no-title-stable-card`.

## 1. RED

- [x] 1.1 no RED: меняется пример живой проверки, поведение плагина и юнит-тесты не меняются;
  падение воспроизведено живым прогоном (proposal.md, Why).

## 2. Пример без тайтла (решение 1)

- [x] 2.1 `tests/live/kp-trailers/open-card-no-title.js`: список `KP_1093784`, `KP_5088599`,
  `KP_1203028`, `KP_4314442`, берётся первая без тайтла (`!('reactions' in full)`), её id в итоге;
  без тайтла нет ни одной — `Live.check` со списком и советом взять старую карточку, не новинку;
  комментарий в шапке ссылается на этот change, а не на «Буду рядом».
- [x] 2.2 `tests/live/kp-trailers.sh`: заголовок блока «KP без TMDB-тайтла», строка change в шапке.
  Коммит группы.

## 3. Живая проверка

- [x] 3.1 `bash tests/live/kp-trailers.sh` → `OK: kp-trailers`. Упал на «1+1» (design.md,
  Non-Goals) — причину искать до правок (§V).

## 4. Verify

- [x] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all`.
- [ ] 4.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change kp-trailer-no-title-stable-card`, затем
  `gh pr create --title "test: kp-trailer-no-title-stable-card" --body-file <отчёт>` (issue
  простой ссылкой), `gh pr merge <PR> --auto --squash`, `agent-process wait_for_pr <PR>`.

## Scenario → test map

| Capability | Scenario | Test |
|---|---|---|
| kp-card-trailers | Ролик сервиса без тайтла | `tests/js/kp-reactions-fix.test.js`: `no title: service video only, no tmdb videos or reactions`, `find error warns with imdb_id, card opens` (без изменений) |
| kp-card-trailers | Сервис ролик не дал без тайтла | `tests/js/kp-reactions-fix.test.js`: `no title, service gave nothing: answer as is, warning` (без изменений) |
| kp-card-trailers | Трейлер без тайтла с пульта | `tests/live/kp-trailers.sh` (шаг `kp-trailers/open-card-no-title.js`, блок «KP без TMDB-тайтла») |
