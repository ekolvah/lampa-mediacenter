## 0. Delivery start

- [x] 0.1 `agent-process start_change jacred-stale-warning --planner Claude --implementer Claude`
  (tracking issue 136), дальше работа в `.claude/worktrees/jacred-stale-warning`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: двойник `Lampa.Reguest.silent` отвечает на URL
  `http://127.0.0.1:9117/` опцией `jacred` (объект ответа или `{ status, statusText }` — ошибка),
  запросы — в `calls.jacred` с таймаутом. По умолчанию — свежая база (`TODAY` минус час). Помощник
  `openTorrents(c)` шлёт `activity` `init` компонента `torrents`. Строка ответа собирается из
  UTC-полей поддельного «сейчас» (`getUTC*`): `TODAY` без зоны, иначе значения у порога зависят от
  зоны машины. Тесты: `fresh jacred db: no notice` (база 1 ч и 47 ч: ни уведомления, ни ошибки, и
  ровно один запрос в `calls.jacred` — `http://127.0.0.1:9117/lastupdatedb`, таймаут 5000),
  `stale jacred db: notice with days and time` (49 ч — «2 дн.»; 2 дня 20 ч — «2 дн.», это даёт
  только округление вниз; 3 дня 5 ч — «3 дн.» и время с датой),
  `jacred checked once per torrents open` (`init:torrents` дважды, `start:torrents`, `init:main` —
  два запроса), `jacred failed or bad answer: noty and error` (status 0; `{}`; `{lastupdatedb: 'x'}`).
- [x] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Плагин

- [x] 2.1 `checkJacred()` и подписка на `activity` в `startPlugin()` (решения 1–4), абзац «База
  торрентов» в шапке плагина. Проверка: `node --test tests/js/kp-reactions-fix.test.js` зелёный.
  Коммит.

## 3. Доки

- [x] 3.1 docs/jacred-on-ugoos.md: что значат уведомления «База торрентов не обновлялась…» и
  «Свежесть базы торрентов не проверена…», с чего начинать проверку (`grep "^sync" run.log`).
  Проверка: `python scripts/ci_check.py --only links`. Коммит.

## 4. Verify

- [x] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.
- [ ] 4.3 Живая проверка срабатывания: `tests/live/kp-trailers/open-card.js` в конце очищает
  `performance.clearResourceTimings()` (до нажатия «Торренты»; картинки Lampa забивают буфер),
  `tests/live/kp-trailers/torrents-open.js` падает, если за 5 с после нажатия в
  `performance.getEntriesByType('resource')` не появился запрос `127.0.0.1:9117/lastupdatedb`.
- [ ] 4.4 Выкатка по design.md, Migration Plan, на sha ветки: снапшот, смена sha плагина,
  перезапуск Lampa, `bash tests/live/kp-trailers.sh` зелёный, консоль без `JacRed freshness unknown`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change jacred-stale-warning`, `gh pr create --title "feat:
  jacred-stale-warning" --body-file <report>`, `gh pr merge <PR> --auto --squash`,
  `agent-process wait_for_pr <PR>`.

## Scenario → test map

| Capability | Scenario | Test |
| --- | --- | --- |
| jacred-freshness | Свежая база — без уведомления | `fresh jacred db: no notice` |
| jacred-freshness | Устаревшая база — уведомление | `stale jacred db: notice with days and time` |
| jacred-freshness | Проверка на каждое открытие экрана | `jacred checked once per torrents open` |
| jacred-freshness | JacRed не ответил — это видно | `jacred failed or bad answer: noty and error` |
