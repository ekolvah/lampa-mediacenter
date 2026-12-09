(async function () {
  // «Ещё» торрент-ряда (сценарии «Ряд на приставке» spec kp-main-torrent-news-row и
  // kp-main-torrent-seasons-row): на 1-й странице сетки — карточки первых 20 записей поля FIELD
  // ответа сервиса, в его порядке. FIELD ('results' | 'seasons') и ROW_URL (url ряда) задаёт
  // torrent-news.sh. Шаг идёт после home.
  await waitHome();
  var line = lines().filter(function (l) { return l.data.url === ROW_URL; })[0];
  Live.check(line, 'нет ряда ' + ROW_URL);

  var answer = await fetch('http://127.0.0.1:9119/news').then(function (r) { return r.json(); });
  var want = answer[FIELD].slice(0, 20).map(function (entry) { return (entry.card || entry).id; });

  // Нажатие «ОК» пульта на «Ещё»: тот же hover:enter, что шлёт навигатор.
  var more = line.render(true).querySelector(MORE);
  Live.check(more, 'у ряда нет «Ещё»');
  var ev = document.createEvent('Event');
  ev.initEvent('hover:enter', false, true);
  more.dispatchEvent(ev);
  function grid() {
    var a = Lampa.Activity.active();
    return a.component === 'category_full' && a.url === ROW_URL && a.activity.component;
  }
  var opened = await Live.waitFor(function () { var g = grid(); return g && g.items && g.items.length; }, 5000);
  var a = Lampa.Activity.active();
  Live.check(opened, '«Ещё» открыло ' + a.component + ' url ' + a.url + ', а не сетку ' + ROW_URL);
  var got = grid().items.map(function (card) { return card.data && card.data.id; });
  Lampa.Activity.backward();
  Live.check(JSON.stringify(got) === JSON.stringify(want),
    '1-я страница «Ещё» ' + JSON.stringify(got) + ' вместо первых 20 ответа ' + JSON.stringify(want));
  return 'ok: «Ещё» ' + ROW_URL + ' — ' + got.length + ' карточек в порядке ' + FIELD + ' (' + answer[FIELD].length + ' всего)';
})()
