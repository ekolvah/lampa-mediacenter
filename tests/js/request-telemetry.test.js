'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const vm = require('node:vm');

const { SDK, polyfill, isExternal, cleanPath, start } = require(
  path.join(__dirname, '..', '..', 'plugins', 'request-telemetry.js'),
);

const COLLECTOR = 'https://collector.example/collect/<ключ>';
const SRC = 'https://cdn.jsdelivr.net/npm/@grafana/faro-web-sdk@2.16.0/dist/bundle/faro-web-sdk.iife.js';
const INTEGRITY = 'sha384-y8vfAPTjhqhgMNl9LU48ZSrBce8RRUKTU43nTOdPdGyUQEd/jDXweJ3lFqSaK3Qn'; // pragma: allowlist secret

// Окружение плагина: окно со своими fetch и XMLHttpRequest, документ, пишущий теги в scripts,
// Lampa.Storage из store, Lampa.Activity.active() из env.activity, консоль в warns/errors.
// sdkLoaded() кладёт в окно двойник GrafanaFaroWebSdk и зовёт onload тега.
function makeEnv(store, fetchImpl) {
  const env = { scripts: [], warns: [], errors: [], inits: [], events: [], activity: null };

  class XHR {
    constructor() { this.listeners = {}; this.status = 0; }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    finish(status) { this.status = status; (this.listeners.loadend || []).forEach((fn) => fn()); }
  }
  XHR.prototype.open = function () {};
  XHR.prototype.send = function () {};

  const origFetch = fetchImpl || (() => Promise.resolve({ status: 200 }));
  env.origFetch = origFetch;
  env.window = { fetch: origFetch, XMLHttpRequest: XHR, Array };
  env.document = {
    createElement: (tag) => ({ tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); } }),
    head: { appendChild: (el) => { env.scripts.push(el); } },
  };
  env.Lampa = {
    Storage: { get: (k, d) => (k in store ? store[k] : d) },
    Activity: { active: () => env.activity },
  };
  env.console = { warn: (...a) => env.warns.push(a.join(' ')), error: (...a) => env.errors.push(a.join(' ')) };
  env.sdkLoaded = () => {
    class SessionInstrumentation {}
    env.window.GrafanaFaroWebSdk = {
      SessionInstrumentation,
      initializeFaro: (cfg) => {
        env.inits.push(cfg);
        return { api: { pushEvent: (name, attrs) => env.events.push([name, attrs]) } };
      },
    };
    env.scripts[0].onload();
  };
  env.start = () => start({ window: env.window, document: env.document, Lampa: env.Lampa, console: env.console });
  return env;
}

function xhrGet(win, url, status) {
  const x = new win.XMLHttpRequest();
  x.open('GET', url);
  x.send();
  x.finish(status);
}

test('start loads sdk with sri and inits faro', () => {
  const env = makeEnv({ request_telemetry_url: COLLECTOR });
  env.start();
  assert.strictEqual(SDK.src, SRC);
  assert.strictEqual(env.scripts.length, 1);
  assert.deepStrictEqual(env.scripts[0].attrs, { src: SRC, integrity: INTEGRITY, crossorigin: 'anonymous' });
  env.sdkLoaded();
  assert.strictEqual(env.inits.length, 1);
  const cfg = env.inits[0];
  assert.strictEqual(cfg.url, COLLECTOR);
  assert.strictEqual(cfg.app.name, 'lampa');
  assert.strictEqual(cfg.instrumentations.length, 1);
  assert.ok(cfg.instrumentations[0] instanceof env.window.GrafanaFaroWebSdk.SessionInstrumentation);
  assert.deepStrictEqual(cfg.sessionTracking, { enabled: true, persistent: false });
  assert.strictEqual(env.window.request_telemetry.state, 'on');
});

test('start without url: warn, off, no wrap', () => {
  for (const store of [{}, { request_telemetry_url: '' }]) {
    const env = makeEnv(store);
    env.start();
    assert.strictEqual(env.scripts.length, 0);
    assert.strictEqual(env.window.fetch, env.origFetch);
    assert.strictEqual(env.warns.length, 1);
    assert.ok(env.warns[0].startsWith('request-telemetry: '), env.warns[0]);
    assert.ok(env.warns[0].includes('request_telemetry_url не задан'), env.warns[0]);
    assert.strictEqual(env.window.request_telemetry.state, 'off');
  }
});

test('sdk load error: error, failed, pending stays 0', async () => {
  const env = makeEnv({ request_telemetry_url: COLLECTOR });
  env.start();
  await env.window.fetch('https://api.themoviedb.org/3/movie/1');
  assert.strictEqual(env.window.request_telemetry.pending, 1);
  env.scripts[0].onerror();
  await env.window.fetch('https://api.themoviedb.org/3/movie/2');
  assert.strictEqual(env.inits.length, 0);
  assert.strictEqual(env.errors.length, 1);
  assert.ok(env.errors[0].startsWith('request-telemetry: '), env.errors[0]);
  assert.ok(env.errors[0].includes(SRC), env.errors[0]);
  assert.strictEqual(env.window.request_telemetry.state, 'failed');
  assert.strictEqual(env.window.request_telemetry.pending, 0);
});

