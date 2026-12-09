## 0. Delivery start

- [x] 0.1 `agent-process start_change external-service-quotas --planner Claude --implementer Claude`
  (tracking issue 160), дальше работа в `.claude/worktrees/external-service-quotas`.

## 1. RED

- [x] 1.1 Заглушка `plugins/request-telemetry.js` по образцу `plugins/torrent-quality-badge.js`
  (IIFE, `module.exports` под Node, старт в `window` иначе): `SDK` (`src`, `integrity`),
  `polyfill(win)`, `isExternal(url, collectorHost)`, `cleanPath(url)`, `wrap(win, record)`, `start(env)` — `env` несёт `window`,
  `document`, `Lampa`, `console`; функции бросают `Error('not implemented')`. Без неё тесты падают
  на `require`, а это не RED.
- [x] 1.2 `tests/js/request-telemetry.test.js` по «Scenario → test map». Консоль —
  `t.mock.method(console, 'warn'|'error')`, как `tests/js/torrent-quality-badge.test.js`; окно,
  `document` и `XMLHttpRequest` — в `vm`-контексте по образцу `tests/js/kp-reactions-fix.test.js`
  (`vm.runInNewContext`, запись `createElement`/`head.appendChild`); тест сам вызывает
  `onload`/`onerror` тега и кладёт в окно `GrafanaFaroWebSdk` с `initializeFaro` (пишет конфиг,
  возвращает `{api: {pushEvent}}`) и классом `SessionInstrumentation`;
  `Lampa.Activity.active` — двойник с `component`. `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит
  RED с тиками группы.

## 2. Плагин

- [ ] 2.1 `polyfill`, `isExternal`, `cleanPath`, `wrap` (решения 1, 4, 6, 12): обёртки `fetch` и
  XHR, запись `{method, host, path, status, ms, view}` только для внешних хостов (хост сборщика —
  не внешний), исходный результат вызывающему. Проверка: тесты требований «Полифилы Chrome 66»,
  «Запросы к внешним хостам», «Путь без секретов», «Экран в событиях» зелёные.
- [ ] 2.2 `start`: ключ `request_telemetry_url` (нет/пусто — WARNING `request-telemetry: …`,
  `state: off`, без обёрток), полифилы, обёртки с накоплением, тег SDK, `onerror` — ERROR с
  адресом, очистка накопленного и отказ копить дальше, `state: failed`; `initializeFaro` (URL,
  `app.name` `lampa`, `SessionInstrumentation`, `sessionTracking`), отправка накопленного, `state:
  on`; `pending` (решения 1, 2, 3, 5). Шапка плагина — что он делает и где документ. Проверка:
  тесты требования «Запуск Faro» зелёные, `python -m pytest tests/test_plugin_js.py`.
- [ ] 2.3 `tests/live/request-telemetry.sh` по образцу `tests/live/opened-movies.sh` (`lib.sh`,
  `restart_lampa`) и шаг `tests/live/request-telemetry/started.js` на `Live.waitFor`/`Live.check`
  из `tests/live/lib.js`: `window.request_telemetry.state === 'on'`; обёртка над `send` первого из
  `faro.transports.transports` (вызывает исходный), `fetch` адреса самого плагина на
  `cdn.jsdelivr.net`, ожидание события `request` с `host` `cdn.jsdelivr.net` и `status` `200`; ни в одном
  перехваченном теле нет `host` сборщика (петля решения 1).
  Проверка: `bash -n tests/live/request-telemetry.sh`,
  `node --check tests/live/request-telemetry/started.js`. Коммит группы.

## 3. Документ и доки

- [ ] 3.1 `docs/external-quotas.md`, каркас: таблица «сервис — кто зовёт — лимит (ссылка) — наш
  расход по сценариям и экранам — что видно при исчерпании — как обнаружить»; раздел о
  Кинопоиске: общий ключ, 402 без обхода (оговорка о CORS у 402 — proposal.md, **Why**), остаток
  виден только своему ключу (решение 10); раздел «Оповещения и запросы» — LogQL плейсхолдерами,
  ключ `request_telemetry_url` со значением-заглушкой `<URL сборщика>`. Цифры заполняют группы
  4–5. `docs/lampa-config-review.md`: строка ~294 — ссылка на ~270 и новый док вместо утверждения о
  фолбэке; строка `request-telemetry.js` в таблице плагинов (что шлёт, состояния `on`/`off`/`failed`,
  откат). CLAUDE.md: строка о документе в списке. Проверка:
  `python scripts/ci_check.py --only links`. Коммит группы.

## 4. Подключение и замер на приставке

- [ ] 4.1 Пользователь заводит приложение Faro в Grafana Cloud (Frontend Observability → новое
  приложение `lampa`, разрешённый CORS-origin `http://lampa.mx`) и даёт агенту URL сборщика —
  агент сам приложение не создаёт. URL в чат не повторять, в файлы — не писать.
