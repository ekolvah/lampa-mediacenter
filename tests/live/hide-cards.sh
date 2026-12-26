#!/usr/bin/env bash
# Живая проверка скрытия карточек без раздач (plugins/torrent-quality-badge.js).
# Шаг 0 — очередь на TMDB-карточках (change badge-queue-tmdb-cards).
# Шаги 1-5 — ряды (change hide-cards-without-torrents), 6-10 — сетка категории
# (change hide-cards-in-category-grid, design.md решение 8). `hide-cards.sh grid` —
# только рестарт и шаги сетки. Код выхода — итог: JS-шаг бросает исключение ->
# cdp.py выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), плагин на
# приставке с applyVerdict (сборка ветки или main после мержа), тёплый кэш плагина
# и непустой фильтр раздач. Сам перезапускает Lampa и ставит DevTools forward.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/hide-cards
source tests/live/lib.sh

grid_steps() {
  echo "== шаг 6: сетка по «Ещё», вердикты применены очередью"
  step grid-open
  # Холодный кэш сетки: шаг ждёт очередь до 15 с, cdp.py держит запрос до 20 с.
  step warm-cache || step warm-cache || step warm-cache

  echo "== шаг 7: в сетке скрыта карточка под фокусом"
  step hide-focused
  python tools/ui.py --keys "DPAD_RIGHT,DPAD_LEFT" --expect content
  step focus-in-row

  echo "== шаг 8: неполная сетка догружает страницу"
  step grid-refill

  echo "== шаг 9: все карточки скрыты — сетка не пустеет"
  step grid-hide-all

  echo "== шаг 10: сетка Избранного не трогается"
  step grid-favorite
}

echo "== рестарт Lampa"
restart_lampa

if [ "${1:-}" = grid ]; then
  grid_steps
  echo "OK: hide-cards grid"
  exit 0
fi

echo "== шаг 0: очередь проходит TMDB-карточки без genres"
step queue-cold
step rebuild-main
# Шаг ждёт до 15 с, cdp.py держит запрос до 20 с: до четырёх вызовов, около 60 с.
step queue-drains || step queue-drains || step queue-drains || step queue-drains

echo "== шаг 1: вердикты из кэша применены очередью"
step warm-cache

echo "== шаг 2: скрыта карточка под фокусом"
# Ряд «Рекомендуем посмотреть фильмы»: у рядов торрентов после фильтра может не быть запаса для добора.
python tools/ui.py --keys "DPAD_DOWN x2" --expect items_line
step hide-focused
python tools/ui.py --keys "DPAD_RIGHT,DPAD_LEFT" --expect items_line
step focus-in-row

# Шаги 3-4 x10 на разных рядах: в спайке фокус после опустошения ряда терялся 1 раз из 3.
for run in 0 1 2 3 4 5 6 7 8 9; do
  echo "== шаги 3-4, прогон $run"
  step rebuild-main
  down=$((run % 4))
  if [ "$down" -gt 0 ]; then python tools/ui.py --keys "DPAD_DOWN x$down" --expect items_line; fi
  step cascade-to-three
  step empty-row
done

echo "== шаг 5: Избранное не шлёт событий ряда"
step bookmarks-open
python tools/ui.py --keys "DPAD_RIGHT x8"
step bookmarks-check

grid_steps

echo "OK: hide-cards"
