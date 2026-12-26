#!/usr/bin/env bash
# Живая проверка скрытия открытых фильмов на Главной tmdb (plugins/kp-reactions-fix.js, spec
# kp-main-opened-movies, сценарий «Открытый фильм уходит из рядов»). Шаг rows — по разу на ряд
# фильмов: «Новинки на торрентах», «Рекомендуем посмотреть фильмы». Код выхода — итог: JS-шаг бросает
# исключение -> cdp.py выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), источник Главной tmdb, сервис
# новинок на приставке, плагин с памятью открытых фильмов на приставке. Сам перезапускает Lampa на
# экран (в фоне WebView замораживает таймеры) и ставит DevTools forward. Память kp_opened_movies и
# kp_opened_series шаг возвращает к прежнему значению.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/opened-movies
source tests/live/lib.sh

echo "== рестарт Lampa: Главная собирается заново"
restart_lampa
for row in 0 1; do
  echo "== rows: ряд $row"
  step rows "var ROW = $row;"
done
echo "OK: opened-movies"
