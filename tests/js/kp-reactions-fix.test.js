'use strict';

// plugins/kp-reactions-fix.js грузится как есть в свежем vm-контексте (design 7):
// window — сам контекст, Lampa.Api.sources — двойники источников ядра tmdb и cub в памяти.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'plugins', 'kp-reactions-fix.js'), 'utf8');
const DAY_MIN = 60 * 24; // life кэша движка — в минутах (day$1 = 60 * 24 в app.min.js)
// Объекты из vm-контекста несут чужой Object.prototype — deepStrictEqual их не сравнит.
const plain = (x) => JSON.parse(JSON.stringify(x));

// opts: movie, videos, reactions — ответ full источников ядра { movie, videos, reactions }. По умолчанию
// load() в конце открывает карточку movie источника tmdb, результат — в calls.done; open: false — не
// открывает. videos: null — ещё и нет функции tmdb.videos. fullError — full отвечает ошибкой. full отдаёт
// imdb_id из params, если он там есть, иначе из movie.
// service — ответ сервиса трейлеров: объект ответа или { status, ... } — так Lampa.Reguest
// отдаёт ошибку (jqXHR: status 0 при отказе соединения и таймауте, responseJSON при JSON-теле).
// rating — ответ CUB на запрос рейтинга, в том же виде: объект, функция от URL, { status, ... } или 'never'
// (ответа нет); запросы — в calls.rating.
// tv — ответ tv/<id> или 'error' (по умолчанию один вышедший сезон), функция от id, 'never' — ответа нет;
// запросы — в calls.tv; defer — tv/<id> отвечает, когда тест зовёт колбэк из calls.late.
// season — ответ tmdb.videos для tv/<id>/season: 'never' — колбэк не приходит, 'late' — колбэк
// в calls.late, его зовёт тест. setTimeout — двойник: таймеры в calls.timers, fire() их запускает,
// Главная: stock — порции штатной tmdb.main, каждая — массив рядов: первую main отдаёт сама, следующие —
// подгрузка, которую она вернула; порции кончились — ошибка, как empty в partNext ядра. Вызовы main — в
// calls.mains, запросы порций — в calls.portions. Штатный tmdb.list пишет params в calls.list и отвечает
// пустой страницей. active — Lampa.Activity.active(); today — «сейчас» для Date.
// history — ответ Favorite.get истории; recs — ключ ядра recomends_list. Storage.get отдаёт один объект
// на ключ, как ядро; Storage.set шлёт change в Storage.listener, записи — в calls.sets.
// Recomends.get повторяет get$4 ядра над recomends_list, Router.call пишет вызовы в calls.routes,
// Arrays.shuffle — копия без перестановки; recsMovie, recsTv — сохранённые kp_recs_movie, kp_recs_tv (по
// умолчанию ключей нет); quota — ключи, запись которых падает, как QuotaExceededError в Storage.set ядра
// (callerror, значение не сохранено); Recomends.page двойника — заглушка ядра, Lang.translate отдаёт ключ.
// drop — что убрать из двойника, путь любой глубины от Lampa: 'Recomends', 'Recomends.get', 'Router',
// 'Api.sources.cub.full'.
// settings — window.lampa_settings (design.md disable-dmca-block): по умолчанию DMCA-список ядра с
// «Слово пацана» и флаг Кинопоиска ядра (false), null — свойства нет.
// launched — window.app_time_launch (design.md disable-kinopoisk-redirect): по умолчанию не задан,
// приложение ещё не стартовало.
// Метка сезона (design.md season-complete-badge, решение 8): Maker.map('Card').Card — модуль карточки
// ядра, его onVisible пишет карточку в calls.visible; убрать хук — drop: ['Maker.map'] или
// ['Maker.Card.Card.onVisible']. document — createElement и head.appendChild (стили в calls.styles).
// JacRed (design.md jacred-stale-warning): запросы к http://127.0.0.1:9117/ — в calls.jacred, ответ — jacred:
// число — база изменена столько часов назад (строка из UTC-полей «сейчас»), иначе объект ответа или
// { status, statusText } — ошибка. По умолчанию база свежая (час назад).
// Новинки на торрентах (design.md torrent-news-row, решение 7): запросы к http://127.0.0.1:9119/ — в
// calls.news, ответ — news: объект ответа (каждому запросу своя копия), { status, statusText } — ошибка,
// 'never' — ответа нет. По умолчанию оба списка пусты. seasonsOpened — значение прежнего ключа
// kp_torrent_seasons_opened (удаляется при запуске); openedSeries — значение kp_opened_series, opened —
// kp_opened_movies, newsOpened — старого ключа kp_torrent_news_opened (перенос при запуске), по умолчанию
// ключей нет; localStorage.removeItem удаляет ключ из того же хранилища.
function load(over) {
  const opts = Object.assign({ movie: MOVIE, videos: VIDEOS, reactions: REACTIONS, tv: ONE_SEASON, season: NO_RESULTS, stock: [], rating: {}, active: null, today: TODAY, jacred: 1, news: { stale: null, results: [], seasons: [] }, open: true, history: [], recs: [], defer: false, drop: [] }, over);
  const calls = { tv: [], videos: [], service: [], report: [], jacred: [], news: [], rating: [], warn: [], error: [], noty: [], list: [], done: [], listeners: {}, shown: [], timers: [], late: [], sets: [], routes: [], visible: [], styles: [], youtube: [], marks: [], doc: {}, mains: [], portions: 0 };
  calls.fire = () => calls.timers.splice(0).forEach((t) => t.fn());
  function Reguest() { this.ms = null; }
  Reguest.prototype.timeout = function (ms) { this.ms = ms; };
  Reguest.prototype.silent = function (url, ok, err, post, params) {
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
    if (url.startsWith(CUB_URL)) {
      calls.rating.push({ url, timeout: this.ms, post, params: plain(params || {}) });
      const r = answer(opts.rating, url);
      if (r === 'never') return;
      return r && typeof r.status === 'number' ? err(r) : ok(r);
    }
    const jacred = url.startsWith('http://127.0.0.1:9117/');
    (jacred ? calls.jacred : calls.service).push({ url, timeout: this.ms });
    const s = jacred ? opts.jacred : opts.service;
    if (s && typeof s.status === 'number') err(s);
    else ok(s);
  };
  const answer = (a, key) => (typeof a === 'function' ? a(key) : a);
  const reply = (a, ok, err) => { if (a === 'error') err(); else if (a !== 'never') ok(a); };
  // full источника ядра: ответ уже несёт видео и реакции источника.
  const sourceFull = (params, ok, err) => {
    if (opts.fullError) return err();
    const movie = 'imdb_id' in params ? Object.assign({}, opts.movie, { imdb_id: params.imdb_id }) : opts.movie;
    ok({ movie, videos: opts.videos, reactions: opts.reactions });
  };
  const tmdb = {
    full: sourceFull,
    main(params, ok, err) {
      calls.mains.push(plain(params));
      const portions = opts.stock.slice();
      const next = (resolve, reject) => {
        calls.portions++;
        if (portions.length) resolve(plain(portions.shift()));
        else reject();
      };
      next(ok, err);
      return next;
    },
    list(params, ok) {
      calls.list.push(plain(params));
      ok(plain(NO_RESULTS));
    },
    get(url, params, ok, err, cache) {
      calls.tv.push(plain({ url, cache }));
      const send = () => reply(answer(opts.tv, +/^tv\/(\d+)$/.exec(url)[1]), ok, err);
      if (opts.defer) calls.late.push(send);
      else send();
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
  const cub = { full: sourceFull };
  // Lampa.Select.show движка: список на экране.
  const Select = { show(params) { calls.shown.push(params); } };
  const Listener = { follow(name, fn) { calls.listeners[name] = fn; } };
  const store = { recomends_list: plain(opts.recs) };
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
  const Favorite = { get(params) { return params.type === 'history' ? plain(opts.history) : []; } };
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
  const ctx = {
    Lampa: { Api: { sources: { tmdb, cub } }, Android, Reguest, Select, Listener, Storage, Favorite, Noty, Activity, Recomends, Router, Arrays, Lang, Maker, Utils: { protocol: () => 'https://' }, Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'core-key' } },
    document,
    localStorage: { removeItem(name) { delete store[name]; } },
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
  if (opts.open) openSource(calls, 'tmdb', { id: opts.movie.id, method: 'first_air_date' in opts.movie ? 'tv' : 'movie' });
  return calls;
}

// Запись DMCA-списка CUB (tmdb.<cub_domain>/blocked).
const DMCA_ENTRY = { id: 234763, cat: 'tv', kpid: 5304403 };

// Карточка источника ядра открыта: движок зовёт full источника. Результат — в c.done.
function openSource(c, source, params) {
  c.ctx.Lampa.Api.sources[source].full(params, (result) => c.done.push(result), () => {});
}

// Главная открыта: Lampa зовёт tmdb.main, порции — в c.home (c.raw — те же объекты с функциями),
// возвращённая подгрузка — c.next, вызовы onerror — c.empty. c.scroll() — экран дошёл до конца: ряды
// подгрузки или null, если она закончилась. c.main() открывает Главную ещё раз и возвращает массив её порций.
function home(over) {
  const c = load(Object.assign({ open: false }, over));
  c.empty = 0;
  const open = (sink) => c.ctx.Lampa.Api.sources.tmdb.main({ source: 'tmdb' }, sink, () => { c.empty++; });
  c.main = () => {
    const got = [];
    open((parts) => got.push(plain(parts)));
    return got;
  };
  c.home = [];
  c.raw = [];
  c.next = open((parts) => { c.raw.push(parts); c.home.push(plain(parts)); });
  c.scroll = () => {
    let got;
    c.next((parts) => { got = plain(parts); }, () => { got = null; });
    return got;
  };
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

// Карточка card открыта: событие full/complite с e.body в памяти. opts: trailers — есть ли
// .view--trailer; torrent — есть ли .view--torrent без hide; play — есть ли .button--play; items —
// список, который обработчик .view--trailer движка синхронно отдаёт в Lampa.Select.show;
// intercept: false — обработчик Select.show не зовёт; label: false — в вёрстке нет .rate--kp; rating —
// ответ CUB (см. load). Возвращает calls с after (кнопки, вставленные за «Смотреть», по порядку), removed
// (сколько раз удалён «Смотреть»), torrent (события, переданные «Торрентам»), played (что запустил onSelect
// движка) и kp — метка рейтинга: { hidden, text }.
function openCard(over) {
  const opts = Object.assign({ trailers: true, torrent: true, play: true, items: TRAILER_ITEMS, intercept: true, label: true, card: BEAST, rating: {} }, over);
  const c = load({ rating: opts.rating });
  c.kp = { hidden: true, text: '' };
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
      if (sel === '.rate--kp' && opts.label) {
        const value = { eq: () => ({ text(t) { c.kp.text = String(t); } }) };
        return { length: 1, removeClass(cls) { if (cls === 'hide') c.kp.hidden = false; return this; }, find: () => value };
      }
      return { length: 0 };
    },
  };
  c.listeners.full({ type: 'complite', body, data: { movie: opts.card } });
  c.button = (cls) => c.after.find((el) => el.html.includes(cls));
  c.press = () => c.button('button--kp-trailer').handlers['hover:enter']();
  return c;
}

// Адрес CUB в двойнике: Utils.protocol() + 'tmdb.' + Manifest.cub_domain.
const CUB_URL = 'https://tmdb.cub.test/';

const MOVIE = { id: 77338, source: 'tmdb', imdb_id: 'tt1675434', title: '1+1', original_title: 'Intouchables', original_language: 'fr', release_date: '2011-09-23' };
const NO_RESULTS = { results: [] };
const VIDEOS = { results: [{ key: 'dvdJ--DV0Uo', site: 'YouTube', type: 'Trailer', iso_639_1: 'ru' }] };
const EN_VIDEOS = { results: [{ key: 'aB3xQ9zLk2w', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'The Beast | Official Trailer' }] };
const PICK = { video_id: 'J2VS_OlUJtA', title: 'Зверь (2026)#трейлер в русской озвучке#The Beast', confidence: 0.3, reason: 'ambiguous: 2' };
const NO_PICK = { video_id: null, title: null, confidence: 0, reason: 'no candidates' };
const PICK_VIDEO = { site: 'YouTube', key: 'J2VS_OlUJtA', name: PICK.title, iso_639_1: 'ru', type: 'Trailer', published_at: '2026' };
const REACTIONS = { result: [{ type: 'fire', counter: 3 }] };
const ONE_SEASON = { number_of_seasons: 1, last_episode_to_air: { season_number: 1, air_date: '2026-10-26' } };

// «Джентльмены» (tv/236235), ответы TMDB 2026-11-16.
const GENTLEMEN = { id: 236235, source: 'tmdb', imdb_id: 'tt13210838', name: 'Джентльмены', original_name: 'The Gentlemen', first_air_date: '2024-03-07' };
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
const GENT_CARD = { movie: GENTLEMEN, videos: GENT_VIDEOS, tv: GENT_TV };

const BEAST = { id: 1185344, source: 'tmdb', title: 'Зверь', original_title: 'The Beast', release_date: '2026' };
const BEAST_CARD = { movie: BEAST, videos: EN_VIDEOS };
const LIFE = { id: 318582, source: 'tmdb', name: 'Жизнь заново', original_name: 'Жизнь заново', first_air_date: '2026-10-26' };

// «Бегущий по лезвию: Чёрный лотос», ответ tmdb.full tv/84553 на приставке 2026-11-21: у сериала TMDB нет title, type — тип сериала.
const BLACK_LOTUS = { id: 84553, type: 'Scripted', name: 'Бегущий по лезвию: Чёрный лотос', original_name: 'Blade Runner: Black Lotus', first_air_date: '2021-11-14', imdb_id: 'tt9359796' };

const q = (title) => encodeURIComponent(title);
// URL запроса к сервису трейлеров в порядке параметров плагина; series — тип карточки, всегда последним.
const serviceUrl = (title, original, year, series, season) => 'http://127.0.0.1:9118/trailer?title=' + q(title)
  + (original ? '&original_title=' + q(original) : '') + (year ? '&year=' + year : '')
  + (season ? '&season=' + season : '') + '&series=' + (series ? 1 : 0);
const SERVICE_URL = serviceUrl('Зверь', 'The Beast', '2026', false);
const LOTUS_URL = serviceUrl('Бегущий по лезвию: Чёрный лотос', 'Blade Runner: Black Lotus', '2021', true);
const GENT_URL = serviceUrl('Джентльмены', 'The Gentlemen', '2024', true, 2);
// Пункты списка «Трейлеры», как их собрал движок для «Зверя» (proposal, Why): ролик сервиса,
// разделитель «Ещё», en-ролик TMDB.
const RU_ITEM = { title: PICK.title, id: PICK.video_id };
const MORE_ITEM = { title: 'Ещё', separator: true };
const EN_ITEM = { title: EN_VIDEOS.results[0].name, id: EN_VIDEOS.results[0].key };
const TRAILER_ITEMS = [RU_ITEM, MORE_ITEM, EN_ITEM];

const TODAY = '2026-11-18T12:00:00';
const at = (iso) => new Date(iso).getTime();
const aired = (date, n = 2) => ({ last_episode_to_air: { season_number: n, air_date: date } });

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
  const has = (n) => c.warn[0].some((arg) => arg === n || String(arg).includes(n));
  assert.ok(needles.every(has), JSON.stringify(c.warn));
}

