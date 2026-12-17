#!/bin/bash
# Шаг service tests/live/torrent-news.sh: выполняется ВНУТРИ Debian-chroot (bash -s со stdin), там есть
# curl и python3. Sync API JacRed с курсором «сейчас минус сутки» и GET /news сервиса новинок
# (spec torrent-news-service, сценарий «Новинки на приставке»). Код выхода — итог.
set -euo pipefail

# FileTime: сотни наносекунд от 1601-01-01 UTC.
cursor=$(python3 -c 'import time; print(int((time.time() - 86400 + 11644473600) * 10**7))')
curl -sf --max-time 60 "http://127.0.0.1:9117/sync/fdb/torrents?time=$cursor" -o /tmp/torrent-news-sync.json
curl -sf --max-time 10 http://127.0.0.1:9119/news -o /tmp/torrent-news-news.json

python3 - <<'EOF'
import json
import sys

sync = json.load(open('/tmp/torrent-news-sync.json', encoding='utf-8'))
cols = sync.get('collections')
if not isinstance(cols, list) or 'nextread' not in sync:
    sys.exit('FAIL: sync API — не {nextread, collections}: ' + str(list(sync))[:200])
if not cols:
    sys.exit('FAIL: sync API — за сутки ни одной коллекции (opensync выключен или синк JacRed встал)')
value = cols[0].get('Value') or {}
if not isinstance(value.get('torrents'), dict):
    sys.exit('FAIL: sync API — у коллекции нет Value.torrents: ' + str(list(value))[:200])

news = json.load(open('/tmp/torrent-news-news.json', encoding='utf-8'))
if news.get('stale') is not None:
    sys.exit('FAIL: /news stale: ' + str(news['stale']))
results = news.get('results')
if not isinstance(results, list) or not results:
    sys.exit('FAIL: /news results пуст')
bad = [r for r in results if not r.get('id') or not r.get('title')]
if bad:
    sys.exit('FAIL: /news без id или title: ' + json.dumps(bad[:3], ensure_ascii=False))
seasons = news.get('seasons')
if not isinstance(seasons, list) or not seasons:
    sys.exit('FAIL: /news seasons пуст')
bad = [
    s for s in seasons
    if type(s.get('season')) is not int or not isinstance(s.get('card'), dict)
    or not s['card'].get('id') or not s['card'].get('name')
]
if bad:
    sys.exit('FAIL: /news seasons без целого season или карточки с id и name: ' + json.dumps(bad[:3], ensure_ascii=False))
ids = [s['card']['id'] for s in seasons]
bad = [{'season': s['season'], 'id': i, 'name': s['card']['name']} for s, i in zip(seasons, ids) if ids.count(i) > 1]
if bad:
    sys.exit('FAIL: /news seasons — сериал стоит несколько раз: ' + json.dumps(bad, ensure_ascii=False))
print('ok: sync — коллекций', len(cols), 'nextread', sync['nextread'], '; /news —', len(results), 'фильмов, первый',
      results[0]['title'], ';', len(seasons), 'сериалов, первый', seasons[0]['card']['name'], seasons[0]['season'])
EOF
