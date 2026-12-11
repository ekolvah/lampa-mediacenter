# Общие помощники живых проверок; подключается через `source` из tests/live/*.sh.
# Вызывающий задаёт DIR — каталог JS-шагов своего сценария.

: "${DIR:?задайте DIR до source tests/live/lib.sh}"
UGOOS=${UGOOS:-192.168.10.5:5555}
adb_sh() { MSYS_NO_PATHCONV=1 adb -s "$UGOOS" shell "$@"; }

# cdp.py выполняет вход как одно выражение: общий lib.js, lib.js сценария (если есть), строка JS из
# второго аргумента (если есть), шаг.
step() {
  local libs=(tests/live/lib.js)
  [ -f "$DIR/lib.js" ] && libs+=("$DIR/lib.js")
  { cat "${libs[@]}"; printf '%s\n' "${2:-}"; cat "$DIR/$1.js"; } | python tools/cdp.py
}

# WebView пишет localStorage на диск с задержкой: force-stop сразу после записи теряет её (проверено на
# приставке: без паузы ключа после рестарта нет, с паузой 15 с — есть). Пауза — перед каждым рестартом:
# запись мог оставить и шаг этого скрипта, и возврат памяти (keepStorage) предыдущего.
restart_lampa() {
  sleep 15
  adb_sh "am force-stop top.rootu.lampa"
  adb_sh "monkey -p top.rootu.lampa -c android.intent.category.LAUNCHER 1" >/dev/null 2>&1
  sleep 15
  pid=$(adb_sh "pidof top.rootu.lampa" | tr -d '\r')
  MSYS_NO_PATHCONV=1 adb -s "$UGOOS" forward tcp:9222 "localabstract:webview_devtools_remote_$pid"
}

# Рестарт Lampa и шаг $1, до двух заходов. Ответ шага "wait:" — ряды собраны до конца прохода по
# KP-истории (холодный кэш движка дольше 5 с), второй заход идёт по прогретому кэшу. Дважды
# "wait:" — FAIL с текстом $2 и код 1.
settled_step() {
  local attempt out
  for attempt in 1 2; do
    echo "== рестарт Lampa: Главная собирается заново (заход $attempt)"
    restart_lampa
    out=$(step "$1") || { echo "$out" >&2; return 1; }
    echo "$out"
    case $out in *'"wait:'*) ;; *) return 0 ;; esac
  done
  echo "FAIL: $2" >&2
  return 1
}