test('empty videos, service gave nothing: no trailers, warning', () => {
  const c = load({ videos: { results: [] }, service: NO_PICK });
  assert.ok(warnedWith(c, 'movie', '77338'), JSON.stringify(c.warn));
  assert.ok(c.warn.some((w) => w.includes('1+1') && w.includes('2011') && w.includes('no candidates')), JSON.stringify(c.warn));
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(plain(c.done[0].videos.results), []);
  assert.deepStrictEqual(c.done[0].reactions, REACTIONS);
});

test('ru video in TMDB: no service request', () => {
  const c = load();
  assert.deepStrictEqual(c.service, []);
  assert.deepStrictEqual(c.done[0].videos, VIDEOS);
  const tv = load({ movie: GENTLEMEN });
  assert.deepStrictEqual(tv.tv.map((t) => t.url), ['tv/236235']);
  assert.deepStrictEqual(tv.service, []);
  assert.deepStrictEqual(tv.done[0].videos, VIDEOS);
  assert.strictEqual(tv.warn.length, 0);
  assert.strictEqual(tv.done.length, 1);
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
    assert.deepStrictEqual(c.videos, []);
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
    assert.deepStrictEqual(c.videos, [{ method: 'tv/236235/season', id: 2 }], needle);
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
  const c = load({ ...BEAST_CARD, service: PICK });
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
  const movie = Object.assign({}, LIFE, { original_name: '', first_air_date: '' });
  const c = load({ movie, videos: { results: [] }, service: PICK });
  assert.deepStrictEqual(c.service.map((s) => s.url), [serviceUrl('Жизнь заново', '', '', true)]);
  assert.strictEqual(c.done[0].videos.results[0].published_at, '');
});

