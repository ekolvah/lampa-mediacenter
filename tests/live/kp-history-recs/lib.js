// Помощники шагов kp-history-recs; tests/live/lib.sh (step) подклеивает файл к каждому шагу
// после tests/live/lib.js (там isTv, recKey, kpKeys).

function scanQueue() { return Lampa.Storage.get('recomends_scan', '[]'); }
function queued(queue, key) {
  return queue.filter(function (e) { return recKey(e.id, e.tv) === key; })[0];
}
