(async function () {
  // Ротация рядов новинок (spec kp-main-new-release-rows, сценарий «Ротация на приставке»). Шаг
  // запускается дважды, PHASE задаёт main-rows.sh: 'builds' — 5 сборок первой порции подгрузки,
  // 'open' — KP.full первой карточки «Топ новинок: фильмы» последней сборки и ещё одна сборка. Обе
  // памяти, что пишет KP.full, сохраняются в 'builds' и восстанавливаются в 'open'.
  var TOP = 'Топ новинок: фильмы';
  var KEYS = ['kp_opened_cards', 'kp_now_watching_seen'];
  var KP = Lampa.Api.sources.KP;

  // Первая порция подгрузки Главной KP: ряды новинок.
  async function build() {
    var next;
    await new Promise(function (resolve, reject) {
      next = KP.main({}, resolve, function () { reject(new Error('KP.main: onerror')); });
    });
    var portion = await new Promise(function (resolve) { next(resolve, function () { resolve([]); }); });
    var top = portion.filter(function (r) { return r.title === TOP; })[0];
    Live.check(top, 'в первой порции подгрузки нет «' + TOP + '»');
    return portion;
  }
  function ids(row) { return row.results.map(function (c) { return c.id; }).join(','); }

  if (PHASE === 'builds') {
    window.__rotation = { saved: KEYS.map(function (k) { return localStorage.getItem(k); }) };
    var sets = [];
    var last;
    for (var i = 0; i < 5; i++) {
      last = await build();
      sets.push(ids(last.filter(function (r) { return r.title === TOP; })[0]));
    }
    Live.check(sets.some(function (s) { return s !== sets[0]; }), '«' + TOP + '»: 5 сборок дали один набор id');
    window.__rotation.card = last.filter(function (r) { return r.title === TOP; })[0].results[0];
    return 'ok: разных наборов «' + TOP + '» ' + sets.filter(function (s, k) { return sets.indexOf(s) === k; }).length + ' из 5';
  }

  var rot = window.__rotation;
  Live.check(rot && rot.card, 'нет итога фазы builds');
  try {
    KP.full({ card: rot.card, id: rot.card.id, method: rot.card.number_of_seasons ? 'tv' : 'movie' }, function () {}, function () {});
    var again = await build();
    var left = again.filter(function (r) {
      return r.results.some(function (c) { return c.id === rot.card.id; });
    }).map(function (r) { return r.title; });
    Live.check(!left.length, 'открытая ' + rot.card.id + ' осталась в рядах новинок: ' + left.join(', '));
    return 'ok: открытой ' + rot.card.id + ' нет в рядах новинок';
  } finally {
    // Восстановление памяти — прямо в localStorage: Lampa.Storage.set сохранённое значение снова
    // разобрало бы и записало, а отсутствие ключа — не записало бы.
    KEYS.forEach(function (k, n) {
      if (rot.saved[n] === null) localStorage.removeItem(k);
      else localStorage.setItem(k, rot.saved[n]);
    });
  }
})()
