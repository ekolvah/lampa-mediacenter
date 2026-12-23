'use strict';

// plugins/kp-reactions-fix.js грузится как есть в свежем vm-контексте (design 7):
// window — сам контекст, Lampa.Api.sources — двойники KP, tmdb, cub в памяти.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'plugins', 'kp-reactions-fix.js'), 'utf8');
const WEEK_MIN = 60 * 24 * 7; // life кэша движка — в минутах (day$1 = 60 * 24 в app.min.js)
const DAY_MIN = 60 * 24;
// Объекты из vm-контекста несут чужой Object.prototype — deepStrictEqual их не сравнит.
const plain = (x) => JSON.parse(JSON.stringify(x));

// opts (по умолчанию — найденный фильм с видео и реакциями): movie — ответ KP.full().movie;
// find, search — ответы find/ и search/ или 'error'; videos — ответ tmdb.videos или null
// (функции нет); reactions — ответ cub. Двойник tmdb.get отвечает по префиксу URL (design 8).
// service — ответ сервиса трейлеров: объект ответа или { status, ... } — так Lampa.Reguest
// отдаёт ошибку (jqXHR: status 0 при отказе соединения и таймауте, responseJSON при JSON-теле).
// tv — ответ tv/<id> или 'error' (по умолчанию один вышедший сезон), запросы — в calls.tv;
// season — ответ tmdb.videos для tv/<id>/season: 'never' — колбэк не приходит, 'late' — колбэк
// в calls.late, его зовёт тест. setTimeout — двойник: таймеры в calls.timers, fire() их запускает.
// find, search, tv могут быть функцией от URL (find, search) или id (tv), 'never' — ответа нет.
// Главная (design.md, решение 7): parts — ряды kp_source, их KP.list отдаёт ответом 1-й страницы их url;
// pages(url, page) — прочие ответы KP.list, 'error' или 'never'; active — Lampa.Activity.active(); today —
// «сейчас» для Date; open: false — без KP.full в конце load(). KP.main двойника считает вызовы в
// calls.mains (design.md kp-main-new-release-rows, решение 1: плагин его не зовёт). genres — ответ
// KP.menu (список жанров), 'never' — ответа нет; убрать KP.menu — drop: ['Api.sources.KP.menu'].
// Рекомендации (design.md kp-history-recommendations): history — ответ Favorite.get истории;
// appready — window.appready; scan, recs — ключи recomends_scan и recomends_list. Storage.get отдаёт
// один объект на ключ, как ядро; Storage.set шлёт change в Storage.listener, записи — в calls.sets.
// seen — ключ kp_now_watching_seen (память рядов «Сейчас смотрят»), по умолчанию его нет.
// random — числа, которые по очереди отдаёт Math.random, дальше 0 (страница 1 ряда новинок).
// defer: find/ и search/ отвечают, когда тест зовёт колбэк из calls.late.
// Рекомендации на Главной (design.md kp-main-recommendations): Recomends.get повторяет get$4 ядра над
// recomends_list, Router.call пишет вызовы в calls.routes, Arrays.shuffle — копия без перестановки;
// Отдельные списки (design.md kp-split-recommendations): recsMovie, recsTv — сохранённые kp_recs_movie,
// kp_recs_tv (по умолчанию ключей нет); quota — ключи, запись которых падает, как QuotaExceededError в
// Storage.set ядра (callerror, значение не сохранено); Recomends.page двойника — заглушка ядра,
// Lang.translate отдаёт ключ.
// drop — что убрать из двойника, путь любой глубины от Lampa: 'Recomends', 'Recomends.get', 'Router',
// 'Api.sources.cub.full'. fireMs(ms) запускает только таймеры с этим ms.
// Карточки tmdb и cub (design.md card-trailers-any-source, решение 4): их full отвечает
// { movie, videos, reactions } из opts, открывает их openSource.
// settings — window.lampa_settings (design.md disable-dmca-block): по умолчанию DMCA-список ядра с
// «Слово пацана» и флаг Кинопоиска ядра (false), null — свойства нет.
// launched — window.app_time_launch (design.md disable-kinopoisk-redirect): по умолчанию не задан,
// приложение ещё не стартовало.
// Закладки (design.md favorites-dedup-across-sources): bookmarks — записи CUB { type, data } в порядке
// ядра, за ними записи history. Account.Bookmarks.get отдаёт записи типа; Favorite.get при sync идёт
// через Account.Bookmarks.get, без неё — мимо; Favorite.check ищет запись по id во всех типах;
// Favorite.toggle/remove пишут [where, id] в calls.toggles/calls.removes и список не меняют, как ядро
// до обновления через 500 мс; toggle отвечает, как ядро: false, если запись была. sync — геттер
// Account.Permit.sync, читает calls.sync (тест меняет его между вызовами). calls.originals — функции
// двойника до плагина.
// Метка сезона (design.md season-complete-badge, решение 8): Maker.map('Card').Card — модуль карточки
// ядра, его onVisible пишет карточку в calls.visible; убрать хук — drop: ['Maker.map'] или
// ['Maker.Card.Card.onVisible']. document — createElement и head.appendChild (стили в calls.styles).
// JacRed (design.md jacred-stale-warning): запросы к http://127.0.0.1:9117/ — в calls.jacred, ответ — jacred:
// число — база изменена столько часов назад (строка из UTC-полей «сейчас»), иначе объект ответа или
// { status, statusText } — ошибка. По умолчанию база свежая (час назад).
// Новинки на торрентах (design.md torrent-news-row, решение 7): запросы к http://127.0.0.1:9119/ — в
// calls.news, ответ — news: объект ответа (каждому запросу своя копия), { status, statusText } — ошибка,
// 'never' — ответа нет. По умолчанию оба списка пусты. seasonsOpened — значение прежнего ключа
// kp_torrent_seasons_opened (удаляется при запуске); openedSeries — значение kp_opened_series (design.md
// kp-main-hide-opened-series, решение 1), по умолчанию ключа нет.
// Память открытых фильмов (design.md kp-main-hide-opened-movies): opened — значение kp_opened_movies,
// newsOpened — старого ключа kp_torrent_news_opened (перенос при запуске), по умолчанию ключей нет;
// localStorage.removeItem удаляет ключ из того же хранилища. fullError — full KP и источников ядра
// отвечает ошибкой. full источника ядра отдаёт imdb_id из params, если он там есть, иначе из movie.
// Поиск Кинопоиска (design.md kp-opened-cross-source, решение 5): KP.discovery().search пишет params в
// calls.kpsearch и отвечает kpsearch — группами [{ type, results }] или функцией от раскодированного
// query, 'never' — ответа нет; kpdefer — ответ в calls.late. Убрать источник — drop: ['Api.sources.KP'].
function load(over) {
  const opts = Object.assign({ genres: GENRES, movie: MOVIE, find: FOUND_MOVIE, search: NO_RESULTS, videos: VIDEOS, reactions: REACTIONS, tv: ONE_SEASON, season: NO_RESULTS, parts: HOME, pages: () => NO_RESULTS, active: null, today: TODAY, jacred: 1, news: { stale: null, results: [], seasons: [] }, open: true, history: [], appready: false, scan: [], recs: [], defer: false, drop: [], bookmarks: [], sync: true, kpsearch: [] }, over);
  const calls = { get: [], tv: [], videos: [], reactions: [], service: [], report: [], jacred: [], news: [], warn: [], error: [], noty: [], list: [], done: [], listeners: {}, shown: [], timers: [], late: [], sets: [], routes: [], toggles: [], removes: [], visible: [], styles: [], kpsearch: [], youtube: [], marks: [], doc: {}, sync: opts.sync, mains: 0 };
  calls.fire = () => calls.timers.splice(0).forEach((t) => t.fn());
  calls.fireMs = (ms) => calls.timers.filter((t) => t.ms === ms).forEach((t) => {
    calls.timers.splice(calls.timers.indexOf(t), 1);
    t.fn();
  });
  function Reguest() { this.ms = null; }
  Reguest.prototype.timeout = function (ms) { this.ms = ms; };
  Reguest.prototype.silent = function (url, ok, err, post) {
    if (url === 'http://127.0.0.1:9118/seen') {
      calls.marks.push({ url, timeout: this.ms, data: plain(post) });
      const m = opts.mark;
      if (m === 'never') return;
      return m && typeof m.status === 'number' ? err(m) : ok(m);
    }
    if (url === REPORT_URL) {
      calls.report.push({ url, timeout: this.ms, data: plain(post) });
      const r = opts.report;
      if (r === 'never') return;
      return r && typeof r.status === 'number' ? err(r) : ok(r);
    }
    if (url.startsWith('http://127.0.0.1:9119/')) {
      calls.news.push({ url, timeout: this.ms });
      const n = opts.news;
      if (n === 'never') return;
      return n && typeof n.status === 'number' ? err(n) : ok(plain(n));
    }
    const jacred = url.startsWith('http://127.0.0.1:9117/');
    (jacred ? calls.jacred : calls.service).push({ url, timeout: this.ms });
    const s = jacred ? opts.jacred : opts.service;
    if (s && typeof s.status === 'number') err(s);
    else ok(s);
  };
  const answer = (a, key) => (typeof a === 'function' ? a(key) : a);
  const reply = (a, ok, err) => { if (a === 'error') err(); else if (a !== 'never') ok(a); };
  const KP = {
    full(params, ok, err) { if (opts.fullError) err(); else ok({ movie: opts.movie }); },
    main() { calls.mains++; },
    list(params, ok, err) {
      calls.list.push(plain(params));
      const own = params.page === 1 && opts.parts.find((p) => p && p.url === params.url);
      reply(own || opts.pages(params.url, params.page), (json) => ok(plain(json)), err);
    },
    menu(params, ok) { if (opts.genres !== 'never') ok(plain(opts.genres)); },
    discovery() {
      return {
        search(params, ok) {
          calls.kpsearch.push(plain(params));
          const a = answer(opts.kpsearch, decodeURIComponent(params.query));
          const send = () => reply(a, (json) => ok(plain(json)), () => {});
          if (opts.kpdefer) calls.late.push(send);
          else send();
        },
      };
    },
  };
  // full источника ядра: ответ уже несёт видео и реакции источника.
  const sourceFull = (params, ok, err) => {
    if (opts.fullError) return err();
    const movie = 'imdb_id' in params ? Object.assign({}, opts.movie, { imdb_id: params.imdb_id }) : opts.movie;
    ok({ movie, videos: opts.videos, reactions: opts.reactions });
  };
  const tmdb = {
    full: sourceFull,
    get(url, params, ok, err, cache) {
      const tv = /^tv\/(\d+)$/.exec(url);
      if (tv) {
        calls.tv.push(plain({ url, cache }));
        return reply(answer(opts.tv, +tv[1]), ok, err);
      }
      calls.get.push(plain({ url, cache }));
      const a = url.startsWith('find/') ? answer(opts.find, url) : url.startsWith('search/') ? answer(opts.search, url) : 'error';
      if (opts.defer) calls.late.push(() => reply(a, ok, err));
      else reply(a, ok, err);
    },
  };
  if (opts.videos !== null) {
    tmdb.videos = function (params, ok) {
      calls.videos.push(plain(params));
      if (!/\/season$/.test(params.method)) return ok(opts.videos);
      if (opts.season === 'late') calls.late.push(ok);
      else if (opts.season !== 'never') ok(opts.season);
    };
  }
  const cub = {
    full: sourceFull,
    reactionsGet(params, ok) {
      calls.reactions.push(plain(params));
      ok(opts.reactions);
    },
  };
  // Lampa.Select.show движка: список на экране.
  const Select = { show(params) { calls.shown.push(params); } };
  const Listener = { follow(name, fn) { calls.listeners[name] = fn; } };
  const store = { recomends_scan: plain(opts.scan), recomends_list: plain(opts.recs) };
  if (opts.seen !== undefined) store.kp_now_watching_seen = plain(opts.seen);
  if (opts.newsOpened !== undefined) store.kp_torrent_news_opened = plain(opts.newsOpened);
  if (opts.opened !== undefined) store.kp_opened_movies = plain(opts.opened);
  if (opts.seasonsOpened !== undefined) store.kp_torrent_seasons_opened = plain(opts.seasonsOpened);
  if (opts.openedSeries !== undefined) store.kp_opened_series = plain(opts.openedSeries);
  if (opts.recsMovie !== undefined) store.kp_recs_movie = plain(opts.recsMovie);
  if (opts.recsTv !== undefined) store.kp_recs_tv = plain(opts.recsTv);
  const changes = [];
  const Storage = {
    field(name) { return name === 'tmdb_lang' ? 'ru' : undefined; },
    get(name, empty) { return name in store ? store[name] : JSON.parse(empty); },
    set(name, value, nolisten, callerror) {
      if ((opts.quota || []).includes(name)) {
        if (callerror) callerror({ name: 'QuotaExceededError' });
        return;
      }
      store[name] = value;
      calls.sets.push(name);
      changes.forEach((fn) => fn({ name, value }));
    },
    listener: { follow(type, fn) { if (type === 'change') changes.push(fn); } },
  };
  const TYPES = ['like', 'wath', 'book', 'history', 'look', 'viewed', 'scheduled', 'continued', 'thrown'];
  const bookmarks = plain(opts.bookmarks).concat(opts.history.map((data) => ({ type: 'history', data: plain(data) })));
  const records = (params) => bookmarks.filter((b) => b.type === params.type).map((b) => b.data);
  const own = (where, card) => bookmarks.some((b) => b.type === where && b.data.id == card.id);
  const Account = { Bookmarks: { get: records }, Permit: { get sync() { return calls.sync; } } };
  const Favorite = {
    get(params) { return calls.sync ? ctx.Lampa.Account.Bookmarks.get(params) : records(params); },
    check(card) {
      const result = { any: false };
      TYPES.forEach((t) => {
        result[t] = own(t, card);
        if (result[t]) result.any = true;
      });
      return result;
    },
    toggle(where, card) {
      calls.toggles.push([where, card.id]);
      return !own(where, card);
    },
    remove(where, card) { calls.removes.push([where, card.id]); },
  };
  calls.originals = { 'Favorite.check': Favorite.check, 'Favorite.toggle': Favorite.toggle, 'Favorite.remove': Favorite.remove, 'Account.Bookmarks.get': records };
  const Noty = { show(text) { calls.noty.push(text); } };
  const Activity = { active() { return opts.active; } };
  const Recomends = {
    get(type) {
      const tv = type === 'tv';
      return store.recomends_list.filter((e) => !!(e.number_of_seasons || e.first_air_date) === tv).reverse()
        .filter((e) => !opts.history.find((h) => h.id == e.id));
    },
    page() { throw new Error('core page called'); },
  };
  const Lang = { translate(key) { return key; } };
  const Router = { call(name, params) { calls.routes.push([name, plain(params)]); } };
  const Arrays = { shuffle(list) { return list.slice(); } };
  const now = new Date(opts.today).getTime();
  // Число в opts.jacred — возраст базы в часах; иначе это готовый ответ /lastupdatedb.
  if (typeof opts.jacred === 'number') opts.jacred = { lastupdatedb: jacredTime(now - opts.jacred * HOUR_MS) };
  // Часы Date.now() — calls.clock, тест двигает их сам.
  calls.clock = now;
  class FakeDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(now); }
    static now() { return calls.clock; }
  }
  const Maker = { Card: { Card: { onVisible() { calls.visible.push(this); } } }, map(name) { return Maker[name]; } };
  const document = {
    createElement: (tag) => ({ tag, id: '', className: '', textContent: '' }),
    getElementById: (id) => calls.styles.find((el) => el.id === id) || null,
    head: { appendChild(el) { calls.styles.push(el); } },
    visibilityState: 'visible',
    addEventListener(type, fn) { (calls.doc[type] = calls.doc[type] || []).push(fn); },
  };
  // Смена видимости страницы Lampa: state и событие visibilitychange.
  calls.visibility = (state) => {
    document.visibilityState = state;
    (calls.doc.visibilitychange || []).forEach((fn) => fn({ type: 'visibilitychange' }));
  };
  // Внешний плеер YouTube приставки: запуски с аргументами.
  const Android = { openYoutube(...args) { calls.youtube.push(args); } };
  const randoms = (opts.random || []).slice();
  const ctx = {
    Lampa: { Api: { sources: { KP, tmdb, cub } }, Android, Reguest, Select, Listener, Storage, Favorite, Account, Noty, Activity, Recomends, Router, Arrays, Lang, Maker },
    Math: Object.assign(Object.create(Math), { random: () => (randoms.length ? randoms.shift() : 0) }),
    document,
    localStorage: { removeItem(name) { delete store[name]; } },
    appready: opts.appready,
    $: element,
    Date: FakeDate,
    console: { warn(...args) { calls.warn.push(args); }, error(...args) { calls.error.push(args); }, log() {} },
    setInterval, clearInterval,
    setTimeout(fn, ms) { const t = { fn, ms }; calls.timers.push(t); return t; },
    clearTimeout(t) { const i = calls.timers.indexOf(t); if (i !== -1) calls.timers.splice(i, 1); },
  };
  for (const d of opts.drop) {
    const keys = d.split('.');
    const last = keys.pop();
    delete keys.reduce((obj, key) => obj[key], ctx.Lampa)[last];
  }
  const settings = opts.settings === undefined ? { dcma: [DMCA_ENTRY], disable_features: { kinopoisk: false } } : opts.settings;
  if (settings !== null) ctx.lampa_settings = settings;
  if (opts.launched !== undefined) ctx.app_time_launch = opts.launched;
  ctx.window = ctx;
  calls.ctx = ctx;
  calls.originalShow = Select.show;
  calls.store = store;
  calls.ready = () => calls.listeners.app({ type: 'ready' });
  vm.runInNewContext(SRC, ctx);
  if (opts.open) KP.full({ id: 'KP_1', method: 'movie' }, (result) => calls.done.push(result), () => {});
  return calls;
}

// Список жанров KP.menu на приставке 2026-11-23 (design.md kp-main-new-release-rows, Standard approach).
const GENRES = [[1, 'триллер'], [2, 'драма'], [5, 'детектив'], [6, 'фантастика'], [11, 'боевик'], [13, 'комедия'], [17, 'ужасы'], [18, 'мультфильм'], [19, 'семейный']]
  .map(([id, title]) => ({ id, title, url: 'genre' }));

// Запись DMCA-списка CUB (tmdb.<cub_domain>/blocked).
const DMCA_ENTRY = { id: 234763, cat: 'tv', kpid: 5304403 };

// Карточка источника ядра открыта: движок зовёт full источника (design.md card-trailers-any-source,
// наблюдение 6). Результат — в c.done.
function openSource(c, source, params) {
  c.ctx.Lampa.Api.sources[source].full(params, (result) => c.done.push(result), () => {});
}

// Главная KP открыта: Lampa зовёт KP.main, порции — в c.home (c.raw — те же объекты с функциями),
// возвращённая подгрузка — c.next, вызовы onerror — c.empty. По умолчанию проход по KP-истории
// закончен: приложение готово, истории нет. c.main() открывает Главную ещё раз и возвращает массив её порций.
function home(over) {
  const c = load(Object.assign({ open: false, appready: true }, over));
  c.empty = 0;
  const open = (sink) => c.ctx.Lampa.Api.sources.KP.main({}, sink, () => { c.empty++; });
  c.main = () => {
    const got = [];
    open((parts) => got.push(plain(parts)));
    return got;
  };
  c.home = [];
  c.raw = [];
  c.next = open((parts) => { c.raw.push(parts); c.home.push(plain(parts)); });
  return c;
}

// Ряд Главной по заголовку (без добавок « · …»); parts — порция другой сборки (по умолчанию первая).
function row(c, title, parts = c.home[0]) {
  return parts.find((part) => part.title.split(' · ')[0] === title);
}

// Названия карточек ряда.
function names(part) {
  return part.results.map((card) => card.title);
}

// Двойник jQuery-элемента, который создаёт плагин: разметка и обработчики событий.
function element(html) {
  return { html, handlers: {}, on(ev, fn) { this.handlers[ev] = fn; return this; } };
}

// Карточка открыта: событие full/complite с e.body в памяти (design 5). opts: trailers — есть ли
// .view--trailer; torrent — есть ли .view--torrent без hide; play — есть ли .button--play; items —
// список, который обработчик .view--trailer движка синхронно отдаёт в Lampa.Select.show;
// intercept: false — обработчик Select.show не зовёт. Возвращает calls с after (кнопки, вставленные
// за «Смотреть», по порядку), removed (сколько раз удалён «Смотреть»), torrent (события, переданные
// «Торрентам») и played (что запустил onSelect движка).
function openCard(over) {
  const opts = Object.assign({ trailers: true, torrent: true, play: true, items: TRAILER_ITEMS, intercept: true }, over);
  const c = load();
  c.after = [];
  c.removed = 0;
  c.torrent = [];
  c.played = [];
  const engine = { title: 'YouTube - Зверь', items: opts.items, onSelect(item) { c.played.push(item); } };
  c.engine = engine;
  const body = {
    find(sel) {
      if (sel === '.view--trailer') {
        return {
          length: opts.trailers ? 1 : 0,
          trigger(ev) { if (ev === 'hover:enter' && opts.intercept) c.ctx.Lampa.Select.show(engine); },
        };
      }
      if (sel === '.view--torrent:not(.hide)') {
        return { length: opts.torrent ? 1 : 0, trigger(ev) { c.torrent.push(ev); } };
      }
      if (sel === '.button--play') {
        return {
          length: opts.play ? 1 : 0,
          after(els) { c.after.push(...els); return this; },
          remove() { c.removed++; return this; },
        };
      }
      return { length: 0 };
    },
  };
  c.listeners.full({ type: 'complite', body, data: { movie: BEAST } });
  c.button = (cls) => c.after.find((el) => el.html.includes(cls));
  c.press = () => c.button('button--kp-trailer').handlers['hover:enter']();
  return c;
}

// Поля карточек сняты с приставки, ответы поиска — с TMDB, 2026-11-07 (proposal, Why).
const MOVIE = { imdb_id: 'tt1675434', type: 'movie', title: '1+1', original_title: 'Intouchables', release_date: '2011-09-23' };
const FOUND_MOVIE = { movie_results: [{ id: 77338 }], tv_results: [] };
const NOT_FOUND = { movie_results: [], tv_results: [] };
const NO_RESULTS = { results: [] };
const VIDEOS = { results: [{ key: 'dvdJ--DV0Uo', site: 'YouTube', type: 'Trailer', iso_639_1: 'ru' }] };
const EN_VIDEOS = { results: [{ key: 'aB3xQ9zLk2w', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'The Beast | Official Trailer' }] };
const PICK = { video_id: 'J2VS_OlUJtA', title: 'Зверь (2026)#трейлер в русской озвучке#The Beast', confidence: 0.3, reason: 'ambiguous: 2' };
const NO_PICK = { video_id: null, title: null, confidence: 0, reason: 'no candidates' };
const PICK_VIDEO = { site: 'YouTube', key: 'J2VS_OlUJtA', name: PICK.title, iso_639_1: 'ru', type: 'Trailer', published_at: '2026' };
const REACTIONS = { result: [{ type: 'fire', counter: 3 }] };
const ONE_SEASON = { number_of_seasons: 1, last_episode_to_air: { season_number: 1, air_date: '2026-10-26' } };

// «Джентльмены» (KP 1435343, TMDB tv/236235), ответы TMDB 2026-11-16 (proposal, Why).
const GENTLEMEN = { imdb_id: 'tt13210838', type: 'tv', title: 'Джентльмены', original_title: 'The Gentlemen', first_air_date: '2024-03-07' };
const FIND_BOTH = { movie_results: [{ id: 1823885 }], tv_results: [{ id: 236235 }] };
const GENT_TV = { number_of_seasons: 3, last_episode_to_air: { season_number: 2, air_date: '2026-10-22' } };
const GENT_VIDEOS = { results: [
  { key: 'ru-s1-trailer', site: 'YouTube', type: 'Trailer', iso_639_1: 'ru', name: 'ДЖЕНТЛЬМЕНЫ Сезон 1 - Русский трейлер 2', published_at: '2024-02-26T15:00:00.000Z' },
  { key: 'en-s1-trailer', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'The Gentlemen | Official Trailer', published_at: '2024-02-22T16:00:00.000Z' },
  { key: 'en-s1-clip', site: 'YouTube', type: 'Clip', iso_639_1: 'en', name: 'The Gentlemen | Clip', published_at: '2024-03-07T08:00:00.000Z' },
] };
// Видео TMDB новее даты сезона N: первым ролик ставит сдвиг даты, а не дата сезона.
const NEWER_CLIP = { key: 'en-new-clip', site: 'YouTube', type: 'Clip', iso_639_1: 'en', name: 'Behind the scenes', published_at: '2026-11-01T10:00:00.000Z' };
// Два трейлера 2-го сезона, старший — первым в ответе.
const SEASON2 = { results: [
  { key: 's2-date-trailer', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'Season 2 Date Announcement Trailer', published_at: '2026-07-30T16:00:00.000Z' },
  { key: 's2-teaser', site: 'YouTube', type: 'Teaser', iso_639_1: 'en', name: 'Season 2 Teaser', published_at: '2026-07-09T16:00:00.000Z' },
  { key: 's2-trailer', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'Season 2 Official Trailer', published_at: '2026-08-24T16:00:00.000Z' },
  { key: 's2-featurette', site: 'YouTube', type: 'Featurette', iso_639_1: 'en', name: 'Featurette', published_at: '2024-08-14T16:00:00.000Z' },
] };
const GENT_PICK = { video_id: '3xow3-n2VQM', title: 'Джентльмены (2 сезон) - Русский трейлер (Дубляж, 2026) Гай Ричи', confidence: 0.9, reason: 'ru language' };
const GENT_FALLBACK = { video_id: null, title: null, confidence: 0, reason: 'ru language; season 2 fallback' };
const GENT_CARD = { movie: GENTLEMEN, find: FIND_BOTH, videos: GENT_VIDEOS, tv: GENT_TV };