test('tv card asks service with first air date year', () => {
  const c = load({ movie: LIFE, videos: EN_VIDEOS, service: PICK });
  assert.ok(c.service[0].url.endsWith('&year=2026&series=1'), c.service[0].url);
  assert.strictEqual(c.done[0].videos.results[0].published_at, '2026-10-26');
});

// «Огонь»: без типа сервис отдавал сериалу трейлер фильма 2020 года (issue #102).
test('service asked with card type', () => {
  const series = load({ movie: { id: 1, name: 'Огонь', original_name: 'Огонь', first_air_date: '2025-03-01' }, videos: EN_VIDEOS, service: PICK });
  assert.deepStrictEqual(series.service.map((s) => s.url), [serviceUrl('Огонь', 'Огонь', '2025', true)]);
  const movie = load({ movie: { id: 2, title: 'Огонь', original_title: 'Огонь', release_date: '2020-12-24' }, videos: EN_VIDEOS, service: PICK });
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
    const c = load({ ...BEAST_CARD, service });
    assert.deepStrictEqual(c.done[0].videos, EN_VIDEOS, needle);
    assert.strictEqual(c.done.length, 1, needle);
    assert.strictEqual(c.warn.length, 1, needle);
    const text = c.warn[0].join(' ');
    assert.ok(['Зверь', '2026', needle].every((n) => text.includes(n)), text);
  }
});

// --- Карточки источников tmdb и cub ---

