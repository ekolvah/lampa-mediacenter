## Why

Свежие раздачи Lampa берёт у локального JacRed (`jackett_url` = `http://127.0.0.1:9117`), а его база
пополняется только синхронизацией (`syncapi`, раз в сутки; docs/jacred-on-ugoos.md). Когда
синхронизация перестаёт приносить раздачи, это нигде не видно: поиск отвечает старой базой, новых
фильмов в «Торрентах» просто нет.

**Наблюдение** (приставка, 2026-12-04). Фильма «Человек с мешком» в «Торрентах» не было, хотя
раздачи на трекерах были. Курсор синхронизации `Data/temp/lastsync.txt` стоял на 2026-12-02 15:46
UTC. `run.log` на каждом цикле писал `missing fbd — upgrade syncapi host` и `added 0`, потому что
`sync.jacred.stream` отдавал вместо данных страницу Cloudflare «Sorry, you have been blocked»
(блок по гео-правилу WAF, jacred-fdb/jacred#197). JacRed при этом продолжал отвечать на поиск, и
ни Lampa, ни пользователь об этом не узнали. Синхронизацию уже перевели на `https://jac-red.ru`
(снапшот `2026-12-04_jacred-syncapi-jac-red-ru`). Но следующий такой сбой тоже пройдёт незаметно.

## What Changes

- `plugins/kp-reactions-fix.js` при каждом открытии экрана «Торренты» (событие `activity` `init`
  компонента `torrents`) спрашивает у JacRed `GET http://127.0.0.1:9117/lastupdatedb`. Если база не
  менялась больше 48 часов, показывается `Lampa.Noty`: сколько дней база не обновлялась и с какого
  времени (design.md, решения 1–3).
- Если JacRed не ответил или прислал ответ в неожиданном формате, проверка не молчит: показываются
  `Lampa.Noty` и `console.error` с причиной (решение 4).
- В docs/jacred-on-ugoos.md описано, что значит это уведомление и что проверять.

## Capabilities

### New Capabilities
- `jacred-freshness`: Lampa предупреждает, что база торрентов локального JacRed устарела.

### Modified Capabilities

## Impact

- Изменены: `plugins/kp-reactions-fix.js`, `tests/js/kp-reactions-fix.test.js`,
  `tests/live/kp-trailers/open-card.js`, `tests/live/kp-trailers/torrents-open.js`,
  `docs/jacred-on-ugoos.md`.
- Добавленных и удалённых файлов нет, кроме артефактов этого change. Новых зависимостей и доменов
  нет. Сервис на приставке не меняется: эндпоинт штатный в JacRed.
- После мержа подключение плагина на приставке надо перевести на новый sha по конвенции снапшотов.