const BEAST = { imdb_id: '', type: 'movie', title: 'Зверь', original_title: 'The Beast', release_date: '2026' };
const BEAST_2026 = { id: 1185344, title: 'Зверь', original_title: 'The Beast', release_date: '2026-09-17' };
const BEAST_2022 = { id: 760741, title: 'Зверь', original_title: 'Beast', release_date: '2022-08-11' };
const HIGHER = { id: 1588838, title: 'Всё выше, и выше', original_title: 'Всё выше, и выше', release_date: '2026-05-01' };
const FOREST = { imdb_id: '', type: 'movie', title: 'Лес', original_title: 'Лес', release_date: '2026' };
const WITCH_FOREST = { id: 791523, title: 'Ведьмин лес', original_title: 'Hexenwald', release_date: '2026-03-12' };
const FOREST_2026 = { id: 1545966, title: 'Лес', original_title: 'Лес', release_date: '2026-10-01' };
const LIFE = { imdb_id: '', type: 'tv', title: 'Жизнь заново', original_title: 'Жизнь заново', first_air_date: '' };
const LIFE_TV = { id: 318582, name: 'Жизнь заново', original_name: 'Жизнь заново', first_air_date: '2026-10-26' };

// «Бегущий по лезвию: Чёрный лотос», ответ tmdb.full tv/84553 на приставке 2026-11-21
// (design.md card-trailers-any-source, наблюдение 4): у сериала TMDB нет title, type — тип сериала.
const BLACK_LOTUS = { id: 84553, type: 'Scripted', name: 'Бегущий по лезвию: Чёрный лотос', original_name: 'Blade Runner: Black Lotus', first_air_date: '2021-11-14', imdb_id: 'tt9359796' };

const q = (title) => encodeURIComponent(title);
// URL запроса к сервису трейлеров в порядке параметров плагина; series — тип карточки, всегда последним.
const serviceUrl = (title, original, year, series, season) => 'http://127.0.0.1:9118/trailer?title=' + q(title)
  + (original ? '&original_title=' + q(original) : '') + (year ? '&year=' + year : '')
  + (season ? '&season=' + season : '') + '&series=' + (series ? 1 : 0);
const SERVICE_URL = serviceUrl('Зверь', 'The Beast', '2026', false);
const LOTUS_URL = serviceUrl('Бегущий по лезвию: Чёрный лотос', 'Blade Runner: Black Lotus', '2021', true);
const NEAR_URL = serviceUrl('Буду рядом', 'Буду рядом', '2026', true);
const GENT_URL = serviceUrl('Джентльмены', 'The Gentlemen', '2024', true, 2);
// «Зверь» без imdb_id, найден поиском по названию: дальше решают видео TMDB и сервис.
const BEAST_CARD = { movie: BEAST, search: { results: [BEAST_2026] } };
// Пункты списка «Трейлеры», как их собрал движок для «Зверя» (proposal, Why): ролик сервиса,
// разделитель «Ещё», en-ролик TMDB.
const RU_ITEM = { title: PICK.title, id: PICK.video_id };
const MORE_ITEM = { title: 'Ещё', separator: true };
const EN_ITEM = { title: EN_VIDEOS.results[0].name, id: EN_VIDEOS.results[0].key };
const TRAILER_ITEMS = [RU_ITEM, MORE_ITEM, EN_ITEM];

// Главная KP (proposal, Why): части первой порции kp_source — с url, который кладёт getList.
const TODAY = '2026-11-18T12:00:00';
const MOVIES_URL = 'api/v2.2/films/collections?type=TOP_POPULAR_MOVIES';
const SERIES_URL = 'api/v2.2/films/collections?type=POPULAR_SERIES';
const MOVIES_ROW = 'Сейчас смотрят фильмы';
const SERIES_ROW = 'Сейчас смотрят сериалы';
const film = (title, year) => ({ id: 'KP_' + title, type: 'movie', title, original_title: title, imdb_id: '', release_date: year });
const show = (title, year, imdb) => ({ id: 'KP_' + title, type: 'tv', title, name: title, original_title: title, imdb_id: imdb || '', first_air_date: year });
// «Буду рядом» (KP 14897335): TMDB-тайтла нет (design.md kp-trailer-without-title, наблюдение 1).
const NEAR = show('Буду рядом', '2026');
const part = (title, url, results) => ({ title, url, results, page: 1, total_pages: 35, total_results: 0, more: true });
const AVATAR = film('Аватар: Пламя и пепел', '2025');
const ZOOTOPIA = film('Зверополис 2', '2025');
const INTERSTELLAR = film('Интерстеллар', '2014');
const PLURIBUS = show('Одна из многих', '2025');
// Старт до прошлого года: решает последний эпизод по TMDB (find по imdb_id → tv/<id>).
const THRONES = show('Игра престолов', '2011', 'tt0944947');
const STRANGER = show('Очень странные дела', '2016', 'tt4574334');
const NEVSKY = show('Невский', '2015');
const TV_ID = { tt0944947: 1399, tt4574334: 66732, tt9: 9, tt8: 8, tt7: 70 };
const imdbOf = (url) => /find\/(tt\d+)/.exec(url)[1];
const findTv = (url) => ({ movie_results: [], tv_results: [{ id: TV_ID[imdbOf(url)] }] });
const aired = (date, n = 2) => ({ last_episode_to_air: { season_number: n, air_date: date } });
const HOME = [
  part(MOVIES_ROW, MOVIES_URL, [AVATAR, ZOOTOPIA]),
  part(SERIES_ROW, SERIES_URL, [PLURIBUS]),
  part('Топ фильмы', 'api/v2.2/films/collections?type=TOP_250_MOVIES', [INTERSTELLAR]),
];
// Главная, в коллекции фильмов на 1-й странице movies, на 2-й — page2; у сериалов — series.
function homeWith(over) {
  const o = Object.assign({ movies: [AVATAR], page2: [], series: [PLURIBUS], pages: null }, over);
  const parts = [part(MOVIES_ROW, MOVIES_URL, o.movies), part(SERIES_ROW, SERIES_URL, o.series)];
  const pages = o.pages || ((url, page) => ({ results: url === MOVIES_URL && page === 2 ? o.page2 : [] }));
  return home(Object.assign({}, over, { parts, pages }));
}

// Память рядов «Сейчас смотрят» (design.md now-watching-new-first, решение 1): ключ
// kp_now_watching_seen, { <url ряда>: { <id>: { f, s, l } } }. f — мс появления (0 — не новая),
// s — сезон или null, l — день последней сборки с карточкой.
const SEEN = 'kp_now_watching_seen';
const DAY_MS = 864e5;
const at = (iso) => new Date(iso).getTime();
const dayOf = (iso) => Math.floor(at(iso) / DAY_MS);
// t — TMDB-тайтл новой карточки 'movie/<id>' (design.md now-watching-open-any-source, решение 1).
const memo = (cards, f, s, l, t) => Object.fromEntries(cards.map((card) => [card.id, Object.assign({ f, s: s === undefined ? null : s, l: l === undefined ? dayOf(TODAY) : l }, t ? { t } : {})]));
const seenWith = (movies, series) => ({ [MOVIES_URL]: movies, [SERIES_URL]: series });
const seenOf = (c) => plain(c.store[SEEN]);
const FRESH = show('Свежий', '2026', 'tt9');
const NEWER = show('Новенький', '2025', 'tt8');
// Сериалы NEWER (tv 8) и FRESH (tv 9): сезоны по TMDB, число или 'error'/'never'.
const seasons = (newer, fresh) => (id) => {
  const n = id === 9 ? fresh : newer;
  return typeof n === 'number' ? aired('2026-11-10', n) : n;
};
const seasonWarns = (c, card) => c.warn.filter((w) => w.join(' ').includes('season unknown') && w.includes(card.title));
// Следующая сборка Главной с памятью, которую записала сборка c.
const nextHome = (c, over) => homeWith(Object.assign({ seen: seenOf(c) }, over));
// Главная только с рядом сериалов NEWER, FRESH и их сезонами по TMDB.
const seriesOnly = (newer, fresh) => ({ movies: [], series: [NEWER, FRESH], find: findTv, tv: seasons(newer, fresh) });

// Вставленный ролик стоит первым по обоим ключам сортировки движка: язык tmdb_lang и дата строго
// позже всех прочих (design.md, решение 4).
function assertFirstByEngine(list) {
  assert.strictEqual(list[0].iso_639_1, 'ru');
  const first = new Date(list[0].published_at).getTime();
  for (const v of list.slice(1)) {
    assert.ok(first > new Date(v.published_at).getTime(), JSON.stringify(list));
  }
}

// Есть предупреждение, в тексте которого все needles.
function warnedWith(c, ...needles) {
  return c.warn.some((w) => needles.every((n) => w.join(' ').includes(n)));
}

// Ровно одно предупреждение, и в нём все needles.
function assertWarned(c, ...needles) {
  assert.strictEqual(c.warn.length, 1);
  assert.ok(needles.every((n) => c.warn[0].includes(n)), JSON.stringify(c.warn));
}

// Исход «тайтла нет»: предупреждение со всеми needles, без видео и реакций, карточка открыта.
function assertNoTmdbTitle(c, ...needles) {
  assert.ok(warnedWith(c, ...needles), JSON.stringify(c.warn));
  assert.strictEqual(c.videos.length + c.reactions.length, 0);
  assert.strictEqual(c.done.length, 1);
  assert.strictEqual(c.done[0].videos, undefined);
}

test('videos and reactions added for found movie', () => {
  const c = load();
  assert.deepStrictEqual(c.done[0].videos, VIDEOS);
  assert.deepStrictEqual(c.videos, [{ method: 'movie', id: 77338 }]);
  assert.deepStrictEqual(c.done[0].reactions, REACTIONS);
});

test('oncomplite called once', () => {
  const c = load();
  assert.strictEqual(c.done.length, 1);
});

test('tv match requests videos and reactions as tv', () => {
  const c = load({ find: { movie_results: [], tv_results: [{ id: 5 }] } });
  assert.deepStrictEqual(c.videos, [{ method: 'tv', id: 5 }]);
  assert.deepStrictEqual(c.reactions, [{ method: 'tv', id: 5 }]);
  assert.strictEqual(c.done.length, 1);
});

test('no imdb_id searches by title and year', () => {
  const c = load({ movie: BEAST, search: { results: [BEAST_2026, HIGHER] } });
  assert.deepStrictEqual(c.get, [{ url: 'search/movie?query=' + q('Зверь') + '&primary_release_year=2026', cache: { life: WEEK_MIN } }]);
  assert.deepStrictEqual(c.videos, [{ method: 'movie', id: 1185344 }]);
  assert.deepStrictEqual(c.reactions, [{ method: 'movie', id: 1185344 }]);
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(c.done[0].videos, VIDEOS);
});

test('empty find falls back to title search', () => {
  const c = load({ find: NOT_FOUND, search: { results: [{ id: 77338, title: '1+1', original_title: 'Intouchables', release_date: '2011-11-02' }] } });
  assert.deepStrictEqual(c.get.map((g) => g.url), [
    'find/tt1675434?external_source=imdb_id',
    'search/movie?query=' + q('1+1') + '&primary_release_year=2011',
  ]);
  assert.deepStrictEqual(c.videos, [{ method: 'movie', id: 77338 }]);
  assert.strictEqual(c.done.length, 1);
});

test('title match skips first result with other title', () => {
  const c = load({ movie: FOREST, search: { results: [WITCH_FOREST, FOREST_2026] } });
  assert.deepStrictEqual(c.videos, [{ method: 'movie', id: 1545966 }]);
  assert.deepStrictEqual(c.reactions, [{ method: 'movie', id: 1545966 }]);
});

test('original title matches when russian differs', () => {
  const movie = { imdb_id: '', type: 'movie', title: 'Цикл зверя', original_title: 'The Cycle', release_date: '2026-10-23' };
  const c = load({ movie, search: { results: [{ id: 1290418, title: 'Цикл', original_title: 'THE CYCLE', release_date: '2026-10-23' }] } });
  assert.deepStrictEqual(c.videos, [{ method: 'movie', id: 1290418 }]);
});

test('title match ignores case, yo and punctuation', () => {
  const knight = { imdb_id: '', type: 'movie', title: 'Темный рыцарь', original_title: 'Batman', release_date: '2008-07-14' };
  const c1 = load({ movie: knight, search: { results: [{ id: 155, title: 'Тёмный рыцарь', original_title: 'The Dark Knight', release_date: '2008-07-14' }] } });
  assert.deepStrictEqual(c1.videos, [{ method: 'movie', id: 155 }]);
  const odd = Object.assign({}, FOREST, { title: 'Жизнь, заново!', original_title: 'X' });
  const c2 = load({ movie: odd, search: { results: [{ id: 7, title: 'жизнь  заново', original_title: 'Y', release_date: '2026-02-01' }] } });
  assert.deepStrictEqual(c2.videos, [{ method: 'movie', id: 7 }]);
});

test('tv card searches tv by first air date year', () => {
  const c = load({ movie: Object.assign({}, LIFE, { first_air_date: '2026-10-26' }), search: { results: [LIFE_TV] } });
  assert.deepStrictEqual(c.get.map((g) => g.url), ['search/tv?query=' + q('Жизнь заново') + '&first_air_date_year=2026']);
  assert.deepStrictEqual(c.videos, [{ method: 'tv', id: 318582 }]);
  assert.deepStrictEqual(c.reactions, [{ method: 'tv', id: 318582 }]);
});

test('no year single match searches without year', () => {
  const c = load({ movie: LIFE, search: { results: [LIFE_TV] } });
  assert.deepStrictEqual(c.get.map((g) => g.url), ['search/tv?query=' + q('Жизнь заново')]);
  assert.deepStrictEqual(c.videos, [{ method: 'tv', id: 318582 }]);
});

test('no year ambiguous title warns, no videos', () => {
  const c = load({ movie: Object.assign({}, BEAST, { release_date: '' }), search: { results: [BEAST_2026, BEAST_2022] } });
  assert.deepStrictEqual(c.get.map((g) => g.url), ['search/movie?query=' + q('Зверь')]);
  assertNoTmdbTitle(c, 'Зверь');
});

const FOREST_URL = 'search/movie?query=' + q('Лес');

test('no title match warns with title and year', () => {
  const c = load({ movie: FOREST, search: { results: [WITCH_FOREST] } });
  assert.deepStrictEqual(c.get.map((g) => g.url), [FOREST_URL + '&primary_release_year=2026', FOREST_URL]);
  assertNoTmdbTitle(c, 'Лес', '2026');
});

test('search error warns with title and year, card opens', () => {
  const c = load({ movie: FOREST, search: 'error' });
  assert.deepStrictEqual(c.get.map((g) => g.url), [FOREST_URL + '&primary_release_year=2026']);
  assertNoTmdbTitle(c, 'Лес', '2026');
});

// Сериалы KP, у которых год TMDB другой (замер 2026-11-27, design.md season-complete-badge, решение 3).
// Поиск с годом пуст, без года отвечает retry.
const byYear = (retry) => (url) => (url.includes('_year=') ? NO_RESULTS : { results: retry });
const tvHit = (id, name, date) => ({ id, name, original_name: name, first_air_date: date });

test('title search retries without year within one', () => {
  const c = load({ movie: show('Чикатило', '2020'), search: byYear([tvHit(109356, 'Чикатило', '2021-02-25')]) });
  const url = 'search/tv?query=' + q('Чикатило');
  assert.deepStrictEqual(c.get, [
    { url: url + '&first_air_date_year=2020', cache: { life: WEEK_MIN } },
    { url, cache: { life: WEEK_MIN } },
  ]);
  assert.deepStrictEqual(c.videos[0], { method: 'tv', id: 109356 });
  assert.deepStrictEqual(c.reactions, [{ method: 'tv', id: 109356 }]);
});

test('title search retry rejects year off by two', () => {
  const bar = 'Бар «Один звонок»';
  const c = load({ movie: show(bar, '2023'), search: byYear([tvHit(250727, bar, '2025-01-16')]) });
  assertNoTmdbTitle(c, bar, '2023');
});

test('title search retry rejects undated result', () => {
  const name = 'Всё в твоих руках';
  const c = load({ movie: show(name, '2026'), search: byYear([tvHit(318352, name, '')]) });
  assertNoTmdbTitle(c, name, '2026');
});

test('title match ignores quotes', () => {
  const c = load({ movie: show('ФГУП ЛУЧ', '2026'), search: { results: [tvHit(249723, 'ФГУП «ЛУЧ»', '2026-03-01')] } });
  assert.deepStrictEqual(c.reactions, [{ method: 'tv', id: 249723 }]);
});

test('empty videos, service gave nothing: no trailers, warning', () => {
  const c = load({ videos: { results: [] }, service: NO_PICK });
  assert.ok(c.warn.some((w) => w.includes('movie') && w.includes(77338)), JSON.stringify(c.warn));
  assert.ok(c.warn.some((w) => w.includes('1+1') && w.includes('2011') && w.includes('no candidates')), JSON.stringify(c.warn));
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(plain(c.done[0].videos.results), []);
  assert.deepStrictEqual(c.done[0].reactions, REACTIONS);
});

test('ru video in TMDB: no service request', () => {
  const c = load();
  assert.deepStrictEqual(c.service, []);
  assert.deepStrictEqual(c.done[0].videos, VIDEOS);
  const tv = load({ movie: GENTLEMEN, find: { movie_results: [], tv_results: [{ id: 236235 }] } });
  assert.deepStrictEqual(tv.tv.map((t) => t.url), ['tv/236235']);
  assert.deepStrictEqual(tv.service, []);
  assert.deepStrictEqual(tv.done[0].videos, VIDEOS);
  assert.strictEqual(tv.warn.length, 0);
  assert.strictEqual(tv.done.length, 1);
});

test('find with movie and tv picks card type', () => {
  const tv = load({ movie: GENTLEMEN, find: FIND_BOTH });
  assert.deepStrictEqual(tv.videos, [{ method: 'tv', id: 236235 }]);
  assert.deepStrictEqual(tv.reactions, [{ method: 'tv', id: 236235 }]);
  const movie = load({ movie: Object.assign({}, GENTLEMEN, { type: 'movie' }), find: FIND_BOTH });
  assert.deepStrictEqual(movie.videos, [{ method: 'movie', id: 1823885 }]);
  assert.deepStrictEqual(movie.reactions, [{ method: 'movie', id: 1823885 }]);
  assert.deepStrictEqual(movie.tv, []);
});

test('last season 2: service asked with season despite ru video, its video first', () => {
  for (const videos of [GENT_VIDEOS, { results: GENT_VIDEOS.results.concat([NEWER_CLIP]) }]) {
    const c = load({ ...GENT_CARD, videos, service: GENT_PICK });
    assert.deepStrictEqual(c.service, [{ url: GENT_URL, timeout: 10000 }]);
    const list = plain(c.done[0].videos.results);
    assert.deepStrictEqual(list.slice(1), videos.results);
    assert.strictEqual(list[0].key, '3xow3-n2VQM');
    assert.strictEqual(list[0].name, GENT_PICK.title);
    assertFirstByEngine(list);
    const expected = videos === GENT_VIDEOS ? '2026-10-22' : '2026-11-01T10:00:01.000Z';
    assert.strictEqual(list[0].published_at, expected);
    assert.deepStrictEqual(c.videos, [{ method: 'tv', id: 236235 }]);
    assert.strictEqual(c.warn.length, 0);
    assert.strictEqual(c.done.length, 1);
  }
});

test('last season from last episode, not number of seasons', () => {
  const c = load({ ...GENT_CARD, service: GENT_PICK });
  assert.deepStrictEqual(c.tv, [{ url: 'tv/236235', cache: { life: DAY_MIN } }]);
  assert.ok(c.service[0].url.endsWith('&season=2&series=1'), c.service[0].url);
});

test('service gave nothing: newest TMDB season trailer first, warning', () => {
  const outcomes = [
    [GENT_FALLBACK, 'season 2 fallback'],
    [{ status: 502, responseJSON: { error: 'search failed' } }, 'HTTP 502'],
    [{ status: 0, statusText: 'timeout' }, 'timeout'],
  ];
  for (const [service, needle] of outcomes) {
    const videos = { results: GENT_VIDEOS.results.concat([NEWER_CLIP]) };
    const c = load({ ...GENT_CARD, videos, service, season: SEASON2 });
    assert.deepStrictEqual(c.videos, [{ method: 'tv', id: 236235 }, { method: 'tv/236235/season', id: 2 }], needle);
    const list = plain(c.done[0].videos.results);
    assert.strictEqual(list[0].key, 's2-trailer', needle);
    assert.strictEqual(list[0].name, 'Season 2 Official Trailer', needle);
    assert.deepStrictEqual(list.slice(1), videos.results, needle);
    assertFirstByEngine(list);
    assert.strictEqual(list[0].published_at, '2026-11-01T10:00:01.000Z', needle);
    assert.strictEqual(c.warn.length, 1, JSON.stringify(c.warn));
    assert.ok(warnedWith(c, 'Джентльмены', 'season 2', needle), JSON.stringify(c.warn));
    c.fire();
    assert.strictEqual(c.done.length, 1, needle);
  }
});

test('no season trailer, error or timeout: TMDB videos, warning', () => {
  const outcomes = [
    [{ results: [SEASON2.results[1], SEASON2.results[3]] }, 'teaser only'],
    [NO_RESULTS, 'empty'],
    [undefined, 'undefined'],
    ['garbage', 'not results'],
    [{ results: 'x' }, 'results not a list'],
  ];
  for (const [season, label] of outcomes) {
    const c = load({ ...GENT_CARD, service: GENT_FALLBACK, season });
    assert.deepStrictEqual(c.done[0].videos, GENT_VIDEOS, label);
    assert.strictEqual(c.done.length, 1, label);
    assert.ok(warnedWith(c, 'Джентльмены', 'season 2', 'no season trailer'), label + JSON.stringify(c.warn));
  }
  for (const season of ['never', 'late']) {
    const c = load({ ...GENT_CARD, service: GENT_FALLBACK, season });
    assert.strictEqual(c.done.length, 0, season);
    assert.deepStrictEqual(c.timers.map((t) => t.ms), [10000], season);
    c.fire();
    assert.strictEqual(c.done.length, 1, season);
    assert.deepStrictEqual(c.done[0].videos, GENT_VIDEOS, season);
    assert.ok(warnedWith(c, 'Джентльмены', 'season 2', 'timeout'), season + JSON.stringify(c.warn));
    c.late.forEach((ok) => ok(SEASON2));
    assert.strictEqual(c.done.length, 1, season);
    assert.deepStrictEqual(c.done[0].videos, GENT_VIDEOS, season);
  }
});

test('tv details error: film behaviour, warning with id', () => {
  for (const tv of ['error', {}, { last_episode_to_air: null }]) {
    const c = load({ ...GENT_CARD, tv });
    assert.deepStrictEqual(c.service, [], JSON.stringify(tv));
    assert.deepStrictEqual(c.done[0].videos, GENT_VIDEOS);
    assert.strictEqual(c.done.length, 1);
    assertWarned(c, 236235);
  }
  const en = load({ ...GENT_CARD, tv: 'error', videos: EN_VIDEOS, service: GENT_PICK });
  assert.ok(!en.service[0].url.includes('season'), en.service[0].url);
  assert.strictEqual(en.done[0].videos.results[0].key, '3xow3-n2VQM');
});

test('en-only videos: service video first', () => {
  const c = load({ ...BEAST_CARD, videos: EN_VIDEOS, service: PICK });
  assert.deepStrictEqual(c.service, [{ url: SERVICE_URL, timeout: 10000 }]);
  assert.deepStrictEqual(plain(c.done[0].videos.results), [PICK_VIDEO].concat(EN_VIDEOS.results));
  assert.strictEqual(c.warn.length, 0);
  assert.strictEqual(c.done.length, 1);
});

test('empty or missing videos: service video only', () => {
  for (const videos of [{ results: [] }, undefined]) {
    const c = load({ ...BEAST_CARD, videos, service: PICK });
    assert.deepStrictEqual(plain(c.done[0].videos.results), [PICK_VIDEO]);
    assert.strictEqual(c.done.length, 1);
  }
});

test('service request without optional params', () => {
  const movie = { imdb_id: '', type: 'tv', title: 'Жизнь заново', original_title: '', first_air_date: '' };
  const c = load({ movie, search: { results: [LIFE_TV] }, videos: { results: [] }, service: PICK });
  assert.deepStrictEqual(c.service.map((s) => s.url), [serviceUrl('Жизнь заново', '', '', true)]);
  assert.strictEqual(c.done[0].videos.results[0].published_at, '');
});

test('tv card asks service with first air date year', () => {
  const c = load({ movie: Object.assign({}, LIFE, { first_air_date: '2026-10-26' }), search: { results: [LIFE_TV] }, videos: EN_VIDEOS, service: PICK });
  assert.ok(c.service[0].url.endsWith('&year=2026&series=1'), c.service[0].url);
  assert.strictEqual(c.done[0].videos.results[0].published_at, '2026-10-26');
});

