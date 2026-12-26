// Общие помощники JS-шагов живых проверок; tests/live/lib.sh (step) склеивает этот
// файл с lib.js сценария и шагом.
var Live = {
  sleep: function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); },
  check: function (ok, msg) { if (!ok) throw new Error(msg); },
  // Опрашивать fn каждые 250 мс до ms; истина — дождались.
  waitFor: async function (fn, ms) {
    var end = Date.now() + ms;
    while (Date.now() < end) {
      if (fn()) return true;
      await Live.sleep(250);
    }
    return !!fn();
  }
};

// Дождаться конца проверок сезона плагина (tmdb.__season_checks, не дольше 10 с); не дождался — текст
// причины, иначе ''. Не бросает: keepStorage зовёт её в finally до возврата ключей.
async function seasonChecksDone() {
  var tmdb = Lampa.Api.sources.tmdb;
  if (!tmdb || typeof tmdb.__season_checks !== 'number') return 'нет tmdb.__season_checks: плагин без счётчика проверок сезона';
  var done = await Live.waitFor(function () { return tmdb.__season_checks === 0; }, 10000);
  return done ? '' : 'проверки сезона не закончились за 10 с: ' + tmdb.__season_checks;
}

// Выполнить fn и в finally вернуть ключи localStorage keys к значениям до вызова: шаг не оставляет
// следов в памяти пользователя. Возврат — через Lampa.Storage.set без события: он пишет тот же текст
// и обновляет кэш Lampa.Storage.get, который прямая запись в localStorage не трогает. Проверки сезона
// плагина пишут kp_opened_series после сборки Главной, поэтому снимок и возврат ждут их конца
// (seasonChecksDone): до снимка — чтобы не откатить запись сборки на экране, до возврата — чтобы
// запись сборки шага не пережила возврат. Не дождался до снимка — fn не зовётся; после fn — ключи
// всё равно возвращаются, а падение шага важнее причины ожидания.
async function keepStorage(keys, fn) {
  var pending = await seasonChecksDone();
  Live.check(!pending, pending);
  var before = keys.map(function (key) { return window.localStorage.getItem(key); });
  var result;
  try {
    result = await fn();
  } finally {
    pending = await seasonChecksDone();
    keys.forEach(function (key, i) {
      Lampa.Storage.set(key, before[i] === null ? '' : before[i], true);
      if (before[i] === null) window.localStorage.removeItem(key);
    });
  }
  // Сюда доходит, только если fn не упал: его причина важнее причины ожидания.
  Live.check(!pending, pending);
  return result;
}

// url рядов «Новинки на торрентах» и «Новые сезоны на торрентах» (NEWS_URL и SEASONS_URL плагина) и
// кнопка «Ещё» ряда.
var NEWS_URL = 'torrent_news';
var SEASONS_URL = 'torrent_seasons';
var MORE = '.items-line__more, .card-more';

// Признак сериала и ключ тайтла — как isTv и recKey в plugins/kp-reactions-fix.js.
function isTv(card) { return !!(card.number_of_seasons || card.first_air_date); }
function recKey(id, tv) { return id + ':' + (tv ? 'tv' : 'movie'); }

// Ключи тайтлов истории по id записей tmdb и cub.
function watchedKeys() {
  var watched = {};
  Lampa.Favorite.get({ type: 'history' }).forEach(function (h) {
    if (h.source === 'tmdb' || h.source === 'cub') watched[recKey(h.id, isTv(h))] = true;
  });
  return watched;
}

// Ряды активной Главной (компонент main), пусто — Главная не активна.
function lines() {
  var a = Lampa.Activity.active();
  return a.component === 'main' && a.activity.component && a.activity.component.items || [];
}

// Ждёт Главную tmdb от двух рядов: столько своих рядов плагин даёт без сервиса новинок (опрос раз в
// 250 мс, до 20 с). Возвращает момент сборки от старта страницы, мс.
async function waitHome() {
  var built = await Live.waitFor(function () { return lines().length >= 2; }, 20000);
  var builtAt = Math.round(performance.now());
  var a = Lampa.Activity.active();
  Live.check(built, 'Главная не собралась: активна ' + a.component + ', источник ' + a.source);
  Live.check(a.source === 'tmdb', 'источник Главной ' + a.source + ', нужен tmdb');
  return builtAt;
}

// Нажатие «ОК» пульта на элементе: тот же hover:enter, что шлёт навигатор (как HC.enter).
function enter(el) {
  var ev = document.createEvent('Event');
  ev.initEvent('hover:enter', false, true);
  el.dispatchEvent(ev);
}

// Элемент карточки id в ряду line; нет — undefined.
function cardEl(line, id) {
  return Array.prototype.slice.call(line.render(true).querySelectorAll('.card')).filter(function (c) {
    return c.card_data && c.card_data.id === id;
  })[0];
}

// Ответ сервиса новинок на приставке (docs/jacred-on-ugoos.md).
async function newsAnswer() {
  return fetch('http://127.0.0.1:9119/news').then(function (r) { return r.json(); });
}

// Страница списка «Ещё» через tmdb.list; ошибка списка — null.
function listOf(params) {
  return new Promise(function (resolve) { Lampa.Api.sources.tmdb.list(params, resolve, function () { resolve(null); }); });
}

// Новая сборка Главной: первая порция tmdb.main и подгрузка, пока нет ряда, где is(ряд). Возвращает все
// собранные ряды; порции кончились, а ряда нет — ошибка с его именем name.
async function loadMain(name, is) {
  var tmdb = Lampa.Api.sources.tmdb;
  var next;
  var rows = await new Promise(function (resolve, reject) {
    next = tmdb.main({}, resolve, function () { reject(new Error('tmdb.main: onerror')); });
  });
  while (!rows.some(is)) {
    var portion = await new Promise(function (resolve) { next(resolve, function () { resolve(null); }); });
    Live.check(portion, 'в сборке Главной нет ряда «' + name + '», ряды: ' +
      rows.map(function (r) { return r.title; }).join(' | '));
    rows = rows.concat(portion);
  }
  return rows;
}
