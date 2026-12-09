(function () {
  'use strict';

  // Телеметрия запросов Lampa к внешним сервисам (issue #160, docs/external-quotas.md): каждый
  // завершённый fetch/XHR к внешнему хосту уходит в Grafana Cloud событием Faro `request` с
  // методом, хостом, путём без секретов, статусом, длительностью и экраном Lampa. По этим событиям
  // считается расход квот по экранам и срабатывает оповещение о 402/429.
  //
  // Перехват ставится синхронно при загрузке плагина (он первый в списке plugins): запросы
  // Главной уходят раньше, чем загрузится SDK, и копятся до initializeFaro. URL сборщика —
  // Lampa.Storage `request_telemetry_url` (в публичном репозитории ему не место). Состояние —
  // window.request_telemetry: state `loading`/`on`/`off`/`failed`, pending — накоплено.

  var SDK = {
    src: 'https://cdn.jsdelivr.net/npm/@grafana/faro-web-sdk@2.16.0/dist/bundle/faro-web-sdk.iife.js',
    integrity: 'sha384-y8vfAPTjhqhgMNl9LU48ZSrBce8RRUKTU43nTOdPdGyUQEd/jDXweJ3lFqSaK3Qn' // pragma: allowlist secret (SRI-хеш публичного бандла)
  };
  var PREFIX = 'request-telemetry: ';
  var TOKEN = /^[A-Za-z0-9_-]{20,}$/;

  // WebView приставки — Chrome 66: без этих двух SDK падает при инициализации (проба 2026-12-09).
  function polyfill(win) {
    if (!('globalThis' in win)) win.globalThis = win;
    var proto = win.Array.prototype;
    if (!proto.flatMap) {
      proto.flatMap = function (fn, thisArg) {
        var out = [];
        for (var i = 0; i < this.length; i++) {
          var r = fn.call(thisArg, this[i], i, this);
          if (Array.isArray(r)) for (var j = 0; j < r.length; j++) out.push(r[j]);
          else out.push(r);
        }
        return out;
      };
    }
  }

  function hostOf(url) {
    return new URL(url).hostname.toLowerCase();
  }

  // Локальная сеть и сам сборщик — не внешние: у первых нет квоты, отправки второго иначе
  // порождали бы события о самих себе (транспорт Faro ходит через тот же window.fetch).
  function isExternal(url, collectorHost) {
    var host = hostOf(url);
    if (!host || host === 'localhost' || host === collectorHost) return false;
    var ip = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
    if (!ip) return true;
    var a = +ip[1], b = +ip[2];
    return !(a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168));
  }

  // Без строки запроса (ключи вида api_key) и с маской длинных сегментов (токены в пути).
  function cleanPath(url) {
    return new URL(url).pathname.split('/').map(function (seg) {
      return TOKEN.test(seg) ? ':token' : seg;
    }).join('/');
  }

  // record(method, url, status, ms) — по завершении каждого запроса; вызывающий получает тот же
  // ответ или ту же ошибку.
  function wrap(win, record) {
    var origFetch = win.fetch;
    if (origFetch) {
      win.fetch = function (input, init) {
        var t0 = Date.now();
        var url = typeof input === 'string' ? input : String(input && input.url || input);
        var method = (init && init.method) || (input && input.method) || 'GET';
        return origFetch.apply(win, arguments).then(function (resp) {
          record(method, url, resp.status, Date.now() - t0);
          return resp;
        }, function (err) {
          record(method, url, 0, Date.now() - t0);
          throw err;
        });
      };
    }
    var proto = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
    if (!proto) return;
    var open = proto.open, send = proto.send;
    proto.open = function (method, url) {
      this._requestTelemetry = { method: method, url: String(url) };
      return open.apply(this, arguments);
    };
    proto.send = function () {
      var xhr = this, rt = xhr._requestTelemetry;
      if (rt) {
        var t0 = Date.now();
        xhr.addEventListener('loadend', function () { record(rt.method, rt.url, xhr.status, Date.now() - t0); });
      }
      return send.apply(this, arguments);
    };
  }

  function viewOf(Lampa) {
    var active = Lampa.Activity && Lampa.Activity.active && Lampa.Activity.active();
    return active && active.component || '';
  }

  function start(env) {
    var win = env.window, doc = env.document, Lampa = env.Lampa, con = env.console;
    if (win.request_telemetry) return;
    var st = win.request_telemetry = { state: 'off', pending: 0 };
    var url = Lampa.Storage.get('request_telemetry_url', '');
    if (!url) {
      con.warn(PREFIX + 'request_telemetry_url не задан в Lampa.Storage, телеметрия выключена');
      return;
    }
    var collectorHost;
    try { collectorHost = hostOf(url); } catch (e) {
      con.error(PREFIX + 'request_telemetry_url не адрес: ' + e.message);
      st.state = 'failed';
      return;
    }
    var queue = [];
    var faro = null;
    st.state = 'loading';

    polyfill(win);
    wrap(win, function (method, rawUrl, status, ms) {
      if (st.state === 'failed') return;
      var abs;
      try { abs = new URL(rawUrl, win.location && win.location.href).href; } catch (e) { return; }
      if (!isExternal(abs, collectorHost)) return;
      var ev = {
        method: String(method).toUpperCase(), host: hostOf(abs), path: cleanPath(abs),
        status: String(status), ms: String(Math.round(ms)), view: viewOf(Lampa)
      };
      if (faro) faro.api.pushEvent('request', ev);
      else st.pending = queue.push(ev);
    });

    function fail(msg) {
      con.error(PREFIX + msg);
      st.state = 'failed';
      queue = [];
      st.pending = 0;
    }

    var tag = doc.createElement('script');
    tag.setAttribute('src', SDK.src);
    tag.setAttribute('integrity', SDK.integrity);
    tag.setAttribute('crossorigin', 'anonymous');
    tag.onerror = function () { fail('не загрузился Faro SDK ' + SDK.src); };
    tag.onload = function () {
      var sdk = win.GrafanaFaroWebSdk;
      try {
        faro = sdk.initializeFaro({
          url: url,
          app: { name: 'lampa' },
          instrumentations: [new sdk.SessionInstrumentation()],
          sessionTracking: { enabled: true, persistent: false }
        });
      } catch (e) {
        fail('Faro SDK ' + SDK.src + ' не инициализировался: ' + (e && e.message));
        return;
      }
      st.state = 'on';
      queue.forEach(function (ev) { faro.api.pushEvent('request', ev); });
      queue = [];
      st.pending = 0;
    };
    doc.head.appendChild(tag);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      SDK: SDK, polyfill: polyfill, isExternal: isExternal, cleanPath: cleanPath, wrap: wrap, start: start
    };
    return;
  }

  start({ window: window, document: document, Lampa: window.Lampa, console: console });
})();