// «Огонь» (KP 8941010): без типа сервис отдавал сериалу трейлер фильма 2020 года (issue #102).
test('service asked with card type', () => {
  const series = load({ movie: show('Огонь', '2025'), search: { results: [{ id: 1, name: 'Огонь', original_name: 'Огонь', first_air_date: '2025-03-01' }] }, videos: EN_VIDEOS, service: PICK });
  assert.deepStrictEqual(series.service.map((s) => s.url), [serviceUrl('Огонь', 'Огонь', '2025', true)]);
  const movie = load({ movie: film('Огонь', '2020'), search: { results: [{ id: 2, title: 'Огонь', original_title: 'Огонь', release_date: '2020-12-24' }] }, videos: EN_VIDEOS, service: PICK });
  assert.deepStrictEqual(movie.service.map((s) => s.url), [serviceUrl('Огонь', 'Огонь', '2020', false)]);
});

// Отказы сервиса и подстрока причины в предупреждении.
const SERVICE_FAILURES = [
  [NO_PICK, 'no candidates'],
  [{ status: 502, responseJSON: { error: 'search failed', detail: 'Sign in to confirm you are not a bot' } }, 'HTTP 502 search failed: Sign in to confirm you are not a bot'],
  [{ status: 0, statusText: 'error' }, 'HTTP 0'],
  [{ status: 0, statusText: 'timeout' }, 'timeout'],
  [{ status: 500, responseText: 'Traceback' }, '500'],
];

test('service null, error or timeout: TMDB videos, warning', () => {
  for (const [service, needle] of SERVICE_FAILURES) {
    const c = load({ ...BEAST_CARD, videos: EN_VIDEOS, service });
    assert.deepStrictEqual(c.done[0].videos, EN_VIDEOS, needle);
    assert.strictEqual(c.done.length, 1, needle);
    assert.strictEqual(c.warn.length, 1, needle);
    const text = c.warn[0].join(' ');
    assert.ok(['Зверь', '2026', needle].every((n) => text.includes(n)), text);
  }
});

test('missing tmdb.videos warns, reactions only', () => {
  const c = load({ videos: null });
  assert.strictEqual(c.warn.length, 1);
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(c.done[0].reactions, REACTIONS);
  assert.strictEqual(c.done[0].videos, undefined);
});

test('find requested with cache life', () => {
  const c = load();
  assert.deepStrictEqual(c.get, [{ url: 'find/tt1675434?external_source=imdb_id', cache: { life: WEEK_MIN } }]);
});

test('find error warns with imdb_id, card opens', () => {
  const c = load({ find: 'error', service: PICK });
  assert.strictEqual(c.warn.length, 1);
  assert.ok(c.warn[0].includes('tt1675434'), JSON.stringify(c.warn));
  assert.strictEqual(c.get.length, 1);
  assert.strictEqual(c.done.length, 1);
  assert.strictEqual(c.done[0].videos.results[0].key, PICK.video_id);
});

// --- Трейлер без TMDB-тайтла (spec kp-card-trailers, «Трейлер без TMDB-тайтла») ---

test('no title: service video only, no tmdb videos or reactions', () => {
  const c = load({ movie: NEAR, service: PICK });
  assert.deepStrictEqual(c.service, [{ url: NEAR_URL, timeout: 10000 }]);
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(plain(c.done[0].videos.results), [PICK_VIDEO]);
  assert.ok(!('reactions' in c.done[0]));
  assert.strictEqual(c.videos.length + c.reactions.length, 0);
});

test('no title, service gave nothing: answer as is, warning', () => {
  for (const [service, needle] of SERVICE_FAILURES) {
    assertNoTmdbTitle(load({ movie: NEAR, service }), 'Буду рядом', '2026', needle);
  }
});

// --- Трейлеры карточек tmdb и cub (spec kp-card-trailers, «Трейлеры карточки TMDB») ---

test('tmdb and cub card: service video first, no title search', () => {
  for (const source of ['tmdb', 'cub']) {
    const kpsearch = [{ type: 'tv', results: [{ id: 'KP_1', title: BLACK_LOTUS.name, first_air_date: '2021' }] }];
    const c = load({ open: false, movie: BLACK_LOTUS, videos: EN_VIDEOS, service: PICK, kpsearch });
    openSource(c, source, { id: 84553, method: 'tv' });
    assert.deepStrictEqual(c.service, [{ url: LOTUS_URL, timeout: 10000 }], source);
    assert.strictEqual(c.done.length, 1, source);
    const list = plain(c.done[0].videos.results);
    assert.deepStrictEqual(list.slice(1), EN_VIDEOS.results, source);
    assert.strictEqual(list[0].key, PICK.video_id, source);
    assert.strictEqual(list[0].iso_639_1, 'ru', source);
    assert.deepStrictEqual(plain(c.done[0].reactions), REACTIONS, source);
    assert.deepStrictEqual(c.get, [], source);
    assert.deepStrictEqual(c.videos, [], source);
    assert.deepStrictEqual(c.reactions, [], source);
    assert.deepStrictEqual(c.tv, [{ url: 'tv/84553', cache: { life: DAY_MIN } }], source);
    assert.strictEqual(c.warn.length + c.error.length, 0, source);
  }
});

test('tmdb series season 2: service asked with season', () => {
  const c = load({ open: false, movie: BLACK_LOTUS, videos: EN_VIDEOS, tv: GENT_TV, service: GENT_PICK });
  openSource(c, 'tmdb', { id: 84553, method: 'tv' });
  assert.strictEqual(c.service.length, 1);
  assert.strictEqual(c.service[0].url, serviceUrl('Бегущий по лезвию: Чёрный лотос', 'Blade Runner: Black Lotus', '2021', true, 2));
  const list = plain(c.done[0].videos.results);
  assert.strictEqual(list[0].key, GENT_PICK.video_id);
  assert.deepStrictEqual(list.slice(1), EN_VIDEOS.results);
  assert.strictEqual(list[0].iso_639_1, 'ru');
  assert.strictEqual(c.done.length, 1);
});

test('no cub.full: one error, tmdb card as is, KP card unchanged', () => {
  const c = load({ ...BEAST_CARD, videos: EN_VIDEOS, service: PICK, drop: ['Api.sources.cub.full'] });
  assert.strictEqual(c.error.length, 1);
  assert.ok(c.error[0].join(' ').includes('cub.full'), JSON.stringify(c.error));
  assert.deepStrictEqual(plain(c.done[0].videos.results), [PICK_VIDEO].concat(EN_VIDEOS.results));
  c.service.length = 0;
  openSource(c, 'tmdb', { id: 84553, method: 'tv' });
  assert.strictEqual(c.done.length, 2);
  assert.deepStrictEqual(c.done[1].videos, EN_VIDEOS);
  assert.deepStrictEqual(c.service, []);
  assert.strictEqual(c.error.length, 1);
});

// --- Кнопки карточки вместо «Смотреть» (spec card-buttons) ---

// Разметка кнопки плагина: класс, подпись и спрайт.
function assertButton(el, cls, text, sprite) {
  for (const part of [cls, text, '#sprite-' + sprite]) assert.ok(el.html.includes(part), el.html);
}

test('torrent button opens torrents', () => {
  const c = openCard();
  const torrent = c.button('button--kp-torrent');
  assertButton(torrent, 'button--kp-torrent', 'Торренты', 'torrent');
  assert.deepStrictEqual(c.torrent, []);
  torrent.handlers['hover:enter']();
  assert.deepStrictEqual(c.torrent, ['hover:enter']);
  assert.strictEqual(c.warn.length, 0);
});

test('no torrent button without enabled source', () => {
  const c = openCard({ torrent: false });
  assert.strictEqual(c.button('button--kp-torrent'), undefined);
  assert.strictEqual(c.warn.length, 0);
});

test('play removed', () => {
  for (const over of [{}, { torrent: false, trailers: false }]) {
    const c = openCard(over);
    assert.strictEqual(c.removed, 1, JSON.stringify(over));
  }
});

test('watch item first in options, emits watch', () => {
  const c = load();
  const emitted = [];
  // Пункт другого плагина уже в меню: «Смотреть» всё равно первый.
  const options = [{ title: 'Другой плагин' }];
  c.listeners.full({ type: 'options', options, link: { emit(name, args) { emitted.push([name, args]); } } });
  assert.deepStrictEqual(options.map((o) => o.title), ['Смотреть', 'Другой плагин']);
  assert.deepStrictEqual(emitted, []);
  options[0].onSelect();
  assert.deepStrictEqual(plain(emitted), [['watch', {}]]);
});

// ---- Пункт «Неверный трейлер» (spec kp-card-trailers, «Пункт „Неверный трейлер“») ----

const REPORT_URL = 'http://127.0.0.1:9118/report';
const KP_BEAST = Object.assign({}, BEAST, { id: 5512124, source: 'KP' });
const KP_GENT = Object.assign({}, GENTLEMEN, { id: 1435343, source: 'KP' });
const ISSUE = { number: 42, url: 'https://github.com/ekolvah/trailer-search/issues/42' };

// Меню «…» открытой карточки card ({source, id}); возвращает пункты меню по названию.
function menu(c, card) {
  const options = [];
  c.listeners.full({ type: 'options', options, link: { card, emit() {} } });
  return options;
}
const reportItem = (options) => options.find((o) => o.title === 'Неверный трейлер');

test('trailer report: sends query and card, shows issue number', () => {
  const answers = [[201, ISSUE, 'issue #42'], [200, ISSUE, 'issue #42'], [201, Object.assign({ labels_dropped: true }, ISSUE), 'без метки']];
  for (const [status, report, needle] of answers) {
    const c = load({ ...BEAST_CARD, movie: KP_BEAST, videos: EN_VIDEOS, service: PICK, report });
    const options = menu(c, { source: 'KP', id: 5512124 });
    assert.deepStrictEqual(options.map((o) => o.title), ['Смотреть', 'Неверный трейлер'], status);
    reportItem(options).onSelect();
    const [sent] = c.report;
    assert.strictEqual(sent.timeout, 25000);
    const { tmdb_videos: videos, ...fields } = sent.data;
    assert.deepStrictEqual(fields, { title: 'Зверь', original_title: 'The Beast', year: '2026', series: 0, video_id: 'J2VS_OlUJtA', shown: 'service', source: 'KP', id: 5512124 });
    assert.deepStrictEqual(JSON.parse(videos), EN_VIDEOS.results);
    assert.strictEqual(c.noty.length, 1);
    assert.ok(c.noty[0].includes('#42') && c.noty[0].includes(needle), c.noty[0]);
    assert.strictEqual(c.warn.length, 0, JSON.stringify(c.warn));
  }
});

test('trailer report: tmdb trailer sends shown=tmdb and tmdb_videos', () => {
  // Первым в ответе TMDB — старый ru-ролик, а Lampa покажет первым самый новый на языке tmdb_lang.
  const videos = { results: [
    { key: 'ru-old', site: 'YouTube', type: 'Trailer', iso_639_1: 'ru', name: 'Зверь — тизер', published_at: '2026-03-01T10:00:00.000Z' },
    { key: 'en-new', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'The Beast | Trailer', published_at: '2026-10-01T10:00:00.000Z' },
    { key: 'ru-new', site: 'YouTube', type: 'Trailer', iso_639_1: 'ru', name: 'Зверь — трейлер', published_at: '2026-09-01T10:00:00.000Z' },
  ] };
  const c = load({ ...BEAST_CARD, movie: KP_BEAST, videos, report: ISSUE });
  assert.deepStrictEqual(c.service, []);
  reportItem(menu(c, { source: 'KP', id: 5512124 })).onSelect();
  const { data } = c.report[0];
  assert.strictEqual(data.video_id, 'ru-new');
  assert.strictEqual(data.shown, 'tmdb');
  assert.strictEqual(data.title, 'Зверь');
  assert.deepStrictEqual(JSON.parse(data.tmdb_videos), videos.results);
});

test('trailer report: tmdb season fallback sends shown=tmdb-season', () => {
  const c = load({ ...GENT_CARD, movie: KP_GENT, service: GENT_FALLBACK, season: SEASON2, report: ISSUE });
  reportItem(menu(c, { source: 'KP', id: 1435343 })).onSelect();
  const { tmdb_videos: videos, ...fields } = c.report[0].data;
  assert.deepStrictEqual(fields, { title: 'Джентльмены', original_title: 'The Gentlemen', year: '2024', season: 2, series: 1, video_id: 's2-trailer', shown: 'tmdb-season', source: 'KP', id: 1435343 });
  assert.deepStrictEqual(JSON.parse(videos), GENT_VIDEOS.results);
});

test('trailer report: no menu item without trailers', () => {
  const empty = load({ ...BEAST_CARD, movie: KP_BEAST, videos: NO_RESULTS, service: NO_PICK });
  assert.deepStrictEqual(menu(empty, { source: 'KP', id: 5512124 }).map((o) => o.title), ['Смотреть']);
  // Меню другой карточки: последняя жалоба относится не к ней.
  const other = load({ ...BEAST_CARD, movie: KP_BEAST, videos: EN_VIDEOS, service: PICK });
  assert.strictEqual(reportItem(menu(other, { source: 'tmdb', id: 5512124 })), undefined);
  assert.deepStrictEqual(other.report, []);
});

test('trailer report: failure shows reason and warns', () => {
  const failures = [
    [{ status: 502, statusText: 'error', responseJSON: { error: 'tracker failed', detail: 'HTTP 500 from GitHub' } }, 'HTTP 502'],
    [{ status: 0, statusText: 'timeout' }, 'timeout'],
  ];
  for (const [report, needle] of failures) {
    const c = load({ ...BEAST_CARD, movie: KP_BEAST, videos: EN_VIDEOS, service: PICK, report });
    reportItem(menu(c, { source: 'KP', id: 5512124 })).onSelect();
    assert.strictEqual(c.noty.length, 1, needle);
    assert.ok(c.noty[0].startsWith('Жалоба не отправлена: ') && c.noty[0].includes(needle), c.noty[0]);
    assert.ok(warnedWith(c, 'trailer report failed', 'Зверь', needle), JSON.stringify(c.warn));
  }
});

test('no play button, warning', () => {
  for (const over of [{ play: false }, { play: false, trailers: false }]) {
    const c = openCard(over);
    assert.strictEqual(c.after.length, 0, JSON.stringify(over));
    assertWarned(c, 'Зверь');
  }
});

// --- Кнопка «Трейлер» (spec kp-card-trailers) ---

test('trailer first, torrent after', () => {
  const c = openCard();
  assert.strictEqual(c.after.length, 2);
  assertButton(c.after[0], 'button--kp-trailer', 'Трейлер', 'trailer');
  assert.ok(c.after[1].html.includes('button--kp-torrent'), c.after[1].html);
  assert.strictEqual(c.warn.length, 0);
});

test('trailer first without torrents', () => {
  const c = openCard({ torrent: false });
  assert.strictEqual(c.after.length, 1);
  assert.ok(c.after[0].html.includes('button--kp-trailer'), c.after[0].html);
});

test('no button without trailers', () => {
  const c = openCard({ trailers: false });
  assert.strictEqual(c.button('button--kp-trailer'), undefined);
  assert.strictEqual(c.after.length, 1);
  assert.ok(c.after[0].html.includes('button--kp-torrent'), c.after[0].html);
  assert.strictEqual(c.warn.length, 0);
});

test('button plays first item via engine onSelect', () => {
  const c = openCard();
  c.press();
  assert.deepStrictEqual(c.played, [RU_ITEM]);
  assert.strictEqual(c.shown.length, 0);
  assert.strictEqual(c.warn.length, 0);
});

test('separator first plays next item', () => {
  const c = openCard({ items: [MORE_ITEM, EN_ITEM] });
  c.press();
  assert.deepStrictEqual(c.played, [EN_ITEM]);
  assert.strictEqual(c.shown.length, 0);
});

test('Select.show restored', () => {
  for (const over of [{}, { items: [] }, { intercept: false }]) {
    const c = openCard(over);
    c.press();
    assert.strictEqual(c.ctx.Lampa.Select.show, c.originalShow, JSON.stringify(over));
  }
});

test('empty list shows list, warning', () => {
  for (const items of [[], [MORE_ITEM]]) {
    const c = openCard({ items });
    c.press();
    assert.strictEqual(c.played.length, 0);
    assert.strictEqual(c.shown.length, 1);
    assert.strictEqual(c.shown[0], c.engine);
    assertWarned(c, 'Зверь');
  }
});

test('not intercepted, warning', () => {
  const c = openCard({ intercept: false });
  c.press();
  assert.strictEqual(c.played.length, 0);
  assertWarned(c, 'Зверь');
});

// --- Новинки в штатных рядах Главной KP (spec now-watching-new-releases) ---

test('original row filtered in place', () => {
  const parts = [part(MOVIES_ROW, MOVIES_URL, [AVATAR, INTERSTELLAR, ZOOTOPIA])].concat(HOME.slice(1));
  const c = home({ parts });
  assert.deepStrictEqual(c.home[0].map((p) => [p.title, p.url]), [[MOVIES_ROW, MOVIES_URL], [SERIES_ROW, SERIES_URL]]);
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title]);
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [PLURIBUS.title]);
  assert.strictEqual(c.home.length, 1);
});

test('more button kept', () => {
  const c = home();
  for (const title of [MOVIES_ROW, SERIES_ROW]) {
    const r = row(c, title);
    assert.deepStrictEqual([r.total_pages, r.page, r.more], [7, 1, true], title);
  }
});

test('new items from later pages', () => {
  const old = film('Начало', '2010');
  const late = film('Грешники', '2025');
  const c = homeWith({ movies: [AVATAR, ZOOTOPIA], page2: [INTERSTELLAR, late, old] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title, late.title]);
  assert.deepStrictEqual(c.list.filter((l) => l.url === MOVIES_URL).map((l) => l.page), [1, 2, 3, 4, 5]);
  assert.deepStrictEqual(c.list.filter((l) => l.url === SERIES_URL).map((l) => l.page), [1, 2, 3, 4, 5]);
});

test('empty row skipped, warning', () => {
  const c = homeWith({ movies: [INTERSTELLAR] });
  assert.strictEqual(row(c, MOVIES_ROW), undefined);
  assert.ok(row(c, SERIES_ROW));
  assert.ok(warnedWith(c, 'no new releases', MOVIES_ROW), JSON.stringify(c.warn));
});

test('january keeps last year', () => {
  const c = homeWith({ today: '2027-01-15T12:00:00', movies: [film('Прошлогодний', '2026')] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), ['Прошлогодний']);
});

test('year before last is old', () => {
  const c = homeWith({ movies: [AVATAR, film('Позапрошлый', '2024')] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title]);
});

test('future year is new', () => {
  const c = homeWith({ movies: [film('Будущий', '2027')] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), ['Будущий']);
});

test('empty year is unknown', () => {
  const c = homeWith({ movies: [AVATAR, film('Без года', '')] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, 'Без года']);
  assert.ok(warnedWith(c, 'Без года'), JSON.stringify(c.warn));
});

test('new series new despite tmdb error', () => {
  const seen = seenWith({}, memo([PLURIBUS, FRESH], 0, 1));
  const c = homeWith({ series: [PLURIBUS, FRESH], seen, find: 'error', search: 'error', tv: 'error' });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [PLURIBUS.title, FRESH.title]);
  assert.ok(!warnedWith(c, 'new release not checked'), JSON.stringify(c.warn));
});

test('new season of old series', () => {
  const c = homeWith({ series: [THRONES], find: findTv, tv: () => aired('2026-10-01') });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [THRONES.title]);
  assert.deepStrictEqual(c.tv, [{ url: 'tv/1399', cache: { life: DAY_MIN } }]);
});

test('last episode boundary 365 days', () => {
  const dates = { 1399: '2025-11-18', 66732: '2025-11-17' };
  const c = homeWith({ series: [THRONES, STRANGER], find: findTv, tv: (id) => aired(dates[id]) });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [THRONES.title]);
});

test('old series without new episodes', () => {
  const c = homeWith({ series: [PLURIBUS, STRANGER], find: findTv, tv: () => aired('2025-06-01') });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [PLURIBUS.title]);
});

test('no tmdb pair is unknown', () => {
  const c = homeWith({ series: [NEVSKY], search: NO_RESULTS });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [NEVSKY.title]);
  assert.ok(warnedWith(c, 'new release not checked', NEVSKY.title), JSON.stringify(c.warn));
});

test('tmdb error is unknown', () => {
  const c = homeWith({ series: [THRONES], find: findTv, tv: 'error' });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [THRONES.title]);
  assert.ok(warnedWith(c, 'new release not checked', THRONES.title), JSON.stringify(c.warn));
});

test('no last episode is unknown', () => {
  for (const tv of [{}, { last_episode_to_air: null }, { last_episode_to_air: { season_number: 3 } }]) {
    const c = homeWith({ series: [THRONES], find: findTv, tv });
    assert.deepStrictEqual(names(row(c, SERIES_ROW)), [THRONES.title], JSON.stringify(tv));
    assert.ok(warnedWith(c, 'new release not checked', THRONES.title), JSON.stringify(c.warn));
  }
});

test('unchecked without title suffix', () => {
  const c = homeWith({ series: [PLURIBUS, NEVSKY, THRONES], find: findTv, search: NO_RESULTS, tv: 'error' });
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [PLURIBUS.title, NEVSKY.title, THRONES.title]);
  assert.strictEqual(row(c, SERIES_ROW).title, SERIES_ROW);
  assert.ok(warnedWith(c, 'new release not checked', NEVSKY.title), JSON.stringify(c.warn));
  assert.ok(warnedWith(c, 'new release not checked', THRONES.title), JSON.stringify(c.warn));
});

test('page error marks incomplete', () => {
  const byPage = { 2: [film('Два', '2026')], 4: [film('Четыре', '2026')], 5: [film('Пять', '2026')] };
  const pages = (url, page) => (url !== MOVIES_URL ? NO_RESULTS : page === 3 ? 'error' : { results: byPage[page] });
  const c = homeWith({ pages });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, 'Два', 'Четыре', 'Пять']);
  assert.strictEqual(row(c, MOVIES_ROW).title, MOVIES_ROW + ' · неполный');
  assert.strictEqual(row(c, SERIES_ROW).title, SERIES_ROW);
  assert.ok(warnedWith(c, MOVIES_ROW, 'page 3'), JSON.stringify(c.warn));
});

test('timeout builds partial row', () => {
  const pages = (url, page) => (url !== MOVIES_URL ? NO_RESULTS : page === 4 ? 'never' : { results: page === 2 ? [ZOOTOPIA] : [] });
  const c = homeWith({ pages });
  assert.strictEqual(c.home.length, 0);
  assert.deepStrictEqual(c.timers.map((t) => t.ms), [5000]);
  c.fire();
  assert.strictEqual(c.home.length, 1);
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title]);
  assert.strictEqual(row(c, MOVIES_ROW).title, MOVIES_ROW + ' · неполный');
  assert.ok(warnedWith(c, MOVIES_ROW, 'page 4'), JSON.stringify(c.warn));
});

test('tmdb timeout is unknown', () => {
  const c = homeWith({ series: [THRONES], find: findTv, tv: 'never' });
  assert.strictEqual(c.home.length, 0);
  c.fire();
  assert.strictEqual(c.home.length, 1);
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [THRONES.title]);
  assert.ok(warnedWith(c, 'new release not checked', THRONES.title, 'timeout'), JSON.stringify(c.warn));
});

test('late patch, noty', () => {
  const c = load({ open: false, active: { component: 'main', source: 'KP' } });
  assert.strictEqual(c.noty.length, 1);
  assert.ok(c.noty[0].includes('Ряды новинок не построены'), c.noty[0]);
  assert.strictEqual(c.error.length, 1);
  for (const active of [null, { component: 'main', source: 'tmdb' }, { component: 'full', source: 'KP' }]) {
    const quiet = load({ open: false, active });
    assert.deepStrictEqual([quiet.noty, quiet.error], [[], []], JSON.stringify(active));
  }
});

// --- Новые карточки первыми (spec now-watching-new-releases, change now-watching-new-first) ---

const FILM_A = film('Фильм А', '2026');
const FILM_B = film('Фильм Б', '2026');
const FILM_C = film('Фильм В', '2025');
const SERIES_SEEN = memo([PLURIBUS], 0);

test('new card first', () => {
  const seen = seenWith(memo([AVATAR, FILM_C], 0), SERIES_SEEN);
  const c = homeWith({ movies: [AVATAR, ZOOTOPIA, FILM_C], seen });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [ZOOTOPIA.title, AVATAR.title, FILM_C.title]);
  assert.strictEqual(seenOf(c)[MOVIES_URL][ZOOTOPIA.id].f, at(TODAY));
});

test('newest appearance first', () => {
  const movies = Object.assign(memo([AVATAR], 0), memo([FILM_A], at('2026-11-18T12:00:00')), memo([FILM_B], at('2026-11-20T12:00:00')));
  const c = homeWith({ today: '2026-11-21T12:00:00', movies: [AVATAR, FILM_A, FILM_B], seen: seenWith(movies, SERIES_SEEN) });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [FILM_B.title, FILM_A.title, AVATAR.title]);
});

test('same build keeps collection order', () => {
  const seen = seenWith(memo([AVATAR], 0), SERIES_SEEN);
  const c = homeWith({ movies: [AVATAR, FILM_A, FILM_B], seen });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [FILM_A.title, FILM_B.title, AVATAR.title]);
  const next = nextHome(c, { today: '2026-11-18T13:00:00', movies: [AVATAR, FILM_A, FILM_B] });
  assert.deepStrictEqual(names(row(next, MOVIES_ROW)), [FILM_A.title, FILM_B.title, AVATAR.title]);
});

