#!/usr/bin/env bash
# Живая проверка скрытия открытых фильмов на Главной KP (plugins/kp-reactions-fix.js, change
# kp-main-hide-opened-movies, сценарий «Открытый фильм уходит из рядов»). Шаг rows — по разу на ряд
# фильмов: «Сейчас смотрят фильмы», «Новинки на торрентах», «Рекомендуем посмотреть фильмы», «Топ
# новинок: фильмы». Код выхода — итог: JS-шаг бросает исключение -> cdp.py выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), источник Главной KP, сервис
# новинок на приставке, плагин с памятью открытых фильмов на приставке. Сам перезапускает Lampa на
# экран (в фоне WebView замораживает таймеры) и ставит DevTools forward. Память kp_opened_movies и
# kp_now_watching_seen шаг возвращает к прежнему значению.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/opened-movies
source tests/live/lib.sh

echo "== рестарт Lampa: Главная собирается заново"
restart_lampa
for row in 0 1 2 3; do
  echo "== rows: ряд $row"
  step rows "var ROW = $row, MEMORY = 'kp_opened_movies';"
done
echo "OK: opened-movies"