test('requests before init are sent in order after init', async () => {
  const env = makeEnv({ request_telemetry_url: COLLECTOR });
  env.start();
  xhrGet(env.window, 'https://kinopoiskapiunofficial.tech/api/v2.2/films/301?x=1', 402);
  await env.window.fetch('https://api.themoviedb.org/3/movie/1');
  assert.strictEqual(env.window.request_telemetry.pending, 2);
  assert.strictEqual(env.events.length, 0);
  env.sdkLoaded();
  assert.strictEqual(env.events.length, 2);
  const [[n1, first], [n2, second]] = env.events;
  assert.strictEqual(n1, 'request');
  assert.strictEqual(n2, 'request');
  assert.strictEqual(first.method, 'GET');
  assert.strictEqual(first.host, 'kinopoiskapiunofficial.tech');
  assert.strictEqual(first.path, '/api/v2.2/films/301');
  assert.strictEqual(first.status, '402');
  assert.match(first.ms, /^\d+$/);
  assert.strictEqual(second.method, 'GET');
  assert.strictEqual(second.host, 'api.themoviedb.org');
  assert.strictEqual(second.status, '200');
  assert.strictEqual(env.window.request_telemetry.pending, 0);
});

test('start with malformed url: error, failed, no sdk', () => {
  const env = makeEnv({ request_telemetry_url: 'collector without scheme' });
  env.start();
  assert.strictEqual(env.scripts.length, 0);
  assert.strictEqual(env.window.fetch, env.origFetch);
  assert.strictEqual(env.errors.length, 1);
  assert.ok(env.errors[0].startsWith('request-telemetry: request_telemetry_url'), env.errors[0]);
  assert.strictEqual(env.window.request_telemetry.state, 'failed');
});

test('isExternal table', () => {
  const collector = 'collector.example';
  const internal = ['localhost', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.10.5', collector];
  const external = ['172.15.0.1', '172.32.0.1', 'api.themoviedb.org'];
  for (const host of internal) assert.strictEqual(isExternal(host, collector), false, host);
  for (const host of external) assert.strictEqual(isExternal(host, collector), true, host);
});

test('rejected fetch sends status 0 and rethrows', async () => {
  const err = new TypeError('Failed to fetch');
  const env = makeEnv({ request_telemetry_url: COLLECTOR }, () => Promise.reject(err));
  env.start();
  env.sdkLoaded();
  await assert.rejects(env.window.fetch('https://api.themoviedb.org/3/movie/1'), (e) => e === err);
  assert.strictEqual(env.events.length, 1);
  assert.strictEqual(env.events[0][1].status, '0');
});

test('path drops query and masks token segments', () => {
  assert.strictEqual(cleanPath(new URL('https://beta.l-vid.online/on/js/AbCdEfGhIjKlMnOpQrStUv12?x=1')), '/on/js/:token');
  assert.strictEqual(cleanPath(new URL('https://kinopoiskapiunofficial.tech/api/v2.2/films/301')), '/api/v2.2/films/301');
  assert.strictEqual(cleanPath(new URL('https://api.themoviedb.org/3/movie/1?api_key=k')), '/3/movie/1');
});

test('event carries active component as view', async () => {
  const env = makeEnv({ request_telemetry_url: COLLECTOR });
  env.start();
  env.sdkLoaded();
  env.activity = { component: 'category_full' };
  await env.window.fetch('https://api.themoviedb.org/3/movie/1');
  env.activity = null;
  await env.window.fetch('https://api.themoviedb.org/3/movie/2');
  assert.strictEqual(env.events[0][1].view, 'category_full');
  assert.strictEqual(env.events[1][1].view, '');
});

test('polyfill adds globalThis and flatMap, keeps flat', () => {
  const ctx = vm.createContext({});
  vm.runInContext('delete Array.prototype.flatMap', ctx);
  const flat = vm.runInContext('Array.prototype.flat', ctx);
  assert.strictEqual(typeof flat, 'function');
  const win = { Array: vm.runInContext('Array', ctx) };
  polyfill(win);
  assert.strictEqual(win.globalThis, win);
  assert.strictEqual(JSON.stringify(vm.runInContext('[1, 2].flatMap(x => [x, x])', ctx)), '[1,1,2,2]');
  assert.strictEqual(vm.runInContext('Array.prototype.flat', ctx), flat);
  assert.strictEqual(vm.runInContext('Object.keys(Array.prototype).length', ctx), 0);
});
