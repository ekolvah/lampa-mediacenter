#!/bin/bash
# Шаг restart tests/live/torrent-news.sh: выполняется ВНУТРИ Debian-chroot (bash -s со stdin).
# Рестарт сервиса новинок с готовым state.json: первый же ответ /news — с непустыми `results` и
# `seasons`, не позже чем через 300 с первый опрос закончен: state.json заменён (другой inode) и
# `stale` = null (spec torrent-news-service, сценарий «Рестарт на приставке»; design.md
# torrent-news-boot, решение 4). Вид ответа затем проверяет шаг service. Код выхода — итог.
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
# После остановки: последняя запись прежнего процесса не сойдёт за первый опрос нового.
inode=$(stat -c %i "$dir/state.json")
bash /root/start.d/torrent-news.sh
started=$(date +%s)

# Порт открывается через секунды после запуска: повторяется только отказ, не пустой ответ.
first=$(curl -sf --retry 30 --retry-delay 1 --retry-connrefused --max-time 60 \
  http://127.0.0.1:9119/news)
python3 -c '
import json, sys
news = json.load(sys.stdin)
films, seasons = len(news["results"]), len(news["seasons"])
if not films or not seasons:
    sys.exit("FAIL: первый ответ: results %d, seasons %d, stale %s" % (films, seasons, news["stale"]))
print("ok: первый ответ: results %d, seasons %d, stale %s" % (films, seasons, news["stale"]))
' <<< "$first"

while :; do
  elapsed=$(($(date +%s) - started))
  stale=$(curl -sf --max-time 10 http://127.0.0.1:9119/news \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["stale"])' || echo "no answer")
  polled=no
  if [ "$(stat -c %i "$dir/state.json")" != "$inode" ]; then polled=yes; fi
  if [ "$polled" = yes ] && [ "$stale" = "None" ]; then
    echo "ok: первый опрос закончен, stale = null через ${elapsed} с после рестарта"
    grep -E "state (loaded|saved)" "$dir/run.log" || true
    exit 0
  fi
  if [ "$elapsed" -ge 300 ]; then
    echo "FAIL: через ${elapsed} с state.json записан заново: $polled, stale: $stale" >&2
    tail -20 "$dir/run.log" >&2
    exit 1
  fi
  sleep 10
done
