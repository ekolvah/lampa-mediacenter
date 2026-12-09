#!/usr/bin/env bash
# Живая проверка телеметрии запросов (plugins/request-telemetry.js, change external-service-quotas,
# сценарий «Телеметрия на приставке»). Код выхода — итог: JS-шаг бросает исключение -> cdp.py
# выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), плагин request-telemetry в
# списке plugins и ключ request_telemetry_url в Lampa.Storage. Сам перезапускает Lampa на экран (в
# фоне WebView замораживает таймеры) и ставит DevTools forward.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/request-telemetry
source tests/live/lib.sh

echo "== рестарт Lampa: плагин стартует заново"
restart_lampa
step started
echo "OK: request-telemetry"
