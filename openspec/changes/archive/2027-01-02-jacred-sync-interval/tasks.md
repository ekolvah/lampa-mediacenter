## 0. Delivery start

- [x] 0.1 `agent-process start_change jacred-sync-interval --planner Claude --implementer Claude`
  (tracking issue 217), дальше работа в `.claude/worktrees/jacred-sync-interval` (`EnterWorktree`).

## 1. RED

- [x] 1.1 no RED: меняются конфиг на приставке, которого нет в репозитории, и документ. Состояние «до» —
  в proposal.md, Why: после `sync: end` 2026-12-28 21:56:00 UTC больше 18 часов нет нового `sync: start`.

## 2. Документ

- [x] 2.1 `docs/jacred-on-ugoos.md`, «Откуда берутся новые торренты»: `timeSync` 120 и почему не реже и не
  чаще (срыв при загрузке, запись 66 МБ за проход); новое значение действует после перезапуска JacRed. В
  «Проверить, что синхронизация идёт» — `missing fbd` с `added 0` бывает и без сети, как отличить.
  Проверка: `grep -n "1440\|раз в сутки\|Суточный" docs/jacred-on-ugoos.md` — про синхронизацию ничего.
- [x] 2.2 Там же, «Запуск»: запуск и перезапуск — `adb shell 'su -mm -c "…"'`, одной фразой почему
  (proposal.md, What Changes); `adb root` остаётся для `adb push` и `adb pull`. JacRed после `pkill`
  завершается от 20 с до 1,5 минуты (дописывает базу). Проверка: запуск `start.d/trailer-search.sh`
  командой из дока отвечает `already running`, код 0; `python scripts/ci_check.py --only links`. Коммит группы.

## 3. Приставка

Группа меняет приставку: только с согласия пользователя; 3.1 и 3.2 — когда никто не смотрит.

- [x] 3.1 Снапшот по docs/snapshots-convention.md: `NOTES.md`, затем `adb root` и `adb pull`
  `/data/debian/opt/jacred/init.conf` в `before/` (`adb exec-out "su -c 'cat …'"` портит файлы). Проверка:
  sha256 совпадает с приставкой.
- [x] 3.2 В `init.conf` заменить `"timeSync": 1440` на `"timeSync": 120`, перезапустить JacRed по
  доку. Проверка: `diff` со снапшотом — одна строка; в `run.log` есть `config (start) from init.conf applied`;
  первый проход закончился с числом раздач больше нуля; время записи `masterDb.bz` в нём — в
  `NOTES.md` (строка `JsonStream.Write slow`; её нет — меньше 5 с).
- [x] 3.3 Через 2 часа 10 минут (группа 4 — в это время) `grep "^sync:" run.log`: от первого `sync: end` до
  второго `sync: start` не больше 126 минут (вышло 123). Во время второго прохода идёт видео, остановок нет,
  иначе design.md, Risks. Проверено на 1080p из VK; 4K-торрент не проверен — отложено, указать в отчёте PR.
  Строки — в `NOTES.md` и отчёт PR, `after/` — в снапшот.

## 4. Verify

- [x] 4.1 `/simplify`, коммит его правок.
- [x] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [x] 5.1 `agent-process archive_change jacred-sync-interval`, `gh pr create --title "fix:
  jacred-sync-interval" --body-file <report>` (issue — простой ссылкой), `gh pr merge <PR> --auto
  --squash`, `agent-process wait_for_pr <PR>`.

## Scenario → test map

| Capability | Scenario | Test |
| --- | --- | --- |
| jacred-freshness | Следующий проход | n/a: конфиг приставки вне репозитория; живая проверка по журналу JacRed (задача 3.3). Пауза после сорвавшегося и удачного прохода — одна строка `SyncCron.cs` (design.md, Context) |