test('tmdb and cub card: service video first, no title search', () => {
  for (const source of ['tmdb', 'cub']) {
    const c = load({ open: false, movie: BLACK_LOTUS, videos: EN_VIDEOS, service: PICK });
    openSource(c, source, { id: 84553, method: 'tv' });
    assert.deepStrictEqual(c.service, [{ url: LOTUS_URL, timeout: 10000 }], source);
    assert.strictEqual(c.done.length, 1, source);
    const list = plain(c.done[0].videos.results);
    assert.deepStrictEqual(list.slice(1), EN_VIDEOS.results, source);
    assert.strictEqual(list[0].key, PICK.video_id, source);
    assert.strictEqual(list[0].iso_639_1, 'ru', source);
    assert.deepStrictEqual(plain(c.done[0].reactions), REACTIONS, source);
    assert.deepStrictEqual(c.videos, [], source);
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

test('no cub.full: one error, tmdb card as is', () => {
  const c = load({ ...BEAST_CARD, service: PICK, drop: ['Api.sources.cub.full'] });
  assert.strictEqual(c.error.length, 1);
  assert.ok(c.error[0].join(' ').includes('cub.full'), JSON.stringify(c.error));
  assert.strictEqual(c.done.length, 1);
  assert.deepStrictEqual(c.done[0].videos, EN_VIDEOS);
  assert.deepStrictEqual(c.service, []);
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
    const c = load({ ...BEAST_CARD, service: PICK, report });
    const options = menu(c, { source: 'tmdb', id: 1185344 });
    assert.deepStrictEqual(options.map((o) => o.title), ['Смотреть', 'Неверный трейлер'], status);
    reportItem(options).onSelect();
    const [sent] = c.report;
    assert.strictEqual(sent.timeout, 25000);
    const { tmdb_videos: videos, ...fields } = sent.data;
    assert.deepStrictEqual(fields, { title: 'Зверь', original_title: 'The Beast', year: '2026', series: 0, video_id: 'J2VS_OlUJtA', shown: 'service', source: 'tmdb', id: 1185344 });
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
  const c = load({ ...BEAST_CARD, videos, report: ISSUE });
  assert.deepStrictEqual(c.service, []);
  reportItem(menu(c, { source: 'tmdb', id: 1185344 })).onSelect();
  const { data } = c.report[0];
  assert.strictEqual(data.video_id, 'ru-new');
  assert.strictEqual(data.shown, 'tmdb');
  assert.strictEqual(data.title, 'Зверь');
  assert.deepStrictEqual(JSON.parse(data.tmdb_videos), videos.results);
});

test('trailer report: tmdb season fallback sends shown=tmdb-season', () => {
  const c = load({ ...GENT_CARD, service: GENT_FALLBACK, season: SEASON2, report: ISSUE });
  reportItem(menu(c, { source: 'tmdb', id: 236235 })).onSelect();
  const { tmdb_videos: videos, ...fields } = c.report[0].data;
  assert.deepStrictEqual(fields, { title: 'Джентльмены', original_title: 'The Gentlemen', year: '2024', season: 2, series: 1, video_id: 's2-trailer', shown: 'tmdb-season', source: 'tmdb', id: 236235 });
  assert.deepStrictEqual(JSON.parse(videos), GENT_VIDEOS.results);
});

test('trailer report: no menu item without trailers', () => {
  const empty = load({ ...BEAST_CARD, videos: NO_RESULTS, service: NO_PICK });
  assert.deepStrictEqual(menu(empty, { source: 'tmdb', id: 1185344 }).map((o) => o.title), ['Смотреть']);
  // Меню другой карточки: последняя жалоба относится не к ней.
  const other = load({ ...BEAST_CARD, service: PICK });
  assert.strictEqual(reportItem(menu(other, { source: 'cub', id: 1185344 })), undefined);
  assert.deepStrictEqual(other.report, []);
});

test('trailer report: failure shows reason and warns', () => {
  const failures = [
    [{ status: 502, statusText: 'error', responseJSON: { error: 'tracker failed', detail: 'HTTP 500 from GitHub' } }, 'HTTP 502'],
    [{ status: 0, statusText: 'timeout' }, 'timeout'],
  ];
  for (const [report, needle] of failures) {
    const c = load({ ...BEAST_CARD, service: PICK, report });
    reportItem(menu(c, { source: 'tmdb', id: 1185344 })).onSelect();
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

test('late patch, noty', () => {
  const c = load({ open: false, active: { component: 'main', source: 'tmdb' } });
  assert.strictEqual(c.noty.length, 1);
  assert.ok(c.noty[0].includes('Ряды Главной не построены'), c.noty[0]);
  assert.strictEqual(c.error.length, 1);
  for (const active of [null, { component: 'main', source: 'cub' }, { component: 'full', source: 'tmdb' }]) {
    const quiet = load({ open: false, active });
    assert.deepStrictEqual([quiet.noty, quiet.error], [[], []], JSON.stringify(active));
  }
});

// «Ещё»: Lampa просит страницу page полного списка url. got — ответы ('error' — ошибка списка),
// asked — страницы, которые этот вызов запросил у ядра.
function fullList(c, url, page) {
  const from = c.list.length;
  const got = [];
  c.ctx.Lampa.Api.sources.tmdb.list({ url, page }, (json) => got.push(plain(json)), () => got.push('error'));
  return { got, asked: c.list.slice(from).map((l) => l.page) };
}

// --- Рекомендации на Главной (spec kp-main-recommendations) ---

const REC_MOVIES = 'Рекомендуем посмотреть фильмы';
const REC_SERIES = 'Рекомендуем посмотреть сериалы';
const recMovie = (n) => ({ id: n, source: 'tmdb', title: 'Фильм ' + n, release_date: '2020-01-01' });
const recShow = (n) => ({ id: n, source: 'tmdb', title: 'Сериал ' + n, name: 'Сериал ' + n, first_air_date: '2020-01-01' });
const BOTH_RECS = [recMovie(1), recShow(2)];
const titlesOf = (portion) => portion.map((p) => p.title);
const recIds = (part) => part.results.map((card) => card.id);
const RECS_WARN = 'kp-reactions-fix: recommendations:';

// Плагин запущен, Главная не открыта: списки рекомендаций и Lampa.Recomends.
const recs = (over) => load(Object.assign({ open: false }, over));

test('recs row capped at 40, pages counted', () => {
  const list = Array.from({ length: 50 }, (_, i) => recMovie(i + 1));
  const c = home({ recs: list });
  const r = row(c, REC_MOVIES);
  assert.deepStrictEqual(recIds(r), list.map((e) => e.id).reverse().slice(0, 40));
  assert.deepStrictEqual([r.total_pages, r.page], [3, 1]);
});

// n фильмов-рекомендаций с разным рейтингом, лучший первый: двойник Recomends.get отдаёт список с конца,
// и без сортировки в пул попали бы худшие.
const ratedMovies = (n) => movies(1, n).map((card, i) => Object.assign(card, { vote_average: 10 - i / 100 }));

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

test('no tv recs warns', () => {
  const c = home({ recs: [recMovie(1)] });
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES]);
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
    const c = home({ drop, recs: BOTH_RECS, news: withSeasons(2, 1) });
    assert.deepStrictEqual(titlesOf(c.home[0]), [NEWS_ROW, SEASONS_ROW], drop.join());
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
    { id: 551, source: 'cub', title: 'Фильм 551' },
  ];
  const c = recs({ history, recsMovie: [recMovie(550), recMovie(551), recMovie(552)], recsTv: [recShow(553), recShow(554)] });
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

// --- Состав Главной и штатные ряды под своими (spec kp-main-recommendations) ---

// Ряд штатной Главной: row_name, как у ядра.
const stockRow = (row_name, ...cards) => ({ title: 'Штатный ' + row_name, row_name, results: cards });
const rowNames = (portion) => portion.map((part) => part.row_name);
const POPULAR = stockRow('tmdb_popular', recMovie(901), recShow(902));
const TOP = stockRow('tmdb_top', recMovie(903));
// Свои ряды есть, штатные — под ними.
const homeWithStock = (stock, over) => home(Object.assign({ recs: BOTH_RECS, stock }, over));

test('main starts with four rows', () => {
  const c = homeWithStock([[POPULAR]], { news: withSeasons(2, 1) });
  assert.deepStrictEqual(c.home.map(titlesOf), [[NEWS_ROW, SEASONS_ROW, REC_MOVIES, REC_SERIES]]);
  assert.deepStrictEqual(c.mains, []);
});

test('recs rows first without torrent rows', () => {
  const c = homeWithStock([[POPULAR]]);
  assert.deepStrictEqual(c.home.map(titlesOf), [[REC_MOVIES, REC_SERIES]]);
  assert.deepStrictEqual(c.mains, []);
});

test('main scroll loads stock portions in order', () => {
  const c = homeWithStock([[POPULAR, TOP], [stockRow('tmdb_new', recMovie(904))]]);
  assert.deepStrictEqual(rowNames(c.scroll()), ['tmdb_popular', 'tmdb_top']);
  assert.deepStrictEqual(c.mains, [{ source: 'tmdb' }]);
  assert.strictEqual(c.portions, 1);
  assert.deepStrictEqual(rowNames(c.scroll()), ['tmdb_new']);
  assert.deepStrictEqual([c.mains.length, c.portions], [1, 2]);
});

test('stock portion first when no own rows', () => {
  const c = home({ stock: [[POPULAR], [TOP]] });
  assert.deepStrictEqual(c.home.map(rowNames), [['tmdb_popular']]);
  assert.deepStrictEqual(rowNames(c.scroll()), ['tmdb_top']);
  assert.strictEqual(c.mains.length, 1);
});

test('stock row hides opened film and series', () => {
  const mixed = stockRow('tmdb_popular', recMovie(550), recMovie(551), recShow(60), recShow(61));
  const c = homeWithStock([[mixed]], { movie: recMovie(551), openedSeries: [{ ids: [61], s: 2, n: 2 }] });
  openSource(c, 'tmdb', { id: 551, method: 'movie' });
  c.next = c.ctx.Lampa.Api.sources.tmdb.main({ source: 'tmdb' }, () => {}, () => {});
  const [part] = c.scroll();
  assert.deepStrictEqual(recIds(part), [550, 60]);
});

test('stock watching rows kept as is', () => {
  const history = [Object.assign(recShow(60), { number_of_seasons: 2 })];
  const watching = ['continue_watch', 'timetable_lately', 'timetable_recently'].map((name) => stockRow(name, recShow(60)));
  const c = homeWithStock([watching], { history });
  assert.deepStrictEqual(c.scroll(), watching);
});

test('stock recomend_watch dropped', () => {
  const c = homeWithStock([[POPULAR, stockRow('recomend_watch', recMovie(5)), TOP]]);
  assert.deepStrictEqual(rowNames(c.scroll()), ['tmdb_popular', 'tmdb_top']);
});

test('stock portion all hidden: next one', () => {
  const c = homeWithStock([[stockRow('tmdb_new', recMovie(550))], [TOP]], { opened: [550] });
  assert.deepStrictEqual(rowNames(c.scroll()), ['tmdb_top']);
  assert.strictEqual(c.portions, 2);
});

test('stock rows ended: reject, no warning', () => {
  const c = homeWithStock([[POPULAR]], { news: withSeasons(1, 1) });
  c.scroll();
  assert.deepStrictEqual([c.scroll(), c.scroll()], [null, null]);
  assert.deepStrictEqual([c.warn, c.mains.length], [[], 1]);
});

test('stock main failed: own rows stay, warn', () => {
  const c = homeWithStock([], { news: withSeasons(1, 1) });
  assert.deepStrictEqual([c.home[0].length, c.empty], [4, 0]);
  assert.deepStrictEqual([c.scroll(), c.scroll()], [null, null]);
  assertWarned(c, 'kp-reactions-fix', 'main');
  assert.strictEqual(c.mains.length, 1);
});

// --- Рейтинг Кинопоиска на карточке (spec card-ratings) ---

const FIGHT = { id: 550, source: 'tmdb', title: 'Бойцовский клуб', original_title: 'Fight Club', original_language: 'en', release_date: '1999-10-15' };
const LIGHTHOUSE = { id: 700, source: 'tmdb', title: 'Тихий маяк', original_title: 'Тихий маяк', original_language: 'ru', release_date: '2025-05-01' };
const RATED_SHOW = { id: 80, source: 'cub', name: 'Сериал 80', original_name: 'Show 80', original_language: 'en', first_air_date: '2020-01-01' };
const BY_ID = (type, id) => CUB_URL + '3/' + type + '/' + id + '?api_key=core-key&language=ru';
const HIDDEN = { hidden: true, text: '' };

test('kp rating by id', () => {
  const c = openCard({ card: FIGHT, rating: { id: 550, kp_rating: '8.6' } });
  assert.deepStrictEqual(c.rating, [{ url: BY_ID('movie', 550), timeout: 5000, post: false, params: { cache: { life: 1440 } } }]);
  assert.deepStrictEqual(c.kp, { hidden: false, text: '8.6' });
  assert.deepStrictEqual(c.warn, []);
});

test('kp rating of russian title by search', () => {
  const results = [{ id: 701, kp_rating: '6.5' }, { id: 700, kp_rating: '7.1' }];
  const c = openCard({ card: LIGHTHOUSE, rating: { results } });
  assert.deepStrictEqual(c.rating.map((r) => r.url), [CUB_URL + 'search/movie?language=ru&query=' + encodeURIComponent('Тихий маяк')]);
  assert.deepStrictEqual(c.kp, { hidden: false, text: '7.1' });
});

test('kp rating of cub series', () => {
  const c = openCard({ card: RATED_SHOW, rating: { id: 80, kp_rating: 7.9 } });
  assert.deepStrictEqual(c.rating.map((r) => r.url), [BY_ID('tv', 80)]);
  assert.deepStrictEqual(c.kp, { hidden: false, text: '7.9' });
});

test('kp rating skips same title with other id', () => {
  const c = openCard({ card: LIGHTHOUSE, rating: { results: [{ id: 701, title: 'Тихий маяк', kp_rating: '6.5' }] } });
  assert.deepStrictEqual([c.rating.length, c.kp, c.warn], [1, HIDDEN, []]);
});

test('no kp rating: no label, no warning', () => {
  for (const rating of [{ id: 550 }, { id: 550, kp_rating: 0 }, { id: 550, kp_rating: '0.0' }, { id: 550, kp_rating: null }]) {
    const c = openCard({ card: FIGHT, rating });
    assert.deepStrictEqual([c.rating.length, c.kp, c.warn], [1, HIDDEN, []], JSON.stringify(rating));
  }
});

test('card opens before kp rating answer', () => {
  const c = openCard({ card: FIGHT, rating: 'never' });
  assert.strictEqual(c.rating.length, 1);
  assert.ok(c.button('button--kp-trailer'), 'кнопки на месте');
  assert.deepStrictEqual([c.kp, c.warn], [HIDDEN, []]);
});

test('kp rating without play button', () => {
  const c = openCard({ card: FIGHT, play: false, rating: { id: 550, kp_rating: '8.6' } });
  assert.deepStrictEqual(c.kp, { hidden: false, text: '8.6' });
});

test('kp rating request failed: warn', () => {
  const c = openCard({ card: FIGHT, rating: { status: 500, statusText: 'error' } });
  assert.deepStrictEqual(c.kp, HIDDEN);
  assertWarned(c, 'kp-reactions-fix', 'Бойцовский клуб', 'HTTP 500');
  assert.ok(c.button('button--kp-trailer'), 'кнопки на месте');
});

// Срок держит сам запрос (Reguest.timeout): по нему ядро отвечает ошибкой со statusText timeout.
test('kp rating timeout: warn', () => {
  const c = openCard({ card: FIGHT, rating: { status: 0, statusText: 'timeout' } });
  assert.deepStrictEqual([c.rating[0].timeout, c.kp], [5000, HIDDEN]);
  assertWarned(c, 'kp-reactions-fix', 'Бойцовский клуб', 'timeout');
});

test('kp rating malformed answer: warn', () => {
  for (const [card, rating] of [[LIGHTHOUSE, {}], [LIGHTHOUSE, null], [FIGHT, null], [FIGHT, 'x']]) {
    const c = openCard({ card, rating });
    assert.deepStrictEqual(c.kp, HIDDEN);
    assertWarned(c, 'kp-reactions-fix', card.title);
  }
});

test('no kp rating label in card: warn', () => {
  const c = openCard({ card: FIGHT, label: false, rating: { id: 550, kp_rating: '8.6' } });
  assertWarned(c, 'kp-reactions-fix', 'Бойцовский клуб', '.rate--kp');
  assert.ok(c.button('button--kp-trailer'), 'кнопки на месте');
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
    assert.ok(c.listeners.full, 'остальной плагин запущен');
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
    assert.ok(c.listeners.full, 'остальной плагин запущен');
  }
});

test('empty main calls onerror', () => {
  const c = home();
  assert.deepStrictEqual([c.home, c.empty], [[], 1]);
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
    { id: 1185344, source: 'cub', title: 'Зверь', original_title: 'The Beast', imdb_id: 'tt1' },
    { id: 77338, source: 'tmdb', title: '1+1', original_title: 'Intouchables' },
  ].map((data) => visible(c, seasonCard(data)));
  assert.deepStrictEqual(movies.map(badgeTexts), [[], []]);
  assert.deepStrictEqual(c.tv, []);
});

test('series without aired episode no badge', () => {
  const { c, card } = badgeFor(tvInfo(null, episode(1, 1), { 1: 8 }));
  assert.deepStrictEqual(badgeTexts(card), []);
  assert.ok(warnedWith(c, 'no last episode', '153312'), JSON.stringify(c.warn));
});

test('core source card badge without search', () => {
  for (const source of ['tmdb', 'cub']) {
    const { c, card } = badgeFor(GANGSTERLAND, tmdbShow(247718, source));
    assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/247718'], source);
    assert.deepStrictEqual(badgeTexts(card), ['S2 ✓'], source);
  }
});

test('repeat visible no new request', () => {
  const c = load({ open: false, tv: TULSA });
  const cards = [tmdbShow(153312), tmdbShow(236235)].map((data) => visible(c, seasonCard(data)));
  cards.forEach((card) => visible(c, card));
  const twins = [tmdbShow(153312), tmdbShow(236235)].map((data) => visible(c, seasonCard(data)));
  assert.deepStrictEqual(cards.concat(twins).map(badgeTexts), Array(4).fill(['S4 6/10']));
  assert.deepStrictEqual(c.tv.map((t) => t.url), ['tv/153312', 'tv/236235']);
});

test('same card id two cards one request', () => {
  const c = load({ open: false, defer: true, tv: TULSA });
  const one = visible(c, seasonCard(tmdbShow(153312)));
  const two = visible(c, seasonCard(tmdbShow(153312)));
  assert.deepStrictEqual([badgeTexts(one), badgeTexts(two)], [[], []]);
  c.late.splice(0).forEach((fn) => fn());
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
    assert.ok(c.ctx.Lampa.Api.sources.tmdb.__season_checks === 0, drop);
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

test('torrent news row first', () => {
  const c = home({ recs: BOTH_RECS, news: newsOf(30) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [NEWS_ROW, REC_MOVIES, REC_SERIES]);
  const r = row(c, NEWS_ROW);
  assert.deepStrictEqual(recIds(r), range(1, 20));
  assert.ok(allTmdb(r.results), JSON.stringify(r.results));
});

test('torrent news requested once', () => {
  const c = home({ news: newsOf(3) });
  assert.deepStrictEqual(c.news.map((r) => r.url), [NEWS_URL]);
});

test('torrent news skips watched tmdb', () => {
  const c = home({ history: [watchedMovie(3)], news: newsOf(25) });
  const ids = recIds(row(c, NEWS_ROW));
  assert.deepStrictEqual(ids, [1, 2].concat(range(4, 18)));
  assert.strictEqual(ids[19], 21);
});

test('torrent news keeps movie with tv id', () => {
  const c = home({ history: [{ id: 3, source: 'tmdb', name: 'Сериал 3', number_of_seasons: 1 }], news: newsOf(5) });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), range(1, 5));
});

test('torrent news all watched: no row', () => {
  const c = home({ history: range(1, 3).map(watchedMovie), recs: [recMovie(501), recShow(502)], news: newsOf(3) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES, REC_SERIES]);
  assert.ok(newsLogged(c.warn), JSON.stringify(c.warn));
  assert.deepStrictEqual([c.noty, c.error], [[], []]);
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
    assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES, REC_SERIES], reason);
    assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
    assert.ok(c.noty[0].includes('Новинки на торрентах') && c.noty[0].includes(reason), c.noty[0]);
    assert.ok(!c.noty[0].includes('no seasons'), c.noty[0]);
    assert.strictEqual(c.error.length, 1, JSON.stringify(c.error));
    assert.ok(newsLogged(c.error, reason), JSON.stringify(c.error));
  }
});

// Срок держит сам запрос (Reguest.timeout): по нему ядро отвечает ошибкой со statusText timeout.
test('torrent news timeout: noty and error', () => {
  const c = home({ recs: BOTH_RECS, news: { status: 0, statusText: 'timeout' } });
  assert.strictEqual(c.news[0].timeout, 5000);
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES, REC_SERIES]);
  assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
  assert.ok(newsLogged(c.error, 'timeout'), JSON.stringify(c.error));
});

