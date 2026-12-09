(async function () {
  // Открытый сезон уходит из ряда (spec kp-main-torrent-seasons-row, сценарий «Открытый сезон на
  // приставке»): первая карточка ряда «Новые сезоны на торрентах» открыта «ОК» -> пары её сезонов из
  // ответа сервиса в kp_torrent_seasons_opened, в новой сборке Главной сериала нет в ряду, в «Ещё» он
  // на своём месте ответа. Память и kp_now_watching_seen (открытие снимает подъём карточки)
  // возвращаются к прежнему значению в finally, чтобы проверка не прятала сериал у пользователя.
  var KEYS = ['kp_torrent_seasons_opened', 'kp_now_watching_seen'];
  var TITLE = 'Новые сезоны на торрентах';
  var is = function (r) { return r.url === SEASONS_URL; };
  var listOf = function (params) {
    return new Promise(function (resolve) { Lampa.Api.sources.KP.list(params, resolve, function () { resolve(null); }); });
  };

  await waitHome();
  var line = lines().filter(function (l) { return is(l.data); })[0];
  Live.check(line && line.data.results.length, 'нет ряда «' + TITLE + '»');
  var show = line.data.results[0];
  var answer = await fetch('http://127.0.0.1:9119/news').then(function (r) { return r.json(); });
  var ids = answer.seasons.map(function (e) { return e.card.id; });
  var pairs = answer.seasons.filter(function (e) { return e.card.id === show.id; }).map(function (e) { return e.card.id + ':' + e.season; });
  Live.check(pairs.length, 'сериала ' + show.id + ' нет в seasons ответа');

  var before = KEYS.map(function (key) { return window.localStorage.getItem(key); });
  try {
    var el = Array.prototype.slice.call(line.render(true).querySelectorAll('.card')).filter(function (c) {
      return c.card_data && c.card_data.id === show.id;
    })[0];
    Live.check(el, 'нет элемента карточки ' + show.id + ' в ряду');
    enter(el);
    var full = await Live.waitFor(function () {
      var a = Lampa.Activity.active();
      return a.component === 'full' && String(a.id) === String(show.id);
    }, 10000);
    var a = Lampa.Activity.active();
    Live.check(full, 'открылось ' + a.component + ' id ' + a.id + ', а не карточка ' + show.id);
    var stored = [];
    var remembered = await Live.waitFor(function () {
      stored = Lampa.Storage.get(KEYS[0], '[]');
      return Array.isArray(stored) && pairs.every(function (p) { return stored.indexOf(p) !== -1; });
    }, 10000);
    Lampa.Activity.backward();
    await Live.waitFor(function () { return Lampa.Activity.active().component !== 'full'; }, 5000);
    Live.check(remembered, KEYS[0] + ' без ' + pairs.join(', ') + ': ' + JSON.stringify(stored).slice(-200));

    var again = (await loadMain(is)).filter(is)[0];
    var left = again ? again.results.map(function (c) { return c.id; }) : [];
    Live.check(left.indexOf(show.id) === -1, 'сериал ' + show.id + ' остался в ряду «' + TITLE + '»');
    var at = ids.indexOf(show.id);
    var page = await listOf({ url: SEASONS_URL, page: Math.floor(at / 20) + 1 });
    var onPage = page ? page.results.map(function (c) { return c.id; }) : [];
    Live.check(onPage[at % 20] === show.id, 'сериал ' + show.id + ' не на месте ' + at + ' в «Ещё»: ' + JSON.stringify(onPage));
    return 'ok: «' + TITLE + '»: ' + show.name + ' ' + show.id + ' — ' + pairs.join(', ') + ' запомнены, ушёл из ряда (' +
      left.length + ' карточек), в «Ещё» на месте ' + at;
  } finally {
    KEYS.forEach(function (key, i) {
      if (before[i] === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, before[i]);
    });
  }
})()
