(async function () {
  // Телеметрия на приставке (spec request-telemetry): state становится on; fetch к cdn.jsdelivr.net
  // доходит до транспорта Faro событием request с хостом cdn.jsdelivr.net и статусом 200; событий
  // с хостом сборщика в транспорте нет (иначе отправки Faro порождали бы события о себе).
  var rt = function () { return window.request_telemetry || {}; };
  var on = await Live.waitFor(function () { return rt().state === 'on'; }, 30000);
  Live.check(on, 'request_telemetry.state = ' + rt().state + ', нужен on');

  var collector = new URL(Lampa.Storage.get('request_telemetry_url', '')).hostname;
  var entry = (Lampa.Storage.get('plugins', []) || []).filter(function (p) {
    return p && p.url && p.url.indexOf('request-telemetry.js') !== -1;
  })[0];
  Live.check(entry, 'записи request-telemetry.js нет в plugins');
  var pluginUrl = entry.url.indexOf('//') === 0 ? 'https:' + entry.url : entry.url;
  Live.check(new URL(pluginUrl).hostname === 'cdn.jsdelivr.net', 'плагин не с cdn.jsdelivr.net: ' + pluginUrl);

  // Все объекты событий request (атрибуты с host и status) из тела отправки, как бы оно ни было вложено.
  var events = [];
  var collect = function (node) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.host === 'string' && typeof node.status === 'string') events.push(node);
    Object.keys(node).forEach(function (k) { collect(node[k]); });
  };
  var transport = GrafanaFaroWebSdk.faro.transports.transports[0];
  Live.check(transport && transport.send, 'у Faro нет транспорта');
  var send = transport.send;
  transport.send = function (items) {
    collect(JSON.parse(JSON.stringify(items)));
    return send.apply(this, arguments);
  };
  try {
    var resp = await fetch(pluginUrl);
    Live.check(resp.status === 200, 'fetch плагина: ' + resp.status);
    var seen = await Live.waitFor(function () {
      return events.some(function (e) { return e.host === 'cdn.jsdelivr.net' && e.status === '200'; });
    }, 20000);
    Live.check(seen, 'события request с cdn.jsdelivr.net/200 нет в транспорте; есть: ' + JSON.stringify(events));
    var loop = events.filter(function (e) { return e.host === collector; });
    Live.check(!loop.length, 'в транспорте события о сборщике: ' + JSON.stringify(loop));
  } finally {
    transport.send = send;
  }
  return 'ok: state on, событий в транспорте ' + events.length;
})()