test('torrent news empty: warn only', () => {
  const c = home({ recs: BOTH_RECS });
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES, REC_SERIES]);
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
  assert.deepStrictEqual(titlesOf(c.home[0]), [NEWS_ROW, SEASONS_ROW, REC_MOVIES, REC_SERIES]);
  const r = row(c, SEASONS_ROW);
  assert.deepStrictEqual(recIds(r), range(101, 20));
  assert.ok(allTmdb(r.results), JSON.stringify(r.results));
  assert.ok(r.results.every((card) => card.name && !card.title), JSON.stringify(r.results));
  assert.strictEqual(c.news.length, 1);
});

test('torrent seasons row without news row', () => {
  const c = home({ recs: BOTH_RECS, news: withSeasons(0, 5) });
  assert.deepStrictEqual(titlesOf(c.home[0]), [SEASONS_ROW, REC_MOVIES, REC_SERIES]);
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
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_MOVIES, REC_SERIES]);
  assert.strictEqual(c.noty.length, 1, JSON.stringify(c.noty));
  assert.ok(newsLogged(c.error, 'HTTP 0 error'), JSON.stringify(c.error));
});

test('torrent seasons missing: noty, news row stays', () => {
  const c = home({ recs: BOTH_RECS, news: { stale: null, results: newsFilms(5) } });
  assert.deepStrictEqual(titlesOf(c.home[0]), [NEWS_ROW, REC_MOVIES, REC_SERIES]);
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
  assert.deepStrictEqual([c.home, c.empty], [[], 1], 'других рядов нет');
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [70]);
});

