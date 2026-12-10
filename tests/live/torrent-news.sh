#!/usr/bin/env bash
# Живая проверка новинок на торрентах (change torrent-news-row): сервис tools/torrent_news.py в
# chroot и ряды «Новинки на торрентах» и «Новые сезоны на торрентах» плагина
# plugins/kp-reactions-fix.js. Шаги:
#   service — sync API JacRed и GET /news изнутри chroot (spec torrent-news-service);
#   lan     — JacRed не отвечает в домашнюю сеть (listenip 127.0.0.1);
#   home    — оба ряда в первой порции Главной KP (spec kp-main-torrent-news-row,
#             kp-main-torrent-seasons-row);
#   more    — 1-я страница «Ещё» каждого ряда = первые 20 записей его поля ответа сервиса;
#   opened  — открытый из ряда сезон уходит из ряда, в «Ещё» остаётся (память возвращается);
#   restart — рестарт сервиса с state.json, `stale` = null не дольше 300 с (change
#             torrent-news-state); не в наборе по умолчанию: перезапускает живой сервис,
#             запуск — `restart service`.
# Открытый фильм уходит из ряда — tests/live/opened-movies.sh.
# Аргументы — шаги по именам, без аргументов — все, кроме restart. Код выхода — итог: JS-шаг бросает исключение ->
# cdp.py выходит с 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), su, сервис запущен и закончил
# первый опрос, источник Главной KP, плагин с рядом на приставке. Сам перезапускает Lampa на экран
# (в фоне WebView замораживает таймеры) и ставит DevTools forward.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/torrent-news
source tests/live/lib.sh
JACRED_LAN=${JACRED_LAN:-http://${UGOOS%:*}:9117/}
all='service lan home more opened'
steps=${*:-$all}

for s in $steps; do
  case $s in
    service)
      echo "== service: sync API JacRed и /news"
      adb_sh 'su -c "/system/bin/sh /data/local/tmp/chroot-debian.sh -s"' < "$DIR/service.sh"
      ;;
    lan)
      echo "== lan: JacRed не отвечает с компьютера"
      if curl -s --max-time 5 -o /dev/null "$JACRED_LAN"; then
        echo "FAIL: $JACRED_LAN отвечает в домашнюю сеть" >&2
        exit 1
      fi
      echo "ok: $JACRED_LAN — отказ"
      ;;
    home)
      echo "== home: ряды в первой порции Главной"
      settled_step home "ряд дважды собран до конца прохода по KP-истории"
      ;;
    more)
      echo "== more: 1-я страница «Ещё» новинок"
      step more "var FIELD = 'results', ROW_URL = NEWS_URL;"
      echo "== more: 1-я страница «Ещё» сезонов"
      step more "var FIELD = 'seasons', ROW_URL = SEASONS_URL;"
      ;;
    opened)
      echo "== opened: открытый сезон уходит из ряда"
      step opened
      ;;
    restart)
      echo "== restart: рестарт сервиса продолжает с state.json"
      adb_sh 'su -c "/system/bin/sh /data/local/tmp/chroot-debian.sh -s"' < "$DIR/restart.sh"
      ;;
    *)
      echo "неизвестный шаг: $s ($all restart)" >&2
      exit 2
      ;;
  esac
done
echo "OK: torrent-news ($steps)"
