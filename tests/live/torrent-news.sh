#!/usr/bin/env bash
# Живая проверка новинок на торрентах (change torrent-news-row): сервис tools/torrent_news.py в
# chroot и ряд «Новинки на торрентах» плагина plugins/kp-reactions-fix.js. Шаги:
#   service — sync API JacRed и GET /news изнутри chroot (spec torrent-news-service);
#   lan     — JacRed не отвечает в домашнюю сеть (listenip 127.0.0.1);
#   home    — ряд в первой порции Главной KP (spec kp-main-torrent-news-row);
#   more    — 1-я страница «Ещё» = первые 20 ответа сервиса.
# Аргументы — шаги по именам, без аргументов — все. Код выхода — итог: JS-шаг бросает исключение ->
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
steps=${*:-service lan home more}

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
      # « · неполный» при холодном кэше движка: второй заход идёт по прогретому (main-recs.sh).
      for attempt in 1 2; do
        echo "== home: рестарт Lampa, Главная собирается заново (заход $attempt)"
        restart_lampa
        out=$(step home) || { echo "$out" >&2; exit 1; }
        echo "$out"
        case $out in *'"wait:'*) ;; *) continue 2 ;; esac
      done
      echo "FAIL: ряд дважды собран до конца прохода по KP-истории" >&2
      exit 1
      ;;
    more)
      echo "== more: 1-я страница «Ещё»"
      step more
      ;;
    *)
      echo "неизвестный шаг: $s (service, lan, home, more)" >&2
      exit 2
      ;;
  esac
done
echo "OK: torrent-news ($steps)"