test('new card back after five days', () => {
  const movies = Object.assign(memo([AVATAR], 0), memo([FILM_A], at('2026-11-15T10:00:00')));
  const build = (today) => homeWith({ today, movies: [AVATAR, FILM_A], seen: seenWith(movies, SERIES_SEEN) });
  assert.deepStrictEqual(names(row(build('2026-11-20T09:59:00'), MOVIES_ROW)), [FILM_A.title, AVATAR.title]);
  assert.deepStrictEqual(names(row(build('2026-11-20T10:01:00'), MOVIES_ROW)), [AVATAR.title, FILM_A.title]);
});

test('opened card back in place', () => {
  const c = homeWith({ movies: [AVATAR, ZOOTOPIA], seen: seenWith(memo([AVATAR], 0), SERIES_SEEN) });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [ZOOTOPIA.title, AVATAR.title]);
  c.ctx.Lampa.Api.sources.KP.full({ card: { id: ZOOTOPIA.id, source: 'KP' } }, () => {}, () => {});
  assert.strictEqual(seenOf(c)[MOVIES_URL][ZOOTOPIA.id].f, 0);
  const next = nextHome(c, { movies: [AVATAR, ZOOTOPIA] });
  assert.deepStrictEqual(names(row(next, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title]);
});

// Карточка TMDB того же тайтла (spec now-watching-new-releases, «Открыта карточка TMDB», «Другой тип с
// тем же id»): тайтл новой карточки ищется после сборки, ключ — метод и id.
const PREMIERE = Object.assign(film('Премьера', '2026'), { imdb_id: 'tt7' });
const findPremiere = (url) => (url.includes('tt7') ? { movie_results: [{ id: 1399 }], tv_results: [] } : NOT_FOUND);
const premiereHome = (over) => Object.assign({ movies: [AVATAR, PREMIERE], series: [], find: findPremiere }, over);

test('opened tmdb card back in place', () => {
  for (const source of ['tmdb', 'cub']) {
    const c = homeWith(premiereHome({ seen: seenWith(memo([AVATAR], 0), {}), defer: true }));
    assert.strictEqual(c.home.length, 1, source);
    assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [PREMIERE.title, AVATAR.title], source);
    assert.strictEqual(seenOf(c)[MOVIES_URL][PREMIERE.id].t, undefined, source);
    c.late.splice(0).forEach((fn) => fn());
    assert.deepStrictEqual(seenOf(c)[MOVIES_URL][PREMIERE.id], memo([PREMIERE], at(TODAY), null, undefined, 'movie/1399')[PREMIERE.id], source);
    openSource(c, source, { method: 'tv', id: 1399 });
    assert.notStrictEqual(seenOf(c)[MOVIES_URL][PREMIERE.id].f, 0, source);

    const next = nextHome(c, premiereHome());
    assert.deepStrictEqual(names(row(next, MOVIES_ROW)), [PREMIERE.title, AVATAR.title], source);
    assert.strictEqual(seenOf(next)[MOVIES_URL][PREMIERE.id].t, 'movie/1399', source);
    assert.ok(!next.get.some((g) => g.url.includes('tt7')), JSON.stringify(next.get));
    openSource(next, source, { method: 'movie', id: 1399 });
    assert.strictEqual(seenOf(next)[MOVIES_URL][PREMIERE.id].f, 0, source);

    const third = nextHome(next, premiereHome());
    assert.deepStrictEqual(names(row(third, MOVIES_ROW)), [AVATAR.title, PREMIERE.title], source);
  }
});

test('no tmdb title warns, kp open still works', () => {
  const seen = seenWith(memo([AVATAR], 0), {});
  const c = homeWith({ movies: [AVATAR, FILM_A], series: [], seen, search: NO_RESULTS });
  assert.ok(warnedWith(c, 'no title match', FILM_A.title), JSON.stringify(c.warn));
  assert.strictEqual(seenOf(c)[MOVIES_URL][FILM_A.id].t, undefined);
  openSource(c, 'tmdb', { method: 'movie', id: 1399 });
  assert.notStrictEqual(seenOf(c)[MOVIES_URL][FILM_A.id].f, 0);
  c.ctx.Lampa.Api.sources.KP.full({ card: { id: FILM_A.id, source: 'KP' } }, () => {}, () => {});
  assert.strictEqual(seenOf(c)[MOVIES_URL][FILM_A.id].f, 0);

  const failed = homeWith(premiereHome({ seen, find: 'error' }));
  assert.ok(warnedWith(failed, 'find failed', PREMIERE.title), JSON.stringify(failed.warn));
  assert.strictEqual(seenOf(failed)[MOVIES_URL][PREMIERE.id].t, undefined);
});

test('full list keeps collection order', () => {
  const pages = (url, page) => ({ results: url === MOVIES_URL && page === 1 ? [AVATAR, ZOOTOPIA] : [] });
  const c = homeWith({ movies: [AVATAR, ZOOTOPIA], pages, seen: seenWith(memo([AVATAR], 0), SERIES_SEEN) });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [ZOOTOPIA.title, AVATAR.title]);
  const { got } = fullList(c, MOVIES_URL, 1);
  assert.deepStrictEqual(got[0].results.map((card) => card.title), [AVATAR.title, ZOOTOPIA.title]);
});

test('new season raises opened series', () => {
  const seen = seenWith({}, memo([NEWER, FRESH], 0, 1));
  const c = homeWith(Object.assign({ seen }, seriesOnly(1, 2)));
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [FRESH.title, NEWER.title]);
  assert.strictEqual(seenOf(c)[SERIES_URL][FRESH.id].s, 2);
});

test('same season stays', () => {
  const seen = seenWith({}, Object.assign(memo([NEWER], 0, 2), memo([FRESH], 0, 3)));
  const c = homeWith(Object.assign({ seen }, seriesOnly(2, 2)));
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [NEWER.title, FRESH.title]);
  assert.strictEqual(seenOf(c)[SERIES_URL][FRESH.id].s, 3);
});

test('season unknown keeps place, one warning', () => {
  const seen = seenWith({}, memo([NEWER, FRESH], 0, 1));
  const c = homeWith(Object.assign({ seen }, seriesOnly(1, 'error')));
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [NEWER.title, FRESH.title]);
  assert.strictEqual(seasonWarns(c, FRESH).length, 1, JSON.stringify(c.warn));
  assert.strictEqual(seasonWarns(c, NEWER).length, 0, JSON.stringify(c.warn));
  assert.strictEqual(seenOf(c)[SERIES_URL][FRESH.id].s, 1);
  const next = nextHome(c, seriesOnly(1, 2));
  assert.deepStrictEqual(names(row(next, SERIES_ROW)), [FRESH.title, NEWER.title]);
});

test('tmdb season timeout builds home', () => {
  const seen = seenWith({}, memo([NEWER, FRESH], 0, 1));
  const c = homeWith(Object.assign({ seen }, seriesOnly(1, 'never')));
  assert.strictEqual(c.home.length, 0);
  assert.deepStrictEqual(c.timers.map((t) => t.ms), [5000]);
  c.fire();
  assert.strictEqual(c.home.length, 1);
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [NEWER.title, FRESH.title]);
  assert.strictEqual(seasonWarns(c, FRESH).length, 1, JSON.stringify(c.warn));
  assert.ok(warnedWith(c, 'season unknown', FRESH.title, 'timeout'), JSON.stringify(c.warn));
});

test('season learned without raise', () => {
  const seen = seenWith({}, Object.assign(memo([NEWER], 0, 1), memo([FRESH], 0, null)));
  const c = homeWith(Object.assign({ seen }, seriesOnly(1, 3)));
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [NEWER.title, FRESH.title]);
  assert.strictEqual(seenOf(c)[SERIES_URL][FRESH.id].s, 3);
  const next = nextHome(c, seriesOnly(1, 4));
  assert.deepStrictEqual(names(row(next, SERIES_ROW)), [FRESH.title, NEWER.title]);
});

test('unseen series raised without season request', () => {
  const seen = seenWith({}, memo([NEWER], 0, 1));
  const c = homeWith(Object.assign({ seen }, seriesOnly(1, 1)));
  assert.deepStrictEqual(names(row(c, SERIES_ROW)), [FRESH.title, NEWER.title]);
  assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/8']);
  // Один find — поиск тайтла новой карточки после сборки (design.md now-watching-open-any-source, решение 2).
  assert.strictEqual(c.get.filter((g) => g.url.includes('tt9')).length, 1, JSON.stringify(c.get));
  assert.strictEqual(seenOf(c)[SERIES_URL][FRESH.id].s, null);
  assert.strictEqual(seenOf(c)[SERIES_URL][FRESH.id].t, 'tv/9');
});

test('first run seeds memory', () => {
  const c = homeWith({ movies: [AVATAR, ZOOTOPIA], series: [PLURIBUS] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title]);
  assert.strictEqual(setsOf(c, SEEN), 1);
  assert.deepStrictEqual(seenOf(c), seenWith(memo([AVATAR, ZOOTOPIA], 0), memo([PLURIBUS], 0)));
  const next = nextHome(c, { movies: [ZOOTOPIA, AVATAR], series: [PLURIBUS] });
  assert.deepStrictEqual(names(row(next, MOVIES_ROW)), [ZOOTOPIA.title, AVATAR.title]);
});

test('incomplete first run not seeded', () => {
  const pages = (url, page) => (url === MOVIES_URL && page === 3 ? 'error' : { results: url === MOVIES_URL && page === 2 ? [FILM_A] : [] });
  const c = homeWith({ movies: [AVATAR], pages });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, FILM_A.title]);
  assert.strictEqual(seenOf(c)[MOVIES_URL], undefined);
  const next = nextHome(c, { movies: [AVATAR], page2: [FILM_A] });
  assert.deepStrictEqual(names(row(next, MOVIES_ROW)), [AVATAR.title, FILM_A.title]);
  assert.deepStrictEqual(seenOf(next)[MOVIES_URL], memo([AVATAR, FILM_A], 0));
});

test('returning card not new', () => {
  const movies = Object.assign(memo([AVATAR], 0, null, dayOf(TODAY) - 1), memo([ZOOTOPIA], 0, null, dayOf(TODAY) - 3));
  const c = homeWith({ movies: [AVATAR, ZOOTOPIA], seen: seenWith(movies, SERIES_SEEN) });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title]);
  assert.deepStrictEqual(seenOf(c)[MOVIES_URL], memo([AVATAR, ZOOTOPIA], 0));
});

test('absent 31 days forgotten, 29 days remembered', () => {
  for (const [days, kept] of [[31, false], [30, true], [29, true]]) {
    const gone = film('Ушедший', '2026');
    const movies = Object.assign(memo([AVATAR], 0), memo([ZOOTOPIA, gone], 0, null, dayOf(TODAY) - days));
    const c = homeWith({ movies: [AVATAR, ZOOTOPIA], seen: seenWith(movies, SERIES_SEEN) });
    const order = kept ? [AVATAR.title, ZOOTOPIA.title] : [ZOOTOPIA.title, AVATAR.title];
    assert.deepStrictEqual(names(row(c, MOVIES_ROW)), order, String(days));
    assert.strictEqual(gone.id in seenOf(c)[MOVIES_URL], kept, String(days));
  }
});

test('corrupt memory reseeded, warning', () => {
  for (const seen of ['garbage', [], { [MOVIES_URL]: 5, [SERIES_URL]: {} }]) {
    const c = homeWith({ movies: [AVATAR, ZOOTOPIA], seen });
    assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title], JSON.stringify(seen));
    assert.ok(warnedWith(c, SEEN), JSON.stringify(c.warn));
    const next = nextHome(c, { movies: [ZOOTOPIA, AVATAR] });
    assert.deepStrictEqual(names(row(next, MOVIES_ROW)), [ZOOTOPIA.title, AVATAR.title], JSON.stringify(seen));
  }
});

test('unchanged memory not rewritten', () => {
  const seen = seenWith(memo([AVATAR], 0), SERIES_SEEN);
  assert.strictEqual(setsOf(homeWith({ seen }), SEEN), 0);
  assert.strictEqual(setsOf(homeWith({ seen, today: '2026-11-19T12:00:00' }), SEEN), 1);
});

// --- Полный список новинок по «Ещё» (spec now-watching-new-releases) ---

// Коллекция фильмов из total страниц: byPage[n] — карточки страницы n или 'error'/'never'.
function collection(total, byPage) {
  return (url, page) => {
    const p = url === MOVIES_URL ? byPage[page] : undefined;
    return p === 'error' || p === 'never' ? p : { results: p || [], page, total_pages: total };
  };
}

// «Ещё»: Lampa просит страницу page полного списка url. got — ответы ('error' — ошибка списка),
// asked — страницы коллекции, которые запросил этот вызов.
function fullList(c, url, page) {
  const from = c.list.length;
  const got = [];
  c.ctx.Lampa.Api.sources.KP.list({ url, page }, (json) => got.push(plain(json)), () => got.push('error'));
  return { got, asked: c.list.slice(from).map((l) => l.page) };
}

const LATE = film('Грешники', '2025');
const OLD = film('Начало', '2010');

test('list page is batch of five', () => {
  const c = home({ pages: collection(35, { 6: [OLD, AVATAR], 8: [ZOOTOPIA, INTERSTELLAR] }) });
  const r = fullList(c, MOVIES_URL, 2);
  assert.deepStrictEqual(r.asked, [6, 7, 8, 9, 10]);
  assert.strictEqual(r.got.length, 1);
  assert.deepStrictEqual(names(r.got[0]), [AVATAR.title, ZOOTOPIA.title]);
  assert.deepStrictEqual([r.got[0].page, r.got[0].total_pages], [2, 7]);
});

test('last batch stops at collection end', () => {
  const parts = [Object.assign(part(MOVIES_ROW, MOVIES_URL, [AVATAR]), { total_pages: 33 }), HOME[1]];
  const c = home({ parts, pages: collection(33, { 31: [LATE] }) });
  const r = fullList(c, MOVIES_URL, 7);
  assert.deepStrictEqual(r.asked, [31, 32, 33]);
  assert.deepStrictEqual(names(r.got[0]), [LATE.title]);
  assert.deepStrictEqual([r.got[0].page, r.got[0].total_pages], [7, 7]);
});

test('empty batch skipped', () => {
  const c = home({ pages: collection(35, { 7: [OLD], 12: [LATE] }) });
  const r = fullList(c, MOVIES_URL, 2);
  assert.deepStrictEqual(r.asked, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.strictEqual(r.got.length, 1);
  assert.deepStrictEqual(names(r.got[0]), [LATE.title]);
  assert.deepStrictEqual([r.got[0].page, r.got[0].total_pages], [3, 7]);
});

test('failed batch calls onerror', () => {
  const byPage = { 6: 'error', 7: 'error', 8: 'error', 9: 'error', 10: 'error' };
  const c = home({ pages: collection(35, byPage) });
  assert.deepStrictEqual(fullList(c, MOVIES_URL, 2).got, ['error']);
});

test('partial batch warns', () => {
  for (const broken of ['error', 'never']) {
    const c = home({ pages: collection(35, { 6: [AVATAR], 7: broken, 9: [LATE] }) });
    const r = fullList(c, MOVIES_URL, 2);
    if (broken === 'never') {
      assert.deepStrictEqual(r.got, [], broken);
      assert.deepStrictEqual(c.timers.map((t) => t.ms), [5000], broken);
      c.fire();
    }
    assert.strictEqual(r.got.length, 1, broken);
    assert.deepStrictEqual(names(r.got[0]), [AVATAR.title, LATE.title], broken);
    assert.ok(warnedWith(c, MOVIES_ROW, 'page 7'), broken + ' ' + JSON.stringify(c.warn));
  }
});

test('other lists untouched', () => {
  const TOP_URL = 'api/v2.2/films/collections?type=TOP_250_MOVIES';
  const answer = { results: [INTERSTELLAR], page: 3, total_pages: 9 };
  const c = home({ pages: (url) => (url === TOP_URL ? answer : NO_RESULTS) });
  const r = fullList(c, TOP_URL, 3);
  assert.deepStrictEqual(r.asked, [3]);
  assert.deepStrictEqual(r.got, [answer]);
});

// --- KP-история в рекомендациях (spec kp-history-recommendations) ---

// Записи истории KP — в форме, снятой с приставки 2026-11-20 (design.md, Standard approach): без type,
// сериал — по number_of_seasons / first_air_date.
const kp = (n, fields) => Object.assign({ id: 'KP_' + n, source: 'KP' }, fields);
const KP_FIGHT = kp(361, { title: 'Бойцовский клуб', original_title: 'Fight Club', imdb_id: 'tt0137523', release_date: '1999-10-15' });
const KP_THRONES = kp(464963, { title: 'Игра престолов', original_title: 'Game of Thrones', imdb_id: 'tt0944947', number_of_seasons: 8, first_air_date: '2011-04-17' });
const KP_PULP = kp(342, { title: 'Криминальное чтиво', original_title: 'Pulp Fiction', imdb_id: 'tt0110912', release_date: '1994-05-21' });
const KP_LOST = kp(5146946, { title: 'Операция «Возмездие»', original_title: 'The Fix', imdb_id: 'tt9999999', release_date: '2026-09-11' });
const KP_FAIL = kp(1, { title: 'Сбой', original_title: 'Failure', imdb_id: 'tt0000001', release_date: '2020-01-01' });
const TMDB_MATRIX = { id: 603, source: 'tmdb', title: 'Матрица' };
const FIND_BY_IMDB = {
  tt0137523: { movie_results: [{ id: 550 }], tv_results: [] },
  tt0944947: { movie_results: [{ id: 999001 }], tv_results: [{ id: 1399 }] },
  tt0110912: { movie_results: [{ id: 680 }], tv_results: [] },
  tt9999999: NOT_FOUND,
  tt0000001: 'error',
};
const findByImdb = (url) => FIND_BY_IMDB[imdbOf(url)];

// Приложение уже готово: проход по KP-истории идёт при загрузке плагина.
function recs(over) {
  return load(Object.assign({ open: false, appready: true, find: findByImdb }, over));
}

const scanOf = (c) => plain(c.store.recomends_scan);
const listIds = (c) => plain(c.store.recomends_list).map((e) => e.id);
const setsOf = (c, name) => c.sets.filter((n) => n === name).length;
const RECS_WARN = 'kp-reactions-fix: recommendations:';

test('kp movie queued first', () => {
  const c = recs({ history: [KP_FIGHT, TMDB_MATRIX], scan: [{ id: 603, tv: 0, scan: 1 }] });
  assert.deepStrictEqual(scanOf(c), [{ id: 550, tv: false }, { id: 603, tv: 0, scan: 1 }]);
  assert.deepStrictEqual(c.get.map((g) => g.url), ['find/tt0137523?external_source=imdb_id']);
  assert.strictEqual(setsOf(c, 'recomends_scan'), 1);
  assert.deepStrictEqual(c.warn, []);
});

test('kp series queued as tv', () => {
  const c = recs({ history: [KP_THRONES] });
  assert.deepStrictEqual(scanOf(c), [{ id: 1399, tv: true }]);
  assert.deepStrictEqual(plain(c.ctx.Lampa.Api.sources.KP.__history_recs), ['1399:tv']);
});

test('core queue kept, no duplicate', () => {
  const core = [{ id: 100, tv: 0 }, { id: 550, tv: 0, scan: 1 }, { id: 1399, tv: 8 }];
  const c = recs({ history: [KP_THRONES, KP_FIGHT, KP_PULP], scan: core });
  assert.deepStrictEqual(scanOf(c), [{ id: 680, tv: false }].concat(core));
});

test('queue filled once after app ready', () => {
  const c = load({ open: false, find: findByImdb, history: [KP_FIGHT, KP_THRONES], defer: true });
  assert.strictEqual(c.get.length, 0);
  c.ready();
  assert.strictEqual(c.get.length, 1);
  c.late.shift()();
  assert.strictEqual(c.get.length, 2);
  assert.strictEqual(setsOf(c, 'recomends_scan'), 0);
  c.late.shift()();
  c.ready();
  assert.strictEqual(c.get.length, 2);
  assert.strictEqual(setsOf(c, 'recomends_scan'), 1);
  assert.deepStrictEqual(scanOf(c), [{ id: 550, tv: false }, { id: 1399, tv: true }]);
});

test('queue insert survives core write', () => {
  const c = load({ open: false, find: findByImdb, history: [KP_FIGHT], scan: [{ id: 603, tv: 0 }] });
  const core = c.ctx.Lampa.Storage.get('recomends_scan', '[]');
  c.ready();
  core.push({ id: 604, tv: 0 });
  c.ctx.Lampa.Storage.set('recomends_scan', core);
  assert.deepStrictEqual(scanOf(c), [{ id: 550, tv: false }, { id: 603, tv: 0 }, { id: 604, tv: 0 }]);
  assert.deepStrictEqual(c.warn, []);
});

test('replaced core queue warns', () => {
  const c = recs({ history: [KP_FIGHT], scan: [{ id: 603, tv: 0 }] });
  assert.deepStrictEqual(c.warn, []);
  c.ctx.Lampa.Storage.set('recomends_scan', [{ id: 603, tv: 0 }]);
  assertWarned(c, RECS_WARN + ' core rewrote recomends_scan without KP history titles');
  c.ctx.Lampa.Storage.set('recomends_scan', [{ id: 603, tv: 0 }]);
  assert.strictEqual(c.warn.length, 1);
});

test('watched kp movie removed, order kept', () => {
  const list = [{ id: 1, title: 'A' }, { id: 550, title: 'Бойцовский клуб' }, { id: 2, title: 'B' }, { id: 1399, number_of_seasons: 8 }];
  const c = recs({ history: [KP_FIGHT, KP_THRONES], recs: list });
  assert.deepStrictEqual(listIds(c), [1, 2]);
  assert.strictEqual(setsOf(c, 'recomends_list'), 1);
});

test('same id other type kept in list', () => {
  const list = [{ id: 550, name: 'Сериал', first_air_date: '2020-01-01' }, { id: 550, number_of_seasons: 1 }, { id: 1399, title: 'Фильм' }];
  const c = recs({ history: [KP_FIGHT, KP_THRONES], recs: list });
  assert.deepStrictEqual(plain(c.store.recomends_list), list);
});

test('list cleaned after core write', () => {
  const c = recs({ history: [KP_FIGHT] });
  c.ctx.Lampa.Storage.set('recomends_list', [{ id: 1 }, { id: 550 }, { id: 2 }]);
  assert.deepStrictEqual(listIds(c), [1, 2]);
  assert.strictEqual(setsOf(c, 'recomends_list'), 1);
});

test('clean list not rewritten', () => {
  const c = recs({ history: [KP_FIGHT], recs: [{ id: 1 }, { id: 2 }] });
  assert.deepStrictEqual(listIds(c), [1, 2]);
  assert.strictEqual(setsOf(c, 'recomends_list'), 0);
});

test('unresolved and failed kp counted in warning', () => {
  const c = recs({ history: [KP_FIGHT, KP_LOST, KP_FAIL, KP_THRONES] });
  assert.deepStrictEqual(scanOf(c), [{ id: 550, tv: false }, { id: 1399, tv: true }]);
  assert.ok(warnedWith(c, RECS_WARN, '2 of 4'), JSON.stringify(c.warn));
});

test('pass deadline counts rest as unresolved', () => {
  const find = (url) => (url.includes('tt0944947') ? 'never' : findByImdb(url));
  const c = recs({ history: [KP_FIGHT, KP_THRONES, KP_PULP], find });
  assert.deepStrictEqual(c.timers.map((t) => t.ms), [60000]);
  assert.strictEqual(setsOf(c, 'recomends_scan'), 0);
  c.fire();
  assert.deepStrictEqual(scanOf(c), [{ id: 550, tv: false }]);
  assert.ok(warnedWith(c, RECS_WARN, '2 of 3'), JSON.stringify(c.warn));
});

// --- Рекомендации на Главной (spec kp-main-recommendations) ---

const REC_MOVIES = 'Рекомендуем посмотреть фильмы';
const REC_SERIES = 'Рекомендуем посмотреть сериалы';
const recMovie = (n) => ({ id: n, source: 'tmdb', title: 'Фильм ' + n, release_date: '2020-01-01' });
const recShow = (n) => ({ id: n, source: 'tmdb', title: 'Сериал ' + n, name: 'Сериал ' + n, first_air_date: '2020-01-01' });
const BOTH_RECS = [recMovie(1), recShow(2)];
const titlesOf = (portion) => portion.map((p) => p.title);
const recIds = (part) => part.results.map((card) => card.id);
const MAIN_WARN = 'kp-reactions-fix: recommendations: KP history not resolved before main';

test('recs rows after now watching', () => {
  const c = home({ recs: BOTH_RECS });
  assert.strictEqual(c.home.length, 1);
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES]);
  assert.deepStrictEqual(recIds(row(c, REC_MOVIES)), [1]);
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [2]);
});

test('recs rows keep place of hidden row', () => {
  const parts = [part(MOVIES_ROW, MOVIES_URL, [AVATAR]), part(SERIES_ROW, SERIES_URL, [STRANGER]), HOME[2]];
  const news = { stale: null, results: [recMovie(901)], seasons: [] };
  const c = home({ parts, recs: BOTH_RECS, find: findTv, tv: () => aired('2025-06-01'), news });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, 'Новинки на торрентах', REC_MOVIES, REC_SERIES]);
});

