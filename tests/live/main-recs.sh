#!/usr/bin/env bash
# Живая проверка рядов Главной tmdb (plugins/kp-reactions-fix.js, spec kp-main-recommendations, сценарии
# «Списки на приставке», «Штатные ряды на приставке», «Ряды на приставке»). Код выхода — итог: JS-шаг
# бросает исключение -> cdp.py выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), источник Главной tmdb,
# рекомендации ядра обоих типов, плагин с рядами рекомендаций на приставке. Сам перезапускает
# Lampa на экран (в фоне WebView замораживает таймеры) и ставит DevTools forward. Память kp_opened_movies
# и kp_opened_series шаг stock возвращает к прежнему значению.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/main-recs
source tests/live/lib.sh

echo "== рестарт Lampa: Главная собирается заново"
restart_lampa
step rows
step stock
echo "OK: main-recs"
