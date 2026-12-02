## 0. Доставка

- [x] 0.1 Спек-коррекция на ветке PR #135, tracking issue 134.

## 1. Спек-коррекция

- [x] 1.1 Снять требование «Без открытых карточек» и упростить сценарий «Ротация на приставке»
  (решение владельца при ревью PR #135; код и тесты — в изменении `kp-new-rows-rotation`).
  Проверка: `openspec validate kp-new-rows-drop-hiding --strict`.

## Scenario → test map

| Capability | Scenario | Test |
|---|---|---|
| kp-main-new-release-rows | Главная на приставке | `tests/live/main-rows.sh` (step home, rows) |
| kp-main-new-release-rows | Ротация на приставке | `tests/live/main-rows.sh` (step rotation) |