test('recs rows first without now watching', () => {
  const c = newHome({ [MOVIES_ROW]: 'error', [SERIES_ROW]: 'error' }, { parts: [HOME[2]] });
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES, REC_SERIES].concat(NEW_ROWS.slice(0, 5).map((r) => r.title)));
});

test('recs row capped at 40, pages counted', () => {
  const list = Array.from({ length: 50 }, (_, i) => recMovie(i + 1));
  const c = home({ recs: list });
  const r = row(c, REC_MOVIES);
  assert.deepStrictEqual(recIds(r), list.map((e) => e.id).reverse().slice(0, 40));
  assert.deepStrictEqual([r.total_pages, r.page], [3, 1]);
});

// n фильмов-рекомендаций с разным рейтингом, лучший первый: двойник Recomends.get отдаёт список с конца,
// и без сортировки в пул попали бы худшие.
const ratedMovies = (n) => Array.from({ length: n }, (_, i) => Object.assign(recMovie(i + 1), { vote_average: 10 - i / 100 }));

// Новая сборка Главной: ряд фильмов и его пул — вход Arrays.shuffle.
function moviesPool(c) {
  const pools = [];
  c.ctx.Lampa.Arrays.shuffle = (list) => { pools.push(recIdsOf(list)); return list.slice(); };
  const r = row(c, REC_MOVIES, c.main()[0]);
  assert.strictEqual(pools.length, 1);
  return { row: r, pool: pools[0] };
}

test('recs row picks from 200 top rated', () => {
  const m = moviesPool(home({ recs: ratedMovies(250) }));
  assert.deepStrictEqual(m.pool.slice().sort((a, b) => a - b), range(1, 200));
  assert.deepStrictEqual(recIds(m.row), m.pool.slice(0, 40));
  assert.strictEqual(m.row.total_pages, 13);
});

test('recs tv more opens core screen', () => {
  const c = home({ recs: BOTH_RECS });
  const tv = c.raw[0].find((p) => p.title === REC_SERIES);
  tv.params.emit.onlyMore();
  assert.deepStrictEqual(c.routes, [['recomend', { media: 'tv', total_pages: 1 }]]);
});

test('main waits for history pass', () => {
  const c = home({ history: [KP_FIGHT], find: findByImdb, defer: true, recs: [recMovie(1), recMovie(550)] });
  assert.strictEqual(c.home.length, 0);
  c.late.shift()();
  assert.strictEqual(c.home.length, 1);
  assert.deepStrictEqual(recIds(row(c, REC_MOVIES)), [1]);
  assert.strictEqual(row(c, REC_MOVIES).title, REC_MOVIES);
  assert.ok(!warnedWith(c, MAIN_WARN), JSON.stringify(c.warn));
});

test('two mains wait for one pass', () => {
  // Без сериалов в ряду: третья Главная иначе ждёт отложенный поиск сезона запомненного сериала.
  const parts = [HOME[0], part(SERIES_ROW, SERIES_URL, [AVATAR]), HOME[2]];
  const c = home({ parts, history: [KP_FIGHT], find: findByImdb, defer: true, recs: [recMovie(1), recMovie(550)] });
  const second = c.main();
  assert.deepStrictEqual([c.home.length, second.length], [0, 0]);
  c.late.shift()();
  assert.deepStrictEqual([c.home.length, second.length], [1, 1]);
  assert.deepStrictEqual(recIds(second[0].find((p) => p.title === REC_MOVIES)), [1]);
  assert.strictEqual(c.main().length, 1);
});

test('main not delayed after pass', () => {
  const c = home({ history: [KP_FIGHT], find: findByImdb, recs: [recMovie(1), recMovie(550)] });
  assert.strictEqual(c.home.length, 1);
  assert.deepStrictEqual(recIds(row(c, REC_MOVIES)), [1]);
  assert.deepStrictEqual(c.timers, []);
});

test('recs incomplete after deadline', () => {
  const c = home({ history: [KP_FIGHT], find: findByImdb, defer: true, recs: BOTH_RECS.concat([recMovie(550)]) });
  assert.strictEqual(c.home.length, 0);
  c.fireMs(5000);
  assert.strictEqual(c.home.length, 1);
  assert.strictEqual(row(c, REC_MOVIES).title, REC_MOVIES + ' · неполный');
  assert.strictEqual(row(c, REC_SERIES).title, REC_SERIES + ' · неполный');
  assert.deepStrictEqual(recIds(row(c, REC_MOVIES)), [550, 1]);
  assert.ok(warnedWith(c, MAIN_WARN), JSON.stringify(c.warn));
});

test('no tv recs warns', () => {
  const c = home({ recs: [recMovie(1)] });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES]);
  assert.ok(warnedWith(c, 'kp-reactions-fix: no recommendations', 'tv'), JSON.stringify(c.warn));
  assert.ok(!warnedWith(c, 'kp-reactions-fix: no recommendations', 'movie'), JSON.stringify(c.warn));
});

test('missing recomends get fails visibly', () => {
  const cases = [
    [['Recomends'], ['Lampa.Recomends.get']],
    [['Recomends.get'], ['Lampa.Recomends.get']],
    [['Recomends.page'], ['Lampa.Recomends.page']],
    [['Router', 'Arrays'], ['Lampa.Router.call', 'Lampa.Arrays.shuffle']],
  ];
  for (const [drop, missing] of cases) {
    const c = home({ drop, recs: BOTH_RECS });
    assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW], drop.join());
    assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, ZOOTOPIA.title], drop.join());
    assert.strictEqual(c.noty.length, 1, drop.join());
    assert.ok(c.noty[0].includes('Ряды рекомендаций не построены'), c.noty[0]);
    assert.strictEqual(c.error.length, 1, drop.join());
    for (const m of missing) {
      assert.ok(c.noty[0].includes(m), c.noty[0]);
      assert.ok(c.error[0].join(' ').includes(m), JSON.stringify(c.error));
    }
  }
});

// --- Отдельные списки фильмов и сериалов (spec kp-main-recommendations) ---

const movies = (from, n) => Array.from({ length: n }, (_, i) => recMovie(from + i));
const shows = (from, n) => Array.from({ length: n }, (_, i) => recShow(from + i));
const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const idsOf = (c, key) => plain(c.store[key]).map((e) => e.id);
const coreWrite = (c, list) => c.ctx.Lampa.Storage.set('recomends_list', list);
const recIdsOf = (list) => plain(list).map((e) => e.id);

test('recs lists keep movies when core writes series', () => {
  const c = recs({ recsMovie: movies(1, 30) });
  coreWrite(c, shows(1001, 100));
  assert.deepStrictEqual(idsOf(c, 'kp_recs_movie'), range(1, 30));
  assert.deepStrictEqual(idsOf(c, 'kp_recs_tv'), range(1001, 100));
  assert.strictEqual(c.ctx.Lampa.Recomends.get('movie').length, 30);
});

test('recs list capped at 500 per type', () => {
  const c = recs({ recsMovie: movies(1, 490) });
  coreWrite(c, movies(1001, 20));
  assert.deepStrictEqual(idsOf(c, 'kp_recs_movie'), range(11, 480).concat(range(1001, 20)));
});

test('recs list not saved warns', () => {
  const c = recs({ quota: ['kp_recs_movie'], recs: movies(1, 3).concat(shows(1001, 2)) });
  assert.deepStrictEqual(idsOf(c, 'kp_recs_tv'), [1001, 1002]);
  assertWarned(c, RECS_WARN + ' kp_recs_movie not saved', 'QuotaExceededError');
});

test('recs repeated title moves to end', () => {
  const c = recs({ recsMovie: [recMovie(550), recMovie(1), recMovie(2)] });
  coreWrite(c, [recMovie(3), recMovie(550)]);
  assert.deepStrictEqual(idsOf(c, 'kp_recs_movie'), [1, 2, 3, 550]);
});

test('recs lists seeded from core list', () => {
  const c = recs({ recs: movies(1, 3).concat(shows(1001, 100), movies(4, 12)) });
  assert.deepStrictEqual(idsOf(c, 'kp_recs_movie'), range(1, 15));
  assert.deepStrictEqual(idsOf(c, 'kp_recs_tv'), range(1001, 100));
  assert.deepStrictEqual(c.warn, []);
});

test('recs lists merged on restart', () => {
  const c = recs({ recsMovie: movies(1, 30), recs: movies(101, 10) });
  assert.deepStrictEqual(idsOf(c, 'kp_recs_movie'), range(1, 30).concat(range(101, 10)));
});

test('recs broken stored list warns', () => {
  const c = recs({ recsMovie: 'строка', recsTv: [{ title: 'без id' }], recs: movies(1, 5).concat(shows(1001, 3)) });
  assert.deepStrictEqual(idsOf(c, 'kp_recs_movie'), range(1, 5));
  assert.deepStrictEqual(idsOf(c, 'kp_recs_tv'), range(1001, 3));
  assert.strictEqual(c.warn.length, 2, JSON.stringify(c.warn));
  assert.ok(warnedWith(c, RECS_WARN, 'bad kp_recs_movie') && warnedWith(c, RECS_WARN, 'bad kp_recs_tv'), JSON.stringify(c.warn));
});

test('recs get drops watched', () => {
  const history = [
    { id: 550, source: 'tmdb', title: 'Фильм 550' },
    { id: 553, source: 'tmdb', name: 'Сериал 553', number_of_seasons: 1 },
    KP_FIGHT,
  ];
  const find = () => ({ movie_results: [{ id: 551 }], tv_results: [] });
  const c = recs({ history, find, recsMovie: [recMovie(550), recMovie(551), recMovie(552)], recsTv: [recShow(553), recShow(554)] });
  const R = c.ctx.Lampa.Recomends;
  assert.deepStrictEqual(recIdsOf(R.get('movie')), [552]);
  assert.deepStrictEqual(recIdsOf(R.get()), [552]);
  assert.deepStrictEqual(recIdsOf(R.get('tv')), [554]);
});

test('recs get keeps other type with watched id', () => {
  const c = recs({ history: [{ id: 550, source: 'tmdb', title: 'Фильм 550' }], recsTv: [recShow(550)] });
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Recomends.get('tv')), [550]);
});

test('recs page slices list', () => {
  const c = recs({ recsMovie: movies(1, 30) });
  const R = c.ctx.Lampa.Recomends;
  assert.strictEqual(R.get.__kp_split, true);
  const got = [];
  const empty = [];
  for (const page of [1, 2, 3]) R.page({ media: 'movie', page }, (data) => got.push(plain(data)), (e) => empty.push(plain(e)));
  assert.deepStrictEqual(got.map((d) => d.results.map((e) => e.id)), [range(11, 20).reverse(), range(1, 10).reverse()]);
  assert.deepStrictEqual(got.map((d) => [d.total_pages, d.page, d.title]), [[2, 1, 'title_recomend_watch'], [2, 2, 'title_recomend_watch']]);
  assert.deepStrictEqual(empty, [{ status: 404 }]);
});

// --- DMCA-список CUB не действует (spec tmdb-access, design.md disable-dmca-block) ---

test('dmca list before and after start reads false', () => {
  const c = load();
  assert.strictEqual(c.ctx.lampa_settings.dcma, false);
  c.ctx.lampa_settings.dcma = [DMCA_ENTRY];
  assert.strictEqual(c.ctx.lampa_settings.dcma, false);
  assert.deepStrictEqual(c.noty, []);
  assert.deepStrictEqual(c.error, []);
});

test('dmca not disabled: noty and error', () => {
  for (const settings of [Object.freeze({ dcma: [DMCA_ENTRY] }), null]) {
    const c = load({ settings });
    const noty = c.noty.filter((t) => t.startsWith('DMCA-блокировка не отключена'));
    assert.strictEqual(noty.length, 1, JSON.stringify(c.noty));
    const errors = c.error.filter((args) => args[0] === 'kp-reactions-fix: DMCA block not disabled');
    assert.strictEqual(errors.length, 1, JSON.stringify(c.error));
    assert.strictEqual(c.ctx.Lampa.Api.sources.KP.__reactions_patched, true);
  }
});

// --- Список CUB «смотреть на Кинопоиске» отключён (spec tmdb-access, design.md disable-kinopoisk-redirect) ---

test('kinopoisk list disabled before app start', () => {
  const c = load();
  assert.strictEqual(c.ctx.lampa_settings.disable_features.kinopoisk, true);
  assert.deepStrictEqual(c.noty, []);
  assert.deepStrictEqual(c.error, []);
});

test('kinopoisk list not disabled: noty and error', () => {
  for (const over of [{ launched: 1 }, { settings: null }]) {
    const c = load(over);
    const noty = c.noty.filter((t) => t.startsWith('Кнопка «Смотреть на Кинопоиске» не отключена: '));
    assert.strictEqual(noty.length, 1, JSON.stringify(c.noty));
    const errors = c.error.filter((args) => args[0] === 'kp-reactions-fix: Kinopoisk list not disabled');
    assert.strictEqual(errors.length, 1, JSON.stringify(c.error));
    assert.strictEqual(c.ctx.Lampa.Api.sources.KP.__reactions_patched, true);
  }
});

// --- Закладки: одна карточка тайтла из разных источников (spec favorites-across-sources) ---

const LIST_TMDB = { id: 120911, source: 'tmdb', name: 'Список смертников', imdb_id: 'tt11743610', first_air_date: '2022-06-30' };
const LIST_KP = { id: 'KP_4396199', source: 'KP', name: 'Список смертников', kinopoisk_id: 4396199, imdb_id: 'tt11743610', first_air_date: '2022-06-30' };
const THRONES_TMDB = { id: 1399, source: 'tmdb', name: 'Игра престолов', imdb_id: 'tt0944947', first_air_date: '2011-04-17' };
const LIFE_KP = { id: 'KP_5', source: 'KP', name: 'Жизнь заново', imdb_id: '' };
const LIFE_KP2 = { id: 'KP_6', source: 'KP', name: 'Жизнь заново' };
const LIFE_TMDB = { id: 318582, source: 'tmdb', name: 'Жизнь заново', imdb_id: 'tt0318582' };
const FIGHT_TMDB = { id: 550, source: 'tmdb', title: 'Бойцовский клуб', imdb_id: 'tt0137523', release_date: '1999-10-15' };
const FAVORITE_FNS = ['Favorite.check', 'Favorite.toggle', 'Favorite.remove', 'Account.Bookmarks.get'];
const FAVORITES_WARN = 'kp-reactions-fix: favorites:';
const mark = (type, data) => ({ type, data });
const fnAt = (lampa, path) => path.split('.').reduce((obj, key) => obj && obj[key], lampa);

function favs(bookmarks, over) {
  return load(Object.assign({ open: false, bookmarks }, over));
}

test('book list shows one card per imdb', () => {
  const c = favs([mark('book', LIST_KP), mark('book', THRONES_TMDB), mark('book', LIST_TMDB)]);
  const L = c.ctx.Lampa;
  assert.deepStrictEqual(recIdsOf(L.Favorite.get({ type: 'book' })), [120911, 1399]);
  assert.deepStrictEqual(recIdsOf(L.Account.Bookmarks.get({ type: 'book' })), [120911, 1399]);
  assert.deepStrictEqual(c.warn, []);
  assert.deepStrictEqual(c.error, []);
});

test('card without imdb kept', () => {
  const c = favs([mark('book', LIFE_KP), mark('book', LIFE_KP2), mark('book', LIFE_TMDB)]);
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Favorite.get({ type: 'book' })), ['KP_5', 'KP_6', 318582]);
});

test('dup in other type kept', () => {
  const c = favs([mark('book', LIST_TMDB), mark('like', LIST_KP)]);
  const F = c.ctx.Lampa.Favorite;
  assert.deepStrictEqual(recIdsOf(F.get({ type: 'book' })), [120911]);
  assert.deepStrictEqual(recIdsOf(F.get({ type: 'like' })), ['KP_4396199']);
});

test('check finds same imdb other source', () => {
  const c = favs([mark('book', LIST_TMDB)]);
  const F = c.ctx.Lampa.Favorite;
  const found = F.check(LIST_KP);
  assert.strictEqual(found.book, true);
  assert.strictEqual(found.any, true);
  assert.strictEqual(found.like, false);
  assert.strictEqual(found.history, false);
  assert.strictEqual(F.check(LIFE_KP).any, false);
});

test('check finds pair despite own history', () => {
  const c = favs([mark('book', LIST_TMDB)], { history: [LIST_KP] });
  const found = c.ctx.Lampa.Favorite.check(LIST_KP);
  assert.strictEqual(found.history, true);
  assert.strictEqual(found.book, true);
  assert.strictEqual(found.any, true);
});

test('toggle removes all records of imdb', () => {
  const c = favs([mark('book', LIST_KP), mark('book', THRONES_TMDB), mark('book', LIST_TMDB)]);
  assert.strictEqual(c.ctx.Lampa.Favorite.toggle('book', LIST_TMDB), false);
  assert.deepStrictEqual(c.toggles, [['book', 'KP_4396199']]);
  assert.deepStrictEqual(c.removes, [['book', 120911]]);
});

test('toggle does not add second record', () => {
  const c = favs([mark('book', LIST_TMDB)], { history: [LIST_KP] });
  assert.strictEqual(c.ctx.Lampa.Favorite.toggle('book', LIST_KP), false);
  assert.deepStrictEqual(c.toggles, [['book', 120911]]);
  assert.deepStrictEqual(c.removes, []);
});

test('exclusive mark moves on paired record', () => {
  const c = favs([mark('look', LIST_TMDB)]);
  const F = c.ctx.Lampa.Favorite;
  assert.strictEqual(F.toggle('viewed', LIST_KP), true);
  assert.deepStrictEqual(c.toggles, [['viewed', 120911]]);
  // «Закладки» — не метка: пара в метке её не перенаправляет.
  assert.strictEqual(F.toggle('book', LIST_KP), true);
  assert.deepStrictEqual(c.toggles, [['viewed', 120911], ['book', 'KP_4396199']]);
  assert.deepStrictEqual(c.removes, []);
});

test('recs with tmdb and kp pair in history', () => {
  const c = recs({ history: [KP_FIGHT, FIGHT_TMDB], recsMovie: [recMovie(550), recMovie(551)] });
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Favorite.get({ type: 'history' })), [550]);
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Recomends.get('movie')), [551]);
  assert.deepStrictEqual(c.get, []);
});

test('no sync passes to core', () => {
  const c = favs([mark('book', LIST_KP), mark('book', LIST_TMDB), mark('like', LIST_TMDB)], { sync: false });
  const L = c.ctx.Lampa;
  const F = L.Favorite;
  const raw = () => {
    assert.deepStrictEqual(recIdsOf(F.get({ type: 'book' })), ['KP_4396199', 120911]);
    assert.deepStrictEqual(recIdsOf(L.Account.Bookmarks.get({ type: 'book' })), ['KP_4396199', 120911]);
    assert.strictEqual(F.check(LIST_KP).like, false);
  };
  raw();
  assert.strictEqual(F.toggle('like', LIST_KP), true);
  assert.deepStrictEqual(c.toggles, [['like', 'KP_4396199']]);
  c.sync = true;
  assert.deepStrictEqual(recIdsOf(F.get({ type: 'book' })), [120911]);
  assert.strictEqual(F.check(LIST_KP).like, true);
  c.sync = false;
  raw();
  assert.deepStrictEqual(c.removes, []);
  assert.strictEqual(c.warn.filter((w) => String(w[0]).startsWith(FAVORITES_WARN)).length, 1, JSON.stringify(c.warn));
  assert.deepStrictEqual(c.error, []);
});

test('missing favorites fn fails visibly', () => {
  for (const drop of FAVORITE_FNS) {
    const c = favs([mark('book', LIST_KP), mark('book', LIST_TMDB)], { drop: [drop] });
    assert.strictEqual(c.noty.length, 1, drop);
    assert.ok(c.noty[0].startsWith('Закладки из разных источников не сведены'), c.noty[0]);
    assert.ok(c.noty[0].includes('Lampa.' + drop), c.noty[0]);
    assert.strictEqual(c.error.length, 1, drop);
    assert.ok(c.error[0].join(' ').includes('Lampa.' + drop), JSON.stringify(c.error));
    for (const path of FAVORITE_FNS.filter((p) => p !== drop)) {
      assert.strictEqual(fnAt(c.ctx.Lampa, path), c.originals[path], drop + ': ' + path);
    }
  }
});

// --- Ряды новинок на Главной KP (spec kp-main-new-release-rows) ---

// Таблица рядов новинок (spec, «Ряды новинок вместо рядов kp_source»); TODAY — 2026 год, id жанров — GENRES.
const newUrl = (type, genre) => 'api/v2.2/films?order=NUM_VOTE&type=' + type + '&yearFrom=2025&yearTo=2026' + (genre ? '&genres=' + genre : '');
const NEW_ROWS = [
  ['Топ новинок: фильмы', 'FILM'], ['Топ новинок: сериалы', 'TV_SERIES'], ['Топ новинок: мини-сериалы', 'MINI_SERIES'],
  ['Новые комедии', 'FILM', 13], ['Новые ужасы', 'FILM', 17], ['Новая фантастика', 'FILM', 6], ['Новые боевики', 'FILM', 11],
  ['Новые триллеры', 'FILM', 1], ['Новые мультфильмы', 'FILM', 18], ['Новые семейные фильмы', 'FILM', 19],
  ['Новые детективные сериалы', 'TV_SERIES', 5], ['Новые комедийные сериалы', 'TV_SERIES', 13], ['Новые драматические сериалы', 'TV_SERIES', 2],
].map(([title, type, genre]) => ({ title, url: newUrl(type, genre) }));
const rowTitles = (from, to) => NEW_ROWS.slice(from, to).map((r) => r.title);
const portionTitles = (got) => got.map((p) => (p === 'end' ? p : titlesOf(p)));

// Главная с рядами новинок и рекомендациями обоих типов. answers — ответ KP.list 1-й страницы по
// заголовку ряда: массив карточек, 'error' или 'never'; ряд новинок без ответа в answers — одна своя
// карточка film(<заголовок>), 5 страниц. Заголовок ряда «Сейчас смотрят» — ответ 1-й страницы его
// коллекции, если ряда нет в parts; прочие страницы коллекций пусты.
function newHome(answers, over) {
  return home(Object.assign({ recs: BOTH_RECS, pages: newPages(answers) }, over));
}

// Ответы KP.list Главной newHome.
function newPages(answers) {
  const own = NEW_ROWS.concat([{ title: MOVIES_ROW, url: MOVIES_URL }, { title: SERIES_ROW, url: SERIES_URL }]);
  const byUrl = Object.fromEntries(own.map((r) => [r.url, r.title]));
  return (url, page) => {
    const title = byUrl[url];
    if (!title) return NO_RESULTS;
    const collection = url === MOVIES_URL || url === SERIES_URL;
    const a = answers && title in answers && page === 1 ? answers[title] : collection ? [] : [film(title, '2026')];
    return Array.isArray(a) ? { results: a, url, page, total_pages: 5 } : a;
  };
}

// Подгрузка Главной до «больше нет»: порции по вызовам, «больше нет» — 'end'. Только синхронные ответы.
function drain(c) {
  const got = [];
  let more = true;
  while (more) {
    more = false;
    c.next((rows) => { got.push(plain(rows)); more = true; }, () => got.push('end'));
  }
  return got;
}
const newRowCalls = (c) => c.list.filter((l) => NEW_ROWS.some((r) => r.url === l.url));

test('kp rows replaced', () => {
  const seasons = [{ season: 2, card: { id: 902, name: 'Сериал 902', first_air_date: '2020-01-01' } }];
  const c = newHome(undefined, { news: { stale: null, results: [recMovie(901)], seasons } });
  assert.strictEqual(c.mains, 0);
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, 'Новинки на торрентах', 'Новые сезоны на торрентах', REC_MOVIES, REC_SERIES]);
  const firstPages = c.list.filter((l) => l.page === 1 && (l.url === MOVIES_URL || l.url === SERIES_URL));
  assert.deepStrictEqual(firstPages, [{ url: MOVIES_URL, page: 1 }, { url: SERIES_URL, page: 1 }]);
  assert.strictEqual(drain(c)[0][0].title, NEW_ROWS[0].title);
});

test('new release row url', () => {
  const c = newHome();
  const rows = drain(c).slice(0, -1).flat();
  assert.deepStrictEqual(rows.map((r) => [r.title, r.url, r.total_pages]), NEW_ROWS.map((r) => [r.title, r.url, 5]));
  assert.strictEqual(rows.find((r) => r.title === 'Новые ужасы').url, 'api/v2.2/films?order=NUM_VOTE&type=FILM&yearFrom=2025&yearTo=2026&genres=17');
  const more = fullList(c, NEW_ROWS[1].url, 2);
  assert.deepStrictEqual(more.asked, [2]);
  assert.deepStrictEqual(more.got, [{ results: [plain(film(NEW_ROWS[1].title, '2026'))], url: NEW_ROWS[1].url, page: 2, total_pages: 5 }]);
});

test('now watching card not repeated', () => {
  const first = film('Первый', '2026');
  const second = film('Второй', '2025');
  const c = newHome({ [NEW_ROWS[0].title]: [first, AVATAR, second] });
  assert.deepStrictEqual(names(drain(c)[0][0]), [first.title, second.title]);
});

