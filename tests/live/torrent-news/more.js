(async function () {
  // «Ещё» ряда «Новинки на торрентах» (spec kp-main-torrent-news-row, сценарий «Ряд на приставке»):
  // на 1-й странице сетки — первые 20 фильмов ответа сервиса, в его порядке. Шаг идёт после home.
  var MORE = '.items-line__more, .card-more';
  await waitHome();
  var line = lines().filter(function (l) { return l.data.url === 'torrent_news'; })[0];
  Live.check(line, 'нет ряда «Новинки на торрентах»');

  var answer = await fetch('http://127.0.0.1:9119/news').then(function (r) { return r.json(); });
  var want = answer.results.slice(0, 20).map(function (card) { return card.id; });

  // Нажатие «ОК» пульта на «Ещё»: тот же hover:enter, что шлёт навигатор.
  var more = line.render(true).querySelector(MORE);
  Live.check(more, 'у ряда нет «Ещё»');
  var ev = document.createEvent('Event');
  ev.initEvent('hover:enter', false, true);
  more.dispatchEvent(ev);
  function grid() {
    var a = Lampa.Activity.active();
    return a.component === 'category_full' && a.url === 'torrent_news' && a.activity.component;
  }
  var opened = await Live.waitFor(function () { var g = grid(); return g && g.items && g.items.length; }, 5000);
  var a = Lampa.Activity.active();
  Live.check(opened, '«Ещё» открыло ' + a.component + ' url ' + a.url + ', а не сетку torrent_news');
  var got = grid().items.map(function (card) { return card.data && card.data.id; });
  Lampa.Activity.backward();
  Live.check(JSON.stringify(got) === JSON.stringify(want),
    '1-я страница «Ещё» ' + JSON.stringify(got) + ' вместо первых 20 ответа ' + JSON.stringify(want));
  return 'ok: «Ещё» — ' + got.length + ' фильмов в порядке ответа сервиса (' + answer.results.length + ' всего)';
})()