- [ ] 4.2 Одна сессия на приставке, только после «можно» пользователя, когда ничего не смотрят:
  - до сессии — `git push -u origin HEAD`: без пуша jsDelivr отдаст 404 на `@<sha ветки>`;
  - снапшот `<дата>_request-telemetry-<sha>` по docs/snapshots-convention.md;
  - одним `tools/cdp.py --batch` по рецепту tools/README.md (`plugins_before` → правка → `reload`):
    `Lampa.Storage.set('request_telemetry_url', <URL>)` и запись
    `cdn.jsdelivr.net/gh/ekolvah/lampa-mediacenter@<sha ветки>/plugins/request-telemetry.js` с
    `name` первой в `plugins` (регистр URL прочих записей — как есть); `sleep 15` до рестарта, как
    `restart_after_write` в `tests/live/now-watching.sh`;
  - `bash tests/live/request-telemetry.sh`; `performance.memory.usedJSHeapSize` на Главной;
  - сценарии решения 8 с отметкой времени начала и конца: Главная KP после рестарта (рестарт
    живой проверки) до последнего ряда — `waitHome()`/`loadMain()`; «Ещё» у «Сейчас смотрят
    фильмы» — `MORE`/`enter()` из `tests/live/lib.js`; одна карточка KP и одна `tmdb`; поиск по
    названию; у событий каждого сценария свой `view`;
  - `localStorage` одним `cdp.py --batch`: сумма `длина ключа + длина значения` и 10 крупнейших
    ключей без значений, сравнение с 2026-11-21 (0.43M символов,
    `openspec/changes/archive/2026-11-21-kp-split-recommendations/design.md`);
  - в конце один рестарт процесса и `screencap` Главной (tools/README.md, «Осторожно» у `cdp.py`).
- [ ] 4.3 Сразу после 4.2: `query_loki_logs` по `grafanacloud-logs` с `limit` 5 — метки и поля
  события `request` на реальной строке; пусто — один повтор, снова пусто — URL или CORS-origin
  неверны, вернуться к 4.1. По окнам 4.2 — метрические запросы `sum by (view, host, status)
  (count_over_time(...))` и `sum by (host, path)` за всё время — нет ли в путях токена другой
  формы, чем решение 12 (есть — правка маски с тестом). LogQL обоих оповещений и разбивок — в `docs/external-quotas.md`.
  Лимиты бесплатного уровня Grafana Cloud — по странице тарифов, со ссылкой; суточный объём —
  `query_loki_stats` через сутки (параллельно с 5).
- [ ] 4.4 Показать пользователю оба правила (запрос, окно, порог) и спросить контакт. После «да» —
  `alerting_rules_write` через MCP Grafana; ссылки — в `docs/external-quotas.md`. Проверка:
  `alerting_rules_read` показывает оба правила в состоянии `Normal`, а прогон запроса «Нет
  данных» через `grafana_api_request` `POST /api/v1/eval` с селектором, не совпадающим ни с чем,
  даёт NoData (решение 7). Коммит доков.