test('repeat across portions removed', () => {
  const twice = film('Дважды', '2026');
  const cartoon = film('Мульт', '2026');
  const c = newHome({ [NEW_ROWS[0].title]: [twice], 'Новые мультфильмы': [twice, cartoon] });
  const got = drain(c);
  assert.deepStrictEqual(names(got[0][0]), [twice.title]);
  assert.deepStrictEqual(names(got[1].find((r) => r.title === 'Новые мультфильмы')), [cartoon.title]);
});

test('row of repeats dropped', () => {
  const top = film('Топ', '2026');
  const c = newHome({ [NEW_ROWS[0].title]: [top], 'Новые семейные фильмы': [top] });
  assert.deepStrictEqual(portionTitles(drain(c).slice(1)), [rowTitles(5, 9), rowTitles(10, 13), 'end']);
});

test('rows in portions of five', () => {
  const c = newHome();
  assert.deepStrictEqual(newRowCalls(c), []);
  const first = [];
  c.next((rows) => first.push(titlesOf(plain(rows))), () => {});
  assert.deepStrictEqual(first, [rowTitles(0, 5)]);
  assert.deepStrictEqual(newRowCalls(c).map((l) => [l.url, l.page]), NEW_ROWS.slice(0, 5).map((r) => [r.url, 1]));
  assert.deepStrictEqual(portionTitles(drain(c)), [rowTitles(5, 10), rowTitles(10, 13), 'end']);
});

test('empty portion loads next', () => {
  const top = film('Топ', '2026');
  const repeats = Object.fromEntries(rowTitles(5, 10).map((t) => [t, [top]]));
  const c = newHome(Object.assign({ [NEW_ROWS[0].title]: [top] }, repeats));
  assert.deepStrictEqual(portionTitles(drain(c).slice(1)), [rowTitles(10, 13), 'end']);
});

test('short first portion padded', () => {
  const c = newHome({ [MOVIES_ROW]: 'error', [SERIES_ROW]: 'error' }, { parts: [], recs: [] });
  assert.deepStrictEqual(c.home.map(titlesOf), [rowTitles(0, 5)]);
  assert.deepStrictEqual(titlesOf(drain(c)[0]), rowTitles(5, 10));
});

test('empty main calls onerror', () => {
  const answers = Object.fromEntries(NEW_ROWS.map((r) => [r.title, 'error']).concat([[MOVIES_ROW, 'error'], [SERIES_ROW, 'error']]));
  const c = newHome(answers, { parts: [], recs: [] });
  assert.deepStrictEqual([c.home, c.empty], [[], 1]);
});

test('failed and late rows warn', () => {
  const c = newHome({ [NEW_ROWS[1].title]: 'error', 'Новые ужасы': 'never' });
  const got = [];
  c.next((rows) => got.push(titlesOf(plain(rows))), () => got.push('end'));
  assert.deepStrictEqual(got, []);
  assert.deepStrictEqual(c.timers.map((t) => t.ms), [5000]);
  c.fireMs(5000);
  assert.deepStrictEqual(got, [[NEW_ROWS[0].title, NEW_ROWS[2].title, NEW_ROWS[3].title]]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', NEW_ROWS[1].title, 'failed'), JSON.stringify(c.warn));
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'Новые ужасы', 'timeout'), JSON.stringify(c.warn));
});

test('missing genre warns', () => {
  const c = newHome({}, { genres: GENRES.filter((g) => g.title !== 'семейный') });
  const rows = drain(c).slice(0, -1).flat();
  assert.deepStrictEqual(rows.map((r) => r.title), NEW_ROWS.map((r) => r.title).filter((t) => t !== 'Новые семейные фильмы'));
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'Новые семейные фильмы', 'семейный'), JSON.stringify(c.warn));
  assert.deepStrictEqual([c.noty, c.error], [[], []]);
});

// Жанровых рядов нет, ряды «Топ новинок» на месте, уведомление и ошибка с причиной.
function assertTopRowsOnly(c, reason) {
  assert.deepStrictEqual(portionTitles(drain(c)), [rowTitles(0, 3), 'end']);
  assert.strictEqual(c.noty.length, 1);
  assert.ok(c.noty[0].includes('Ряды новинок не построены'), c.noty[0]);
  assert.strictEqual(c.error.length, 1);
  assert.ok(c.error[0].join(' ').includes(reason), JSON.stringify(c.error));
}

test('no kp menu keeps top rows', () => {
  assertTopRowsOnly(newHome({}, { drop: ['Api.sources.KP.menu'] }), 'Lampa.Api.sources.KP.menu');
});

test('empty kp menu noty', () => {
  assertTopRowsOnly(newHome({}, { genres: [] }), 'KP.menu');
});

test('late kp menu noty', () => {
  const c = newHome({}, { genres: 'never' });
  assert.strictEqual(c.home.length, 0);
  assert.deepStrictEqual(c.timers.map((t) => t.ms), [5000]);
  c.fireMs(5000);
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES]);
  assertTopRowsOnly(c, 'KP.menu');
});

test('other rows unchanged', () => {
  const old = [INTERSTELLAR, film('Начало', '2010')];
  const c = newHome({ [NEW_ROWS[0].title]: old });
  const got = drain(c);
  const answer = (r, results) => ({ results: plain(results), url: r.url, page: 1, total_pages: 5, title: r.title });
  assert.deepStrictEqual(got[0], [answer(NEW_ROWS[0], old)].concat(NEW_ROWS.slice(1, 5).map((r) => answer(r, [film(r.title, '2026')]))));
});

test('now watching page 1 failed warns', () => {
  for (const broken of ['error', 'never']) {
    const c = newHome({ [SERIES_ROW]: broken }, { parts: [HOME[0]] });
    if (broken === 'never') {
      assert.strictEqual(c.home.length, 0, broken);
      c.fireMs(5000);
    }
    assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, REC_MOVIES, REC_SERIES], broken);
    assert.ok(warnedWith(c, SERIES_ROW, broken === 'error' ? 'failed' : 'timeout'), broken + ' ' + JSON.stringify(c.warn));
    assert.deepStrictEqual([c.noty, c.error], [[], []], broken);
  }
});

test('both now watching failed, noty', () => {
  const c = newHome({ [MOVIES_ROW]: 'error', [SERIES_ROW]: 'error' }, { parts: [] });
  assert.deepStrictEqual(titlesOf(c.home[0]).slice(0, 2), [REC_MOVIES, REC_SERIES]);
  assert.strictEqual(c.noty.length, 1);
  assert.ok(c.noty[0].includes('Ряды новинок не построены'), c.noty[0]);
  assert.strictEqual(c.error.length, 1);
  assert.ok(c.error[0].join(' ').includes(MOVIES_ROW), JSON.stringify(c.error));
});

// --- Случайная страница ряда новинок (design.md kp-new-rows-rotation, решение 1) ---

const FAMILY = 'Новые семейные фильмы';
const SCARY = 'Новые ужасы';
const urlOf = (title) => NEW_ROWS.find((r) => r.title === title).url;
// Math.random по рядам новинок в порядке таблицы: у ряда title — value, у прочих 0 (страница 1).
const pickFor = (title, value) => NEW_ROWS.map((r) => (r.title === title ? value : 0));
// Страницы, которые запросил ряд title.
const askedPages = (c, title) => c.list.filter((l) => l.url === urlOf(title)).map((l) => l.page);
// Ряд новинок по заголовку в порциях drain().
const newRow = (got, title) => got.filter(Array.isArray).flat().find((r) => r.title === title);

// Главная newHome, где ряд title отвечает по страницам: byPage[n] — карточки страницы n, 'error' или
// 'never', нет — пустые results; total — total_pages его ответов.
function pagedHome(title, total, byPage, over) {
  const other = newPages();
  const pages = (url, page) => {
    if (url !== urlOf(title)) return other(url, page);
    const a = byPage[page] || [];
    return Array.isArray(a) ? { results: a, url, page, total_pages: total } : a;
  };
  return newHome({}, Object.assign({ pages }, over));
}

test('random page used', () => {
  const scary = [film('Страх', '2026'), film('Ужас', '2025')];
  for (const [value, page] of [[0, 1], [0.2, 2], [0.5, 3], [0.99, 5]]) {
    const c = pagedHome(SCARY, 5, { [page]: scary }, { random: pickFor(SCARY, value) });
    const got = drain(c);
    assert.ok(newRow(got, SCARY), value + ' ' + JSON.stringify(portionTitles(got)));
    assert.deepStrictEqual(names(newRow(got, SCARY)), scary.map((x) => x.title), String(value));
    assert.deepStrictEqual(askedPages(c, SCARY), [page], String(value));
  }
});

test('short row repicks page', () => {
  const family = [film('Семья', '2026')];
  const c = pagedHome(FAMILY, 2, { 2: family }, { random: pickFor(FAMILY, 0.7) });
  const got = drain(c);
  assert.ok(newRow(got, FAMILY), JSON.stringify(portionTitles(got)));
  assert.deepStrictEqual(names(newRow(got, FAMILY)), family.map((x) => x.title));
  assert.deepStrictEqual(askedPages(c, FAMILY), [4, 2]);
});

test('repick failure warns', () => {
  for (const broken of ['error', 'never']) {
    const c = pagedHome(FAMILY, 2, { 2: broken }, { random: pickFor(FAMILY, 0.7) });
    const got = [];
    const pull = () => c.next((rows) => got.push(titlesOf(plain(rows))), () => got.push('end'));
    pull();
    pull();
    if (broken === 'never') c.fireMs(5000);
    pull();
    pull();
    assert.deepStrictEqual(got, [rowTitles(0, 5), rowTitles(5, 9), rowTitles(10, 13), 'end'], broken);
    assert.deepStrictEqual(askedPages(c, FAMILY), [4, 2], broken);
    assert.ok(warnedWith(c, 'kp-reactions-fix:', FAMILY, broken === 'error' ? 'failed' : 'timeout'), broken + ' ' + JSON.stringify(c.warn));
  }
});

test('known total pages narrows pick', () => {
  const family = [film('Семья', '2026')];
  const c = pagedHome(FAMILY, 2, { 2: family }, { random: pickFor(FAMILY, 0.7).concat(pickFor(FAMILY, 0.9)) });
  drain(c);
  const from = c.list.length;
  const again = { next: c.ctx.Lampa.Api.sources.KP.main({}, () => {}, () => {}) };
  const got = drain(again);
  assert.deepStrictEqual(names(newRow(got, FAMILY)), family.map((x) => x.title));
  assert.deepStrictEqual(c.list.slice(from).filter((l) => l.url === urlOf(FAMILY)).map((l) => l.page), [2]);
});

// ---- Метка сезона (spec card-season-badge) ----

// Ответы tv/<id> сняты с приставки 2026-11-27 (design.md season-complete-badge, решение 4).
const episode = (season_number, episode_number) => ({ season_number, episode_number, air_date: '2026-11-20' });
const tvInfo = (last, next, counts) => ({
  last_episode_to_air: last,
  next_episode_to_air: next,
  seasons: Object.entries(counts).map(([n, episode_count]) => ({ season_number: +n, episode_count })),
});
const TULSA = tvInfo(episode(4, 6), episode(4, 7), { 3: 9, 4: 10 });
const GANGSTERLAND = tvInfo(episode(2, 10), null, { 1: 8, 2: 10, 3: 0 });
const THREE_BODY = tvInfo(episode(1, 8), episode(2, 1), { 1: 8, 2: 0 });
const tmdbShow = (id, source) => ({ id, source: source || 'tmdb', type: 'tv', name: 'Король Талсы', original_name: 'Tulsa King' });
const kpShow = (over) => Object.assign({ id: 'KP_1', source: 'KP', type: 'tv', imdb_id: GENTLEMEN.imdb_id, title: GENTLEMEN.title, original_title: GENTLEMEN.original_title, first_air_date: '2024' }, over);

// Карточка ядра с .card__view: метки — в badges.
function seasonCard(data) {
  const badges = [];
  const view = { appendChild(el) { badges.push(el); } };
  return { data, badges, html: { querySelector: (sel) => (sel === '.card__view' ? view : null) } };
}

// Карточка стала видимой: ядро зовёт Card.onVisible с карточкой в this.
function visible(c, card) {
  c.ctx.Lampa.Maker.map('Card').Card.onVisible.call(card);
  return card;
}

const badgeTexts = (card) => card.badges.map((b) => b.textContent);
const badgeKind = (card) => card.badges[0].className;

function badgeFor(tv, data) {
  const c = load({ open: false, tv });
  return { c, card: visible(c, seasonCard(data || tmdbShow(153312))) };
}

test('season airing badge', () => {
  const { c, card } = badgeFor(TULSA);
  assert.deepStrictEqual(badgeTexts(card), ['S4 6/10']);
  assert.ok(badgeKind(card).includes('card__season--airing'), badgeKind(card));
  assert.deepStrictEqual(c.tv, [{ url: 'tv/153312', cache: { life: DAY_MIN } }]);
  assert.strictEqual(c.styles.length, 1);
});

test('season complete badge', () => {
  const { card } = badgeFor(GANGSTERLAND);
  assert.deepStrictEqual(badgeTexts(card), ['S2 ✓']);
  assert.ok(badgeKind(card).includes('card__season--done'), badgeKind(card));
});

test('next season announced complete', () => {
  const { card } = badgeFor(THREE_BODY);
  assert.deepStrictEqual(badgeTexts(card), ['S1 ✓']);
});

test('season total unknown', () => {
  const { card } = badgeFor(tvInfo(episode(3, 2), null, { 3: 0 }));
  assert.deepStrictEqual(badgeTexts(card), ['S3 2']);
  assert.ok(badgeKind(card).includes('card__season--airing'), badgeKind(card));
});

test('movie card no badge no request', () => {
  const c = load({ open: false, tv: TULSA });
  const movies = [
    { id: 'KP_2', source: 'KP', type: 'movie', title: 'Зверь', original_title: 'The Beast', imdb_id: 'tt1' },
    { id: 77338, source: 'tmdb', title: '1+1', original_title: 'Intouchables' },
    kp(3, { title: 'Зверь', original_title: 'The Beast' }),
  ].map((data) => visible(c, seasonCard(data)));
  assert.deepStrictEqual(movies.map(badgeTexts), [[], [], []]);
  assert.deepStrictEqual([c.tv, c.get], [[], []]);
});

test('series without aired episode no badge', () => {
  const { c, card } = badgeFor(tvInfo(null, episode(1, 1), { 1: 8 }));
  assert.deepStrictEqual(badgeTexts(card), []);
  assert.ok(warnedWith(c, 'no last episode', '153312'), JSON.stringify(c.warn));
});

test('kp card badge via resolveTitle', () => {
  // Карточка «Избранного» без type — сериал по original_name. Каждая в своём load(): memo KP:KP_1.
  for (const data of [kpShow(), kpShow({ type: undefined, original_name: GENTLEMEN.original_title })]) {
    const c = load({ open: false, find: FIND_BOTH, tv: (id) => (id === 236235 ? TULSA : 'error') });
    const card = visible(c, seasonCard(data));
    assert.deepStrictEqual(c.get.map((g) => g.url), ['find/tt13210838?external_source=imdb_id'], data.type);
    assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/236235'], data.type);
    assert.deepStrictEqual(badgeTexts(card), ['S4 6/10'], data.type);
  }
  const c = load({ open: false, search: { results: [LIFE_TV] }, tv: (id) => (id === 318582 ? TULSA : 'error') });
  const life = kp(4, { title: LIFE_TV.name, original_title: LIFE_TV.name, original_name: LIFE_TV.original_name, first_air_date: LIFE_TV.first_air_date });
  const card = visible(c, seasonCard(life));
  assert.deepStrictEqual(c.get.map((g) => g.url), ['search/tv?query=' + q('Жизнь заново') + '&first_air_date_year=2026']);
  assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/318582']);
  assert.deepStrictEqual(badgeTexts(card), ['S4 6/10']);
});

test('core source card badge without search', () => {
  for (const source of ['tmdb', 'cub']) {
    const { c, card } = badgeFor(GANGSTERLAND, tmdbShow(247718, source));
    assert.deepStrictEqual(c.get, [], source);
    assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/247718'], source);
    assert.deepStrictEqual(badgeTexts(card), ['S2 ✓'], source);
  }
});

test('kp title not found grey badge', () => {
  const c = load({ open: false, tv: TULSA });
  const card = visible(c, seasonCard(kpShow({ imdb_id: '', title: 'Невский', original_title: 'Невский', first_air_date: '2015' })));
  assert.deepStrictEqual(badgeTexts(card), ['S ?']);
  assert.ok(badgeKind(card).includes('card__season--unknown'), badgeKind(card));
  assert.ok(warnedWith(c, 'Невский'), JSON.stringify(c.warn));
  assert.deepStrictEqual(c.tv, []);
});

test('kp title search failed grey badge once', () => {
  const failures = { find: { find: 'error' }, search: { find: NOT_FOUND, search: 'error' } };
  for (const [name, over] of Object.entries(failures)) {
    const c = load(Object.assign({ open: false, tv: TULSA }, over));
    const first = visible(c, seasonCard(kpShow()));
    const asked = c.get.length;
    const again = visible(c, seasonCard(kpShow()));
    assert.deepStrictEqual([badgeTexts(first), badgeTexts(again)], [['S ?'], ['S ?']], name);
    assert.ok(c.warn.length > 0, name);
    assert.strictEqual(c.get.length, asked, name);
    assert.deepStrictEqual(c.tv, [], name);
  }
});

test('repeat visible no new request', () => {
  const c = load({ open: false, find: FIND_BOTH, tv: TULSA });
  const cards = [tmdbShow(153312), kpShow()].map((data) => visible(c, seasonCard(data)));
  cards.forEach((card) => visible(c, card));
  const twins = [tmdbShow(153312), kpShow()].map((data) => visible(c, seasonCard(data)));
  assert.deepStrictEqual(cards.concat(twins).map(badgeTexts), Array(4).fill(['S4 6/10']));
  assert.strictEqual(c.get.length, 1);
  assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/153312', 'tv/236235']);
});

test('same card id two cards one request', () => {
  const c = load({ open: false, defer: true, find: FIND_BOTH, tv: TULSA });
  const one = visible(c, seasonCard(kpShow()));
  const two = visible(c, seasonCard(kpShow()));
  assert.deepStrictEqual([badgeTexts(one), badgeTexts(two)], [[], []]);
  c.late.splice(0).forEach((fn) => fn());
  assert.strictEqual(c.get.length, 1);
  assert.strictEqual(c.tv.length, 1);
  assert.deepStrictEqual([badgeTexts(one), badgeTexts(two)], [['S4 6/10'], ['S4 6/10']]);
});

test('tv details failed grey badge once', () => {
  const { c, card } = badgeFor('error');
  const again = visible(c, seasonCard(tmdbShow(153312)));
  assert.deepStrictEqual([badgeTexts(card), badgeTexts(again)], [['S ?'], ['S ?']]);
  assert.ok(badgeKind(card).includes('card__season--unknown'), badgeKind(card));
  assert.ok(warnedWith(c, 'tv details failed', '153312'), JSON.stringify(c.warn));
  assert.strictEqual(c.tv.length, 1);
});

test('missing card hook fails visibly', () => {
  for (const [drop, fn] of [['Maker.map', 'Lampa.Maker.map'], ['Maker.Card.Card.onVisible', 'Card.onVisible']]) {
    const c = load({ open: false, drop: [drop] });
    assert.strictEqual(c.noty.length, 1, drop);
    assert.ok(c.noty[0].includes(fn), c.noty[0]);
    assert.strictEqual(c.error.length, 1, drop);
    assert.ok(c.error[0].join(' ').includes(fn), JSON.stringify(c.error));
    assert.strictEqual(c.ctx.Lampa.Favorite.__kp_merged, true, drop);
  }
});

test('core onVisible still runs', () => {
  const c = load({ open: false, tv: TULSA });
  const series = visible(c, seasonCard(tmdbShow(153312)));
  const movie = visible(c, seasonCard({ id: 77338, source: 'tmdb', title: '1+1' }));
  assert.deepStrictEqual(c.visible, [series, movie]);
});

// --- Свежесть базы JacRed (spec jacred-freshness, design.md jacred-stale-warning) ---

const HOUR_MS = 3600 * 1000;
const pad2 = (n) => String(n).padStart(2, '0');
// Время базы в формате /lastupdatedb JacRed: dd.MM.yyyy HH:mm в UTC (design.md, наблюдения).
function jacredTime(ms) {
  const d = new Date(ms);
  return pad2(d.getUTCDate()) + '.' + pad2(d.getUTCMonth() + 1) + '.' + d.getUTCFullYear() + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
}
const logged = (list, msg) => list.filter((a) => a[0] === msg);
const jacredNoty = (c) => c.noty.filter((t) => t.startsWith('База торрентов') || t.startsWith('Свежесть базы торрентов'));

// Экран «Торренты» открыт: ядро шлёт activity init компонента torrents (design.md, наблюдения).
function openTorrents(c) {
  c.listeners.activity({ type: 'init', component: 'torrents' });
}

test('fresh jacred db: no notice', () => {
  for (const hours of [1, 47]) {
    const c = load({ open: false, jacred: hours });
    openTorrents(c);
    assert.deepStrictEqual(plain(c.jacred), [{ url: 'http://127.0.0.1:9117/lastupdatedb', timeout: 5000 }], String(hours));
    assert.deepStrictEqual(jacredNoty(c), [], String(hours));
    assert.deepStrictEqual(c.error, [], String(hours));
    assert.deepStrictEqual(logged(c.warn, 'kp-reactions-fix: JacRed DB stale'), [], String(hours));
  }
});

test('stale jacred db: notice with days and time', () => {
  for (const [hours, days] of [[49, 2], [2 * 24 + 20, 2], [3 * 24 + 5, 3]]) {
    const c = load({ open: false, jacred: hours });
    openTorrents(c);
    const since = jacredTime(at(TODAY) - hours * HOUR_MS);
    assert.deepStrictEqual(jacredNoty(c), ['База торрентов не обновлялась ' + days + ' дн. (с ' + since + ' UTC): новых раздач в поиске нет'], String(hours));
    assert.strictEqual(logged(c.warn, 'kp-reactions-fix: JacRed DB stale').length, 1, JSON.stringify(c.warn));
    assert.deepStrictEqual(c.error, [], String(hours));
  }
});

test('jacred checked once per torrents open', () => {
  const c = load({ open: false, jacred: 3 * 24 });
  openTorrents(c);
  c.listeners.activity({ type: 'create', component: 'torrents' });
  c.listeners.activity({ type: 'start', component: 'torrents' });
  c.listeners.activity({ type: 'init', component: 'main' });
  c.listeners.activity({ type: 'start', component: 'main' });
  openTorrents(c);
  assert.strictEqual(c.jacred.length, 2, JSON.stringify(c.jacred));
  assert.strictEqual(jacredNoty(c).length, 2, JSON.stringify(c.noty));
});

test('jacred failed or bad answer: noty and error', () => {
  for (const [jacred, reason] of [[{ status: 0, statusText: 'error' }, 'HTTP 0 error'], [{}, 'undefined'], [{ lastupdatedb: 'x' }, 'x']]) {
    const c = load({ open: false, jacred });
    openTorrents(c);
    const noty = jacredNoty(c);
    assert.strictEqual(noty.length, 1, JSON.stringify(c.noty));
    assert.ok(noty[0].startsWith('Свежесть базы торрентов не проверена: ') && noty[0].includes(reason), noty[0]);
    const errors = logged(c.error, 'kp-reactions-fix: JacRed freshness unknown');
    assert.strictEqual(errors.length, 1, JSON.stringify(c.error));
    assert.ok(String(errors[0][1]).includes(reason), JSON.stringify(errors));
  }
});

// --- Ряд «Новинки на торрентах» (spec kp-main-torrent-news-row) ---

// Карточки ответа сервиса — TMDB-объекты без source, как их отдаёт search/movie (design.md, решение 2).
const NEWS_ROW = 'Новинки на торрентах';
const NEWS_URL = 'http://127.0.0.1:9119/news';
const NEWS_LIST = 'torrent_news';
const NEWS_LOG = 'kp-reactions-fix: torrent news';
const NEWS_OPENED = 'kp_torrent_news_opened';
const newsFilm = (id) => ({ id, title: 'Новинка ' + id, original_title: 'News ' + id, release_date: '2026-11-01' });
const newsFilms = (n) => Array.from({ length: n }, (_, i) => newsFilm(i + 1));
const newsOf = (n, stale) => ({ stale: stale || null, results: newsFilms(n), seasons: [] });
const watchedMovie = (id) => ({ id, source: 'tmdb', title: 'Новинка ' + id });
const allTmdb = (cards) => cards.every((card) => card.source === 'tmdb');
const newsLogged = (list, ...needles) => list.some((a) => a[0].startsWith(NEWS_LOG) && needles.every((n) => a.join(' ').includes(n)));

test('torrent news row after now watching', () => {
  const c = home({ recs: [recMovie(501), recShow(502)], news: newsOf(30) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, NEWS_ROW, REC_MOVIES, REC_SERIES]);
  const r = row(c, NEWS_ROW);
  assert.deepStrictEqual(recIds(r), range(1, 20));
  assert.ok(allTmdb(r.results), JSON.stringify(r.results));
});

test('torrent news requested once', () => {
  const c = home({ news: newsOf(3) });
  drain(c);
  assert.deepStrictEqual(c.news.map((r) => r.url), [NEWS_URL]);
});

test('torrent news skips watched tmdb', () => {
  const c = home({ history: [watchedMovie(3)], news: newsOf(25) });
  const ids = recIds(row(c, NEWS_ROW));
  assert.deepStrictEqual(ids, [1, 2].concat(range(4, 18)));
  assert.strictEqual(ids[19], 21);
});