test('torrent seasons watched series back after season check', () => {
  const news = { stale: null, results: [], seasons: [{ season: 6, card: seasonShow(70) }] };
  const history = [{ id: 70, source: 'tmdb', name: 'Сериал 70', number_of_seasons: 5 }];
  const c = home({ news, history, tv: aired('2026-11-10', 6) });
  assert.deepStrictEqual([c.home, c.empty], [[], 1], 'других рядов нет');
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
// Сколько раз плагин записал ключ.
const setsOf = (c, key) => c.sets.filter((name) => name === key).length;

const OPEN_550 = { id: 550, method: 'movie', imdb_id: 'tt1' };

test('opened tmdb film remembered', () => {
  for (const source of ['tmdb', 'cub']) {
    const c = load({ open: false });
    openSource(c, source, OPEN_550);
    assert.strictEqual(c.done.length, 1, source);
    assert.deepStrictEqual(openedOf(c), [550], source);
  }
});

test('opened same film again: no write', () => {
  const c = load({ open: false, opened: [550, 'tt1', 'KP_1'] });
  openSource(c, 'tmdb', OPEN_550);
  assert.strictEqual(setsOf(c, OPENED), 0);
  assert.deepStrictEqual(openedOf(c), [550, 'tt1', 'KP_1']);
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
  assert.strictEqual(setsOf(c, OPENED), 0);
});

test('opened memory not evicted', () => {
  const c = load({ open: false, opened: range(1, 1000) });
  openSource(c, 'tmdb', { id: 1001, method: 'movie', imdb_id: 'tt1001' });
  assert.deepStrictEqual(openedOf(c), range(1, 1001));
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

test('opened tv card not hidden', () => {
  const c = home({ opened: [103], recs: [recMovie(1), recShow(103)] });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [103]);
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
  assert.deepStrictEqual(titlesOf(c.home[0]), [REC_SERIES]);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'movie'), JSON.stringify(c.warn));
});

// --- Память открытых сериалов (spec kp-main-opened-series) ---

const SERIES = 'kp_opened_series';
const seriesOf = (c) => plain(c.store[SERIES]);
// Запись, сделанная ещё из Кинопоиска: сериал TMDB 70 с прежними id.
const SEVENTH_3 = { ids: ['KP_7', 'tt7', 70], s: 3, n: 3 };
const seasonTv = (n) => aired('2026-11-10', n);
// Ответ сервиса новинок только с рядом сезонов: сериалы ids, сезон 2.
const seasonsOnly = (...ids) => ({ stale: null, results: [], seasons: ids.map((id) => ({ season: 2, card: seasonShow(id) })) });
const runLate = (c) => { while (c.late.length) c.late.shift()(); };

const OPEN_70 = { id: 70, method: 'tv', imdb_id: 'tt7' };

test('opened tmdb series remembered, no extra request', () => {
  for (const source of ['tmdb', 'cub']) {
    const c = load({ open: false, tv: seasonTv(3) });
    openSource(c, source, OPEN_70);
    assert.deepStrictEqual(seriesOf(c), [{ ids: [70, 'tt7'], s: 3, n: 3 }], source);
    assert.deepStrictEqual(c.tv.map((r) => r.url), ['tv/70'], source);
    assert.strictEqual(c.done.length, 1, source);
  }
});

test('opened tmdb series folds two records', () => {
  const openedSeries = [{ ids: ['KP_7', 'tt7'], s: 2, n: 2 }, { ids: [80], s: 1, n: 1 }, { ids: [70], s: 3, n: 3 }];
  const c = load({ open: false, tv: seasonTv(3), openedSeries });
  openSource(c, 'tmdb', OPEN_70);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [80], s: 1, n: 1 }, { ids: [70, 'KP_7', 'tt7'], s: 3, n: 3 }]);
});

