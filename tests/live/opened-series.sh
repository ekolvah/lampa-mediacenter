#!/usr/bin/env bash
# Живая проверка скрытия открытых сериалов на Главной tmdb (plugins/kp-reactions-fix.js, spec
# kp-main-opened-series, сценарий «Открытый сериал уходит из рядов»): шаг rows из
# tests/live/opened-movies/ по ряду «Рекомендуем посмотреть сериалы». Код выхода — итог: JS-шаг бросает
# исключение -> cdp.py выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), источник Главной tmdb, плагин с
# памятью открытых сериалов на приставке. Сам перезапускает Lampa на экран (в фоне WebView
# замораживает таймеры) и ставит DevTools forward. Память kp_opened_movies и kp_opened_series шаг
# возвращает к прежнему значению.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/opened-movies
source tests/live/lib.sh

echo "== рестарт Lampa: Главная собирается заново"
restart_lampa
step rows "var ROW = 2;"
echo "OK: opened-series"
