## 0. Доставка

- [x] 0.1 Спек-коррекция на ветке PR #152, tracking issue 147.

## 1. Спек-коррекция

- [x] 1.1 Старый ключ `kp_torrent_news_opened` удаляется только после записи памяти: не записалась —
  ключ остаётся до следующего запуска, `console.warn` называет оба ключа (P2 ревью PR #152, §III).
  Проверка: `openspec validate kp-opened-migration-kept --strict`,
  `node --test tests/js/kp-reactions-fix.test.js`.

## Scenario → test map

| Capability | Scenario | Test |
|---|---|---|
| kp-main-opened-movies | Ключ перенесён | «news opened key migrated» |
| kp-main-opened-movies | Испорченный старый ключ | «news opened key corrupt: warn, removed» |
| kp-main-opened-movies | Перенос не записан | «news opened key not saved: kept, warn» |
