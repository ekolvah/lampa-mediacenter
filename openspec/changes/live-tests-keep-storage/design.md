## Context

Наблюдение и обе причины — в proposal.md, раздел Why.

Ещё два факта:
- `keepStorage(keys, fn)` (`tests/live/lib.js`) снимает ключи до `fn`, а в `finally` возвращает их
  через `Lampa.Storage.set(key, value, true)`. Так обновляется и кэш `Lampa.Storage.get`.
- `cdp.py` ждёт ответа страницы не дольше 20 с (`tools/cdp.py`, `timeout=20`).

## Standard approach

Снимок и возврат состояния вокруг теста — fixture с teardown
(https://docs.pytest.org/en/stable/how-to/fixtures.html#teardown-cleanup-aka-fixture-finalization).
Снимок снимается до любого действия теста, иначе teardown вернёт уже изменённое состояние. В проекте
это `keepStorage`.
Им пользуются `torrent-news/home.js` и `now-watching/new-first-check.js`. Сторонний инструмент не
нужен.

## Goals / Non-Goals

**Goals:**

- `opened-movies.sh` и `opened-series.sh` не меняют `kp_opened_movies`, `kp_opened_series`,
  `kp_now_watching_seen`, в том числе через 30 с после прогона.

**Non-Goals:**

- менять поведение плагина: запись сериала из истории при сборке ряда — это его поведение по спеке.

## Decisions

1. **`rows.js` целиком внутри `keepStorage(KEYS, …)`**, начиная с `waitHome`.
   - Снимок до первой `loadMain` закрывает причину 2, возврат через `Lampa.Storage.set` — причину 1.
   - `KEYS` для всех рядов — три ключа: `kp_opened_movies`, `kp_opened_series`,
     `kp_now_watching_seen`, как в `torrent-news/home.js`. Причина 2 пишет `kp_opened_series` при
     любой `loadMain`: шаги фильмов (ряды 0–3) её тоже вызывают, а для ряда 3 строится и ряд «Топ
     новинок: сериалы». Проверка памяти шага по-прежнему читает свой ключ (`MEMORY`).
   - Свои `before`/`finally` удаляются, комментарий шага обновляется.

   *Альтернатива:* счётчик незавершённых проверок сезона в плагине, `keepStorage` ждёт его нуля.
   Отклонена (§V, §VII):
   - записи после `finally` прогон не показал;
   - лишнюю запись объясняют две наблюдённые причины;
   - правка плагина ради неувиденного случая — лишний код.

## Risks / Trade-offs

- [Холодный кэш движка: ответ проверки сезона приходит после `finally`] → запись останется в памяти.
  Снимок через 30 с после прогона (задача 2.1) такую запись поймает. Если она появится, тогда и нужен
  счётчик из отклонённой альтернативы, отдельным изменением.

## Migration Plan

Плагин и конфигурация на приставке не меняются. Откат — revert PR.
