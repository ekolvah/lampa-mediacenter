'use strict';

// tests/live/lib.js грузится как есть в свежем vm-контексте: window — сам контекст, localStorage,
// Lampa.Storage и Lampa.Api.sources.tmdb — двойники в памяти. Часы контекста виртуальные: setTimeout
// сдвигает Date.now() на свой срок, поэтому ожидание Live.waitFor в 10 с проходит без реального.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'live', 'lib.js'), 'utf8');
const KEY = 'kp_opened_series';

// store — начальные значения localStorage; checks — tmdb.__season_checks (undefined — плагин без
// счётчика). at(ms, fn) ставит событие на виртуальное время ms: так проверка сезона отвечает позже.
function load(store, checks) {
  const items = new Map(Object.entries(store));
  let events = [];
  let now = 0;
  const fire = () => {
    const due = events.filter((e) => e.ms <= now);
    events = events.filter((e) => e.ms > now);
    due.forEach((e) => e.fn());
  };
  const tmdb = {};
  if (checks !== undefined) tmdb.__season_checks = checks;
  const ctx = {
    localStorage: {
      getItem: (k) => (items.has(k) ? items.get(k) : null),
      setItem: (k, v) => items.set(k, String(v)),
      removeItem: (k) => items.delete(k),
    },
    Lampa: {
      // keepStorage возвращает ключи текстом из localStorage.
      Storage: { set: (k, v) => items.set(k, v) },
      Api: { sources: { tmdb } },
    },
    Date: { now: () => now },
    setTimeout: (fn, ms) => {
      now += ms;
      fire();
      setImmediate(fn);
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(SRC, ctx);
  return {
    ctx,
    tmdb,
    items,
    now: () => now,
    at: (ms, fn) => events.push({ ms, fn }),
  };
}

test('keepStorage: snapshot and restore wait for season checks', async () => {
  const live = load({ [KEY]: 'A' }, 1);
  // Проверка сборки на экране отвечает на 1 с: её запись — настоящая, снимок должен её застать.
  live.at(1000, () => {
    live.items.set(KEY, 'U');
    live.tmdb.__season_checks = 0;
  });
  let calledAt = -1;
  const result = await live.ctx.keepStorage([KEY], async () => {
    calledAt = live.now();
    live.items.set(KEY, 'B');
    // Сборка шага ставит проверку, она отвечает через 2 с после конца шага.
    live.tmdb.__season_checks = 1;
    live.at(calledAt + 2000, () => {
      live.items.set(KEY, 'C');
      live.tmdb.__season_checks = 0;
    });
    return 'ok';
  });
  assert.strictEqual(result, 'ok');
  assert.ok(calledAt >= 1000, `шаг запущен на ${calledAt} мс, до конца проверок`);
  assert.strictEqual(live.items.get(KEY), 'U');
});

test('keepStorage: no season counter fails before step', async () => {
  const live = load({ [KEY]: 'A' }, undefined);
  let called = false;
  await assert.rejects(live.ctx.keepStorage([KEY], async () => { called = true; }), /нет tmdb\.__season_checks/);
  assert.strictEqual(called, false);
  assert.strictEqual(live.items.get(KEY), 'A');
});

test('keepStorage: pending checks before snapshot skip step', async () => {
  const live = load({ [KEY]: 'A' }, 1);
  let called = false;
  await assert.rejects(live.ctx.keepStorage([KEY], async () => { called = true; }),
    /проверки сезона не закончились за 10 с: 1/);
  assert.strictEqual(called, false);
  assert.strictEqual(live.items.get(KEY), 'A');
});

test('keepStorage: pending checks after step fail and restore', async () => {
  const live = load({ [KEY]: 'A' }, 0);
  await assert.rejects(live.ctx.keepStorage([KEY], async () => {
    live.items.set(KEY, 'B');
    live.tmdb.__season_checks = 2;
    return 'ok';
  }), /проверки сезона не закончились за 10 с: 2/);
  assert.strictEqual(live.items.get(KEY), 'A');
});

test('keepStorage: step error wins over pending checks', async () => {
  const live = load({ [KEY]: 'A' }, 0);
  await assert.rejects(live.ctx.keepStorage([KEY], async () => {
    live.items.set(KEY, 'B');
    live.tmdb.__season_checks = 1;
    throw new Error('шаг упал');
  }), /шаг упал/);
  assert.strictEqual(live.items.get(KEY), 'A');
});

test('keepStorage: plugin gone after step fails and restores', async () => {
  const live = load({ [KEY]: 'A' }, 0);
  await assert.rejects(live.ctx.keepStorage([KEY], async () => {
    live.items.set(KEY, 'B');
    live.ctx.Lampa.Api.sources.tmdb = undefined;
    return 'ok';
  }), /нет tmdb\.__season_checks/);
  assert.strictEqual(live.items.get(KEY), 'A');
});