## 5. Лимиты и выводы

- [ ] 5.1 Тарифы Кинопоиска: сначала OpenAPI (proposal.md, **Why**); числа тарифа — Claude in
  Chrome, `get_page_text` на https://kinopoiskapiunofficial.tech/rates, без скриншотов; не
  читается — пометка «по стороннему источнику» со ссылкой. Лимиты `jac-red.ru` и YouTube для
  `yt-dlp`: README JacRed и FAQ `yt-dlp`; не нашлось — записать, где искали.
- [ ] 5.2 Сервисы вне WebView (решение 9): ссылки на docs/jacred-on-ugoos.md и спеки; поток за
  сутки — командами `grep -c` оттуда же, одним `adb_sh` (`tests/live/lib.sh`).
- [ ] 5.3 Что видно при 402 Кинопоиска, по коду с `путь:строка`: `grep` пути ошибки в
  `kp_source.js` и `plugins/kp-reactions-fix.js`, чтение найденных диапазонов. 429 TMDB, отказ
  `yt-dlp`, `QuotaExceededError` — ссылками на записанное.
- [ ] 5.4 Цифры 4.3, 5.1–5.3 — в `docs/external-quotas.md` (дата, sha). Меры (решение 11): если
  запас мал — показать пользователю по одному предложению issue на меру с цифрами, `gh issue
  create` после «да», номера — в раздел о мерах; запас достаточен — записать вывод. Проверка:
  `python scripts/ci_check.py --only links`. Коммит группы.

## 6. Verify

- [ ] 6.1 `/simplify` без аргумента, коммит его правок.
- [ ] 6.2 `openspec validate --strict --all`.
- [ ] 6.3 `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 7. Deliver

- [ ] 7.1 `agent-process archive_change external-service-quotas`, затем
  `gh pr create --title "feat: external-service-quotas" --body-file <report>`: отчёт ссылается на
  #160 простой ссылкой, несёт «Scenario → test map», вывод живой проверки 4.2, отложенное (меры из
  5.4) и затронутые принципы (§III, §IV, §VI). `gh pr merge <PR> --auto --squash`,
  `agent-process wait_for_pr <PR>`, до трёх раундов правок по находкам.
- [ ] 7.2 После мержа, без отметки в репозитории: если `git rev-parse <sha ветки>:plugins/request-telemetry.js`
  равен тому же для sha `main` — снапшот и одна правка URL записи на sha `main` без живой проверки;
  иначе — та же правка и `bash tests/live/request-telemetry.sh`.

## Scenario → test map

| Requirement | Scenario | Test |
| --- | --- | --- |
| Запуск Faro | URL задан | `tests/js/request-telemetry.test.js` «start loads sdk with sri and inits faro» |
| Запуск Faro | URL не задан | `tests/js/request-telemetry.test.js` «start without url: warn, off, no wrap» |
| Запуск Faro | SDK не загрузился | `tests/js/request-telemetry.test.js` «sdk load error: error, failed, pending stays 0» |
| Запуск Faro | Телеметрия на приставке | `bash tests/live/request-telemetry.sh`, шаг `started` |
| Запросы к внешним хостам | Запросы до старта Faro | `tests/js/request-telemetry.test.js` «requests before init are sent in order after init» |
| Запросы к внешним хостам | Внешний ли хост | `tests/js/request-telemetry.test.js` «isExternal table» |
| Запросы к внешним хостам | Отказ соединения | `tests/js/request-telemetry.test.js` «rejected fetch sends status 0 and rethrows» |
| Путь без секретов | Токен в пути | `tests/js/request-telemetry.test.js` «path drops query and masks token segments» |
| Экран в событиях | Запрос на экране | `tests/js/request-telemetry.test.js` «event carries active component as view» |
| Полифилы Chrome 66 | Полифилы | `tests/js/request-telemetry.test.js` «polyfill adds globalThis and flatMap, keeps flat» |
