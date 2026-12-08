(async function () {
  // Открытый фильм уходит из рядов (spec kp-main-opened-movies, сценарий «Открытый фильм уходит из
  // рядов»): первая карточка ряда ROW (задаёт opened-movies.sh) открыта «ОК» -> её id в
  // kp_opened_movies, в новой сборке Главной фильма нет в этом ряду, в «Ещё» он есть. Ряда «Топ
  // новинок: фильмы» на экране Главной нет до прокрутки: его карточка открывается тем же
  // Activity.push, что зовёт «ОК». Память и kp_now_watching_seen (открытие снимает подъём карточки)
  // возвращаются к прежнему значению в finally, чтобы проверка не прятала фильм у пользователя.
  var KEYS = ['kp_opened_movies', 'kp_now_watching_seen'];
  var TOP = 'Топ новинок: фильмы';
  var KP = Lampa.Api.sources.KP;
  var listOf = function (params) {
    return new Promise(function (resolve) { KP.list(params, resolve, function () { resolve(null); }); });
  };
  var has = function (list, id) { return !!list && list.some(function (c) { return c.id === id; }); };
  var spec = [
    { title: 'Сейчас смотрят фильмы', is: function (r) { return r.url === URLS[0]; },
      more: async function (id) { return has((await listOf({ url: URLS[0], page: 1 }) || {}).results, id); } },
    { title: 'Новинки на торрентах', is: function (r) { return r.url === NEWS_URL; },
      more: async function (id) {
        var answer = await fetch('http://127.0.0.1:9119/news').then(function (r) { return r.json(); });
        var at = answer.results.map(function (c) { return c.id; }).indexOf(id);
        return at !== -1 && has((await listOf({ url: NEWS_URL, page: Math.floor(at / 20) + 1 }) || {}).results, id);
      } },
    { title: 'Рекомендуем посмотреть фильмы', is: function (r) { return r.title.indexOf('Рекомендуем посмотреть фильмы') === 0; },
      more: async function (id) { return has(Lampa.Recomends.get('movie'), id); } },
    { title: TOP, is: function (r) { return r.title === TOP; },
      more: async function (id, url) {
        for (var page = 1; page <= 5; page++) if (has((await listOf({ url: url, page: page }) || {}).results, id)) return true;
        return false;
      } }
  ][ROW];

  await waitHome();
  var line = lines().filter(function (l) { return spec.is(l.data); })[0];
  var row = line ? line.data : (await loadMain(spec.is)).filter(spec.is)[0];
  Live.check(row && row.results.length, 'нет ряда «' + spec.title + '»');
  var film = row.results[0];

  var before = KEYS.map(function (key) { return window.localStorage.getItem(key); });
  try {
    if (line) {
      var el = Array.prototype.slice.call(line.render(true).querySelectorAll('.card')).filter(function (c) {
        return c.card_data && c.card_data.id === film.id;
      })[0];
      Live.check(el, 'нет элемента карточки ' + film.id + ' в ряду');
      enter(el);
    } else {
      Lampa.Activity.push({ url: '', component: 'full', id: film.id, method: 'movie', card: film, source: 'KP' });
    }
    var full = await Live.waitFor(function () {
      var a = Lampa.Activity.active();
      return a.component === 'full' && String(a.id) === String(film.id);
    }, 10000);
    var a = Lampa.Activity.active();
    Live.check(full, 'открылось ' + a.component + ' id ' + a.id + ', а не карточка ' + film.id);
    var ids = [];
    var remembered = await Live.waitFor(function () {
      ids = Lampa.Storage.get(KEYS[0], '[]');
      return Array.isArray(ids) && ids.indexOf(film.id) !== -1;
    }, 10000);
    Lampa.Activity.backward();
    await Live.waitFor(function () { return Lampa.Activity.active().component !== 'full'; }, 5000);
    Live.check(remembered, KEYS[0] + ' без ' + film.id + ': ' + JSON.stringify(ids).slice(-200));

    var again = (await loadMain(spec.is)).filter(spec.is)[0];
    Live.check(!has(again && again.results, film.id), 'фильм ' + film.id + ' остался в ряду «' + spec.title + '»');
    Live.check(await spec.more(film.id, row.url), 'фильма ' + film.id + ' нет в «Ещё» ряда «' + spec.title + '»');
    return 'ok: «' + spec.title + '»: ' + (film.title || film.name) + ' ' + film.id + ' запомнен, ушёл из ряда (' +
      (again ? again.results.length : 0) + ' карточек), в «Ещё» есть';
  } finally {
    KEYS.forEach(function (key, i) {
      if (before[i] === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, before[i]);
    });
  }
})()