test('torrent news skips watched kp', () => {
  const news = { stale: null, results: newsFilms(3).concat([newsFilm(550)]), seasons: [] };
  const c = home({ history: [KP_FIGHT], find: findByImdb, news });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), [1, 2, 3]);
});

test('torrent news keeps movie with tv id', () => {
  const c = home({ history: [{ id: 3, source: 'tmdb', name: 'Сериал 3', number_of_seasons: 1 }], news: newsOf(5) });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), range(1, 5));
});

test('torrent news all watched: no row', () => {
  const c = home({ history: range(1, 3).map(watchedMovie), recs: [recMovie(501), recShow(502)], news: newsOf(3) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES]);
  assert.ok(newsLogged(c.warn), JSON.stringify(c.warn));
  assert.deepStrictEqual([c.noty, c.error], [[], []]);
});

test('torrent news incomplete after deadline', () => {
  const c = home({ history: [watchedMovie(3), KP_FIGHT], find: findByImdb, defer: true, news: newsOf(25) });
  assert.strictEqual(c.home.length, 0);
  c.fireMs(5000);
  const r = row(c, NEWS_ROW);
  assert.strictEqual(r.title, NEWS_ROW + ' · неполный');
  assert.deepStrictEqual(recIds(r), [1, 2].concat(range(4, 18)));
  assert.ok(newsLogged(c.warn, 'KP history'), JSON.stringify(c.warn));
});

test('torrent news more last page', () => {
  const c = home({ history: range(1, 5).map(watchedMovie), news: newsOf(45) });
  const r = fullList(c, NEWS_LIST, 3);
  assert.deepStrictEqual(r.asked, []);
  assert.strictEqual(r.got.length, 1);
  assert.deepStrictEqual(recIds(r.got[0]), range(41, 5));
  assert.deepStrictEqual([r.got[0].page, r.got[0].total_pages], [3, 3]);
  assert.ok(allTmdb(r.got[0].results), JSON.stringify(r.got[0].results));
  assert.strictEqual(c.news.length, 1);
});

test('torrent news more keeps watched', () => {
  const c = home({ history: [watchedMovie(3)], news: newsOf(25) });
  const r = fullList(c, NEWS_LIST, 1);
  assert.deepStrictEqual(recIds(r.got[0]), range(1, 20));
  assert.deepStrictEqual([r.got[0].page, r.got[0].total_pages], [1, 2]);
});

test('torrent news more fetches once when empty', () => {
  const c = load({ open: false, news: newsOf(25) });
  const first = fullList(c, NEWS_LIST, 1);
  assert.deepStrictEqual(c.news.map((r) => r.url), [NEWS_URL]);
  assert.deepStrictEqual(recIds(first.got[0]), range(1, 20));
  assert.ok(allTmdb(first.got[0].results), JSON.stringify(first.got[0].results));
  const second = fullList(c, NEWS_LIST, 2);
  assert.deepStrictEqual(recIds(second.got[0]), range(21, 5));
  assert.strictEqual(c.news.length, 1);
});

test('torrent news more fetch failed: onerror', () => {
  const c = load({ open: false, news: { status: 0, statusText: 'error' } });
  assert.deepStrictEqual(fullList(c, NEWS_LIST, 1).got, ['error']);
  assert.ok(newsLogged(c.error, 'HTTP 0 error'), JSON.stringify(c.error));
});

test('torrent news failed: noty and error', () => {
  for (const [news, reason] of [[{ status: 0, statusText: 'error' }, 'HTTP 0 error'], [{}, 'no results']]) {
    const c = home({ recs: BOTH_RECS, news });
    assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES], reason);
    assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
    assert.ok(c.noty[0].includes('Новинки на торрентах') && c.noty[0].includes(reason), c.noty[0]);
    assert.ok(!c.noty[0].includes('no seasons'), c.noty[0]);
    assert.strictEqual(c.error.length, 1, JSON.stringify(c.error));
    assert.ok(newsLogged(c.error, reason), JSON.stringify(c.error));
  }
});

test('torrent news timeout: noty and error', () => {
  const c = home({ recs: BOTH_RECS, news: 'never' });
  assert.strictEqual(c.home.length, 0);
  c.fireMs(5000);
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES]);
  assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
  assert.ok(newsLogged(c.error, 'timeout'), JSON.stringify(c.error));
});

test('torrent news empty: warn only', () => {
  const c = home({ recs: BOTH_RECS });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES]);
  assert.ok(newsLogged(c.warn, 'empty'), JSON.stringify(c.warn));
  assert.deepStrictEqual([c.noty, c.error], [[], []]);
});

test('torrent news stale title', () => {
  const c = home({ news: newsOf(3, 'no JacRed changes for 49 h') });
  assert.strictEqual(row(c, NEWS_ROW).title, NEWS_ROW + ' · устарел');
  assert.ok(newsLogged(c.warn, 'no JacRed changes for 49 h'), JSON.stringify(c.warn));
});

// --- Ряд «Новые сезоны на торрентах» (spec kp-main-torrent-seasons-row) ---

const SEASONS_ROW = 'Новые сезоны на торрентах';
const SEASONS_LIST = 'torrent_seasons';
const SEASONS_OPENED = 'kp_torrent_seasons_opened';
const seasonShow = (id) => ({ id, name: 'Сериал ' + id, original_name: 'Show ' + id, first_air_date: '2020-01-01' });
// n записей seasons: сериалы 101…, сезон 2.
const seasonEntries = (n) => Array.from({ length: n }, (_, i) => ({ season: 2, card: seasonShow(101 + i) }));
const withSeasons = (films, seasons) => ({ stale: null, results: newsFilms(films), seasons: seasonEntries(seasons) });
const seasonsRowAgain = (c) => row(c, SEASONS_ROW, c.main()[0]);

test('torrent seasons row after news', () => {
  const c = home({ recs: BOTH_RECS, news: withSeasons(30, 25) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, NEWS_ROW, SEASONS_ROW, REC_MOVIES, REC_SERIES]);
  const r = row(c, SEASONS_ROW);
  assert.deepStrictEqual(recIds(r), range(101, 20));
  assert.ok(allTmdb(r.results), JSON.stringify(r.results));
  assert.ok(r.results.every((card) => card.name && !card.title), JSON.stringify(r.results));
  assert.strictEqual(c.news.length, 1);
});

test('torrent seasons row without news row', () => {
  const c = home({ recs: BOTH_RECS, news: withSeasons(0, 5) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, SEASONS_ROW, REC_MOVIES, REC_SERIES]);
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), range(101, 5));
});

test('torrent seasons keeps watched series', () => {
  const news = { stale: null, results: [], seasons: [{ season: 6, card: seasonShow(70) }] };
  const history = [{ id: 70, source: 'tmdb', name: 'Сериал 70', number_of_seasons: 5 }];
  const c = home({ history, news, openedSeries: [{ ids: [70], s: 5, n: 6 }] });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [70]);
});

test('torrent seasons more last page', () => {
  const c = home({ news: withSeasons(0, 45), openedSeries: range(101, 5).map((id) => ({ ids: [id], s: 2, n: 2 })) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), range(106, 20));
  const r = fullList(c, SEASONS_LIST, 3);
  assert.deepStrictEqual(r.asked, []);
  assert.strictEqual(r.got.length, 1);
  assert.deepStrictEqual(recIds(r.got[0]), range(141, 5));
  assert.deepStrictEqual([r.got[0].page, r.got[0].total_pages], [3, 3]);
  assert.ok(allTmdb(r.got[0].results), JSON.stringify(r.got[0].results));
  assert.strictEqual(c.news.length, 1);
});

test('torrent seasons more fetches once when empty', () => {
  const c = load({ open: false, news: withSeasons(0, 25) });
  assert.deepStrictEqual(recIds(fullList(c, SEASONS_LIST, 1).got[0]), range(101, 20));
  assert.deepStrictEqual(recIds(fullList(c, SEASONS_LIST, 2).got[0]), range(121, 5));
  assert.deepStrictEqual(c.news.map((r) => r.url), [NEWS_URL]);
});

test('torrent seasons more without seasons: onerror', () => {
  const c = load({ open: false, news: { stale: null, results: newsFilms(5) } });
  assert.deepStrictEqual(fullList(c, SEASONS_LIST, 1).got, ['error']);
  assert.ok(newsLogged(c.error, 'no seasons'), JSON.stringify(c.error));
});

test('torrent rows service failed: one noty', () => {
  const c = home({ recs: BOTH_RECS, news: { status: 0, statusText: 'error' } });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_MOVIES, REC_SERIES]);
  assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
  assert.ok(newsLogged(c.error, 'HTTP 0 error'), JSON.stringify(c.error));
});

test('torrent seasons missing: noty, news row stays', () => {
  const c = home({ recs: BOTH_RECS, news: { stale: null, results: newsFilms(5) } });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, NEWS_ROW, REC_MOVIES, REC_SERIES]);
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), range(1, 5));
  assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
  assert.ok(c.noty[0].includes(SEASONS_ROW) && c.noty[0].includes('no seasons'), c.noty[0]);
  assert.ok(newsLogged(c.error, 'no seasons'), JSON.stringify(c.error));
});

test('torrent seasons stale title', () => {
  const c = home({ news: Object.assign(withSeasons(0, 3), { stale: 'no JacRed changes for 49 h' }) });
  assert.strictEqual(row(c, SEASONS_ROW).title, SEASONS_ROW + ' · устарел');
});

// --- Открытый сериал в ряду торрент-сезонов (spec kp-main-torrent-seasons-row) ---

test('torrent seasons opened leaves row', () => {
  const c = home({ news: withSeasons(0, 25) });
  openSource(c, 'tmdb', { id: 103, method: 'tv', imdb_id: '' });
  // 20 карточек: 101, 102, 104…121.
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [101, 102].concat(range(104, 18)));
  assert.deepStrictEqual(recIds(fullList(c, SEASONS_LIST, 1).got[0]), range(101, 20));
});

test('torrent seasons next season back', () => {
  const news = { stale: null, results: [], seasons: [{ season: 7, card: seasonShow(70) }] };
  const c = home({ news, openedSeries: [{ ids: [70], s: 6, n: 6 }], tv: aired('2026-11-10', 7) });
  assert.strictEqual(row(c, SEASONS_ROW), undefined);
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [70]);
});

test('torrent seasons watched series back after season check', () => {
  const news = { stale: null, results: [], seasons: [{ season: 6, card: seasonShow(70) }] };
  const history = [{ id: 70, source: 'tmdb', name: 'Сериал 70', number_of_seasons: 5 }];
  const c = home({ news, history, tv: aired('2026-11-10', 6) });
  assert.strictEqual(row(c, SEASONS_ROW), undefined);
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [70]);
});

// --- Открытая карточка уходит из ряда новинок (spec kp-main-torrent-news-row) ---

// Ряд новинок новой сборки Главной (c.main()).
const newsRowAgain = (c) => row(c, NEWS_ROW, c.main()[0]);

test('torrent news opened card leaves row', () => {
  const c = home({ news: newsOf(25) });
  openSource(c, 'tmdb', { id: 3, method: 'movie' });
  // 20 карточек: 1, 2, 4…21.
  assert.deepStrictEqual(recIds(newsRowAgain(c)), [1, 2].concat(range(4, 18)));
  assert.deepStrictEqual(recIds(fullList(c, NEWS_LIST, 1).got[0]), range(1, 20));
});

// --- Память открытых фильмов (spec kp-main-opened-movies) ---

const OPENED = 'kp_opened_movies';
const openedOf = (c) => plain(c.store[OPENED]);
const withImdb = (card, imdb) => Object.assign({}, card, { imdb_id: imdb });
const FOUND_550 = { movie_results: [{ id: 550 }], tv_results: [] };

// Карточка KP открыта: движок зовёт KP.full с id и card, как full-активность ядра. Результат — в c.done.
function openKp(c, id) {
  c.ctx.Lampa.Api.sources.KP.full({ id, method: 'movie', card: { id, source: 'KP' } }, (result) => c.done.push(result), () => {});
}

test('opened kp film remembered', () => {
  const c = load({ open: false, movie: withImdb(MOVIE, 'tt1'), find: FOUND_550 });
  openKp(c, 'KP_1');
  assert.deepStrictEqual(openedOf(c), ['KP_1', 'tt1', 550]);
  assert.strictEqual(c.done.length, 1);
});

// Ответ поиска Кинопоиска: группа type с карточками KP (kp_source.js, год — строкой).
const kpGroup = (type, ...results) => [{ type, results }];
const kpFilm = (id, title, year, original) => ({ id, title, original_title: original || title, release_date: year });
const kpTv = (id, title, year) => ({ id, title, original_title: title, first_air_date: year });
const KP_1PLUS1 = kpGroup('movie', kpFilm('KP_1', '1+1', '2011', 'Intouchables'));
// Фильм TMDB «Лес» 2026 года (ответ full источника ядра).
const TMDB_FOREST = { title: 'Лес', original_title: 'Лес', release_date: '2026-02-01' };
const OPEN_550 = { id: 550, method: 'movie', imdb_id: 'tt1' };

test('opened tmdb film remembered', () => {
  for (const source of ['tmdb', 'cub']) {
    const c = load({ open: false, kpsearch: KP_1PLUS1, kpdefer: true });
    openSource(c, source, OPEN_550);
    assert.strictEqual(c.done.length, 1, source);
    assert.deepStrictEqual(openedOf(c), [550, 'tt1'], source);
    runLate(c);
    assert.deepStrictEqual(openedOf(c), [550, 'tt1', 'KP_1'], source);
    assert.deepStrictEqual(c.kpsearch, [{ query: q('1+1') }], source);
  }
});

test('opened tmdb film: kp id by year', () => {
  const movie = { title: 'Телохранительница', original_title: 'Guarding Stars', release_date: '2026-09-04' };
  const kpsearch = kpGroup('movie', kpFilm('KP_439784', 'Телохранительница', '2008'), kpFilm('KP_14710457', 'Телохранительница', '2026', 'Guarding Stars'));
  const c = load({ open: false, movie, kpsearch });
  openSource(c, 'tmdb', OPEN_550);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1', 'KP_14710457']);
});

test('opened tmdb film: kp series not taken', () => {
  const c = load({ open: false, movie: TMDB_FOREST, kpsearch: kpGroup('tv', kpTv('KP_6', 'Лес', '2026')) });
  openSource(c, 'tmdb', OPEN_550);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1']);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'no KP match', 'Лес'), JSON.stringify(c.warn));
});

test('opened tmdb film not in kp: warn', () => {
  const c = load({ open: false, movie: TMDB_FOREST });
  openSource(c, 'tmdb', OPEN_550);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1']);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'no KP match', 'Лес'), JSON.stringify(c.warn));
});

test('opened tmdb film: kp search timeout warns', () => {
  const c = load({ open: false, movie: TMDB_FOREST, kpsearch: 'never' });
  openSource(c, 'tmdb', OPEN_550);
  assert.strictEqual(c.done.length, 1);
  assert.ok(!warnedWith(c, 'no KP match'), JSON.stringify(c.warn));
  c.fireMs(45000);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1']);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'no KP match', 'Лес', 'timeout'), JSON.stringify(c.warn));
});

test('opened cub film without KP source: warn', () => {
  const c = load({ open: false, movie: TMDB_FOREST, drop: ['Api.sources.KP'] });
  openSource(c, 'cub', OPEN_550);
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1']);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'no KP match', 'Лес'), JSON.stringify(c.warn));
});

test('opened same film again: no write', () => {
  const c = load({ open: false, opened: [550, 'tt1', 'KP_1'], kpsearch: KP_1PLUS1 });
  openSource(c, 'tmdb', OPEN_550);
  assert.strictEqual(setsOf(c, OPENED), 0);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1', 'KP_1']);
  assert.strictEqual(c.kpsearch.length, 1);
});

test('opened kp film without imdb and title', () => {
  const c = load({ open: false, movie: BEAST, search: NO_RESULTS });
  openKp(c, 'KP_2');
  assert.deepStrictEqual(openedOf(c), ['KP_2']);
});

test('opened tv not remembered', () => {
  const c = load(GENT_CARD);
  openSource(c, 'tmdb', { id: 3, method: 'tv', imdb_id: 'tt3' });
  assert.strictEqual(c.done.length, 2);
  assert.strictEqual(setsOf(c, OPENED), 0);
});

test('opened full error not remembered', () => {
  const c = load({ open: false, fullError: true });
  openSource(c, 'tmdb', { id: 550, method: 'movie', imdb_id: 'tt1' });
  openKp(c, 'KP_1');
  assert.strictEqual(setsOf(c, OPENED), 0);
});

test('opened memory not evicted', () => {
  const c = load({ open: false, opened: range(1, 1000), kpsearch: KP_1PLUS1 });
  openSource(c, 'tmdb', { id: 1001, method: 'movie', imdb_id: 'tt1001' });
  assert.deepStrictEqual(openedOf(c), range(1, 1000).concat([1001, 'tt1001', 'KP_1']));
});

test('opened memory corrupt: warn', () => {
  const c = home({ opened: {}, news: newsOf(5) });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), range(1, 5));
  assert.ok(warnedWith(c, 'kp-reactions-fix:', OPENED), JSON.stringify(c.warn));
});

test('opened memory not saved warns', () => {
  const c = load({ open: false, quota: [OPENED] });
  openSource(c, 'tmdb', { id: 550, method: 'movie', imdb_id: 'tt1' });
  assert.strictEqual(c.done.length, 1);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', OPENED, 'QuotaExceededError'), JSON.stringify(c.warn));
});

test('news opened key migrated', () => {
  const c = load({ open: false, newsOpened: [2, 4], opened: [4, 'tt1'] });
  assert.deepStrictEqual(openedOf(c), [2, 4, 'tt1']);
  assert.ok(!(NEWS_OPENED in c.store), JSON.stringify(c.store[NEWS_OPENED]));
});

test('news opened key corrupt: warn, removed', () => {
  const c = load({ open: false, newsOpened: {}, opened: [4] });
  assert.ok(!(NEWS_OPENED in c.store), JSON.stringify(c.store[NEWS_OPENED]));
  assert.deepStrictEqual(openedOf(c), [4]);
  assert.strictEqual(setsOf(c, OPENED), 0);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', NEWS_OPENED), JSON.stringify(c.warn));
});

test('news opened key not saved: kept, warn', () => {
  const c = load({ open: false, newsOpened: [2, 4], opened: [4], quota: [OPENED] });
  assert.deepStrictEqual(c.store[NEWS_OPENED], [2, 4]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', OPENED, NEWS_OPENED, 'QuotaExceededError'), JSON.stringify(c.warn));
});

// --- Скрытый фильм (spec kp-main-opened-movies) ---

const TOP = NEW_ROWS[0].title;
const COMEDY = 'Новые комедии';
// Главная собрана снова: подгрузка — next (для drain).
const again = (c) => ({ next: c.ctx.Lampa.Api.sources.KP.main({}, () => {}, () => {}) });
// Названия карточек ряда новинок title в порциях drain().
const newNames = (got, title) => names(newRow(got, title));

test('opened in tmdb hides kp card', () => {
  const opened = withImdb(film('Открытый', '2026'), 'tt1');
  const other = withImdb(film('Другой', '2026'), 'tt9');
  const c = newHome({ [TOP]: [opened, other] });
  openSource(c, 'tmdb', { id: 550, method: 'movie', imdb_id: 'tt1' });
  const got = newNames(drain(again(c)), TOP);
  assert.ok(!got.includes(opened.title), JSON.stringify(got));
  assert.ok(got.includes(other.title), JSON.stringify(got));
});

test('opened in kp hides tmdb card', () => {
  const news = { stale: null, results: [newsFilm(1), newsFilm(550)], seasons: [] };
  const c = home({ news, movie: withImdb(MOVIE, 'tt1'), find: FOUND_550 });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), [1, 550]);
  openKp(c, 'KP_1');
  assert.deepStrictEqual(recIds(newsRowAgain(c)), [1]);
});

test('history hides kp card by imdb', () => {
  const watched = withImdb(film('Просмотренный', '2026'), 'tt2');
  const other = film('Другой', '2026');
  const history = [{ id: 77, source: 'tmdb', title: 'Просмотренный', imdb_id: 'tt2', release_date: '2026-01-01' }];
  const got = newNames(drain(newHome({ [TOP]: [watched, other] }, { history })), TOP);
  assert.ok(!got.includes(watched.title), JSON.stringify(got));
  assert.ok(got.includes(other.title), JSON.stringify(got));
});

// Фильм TMDB «Тот же» 2026 года: KP-карточка film('Тот же', '2026') без imdb_id в ряду Кинопоиска.
const TMDB_SAME = { title: 'Тот же', original_title: 'Тот же', release_date: '2026-05-01' };

test('opened in tmdb hides kp card without imdb', () => {
  const same = film('Тот же', '2026');
  const other = film('Другой', '2026');
  const c = newHome({ [TOP]: [same, other] }, { movie: TMDB_SAME, kpsearch: kpGroup('movie', same) });
  openSource(c, 'tmdb', OPEN_550);
  const got = newNames(drain(again(c)), TOP);
  assert.ok(!got.includes(same.title), JSON.stringify(got));
  assert.ok(got.includes(other.title), JSON.stringify(got));
});

test('kp card without imdb stays', () => {
  const same = film('Тот же', '2026');
  const c = newHome({ [TOP]: [same] }, { movie: TMDB_SAME });
  openSource(c, 'tmdb', OPEN_550);
  assert.deepStrictEqual(newNames(drain(again(c)), TOP), [same.title]);
  assert.strictEqual(c.kpsearch.length, 1);
});

test('opened tv card not hidden', () => {
  const c = home({ opened: [103], recs: [recMovie(1), recShow(103)] });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [103]);
});

test('now watching hides opened film', () => {
  const fifth = Object.assign(film('Пятый', '2026'), { id: 'KP_5' });
  const c = homeWith({ movies: [AVATAR, fifth, ZOOTOPIA] });
  assert.deepStrictEqual(names(row(c, MOVIES_ROW)), [AVATAR.title, fifth.title, ZOOTOPIA.title]);
  const pages = (list) => list.filter((l) => l.url === MOVIES_URL).map((l) => l.page);
  const before = pages(c.list);
  openKp(c, 'KP_5');
  const from = c.list.length;
  assert.deepStrictEqual(names(row(c, MOVIES_ROW, c.main()[0])), [AVATAR.title, ZOOTOPIA.title]);
  assert.deepStrictEqual(pages(c.list.slice(from)), before);
  assert.ok(names(fullList(c, MOVIES_URL, 1).got[0]).includes(fifth.title));
});

test('recs row hides opened film', () => {
  const c = home({ recs: [recMovie(550), recMovie(551), recMovie(552)] });
  openSource(c, 'tmdb', { id: 551, method: 'movie', imdb_id: 'tt551' });
  assert.deepStrictEqual(recIds(row(c, REC_MOVIES, c.main()[0])).sort(), [550, 552]);
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Recomends.get('movie')).sort(), [550, 551, 552]);
});

test('recs row fills pool after hiding', () => {
  const m = moviesPool(home({ opened: range(1, 50), recs: ratedMovies(260) }));
  assert.deepStrictEqual(m.pool.slice().sort((a, b) => a - b), range(51, 200));
  assert.strictEqual(m.row.results.length, 40);
});

test('recs row all opened: no row, warn', () => {
  const c = home({ opened: [550, 551], recs: [recMovie(550), recMovie(551), recShow(2)] });
  assert.deepStrictEqual(titlesOf(c.home[0]), [MOVIES_ROW, SERIES_ROW, REC_SERIES]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'movie'), JSON.stringify(c.warn));
});

// --- Ряды новинок без скрытых фильмов (spec kp-main-new-release-rows) ---

// Страница page ряда новинок title: n карточек «<title> <page>-<i>».
const pageOf = (title, page, n = 20) => Array.from({ length: n }, (_, i) => film(title + ' ' + page + '-' + (i + 1), '2026'));

test('film row refills hidden from next page', () => {
  const p3 = pageOf(SCARY, 3);
  const p4 = pageOf(SCARY, 4);
  const c = pagedHome(SCARY, 5, { 3: p3, 4: p4 }, { random: pickFor(SCARY, 0.5), opened: [p3[1].id] });
  assert.deepStrictEqual(newNames(drain(c), SCARY), names({ results: [p3[0]].concat(p3.slice(2), [p4[0]]) }));
  assert.deepStrictEqual(askedPages(c, SCARY), [3, 4]);
});

test('film row last page: no refill', () => {
  const p5 = pageOf(TOP, 5);
  const c = pagedHome(TOP, 5, { 5: p5 }, { random: pickFor(TOP, 0.99), opened: recIdsOf(p5.slice(0, 2)) });
  assert.deepStrictEqual(newNames(drain(c), TOP), names({ results: p5.slice(2) }));
  assert.deepStrictEqual(askedPages(c, TOP), [5]);
});

test('film row without hidden: one request', () => {
  const p3 = pageOf(SCARY, 3);
  const c = pagedHome(SCARY, 5, { 3: p3, 4: pageOf(SCARY, 4) }, { random: pickFor(SCARY, 0.5) });
  assert.deepStrictEqual(newNames(drain(c), SCARY), names({ results: p3 }));
  assert.deepStrictEqual(askedPages(c, SCARY), [3]);
});

