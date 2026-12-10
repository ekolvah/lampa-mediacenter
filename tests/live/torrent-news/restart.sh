#!/bin/bash
# Шаг restart tests/live/torrent-news.sh: выполняется ВНУТРИ Debian-chroot (bash -s со stdin).
# Рестарт сервиса новинок с готовым state.json: не позже чем через 300 с `stale` = null
# (spec torrent-news-service, сценарий «Рестарт на приставке»; design.md torrent-news-state,
# решение 6). Вид ответа затем проверяет шаг service. Код выхода — итог.
set -euo pipefail

dir=/opt/torrent-news
if [ ! -f "$dir/state.json" ]; then
  echo "FAIL: нет $dir/state.json — сервис ещё не закончил ни одного опроса этой версией" >&2
  exit 1
fi
echo "state.json до рестарта: $(stat -c %s "$dir/state.json") байт"

# Как в разделе «Откат» docs/jacred-on-ugoos.md: без --retry chroot-start.sh увидит живой
# старый процесс и не запустит новый.
start-stop-daemon --stop --retry 5 --pidfile "$dir/torrent-news.pid" --remove-pidfile
bash /root/start.d/torrent-news.sh
started=$(date +%s)

while :; do
  elapsed=$(($(date +%s) - started))
  stale=$(curl -sf --max-time 10 http://127.0.0.1:9119/news \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["stale"])' || echo "no answer")
  if [ "$stale" = "None" ]; then
    echo "ok: stale = null через ${elapsed} с после рестарта"
    grep -E "state (loaded|saved)" "$dir/run.log" || true
    exit 0
  fi
  if [ "$elapsed" -ge 300 ]; then
    echo "FAIL: через ${elapsed} с stale: $stale" >&2
    tail -20 "$dir/run.log" >&2
    exit 1
  fi
  sleep 10
done