test('opened tmdb series folds two records without season', () => {
  const openedSeries = [{ ids: ['KP_7', 'tt7'], s: 2, n: 2 }, { ids: [70], s: 3, n: 4 }];
  const c = load({ open: false, tv: 'error', openedSeries });
  openSource(c, 'tmdb', OPEN_70);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [70, 'KP_7', 'tt7'], s: 4, n: 4 }]);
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
  const c = load({ open: false, tv: seasonTv(3), openedSeries: [{ ids: ['KP_7', 'tt7'], s: 3, n: 3 }] });
  openSource(c, 'tmdb', OPEN_70);
  assert.deepStrictEqual(seriesOf(c), [SEVENTH_3]);
});

test('opened film not in series memory', () => {
  const c = load({ open: false });
  openSource(c, 'tmdb', { id: 70, method: 'movie', imdb_id: 'tt7' });
  assert.strictEqual(c.done.length, 1);
  assert.ok(!(SERIES in c.store), JSON.stringify(c.store[SERIES]));
});

test('opened series full error not remembered', () => {
  const c = load({ open: false, fullError: true, tv: seasonTv(3) });
  openSource(c, 'tmdb', OPEN_70);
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

test('series with newer season not hidden', () => {
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 4 }], news: seasonsOnly(70), tv: seasonTv(4) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [70]);
});

test('series without season hidden', () => {
  const c = home({ openedSeries: [{ ids: [72], s: null, n: null }], news: seasonsOnly(72, 73), tv: 'error' });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [73]);
});

test('film with series id not hidden', () => {
  const news = { stale: null, results: [newsFilm(70), newsFilm(71)], seasons: [] };
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 3 }], news });
  assert.deepStrictEqual(recIds(row(c, NEWS_ROW)), [70, 71]);
});

test('record with old kp id hides tmdb series', () => {
  const c = home({ recs: [recShow(80), recShow(81)], openedSeries: [{ ids: ['KP_8', 'tt8', 80], s: 2, n: 2 }] });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [81]);
});