test('film row refill failed: warn', () => {
  const p3 = pageOf(COMEDY, 3);
  const c = pagedHome(COMEDY, 5, { 3: p3, 4: 'error' }, { random: pickFor(COMEDY, 0.5), opened: [p3[0].id] });
  assert.deepStrictEqual(newNames(drain(c), COMEDY), names({ results: p3.slice(1) }));
  assert.deepStrictEqual(askedPages(c, COMEDY), [3, 4]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', COMEDY, 'failed'), JSON.stringify(c.warn));
});

test('film row refill timeout: row kept, warn', () => {
  const p3 = pageOf(COMEDY, 3);
  const c = pagedHome(COMEDY, 5, { 3: p3, 4: 'never' }, { random: pickFor(COMEDY, 0.5), opened: [p3[0].id] });
  const got = [];
  c.next((rows) => got.push(plain(rows)), () => got.push('end'));
  assert.deepStrictEqual(got, []);
  c.fireMs(5000);
  assert.deepStrictEqual(newNames(got, COMEDY), names({ results: p3.slice(1) }));
  assert.ok(warnedWith(c, 'kp-reactions-fix:', COMEDY, 'timeout'), JSON.stringify(c.warn));
});

test('film row all hidden: no row, warn', () => {
  const p5 = pageOf(SCARY, 5, 3);
  const c = pagedHome(SCARY, 5, { 5: p5 }, { random: pickFor(SCARY, 0.99), opened: recIdsOf(p5) });
  const got = drain(c);
  assert.strictEqual(newRow(got, SCARY), undefined, JSON.stringify(portionTitles(got)));
  assert.deepStrictEqual(askedPages(c, SCARY), [5]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', SCARY), JSON.stringify(c.warn));
});

test('film row more unfiltered', () => {
  const p1 = pageOf(TOP, 1);
  const c = pagedHome(TOP, 5, { 1: p1 }, { opened: [p1[0].id] });
  drain(c);
  assert.strictEqual(fullList(c, urlOf(TOP), 1).got[0].results[0].id, p1[0].id);
});

// --- Память открытых сериалов (spec kp-main-opened-series) ---

const SERIES = 'kp_opened_series';
const seriesOf = (c) => plain(c.store[SERIES]);
const TOP_SERIES = NEW_ROWS[1].title;
// Сериал KP «Седьмой» (KP_7, tt7 → TMDB tv/70) и ответ его KP.full; сезоны TMDB — seasonTv(n).
const SEVENTH = Object.assign(show('Седьмой', '2026', 'tt7'), { id: 'KP_7' });
const KP_SERIES = { imdb_id: 'tt7', type: 'tv', title: 'Седьмой', original_title: 'Seventh', first_air_date: '2026-01-01' };
const SEVENTH_3 = { ids: ['KP_7', 'tt7', 70], s: 3, n: 3 };
const OTHER_SHOW = show('Другой сериал', '2026');
const seasonTv = (n) => aired('2026-11-10', n);
const findId = (id) => () => ({ movie_results: [], tv_results: [{ id }] });
// Ответ сервиса новинок только с рядом сезонов: сериалы ids, сезон 2.
const seasonsOnly = (...ids) => ({ stale: null, results: [], seasons: ids.map((id) => ({ season: 2, card: seasonShow(id) })) });
const runLate = (c) => { while (c.late.length) c.late.shift()(); };

test('opened kp series remembered', () => {
  const c = load({ open: false, movie: KP_SERIES, find: findTv, tv: seasonTv(3) });
  openKp(c, 'KP_7');
  assert.deepStrictEqual(seriesOf(c), [SEVENTH_3]);
  assert.strictEqual(setsOf(c, OPENED), 0);
  assert.strictEqual(c.done.length, 1);
});

// Сериал TMDB (ответ full источника ядра): name, original_name, first_air_date.
const tmdbTv = (name, date) => ({ name, original_name: name, first_air_date: date });
const TMDB_SEVENTH = { name: 'Седьмой', original_name: 'Seventh', first_air_date: '2026-01-01' };
const KP_SEVENTH = kpGroup('tv', Object.assign(kpTv('KP_7', 'Седьмой', '2026'), { original_title: 'Seventh' }));
const OPEN_70 = { id: 70, method: 'tv', imdb_id: 'tt7' };

test('opened tmdb series remembered, no extra request', () => {
  for (const source of ['tmdb', 'cub']) {
    const c = load({ open: false, movie: TMDB_SEVENTH, tv: seasonTv(3), kpsearch: KP_SEVENTH });
    openSource(c, source, OPEN_70);
    assert.deepStrictEqual(seriesOf(c), [{ ids: [70, 'tt7', 'KP_7'], s: 3, n: 3 }], source);
    assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/70'], source);
    assert.deepStrictEqual(c.get, [], source);
    assert.deepStrictEqual(c.kpsearch, [{ query: q('Седьмой') }], source);
    assert.strictEqual(c.done.length, 1, source);
  }
});

test('opened tmdb series with quotes gets kp id', () => {
  const movie = tmdbTv('ФГУП «ЛУЧ»', '2026-03-01');
  const c = load({ open: false, movie, tv: seasonTv(1), kpsearch: kpGroup('tv', kpTv('KP_5386333', 'ФГУП ЛУЧ', '2026')) });
  openSource(c, 'tmdb', { id: 249723, method: 'tv', imdb_id: 'tt29414712' });
  assert.deepStrictEqual(seriesOf(c), [{ ids: [249723, 'tt29414712', 'KP_5386333'], s: 1, n: 1 }]);
});

test('opened tmdb series not in kp: warn', () => {
  const c = load({ open: false, movie: tmdbTv('Лес', '2026-02-01'), tv: seasonTv(3), kpsearch: kpGroup('movie', kpFilm('KP_6', 'Лес', '2026')) });
  openSource(c, 'tmdb', OPEN_70);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [70, 'tt7'], s: 3, n: 3 }]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'no KP match', 'Лес'), JSON.stringify(c.warn));
});

test('opened tmdb series folds two records', () => {
  const openedSeries = [{ ids: ['KP_7'], s: 2, n: 2 }, { ids: [80], s: 1, n: 1 }, { ids: [70, 'tt7'], s: 3, n: 3 }];
  const c = load({ open: false, movie: TMDB_SEVENTH, tv: seasonTv(3), kpsearch: KP_SEVENTH, openedSeries });
  openSource(c, 'tmdb', OPEN_70);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [80], s: 1, n: 1 }, { ids: [70, 'tt7', 'KP_7'], s: 3, n: 3 }]);
});

test('opened tmdb series folds two records without season', () => {
  const openedSeries = [{ ids: ['KP_7'], s: 2, n: 2 }, { ids: [70, 'tt7'], s: 3, n: 4 }];
  const c = load({ open: false, movie: TMDB_SEVENTH, tv: 'error', kpsearch: KP_SEVENTH, openedSeries });
  openSource(c, 'tmdb', OPEN_70);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [70, 'tt7', 'KP_7'], s: 4, n: 4 }]);
});

test('opened series season 1 remembered', () => {
  const c = load({ open: false });
  openSource(c, 'tmdb', { id: 71, method: 'tv', imdb_id: '' });
  assert.deepStrictEqual(seriesOf(c), [{ ids: [71], s: 1, n: 1 }]);
});

test('opened series without season: null', () => {
  const c = load({ open: false, tv: 'error' });
  openSource(c, 'tmdb', { id: 72, method: 'tv', imdb_id: '' });
  assert.deepStrictEqual(seriesOf(c), [{ ids: [72], s: null, n: null }]);
});

test('opened series again resets s, moves last', () => {
  const c = load({ open: false, tv: seasonTv(3), openedSeries: [{ ids: [70, 'tt7'], s: 2, n: 3 }, { ids: [80], s: 2, n: 2 }] });
  openSource(c, 'tmdb', { id: 70, method: 'tv', imdb_id: 'tt7' });
  assert.deepStrictEqual(seriesOf(c), [{ ids: [80], s: 2, n: 2 }, { ids: [70, 'tt7'], s: 3, n: 3 }]);
});

test('opened series again without season: s from n', () => {
  const c = load({ open: false, tv: 'error', openedSeries: [{ ids: [70, 'tt7'], s: 2, n: 3 }, { ids: [80], s: 2, n: 2 }] });
  openSource(c, 'tmdb', { id: 70, method: 'tv', imdb_id: 'tt7' });
  assert.deepStrictEqual(seriesOf(c), [{ ids: [80], s: 2, n: 2 }, { ids: [70, 'tt7'], s: 3, n: 3 }]);
});

test('opened series merged by imdb', () => {
  const c = load({ open: false, movie: KP_SERIES, find: findTv, tv: seasonTv(3), openedSeries: [{ ids: [70, 'tt7'], s: 3, n: 3 }] });
  openKp(c, 'KP_7');
  assert.deepStrictEqual(seriesOf(c), [{ ids: [70, 'tt7', 'KP_7'], s: 3, n: 3 }]);
});

test('opened film not in series memory', () => {
  const c = load({ open: false });
  openSource(c, 'tmdb', { id: 70, method: 'movie', imdb_id: 'tt7' });
  assert.strictEqual(c.done.length, 1);
  assert.ok(!(SERIES in c.store), JSON.stringify(c.store[SERIES]));
});

test('opened series full error not remembered', () => {
  const c = load({ open: false, fullError: true, movie: KP_SERIES, find: findTv, tv: seasonTv(3) });
  openKp(c, 'KP_7');
  assert.ok(!(SERIES in c.store), JSON.stringify(c.store[SERIES]));
});

test('series memory not evicted', () => {
  const records = (count) => range(1, count).map((id) => ({ ids: [id], s: 1, n: 1 }));
  const c = load({ open: false, openedSeries: records(1000) });
  openSource(c, 'tmdb', { id: 1001, method: 'tv', imdb_id: '' });
  assert.deepStrictEqual(seriesOf(c), records(1001));
});

test('series memory corrupt: warn', () => {
  const c = home({ openedSeries: {}, recs: [recShow(60)] });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [60]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', SERIES), JSON.stringify(c.warn));
});

test('series memory not saved warns', () => {
  const c = load({ open: false, quota: [SERIES] });
  openSource(c, 'tmdb', { id: 70, method: 'tv', imdb_id: 'tt7' });
  assert.strictEqual(c.done.length, 1);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', SERIES, 'QuotaExceededError'), JSON.stringify(c.warn));
});

test('seasons opened key removed at start', () => {
  const c = load({ open: false, seasonsOpened: ['70:6'] });
  assert.ok(!(SEASONS_OPENED in c.store), JSON.stringify(c.store[SEASONS_OPENED]));
  assert.ok(!(SERIES in c.store), JSON.stringify(c.store[SERIES]));
});

// --- Скрытый сериал (spec kp-main-opened-series) ---

test('KP history series hidden by id', () => {
  const fifth = Object.assign(show('Пятый', '2026'), { id: 'KP_5' });
  const history = [kp(5, { title: 'Пятый', number_of_seasons: 2, first_air_date: '2025-01-01' })];
  const got = newNames(drain(newHome({ [TOP_SERIES]: [fifth, OTHER_SHOW] }, { history })), TOP_SERIES);
  assert.ok(!got.includes(fifth.title), JSON.stringify(got));
  assert.ok(got.includes(OTHER_SHOW.title), JSON.stringify(got));
});

test('series found for KP history hidden, season recorded', () => {
  const history = [kp(6, { title: 'Шестой', original_title: 'Sixth', imdb_id: 'tt6', number_of_seasons: 2, first_air_date: '2020-01-01' })];
  const c = home({ history, find: findId(60), news: seasonsOnly(60, 61), tv: seasonTv(2) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [61]);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [60], s: 2, n: 2 }]);
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [61]);
});

test('series opened in one source hides the other', () => {
  const openedSeries = [{ ids: [70, 'tt7'], s: 3, n: 3 }, { ids: ['KP_8', 'tt8', 80], s: 2, n: 2 }];
  const tv = (id) => seasonTv(id === 80 ? 2 : 3);
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries, find: findTv, tv, news: seasonsOnly(80, 81) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [81]);
  const got = newNames(drain(c), TOP_SERIES);
  assert.ok(!got.includes(SEVENTH.title), JSON.stringify(got));
  assert.ok(got.includes(OTHER_SHOW.title), JSON.stringify(got));
});

test('series with newer season not hidden', () => {
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 4 }], news: seasonsOnly(70), tv: seasonTv(4) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [70]);
});

test('series without season hidden', () => {
  const c = home({ openedSeries: [{ ids: [72], s: null, n: null }], news: seasonsOnly(72, 73), tv: 'error' });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [73]);
});

test('history series hidden by id and imdb', () => {
  const eighth = Object.assign(show('Восьмой', '2026', 'tt8'), { id: 'KP_8' });
  const history = [{ id: 80, source: 'tmdb', name: 'Сериал 80', imdb_id: 'tt8', number_of_seasons: 2, first_air_date: '2020-01-01' }];
  const c = newHome({ [TOP_SERIES]: [eighth, OTHER_SHOW] }, { history, find: findId(80), tv: seasonTv(2), news: seasonsOnly(80, 81) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [81]);
  const got = newNames(drain(c), TOP_SERIES);
  assert.ok(!got.includes(eighth.title), JSON.stringify(got));
  assert.ok(got.includes(OTHER_SHOW.title), JSON.stringify(got));
});

test('film with series id not hidden', () => {
  const news = { stale: null, results: [newsFilm(70), newsFilm(71)], seasons: [] };
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 3 }], news });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), [70, 71]);
});

// --- Сезон скрытого сериала (spec kp-main-opened-series) ---

test('hidden series in lazy row checked, back next build', () => {
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries: [SEVENTH_3], find: findTv, tv: seasonTv(4) });
  assert.ok(!newNames(drain(c), TOP_SERIES).includes(SEVENTH.title));
  assert.deepStrictEqual(seriesOf(c), [{ ids: ['KP_7', 'tt7', 70], s: 3, n: 4 }]);
  assert.ok(newNames(drain(again(c)), TOP_SERIES).includes(SEVENTH.title));
});

test('now watching hidden series back first next build', () => {
  const over = { movies: [], series: [NEWER, SEVENTH, FRESH], find: findTv, tv: (id) => seasonTv(id === 70 ? 4 : 2) };
  const c = homeWith(Object.assign({ openedSeries: [SEVENTH_3] }, over));
  assert.ok(!names(row(c, SERIES_ROW)).includes(SEVENTH.title));
  assert.deepStrictEqual(seriesOf(c), [{ ids: ['KP_7', 'tt7', 70], s: 3, n: 4 }]);
  const next = nextHome(c, Object.assign({ openedSeries: seriesOf(c) }, over));
  assert.strictEqual(names(row(next, SERIES_ROW))[0], SEVENTH.title);
});

test('history series record from number_of_seasons', () => {
  const history = [{ id: 80, source: 'tmdb', name: 'Сериал 80', number_of_seasons: 2, first_air_date: '2020-01-01' }];
  const c = home({ history, news: seasonsOnly(80, 81), tv: seasonTv(3) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [81]);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [80], s: 2, n: 3 }]);
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [80, 81]);
});

test('history series without seasons count: first season', () => {
  const ninth = Object.assign(show('Девятый', '2026', 'tt9'), { id: 'KP_9' });
  const history = [{ id: 90, source: 'tmdb', name: 'Сериал 90', imdb_id: 'tt9', first_air_date: '2020-01-01' }];
  const c = newHome({ [TOP_SERIES]: [ninth, OTHER_SHOW] }, { history, find: findId(90), tv: seasonTv(3) });
  assert.ok(!newNames(drain(c), TOP_SERIES).includes(ninth.title));
  assert.deepStrictEqual(seriesOf(c), [{ ids: ['KP_9', 'tt9', 90], s: 3, n: 3 }]);
  assert.ok(!newNames(drain(again(c)), TOP_SERIES).includes(ninth.title));
});

test('series opened during season check: both kept', () => {
  const tv = (id) => seasonTv(id === 80 ? 2 : 4);
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries: [SEVENTH_3], find: findTv, tv, defer: true });
  assert.ok(!newNames(drain(c), TOP_SERIES).includes(SEVENTH.title));
  openSource(c, 'tmdb', { id: 80, method: 'tv', imdb_id: '' });
  assert.deepStrictEqual(seriesOf(c), [SEVENTH_3, { ids: [80], s: 2, n: 2 }]);
  runLate(c);
  assert.deepStrictEqual(seriesOf(c), [{ ids: ['KP_7', 'tt7', 70], s: 3, n: 4 }, { ids: [80], s: 2, n: 2 }]);
});

test('hidden series title not found: warn, memory kept', () => {
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries: [SEVENTH_3], find: NOT_FOUND, search: NO_RESULTS });
  assert.ok(!newNames(drain(c), TOP_SERIES).includes(SEVENTH.title));
  assert.strictEqual(setsOf(c, SERIES), 0);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', SEVENTH.title, 'no tmdb tv title'), JSON.stringify(c.warn));
});

test('hidden series season failed: warn, memory kept', () => {
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 3 }], news: seasonsOnly(70, 71), tv: 'error' });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [71]);
  assert.strictEqual(setsOf(c, SERIES), 0);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'Сериал 70', 'error'), JSON.stringify(c.warn));
});

// --- Счётчик проверок сезона (spec kp-main-opened-series) ---

const seasonChecks = (c) => c.ctx.Lampa.Api.sources.KP.__season_checks;

test('season checks: counted until answered', () => {
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries: [SEVENTH_3], find: findTv, tv: seasonTv(4), defer: true });
  assert.strictEqual(seasonChecks(c), 0);
  assert.ok(!newNames(drain(c), TOP_SERIES).includes(SEVENTH.title));
  assert.strictEqual(seasonChecks(c), 1);
  runLate(c);
  assert.strictEqual(seasonChecks(c), 0);
});

test('season checks: counted across builds', () => {
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries: [SEVENTH_3], find: findTv, tv: seasonTv(4), defer: true });
  drain(c);
  const next = again(c);
  // Отложенные ответы второй сборки — все, кроме проверки первой (она в очереди первой).
  while (c.late.length > 1) c.late.splice(1, 1)[0]();
  assert.ok(!newNames(drain(next), TOP_SERIES).includes(SEVENTH.title));
  assert.strictEqual(seasonChecks(c), 2);
  runLate(c);
  assert.strictEqual(seasonChecks(c), 0);
});

test('season checks: title not found counted out', () => {
  const c = newHome({ [TOP_SERIES]: [SEVENTH, OTHER_SHOW] }, { openedSeries: [SEVENTH_3], find: NOT_FOUND, search: NO_RESULTS });
  assert.ok(!newNames(drain(c), TOP_SERIES).includes(SEVENTH.title));
  assert.strictEqual(seasonChecks(c), 0);
});

test('season checks: failed answer counted out', () => {
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 3 }], news: seasonsOnly(70, 71), tv: 'error' });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [71]);
  assert.strictEqual(seasonChecks(c), 0);
});

// --- Открытый сериал в остальных рядах Главной ---

test('now watching hides opened series', () => {
  const c = homeWith({ movies: [], series: [NEWER, SEVENTH, FRESH], movie: KP_SERIES, find: findTv, tv: seasonTv(3) });
  assert.ok(names(row(c, SERIES_ROW)).includes(SEVENTH.title));
  openKp(c, 'KP_7');
  assert.deepStrictEqual(names(row(c, SERIES_ROW, c.main()[0])).sort(), [NEWER.title, FRESH.title].sort());
  assert.ok(names(fullList(c, SERIES_URL, 1).got[0]).includes(SEVENTH.title));
});

// Страница page ряда сериалов title: n сериалов «<title> <page>-<i>».
const showsPage = (title, page, n = 20) => Array.from({ length: n }, (_, i) => show(title + ' ' + page + '-' + (i + 1), '2026'));

test('series row refills hidden from next page', () => {
  const p2 = showsPage(TOP_SERIES, 2);
  const p3 = showsPage(TOP_SERIES, 3);
  const c = pagedHome(TOP_SERIES, 5, { 2: p2, 3: p3 }, { random: pickFor(TOP_SERIES, 0.2), openedSeries: [{ ids: [p2[0].id], s: 3, n: 3 }] });
  assert.deepStrictEqual(newNames(drain(c), TOP_SERIES), names({ results: p2.slice(1).concat([p3[0]]) }));
  assert.deepStrictEqual(askedPages(c, TOP_SERIES), [2, 3]);
});

test('recs row hides opened series', () => {
  const c = home({ recs: [recShow(60), recShow(61), recShow(62)], openedSeries: [{ ids: [61], s: 2, n: 2 }] });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)).sort(), [60, 62]);
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Recomends.get('tv')).sort(), [60, 61, 62]);
});

// ---- Отметка просмотра трейлера (spec kp-card-trailers, «Отметка просмотра трейлера») ----

// Выдуманная KP-карточка: ролик сервиса первым в «Трейлеры», en-ролик TMDB следом.
const QUIET = { imdb_id: '', type: 'movie', title: 'Тихий маяк', original_title: 'The Quiet Lighthouse', release_date: '2025', id: 100001, source: 'KP' };
const QUIET_TMDB = { id: 900001, title: 'Тихий маяк', original_title: 'The Quiet Lighthouse', release_date: '2025-05-01' };
const QUIET_VIDEOS = { results: [{ key: 'fake-en-1', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'The Quiet Lighthouse | Trailer', published_at: '2025-04-01T10:00:00.000Z' }] };
const QUIET_PICK = { video_id: 'fake-video-1', title: 'Тихий маяк — трейлер', confidence: 0.9, reason: 'ru language' };
const QUIET_CARD = { movie: QUIET, search: { results: [QUIET_TMDB] }, videos: QUIET_VIDEOS, service: QUIET_PICK };
const QUIET_QUERY = { title: 'Тихий маяк', original_title: 'The Quiet Lighthouse', year: '2025', series: 0 };
const SEC = 1000;

// Запуск ролика id, уход в фон через hideMs и возврат через awayMs.
function watch(c, id, hideMs, awayMs) {
  c.ctx.Lampa.Android.openYoutube(id);
  c.clock += hideMs;
  c.visibility('hidden');
  c.clock += awayMs;
  c.visibility('visible');
}

test('отметка: ролик вне Lampa ≥ 60 с — POST /seen с запросом карточки', () => {
  const c = load({ ...QUIET_CARD, mark: {} });
  assert.ok(reportItem(menu(c, { source: 'KP', id: 100001 })), 'карточка собрана');
  watch(c, 'fake-video-1', 0.2 * SEC, 61 * SEC);
  assert.deepStrictEqual(plain(c.youtube), [['fake-video-1']]);
  assert.strictEqual(c.marks.length, 1);
  assert.strictEqual(c.marks[0].timeout, 25000);
  assert.deepStrictEqual(c.marks[0].data, { ...QUIET_QUERY, video_id: 'fake-video-1' });
  // Возврат сбросил запуск: следующий уход в фон без нового запуска отметки не даёт.
  c.visibility('hidden');
  c.clock += 120 * SEC;
  c.visibility('visible');
  assert.strictEqual(c.marks.length, 1);
  assert.deepStrictEqual(c.warn, []);
});

test('отметка: возврат через 30 с — без /seen', () => {
  const c = load({ ...QUIET_CARD, mark: {} });
  assert.ok(reportItem(menu(c, { source: 'KP', id: 100001 })), 'карточка собрана');
  watch(c, 'fake-video-1', 0.2 * SEC, 30 * SEC);
  assert.strictEqual(c.youtube.length, 1);
  assert.deepStrictEqual(c.marks, []);
});

test('отметка: фон позже 10 с после запуска — без /seen', () => {
  const c = load({ ...QUIET_CARD, mark: {} });
  assert.ok(reportItem(menu(c, { source: 'KP', id: 100001 })), 'карточка собрана');
  watch(c, 'fake-video-1', 11 * SEC, 120 * SEC);
  assert.strictEqual(c.youtube.length, 1);
  assert.deepStrictEqual(c.marks, []);
});

test('отметка: запуск до первой карточки — плеер открыт, без /seen', () => {
  const c = load({ ...QUIET_CARD, open: false, mark: {} });
  watch(c, 'fake-video-1', 0.2 * SEC, 61 * SEC);
  assert.deepStrictEqual(plain(c.youtube), [['fake-video-1']]);
  assert.deepStrictEqual(c.marks, []);
  assert.deepStrictEqual([c.warn, c.error], [[], []]);
});

test('отметка: отказ сервиса — console.warn без Noty', () => {
  const failures = [
    [{ status: 503, statusText: 'error', responseJSON: { error: 'no dataset' } }, 'HTTP 503'],
    [{ status: 0, statusText: 'timeout' }, 'timeout'],
  ];
  for (const [mark, needle] of failures) {
    const c = load({ ...QUIET_CARD, mark });
    watch(c, 'fake-video-1', 0.2 * SEC, 61 * SEC);
    assert.strictEqual(c.marks.length, 1, needle);
    assert.ok(warnedWith(c, 'Тихий маяк', needle), JSON.stringify(c.warn));
    assert.deepStrictEqual(c.noty, []);
  }
});

test('отметка: без Android.openYoutube — одно предупреждение', () => {
  const c = load({ ...QUIET_CARD, drop: ['Android.openYoutube'] });
  assert.strictEqual(c.warn.length, 1, JSON.stringify(c.warn));
  assert.ok(warnedWith(c, 'openYoutube'), JSON.stringify(c.warn));
  assert.strictEqual(c.done.length, 1);
  assert.strictEqual(c.ctx.Lampa.Android.openYoutube, undefined);
});
