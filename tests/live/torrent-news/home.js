(async function () {
  // Торрент-ряды в первой порции Главной KP (сценарии «Ряд на приставке» spec kp-main-torrent-news-row
  // и kp-main-torrent-seasons-row): «Новинки на торрентах» за рядами «Сейчас смотрят», сразу за ним
  // «Новые сезоны на торрентах»; в каждом 1–20 карточек tmdb, в ряду фильмов ни одной из истории,
  // в ряду сезонов — сериалы.
  var ROWS = [{ title: 'Новинки на торрентах', url: NEWS_URL }, { title: 'Новые сезоны на торрентах', url: SEASONS_URL }];
  await waitHome();

  var items = lines();
  var titles = items.map(function (l) { return l.data.title; });
  var last = -1;
  items.forEach(function (l, i) { if (URLS.indexOf(l.data.url) !== -1) last = i; });
  var report = [];
  for (var k = 0; k < ROWS.length; k++) {
    var spec = ROWS[k];
    var at = -1;
    items.forEach(function (l, i) { if (l.data.url === spec.url) at = i; });
    Live.check(at !== -1, 'нет ряда «' + spec.title + '», ряды: ' + titles.join(' | '));
    var line = items[at];
    if (/ · неполный$/.test(line.data.title)) return 'wait: ряд собран до конца прохода по KP-истории: ' + line.data.title;
    Live.check(line.data.title === spec.title, 'заголовок ряда «' + line.data.title + '»');
    Live.check(at === last + 1 + k, 'ряд «' + spec.title + '» не на своём месте, ряды: ' + titles.join(' | '));
    Live.check(line.render(true).querySelector(MORE), 'у ряда «' + spec.title + '» нет «Ещё»');
    var cards = line.data.results;
    Live.check(cards.length >= 1 && cards.length <= 20, '«' + spec.title + '»: карточек ' + cards.length);
    cards.forEach(function (card) {
      Live.check(card.source === 'tmdb', (card.title || card.name) + ' ' + card.id + ', источник ' + card.source);
    });
    report.push(spec.title + ': ' + cards.length + ' карточек, страниц ' + line.data.total_pages);
  }

  var news = items[last + 1].data.results;
  var watched = {};
  Lampa.Favorite.get({ type: 'history' }).forEach(function (h) {
    if (h.source === 'tmdb' || h.source === 'cub') watched[recKey(h.id, isTv(h))] = true;
  });
  var kp = kpKeys() || [];
  news.forEach(function (card) {
    var name = card.title + ' ' + card.id;
    var key = recKey(card.id, false);
    Live.check(!watched[key], name + ' есть в истории');
    Live.check(kp.indexOf(key) === -1, name + ' — тайтл KP-истории');
  });
  // Сериал — по `name`: отрисовка дописывает сериалу `title`, фильму `name` — нет.
  items[last + 2].data.results.forEach(function (card) {
    Live.check(card.name,'в ряду сезонов не сериал: ' + JSON.stringify(card).slice(0, 200));
  });
  return 'ok: ' + report.join('; ') + '; в истории ' + Object.keys(watched).length + ', KP-тайтлов ' + kp.length;
})()
