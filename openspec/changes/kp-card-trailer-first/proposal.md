## Why

Самое частое действие в карточке — посмотреть трейлер (issue 150). Сейчас `onFull` в
`plugins/kp-reactions-fix.js` ставит кнопки в порядке `[torrentButton, trailerButton]`: «Торренты»
первая, «Трейлер» вторая. Фокус пульта после открытия карточки встаёт на первую кнопку, поэтому
трейлер — это открыть карточку, вправо, OK.

Наблюдение о фокусе уже на записи: шаг `openCard` в `tests/live/kp-trailers/lib.js` ждёт фокус на
`.button--kp-torrent` — первой кнопке строки — и `bash tests/live/kp-trailers.sh` прошёл
(`OK: kp-trailers`, change `kp-trailer-no-title-stable-card`, задача 3.1). Там же: после возврата
из SmartTube фокус снова на первой кнопке, «Торренты», хотя нажата была «Трейлер».

## What Changes

- `onFull`: порядок `[trailerButton, torrentButton]`. Открыл карточку, OK — играет трейлер;
  вправо, OK — список торрентов. Карточка без трейлеров: «Торренты» первая, как сейчас.
- Сценарии «с пульта» в specs `card-buttons` и `kp-card-trailers` считают нажатия от «Трейлер».
- Живая проверка `tests/live/kp-trailers.sh` ждёт фокус на «Трейлер» и считает нажатия от неё.

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

- `card-buttons`: «Торренты» стоит сразу за «Трейлер», без «Трейлера» — первой; сценарий
  «Торренты с пульта» — вправо и OK.
- `kp-card-trailers`: «Трейлер» первая в строке кнопок; сценарии «с пульта» требований «Кнопка
  «Трейлер»», «Трейлер последнего сезона», «Трейлеры карточки TMDB», «Трейлер без TMDB-тайтла» —
  OK без перемещения фокуса.

## Impact

- Изменены:
  - `plugins/kp-reactions-fix.js`: порядок кнопок в `onFull`;
  - `tests/js/kp-reactions-fix.test.js`: тесты порядка кнопок;
  - `tests/live/kp-trailers.sh`, `tests/live/kp-trailers/lib.js`: фокус и счёт нажатий от
    «Трейлер»;
  - `docs/lampa-config-review.md`: описание порядка кнопок `kp-reactions-fix.js`.
- Удалён: `tests/live/kp-trailers/button-focus.js` — фокус на «Трейлер» проверяет `openCard`.
- Добавлены: `openspec/changes/kp-card-trailer-first/`.
- Пин плагина на приставке меняется только в живой проверке после разрешения пользователя.
