(async function () {
  // Память открытых новинок (spec kp-main-torrent-news-row, сценарий «Открытый фильм на приставке»):
  // карточка из ряда открыта нажатием «ОК» -> id в kp_torrent_news_opened, в новой сборке Главной
  // фильма нет в ряду, в «Ещё» он на своём месте ответа сервиса. Шаг идёт после home и more; память
  // возвращается к прежнему значению в finally, чтобы проверка не прятала фильм у пользователя.
  var KEY = 'kp_torrent_news_opened';
  var KP = Lampa.Api.sources.KP;
  await waitHome();
  var line = lines().filter(function (l) { return l.data.url === NEWS_URL; })[0];
  Live.check(line, 'нет ряда «Новинки на торрентах»');
  var film = line.data.results[0];
  var el = Array.prototype.slice.call(line.render(true).querySelectorAll('.card')).filter(function (c) {
    return c.card_data && c.card_data.id === film.id;
  })[0];
  Live.check(el, 'нет элемента карточки ' + film.id + ' в ряду');

  var before = Lampa.Storage.get(KEY, '[]');
  try {
    // Нажатие «ОК» пульта на карточке: тот же hover:enter, что шлёт навигатор (как «Ещё» в more.js).
    var ev = document.createEvent('Event');
    ev.initEvent('hover:enter', false, true);
    el.dispatchEvent(ev);
    var full = await Live.waitFor(function () {
      var a = Lampa.Activity.active();
      return a.component === 'full' && String(a.id) === String(film.id);
    }, 10000);
    var a = Lampa.Activity.active();
    Live.check(full, 'нажатие открыло ' + a.component + ' id ' + a.id + ', а не карточку ' + film.id);
    Lampa.Activity.backward();
    await Live.waitFor(function () { return Lampa.Activity.active().component !== 'full'; }, 5000);

    var ids = Lampa.Storage.get(KEY, '[]');
    Live.check(Array.isArray(ids) && ids.indexOf(film.id) !== -1, KEY + ' = ' + JSON.stringify(ids) + ', нет ' + film.id);

    // Новая сборка Главной: ряд новинок — в первой порции, её отдаёт сам KP.main.
    var portion = await new Promise(function (resolve, reject) {
      KP.main({}, resolve, function () { reject(new Error('KP.main: onerror')); });
    });
    var again = portion.filter(function (r) { return r.url === NEWS_URL; })[0];
    Live.check(!again || again.results.every(function (c) { return c.id !== film.id; }),
      'фильм ' + film.id + ' остался в ряду новой сборки');

    // «Ещё»: фильм на своём месте ответа сервиса.
    var answer = await fetch('http://127.0.0.1:9119/news').then(function (r) { return r.json(); });
    var at = answer.results.map(function (c) { return c.id; }).indexOf(film.id);
    Live.check(at !== -1, 'фильма ' + film.id + ' нет в ответе /news');
    var page = Math.floor(at / 20) + 1;
    var list = await new Promise(function (resolve, reject) {
      KP.list({ url: NEWS_URL, page: page }, resolve, function () { reject(new Error('KP.list: onerror')); });
    });
    var got = list.results[at % 20];
    Live.check(got && got.id === film.id, '«Ещё», стр. ' + page + ', место ' + (at % 20 + 1) + ': ' +
      (got && got.id) + ' вместо ' + film.id);
    return 'ok: ' + (film.title || film.name) + ' ' + film.id + ' запомнен, ушёл из ряда (' +
      (again ? again.results.length : 0) + ' карточек), в «Ещё» на месте ' + (at + 1);
  } finally {
    Lampa.Storage.set(KEY, before);
  }
})()
