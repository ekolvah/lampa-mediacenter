#!/usr/bin/env bash
# Живая проверка карточки tmdb (plugins/kp-reactions-fix.js): трейлеры (spec kp-card-trailers — русский
# трейлер сервиса 127.0.0.1:9118, трейлер последнего сезона, «Трейлер» первая кнопка, нажатия
# считаются от неё, пункт «Неверный трейлер» в меню «…»; трейлер играет SmartTube), кнопки
# (spec card-buttons) и рейтинг Кинопоиска (spec card-ratings).
# Код выхода — итог: JS-шаг бросает исключение -> cdp.py выходит с 1, ui.py не туда -> 1,
# trailer_plays не дождался -> 1 -> set -e.
#
# Требует: ADB к приставке (UGOOS, по умолчанию 192.168.10.5:5555), плагин с трейлерами
# на приставке, сервис трейлеров в chroot, «Плеер для трейлеров» = YouTube и SmartTube,
# вошедший в аккаунт. Сам перезапускает Lampa и ставит DevTools forward.
set -euo pipefail
cd "$(dirname "$0")/../.."

DIR=tests/live/kp-trailers
source tests/live/lib.sh

echo "== рестарт Lampa"
restart_lampa
step preflight

# Трейлер ушёл в SmartTube и играет: до 20 с ждём SmartTube на переднем плане и его
# media_session в state=3 (PLAYING), затем BACK и до 20 с ждём возврата Lampa. Цикл идёт на
# приставке одним adb shell (design.md решение 2); затем step playing проверяет отданный id.
trailer_plays() {
  adb_sh '
    resumed() { dumpsys activity activities | grep mResumedActivity; }
    front() { resumed | grep -q " $1/"; }
    st_playing() {
      front org.smarttube.stable && dumpsys media_session \
        | sed -n "/package=org.smarttube.stable/,/package=/p" | grep -q "state=PlaybackState {state=3,"
    }
    wait20() {  # $1 — что ждём (для сообщения), остальное — условие
      what=$1; shift; i=0
      until "$@"; do
        i=$((i + 1))
        if [ $i -ge 20 ]; then
          echo "за 20 с не дождались: $what;$(resumed);$(dumpsys media_session | grep -E "package=|state=PlaybackState")"
          exit 1
        fi
        sleep 1
      done
    }
    wait20 "SmartTube играет" st_playing
    input keyevent 4
    wait20 "Lampa после BACK" front top.rootu.lampa
    echo "ok: SmartTube играл, Lampa снова на переднем плане"
  '
  step playing
}

# Пультом «…» -> «Смотреть» -> «Трейлеры» -> первый трейлер. Фокус на «Трейлер»; вправо «Торренты»,
# «Избранное», «Реакции», «Подписаться» (видна у сериала tmdb), «…»; первый пункт «Еще» — «Смотреть»
# (spec card-buttons). Число нажатий проверяет menu-focus.
play_first_trailer() {
  python tools/ui.py --keys "DPAD_RIGHT x5,DPAD_CENTER,DPAD_CENTER,DPAD_DOWN x3" --expect select
  step menu-focus
  python tools/ui.py --keys "DPAD_CENTER" --expect select
  python tools/ui.py --keys "DPAD_CENTER"
  trailer_plays
}

# Фокус на «Трейлер»: вправо до «…», меню открыто — в нём «Неверный трейлер» (не выбирается), BACK.
report_in_menu() {
  python tools/ui.py --keys "DPAD_RIGHT x5,DPAD_CENTER" --expect select
  step report-menu
  python tools/ui.py --keys "BACK"
}

# Карточка открыта, фокус на «Трейлер» (проверил openCard); OK — играет он (или window.__kpRuTrailer).
play_trailer_button() {
  python tools/ui.py --keys "DPAD_CENTER"
  trailer_plays
}

echo "== рейтинг Кинопоиска: иностранный фильм «1+1» и русский «Левиафан»"
step rating

echo "== «Чёрный лотос» (видео TMDB только en): кнопка «Трейлер» играет русский трейлер сервиса"
step open-card-tmdb
play_trailer_button

echo "== «Чёрный лотос»: тот же ролик через «…» -> «Смотреть» -> «Трейлеры»"
# После возврата из SmartTube Lampa сама ставит фокус на «Трейлер»; не так — упадёт menu-focus.
# playing.js сбросил отданный id, ролик сервиса из open-card-tmdb.js остался: сверяется и этот запуск.
play_first_trailer
echo "== «Чёрный лотос»: в меню «…» есть «Неверный трейлер»"
report_in_menu

echo "== «1+1»: кнопка «Трейлер» играет трейлер, «Торренты» открывают список торрентов"
step open-card
play_trailer_button
# После возврата из SmartTube фокус снова на «Трейлер»; вправо — «Торренты».
python tools/ui.py --keys "DPAD_RIGHT,DPAD_CENTER"
step torrents-open
python tools/ui.py --keys "BACK"

echo "== «Джентльмены» (сериал, вышло 2 сезона): кнопка «Трейлер» играет трейлер 2-го сезона"
step open-card-season
play_trailer_button

echo "OK: kp-trailers"