test('history series hidden by id', () => {
  const history = [{ id: 80, source: 'cub', name: 'Сериал 80', first_air_date: '2020-01-01' }];
  const stock = [[stockRow('tmdb_tv', recShow(80), recShow(81))]];
  const c = home({ history, recs: BOTH_RECS, stock });
  assert.deepStrictEqual(recIds(c.scroll()[0]), [81]);
});

// --- Сезон скрытого сериала (spec kp-main-opened-series) ---

test('hidden series in lazy row checked, back next build', () => {
  const c = home({ recs: [recShow(70), recShow(73)], openedSeries: [SEVENTH_3], tv: seasonTv(4) });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [73]);
  assert.deepStrictEqual(seriesOf(c), [{ ids: ['KP_7', 'tt7', 70], s: 3, n: 4 }]);
  assert.deepStrictEqual(recIds(row(c, REC_SERIES, c.main()[0])).sort(), [70, 73]);
});

test('hidden series in stock row checked once per build', () => {
  const stock = [[stockRow('tmdb_tv', recShow(70), recShow(73))], [stockRow('tmdb_top', recShow(70))]];
  const c = home({ recs: [recShow(70), recShow(74)], stock, openedSeries: [SEVENTH_3], tv: seasonTv(3) });
  assert.deepStrictEqual([recIds(c.scroll()[0]), c.scroll()], [[73], null]);
  assert.deepStrictEqual(c.tv.map((r) => r.url), ['tv/70']);
});

test('history series record from number_of_seasons', () => {
  const history = [{ id: 80, source: 'tmdb', name: 'Сериал 80', number_of_seasons: 2, first_air_date: '2020-01-01' }];
  const c = home({ history, news: seasonsOnly(80, 81), tv: seasonTv(3) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [81]);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [80], s: 2, n: 3 }]);
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [80, 81]);
});

test('history series without seasons count: first season', () => {
  const history = [{ id: 90, source: 'tmdb', name: 'Сериал 90', first_air_date: '2020-01-01' }];
  const c = home({ history, news: seasonsOnly(90, 91), tv: seasonTv(3) });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [91]);
  assert.deepStrictEqual(seriesOf(c), [{ ids: [90], s: 3, n: 3 }]);
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [91]);
});

test('series opened during season check: both kept', () => {
  const tv = (id) => seasonTv(id === 80 ? 2 : 4);
  const c = home({ recs: [recShow(70), recShow(73)], openedSeries: [SEVENTH_3], tv, defer: true });
  const check = c.late.splice(0);
  openSource(c, 'tmdb', { id: 80, method: 'tv', imdb_id: '' });
  runLate(c);
  assert.deepStrictEqual(seriesOf(c), [SEVENTH_3, { ids: [80], s: 2, n: 2 }]);
  check.forEach((answer) => answer());
  assert.deepStrictEqual(seriesOf(c), [{ ids: ['KP_7', 'tt7', 70], s: 3, n: 4 }, { ids: [80], s: 2, n: 2 }]);
});

test('hidden series season failed: warn, memory kept', () => {
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 3 }], recs: [recShow(70), recShow(71)], tv: 'error' });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)), [71]);
  assert.strictEqual(setsOf(c, SERIES), 0);
  assert.ok(warnedWith(c, 'kp-reactions-fix:', 'Сериал 70', 'error'), JSON.stringify(c.warn));
});

// --- Счётчик проверок сезона (spec kp-main-opened-series) ---

const seasonChecks = (c) => c.ctx.Lampa.Api.sources.tmdb.__season_checks;

test('season checks: counted until answered', () => {
  assert.strictEqual(seasonChecks(load({ open: false })), 0);
  const c = home({ openedSeries: [SEVENTH_3], news: seasonsOnly(70, 71), tv: seasonTv(4), defer: true });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [71]);
  assert.strictEqual(seasonChecks(c), 1);
  runLate(c);
  assert.strictEqual(seasonChecks(c), 0);
});

test('season checks: counted across builds', () => {
  const c = home({ openedSeries: [SEVENTH_3], news: seasonsOnly(70, 71), tv: seasonTv(4), defer: true });
  assert.deepStrictEqual(recIds(seasonsRowAgain(c)), [71]);
  assert.strictEqual(seasonChecks(c), 2);
  runLate(c);
  assert.strictEqual(seasonChecks(c), 0);
});

test('season checks: failed answer counted out', () => {
  const c = home({ openedSeries: [{ ids: [70], s: 3, n: 3 }], news: seasonsOnly(70, 71), tv: 'error' });
  assert.deepStrictEqual(recIds(row(c, SEASONS_ROW)), [71]);
  assert.strictEqual(seasonChecks(c), 0);
});

test('recs row hides opened series', () => {
  const c = home({ recs: [recShow(60), recShow(61), recShow(62)], openedSeries: [{ ids: [61], s: 2, n: 2 }] });
  assert.deepStrictEqual(recIds(row(c, REC_SERIES)).sort(), [60, 62]);
  assert.deepStrictEqual(recIdsOf(c.ctx.Lampa.Recomends.get('tv')).sort(), [60, 61, 62]);
});

// ---- Отметка просмотра трейлера (spec kp-card-trailers, «Отметка просмотра трейлера») ----

// Выдуманная карточка: ролик сервиса первым в «Трейлеры», en-ролик TMDB следом.
const QUIET = { imdb_id: '', type: 'movie', title: 'Тихий маяк', original_title: 'The Quiet Lighthouse', release_date: '2025-05-01', id: 900001, source: 'tmdb' };
const QUIET_VIDEOS = { results: [{ key: 'fake-en-1', site: 'YouTube', type: 'Trailer', iso_639_1: 'en', name: 'The Quiet Lighthouse | Trailer', published_at: '2025-04-01T10:00:00.000Z' }] };
const QUIET_PICK = { video_id: 'fake-video-1', title: 'Тихий маяк — трейлер', confidence: 0.9, reason: 'ru language' };
const QUIET_CARD = { movie: QUIET, videos: QUIET_VIDEOS, service: QUIET_PICK };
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
  assert.ok(reportItem(menu(c, { source: 'tmdb', id: 900001 })), 'карточка собрана');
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
  assert.ok(reportItem(menu(c, { source: 'tmdb', id: 900001 })), 'карточка собрана');
  watch(c, 'fake-video-1', 0.2 * SEC, 30 * SEC);
  assert.strictEqual(c.youtube.length, 1);
  assert.deepStrictEqual(c.marks, []);
});

test('отметка: фон позже 10 с после запуска — без /seen', () => {
  const c = load({ ...QUIET_CARD, mark: {} });
  assert.ok(reportItem(menu(c, { source: 'tmdb', id: 900001 })), 'карточка собрана');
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
