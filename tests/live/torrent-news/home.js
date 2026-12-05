(async function () {
  // Ряд «Новинки на торрентах» в первой порции Главной KP (spec kp-main-torrent-news-row, сценарий
  // «Ряд на приставке»): за рядами «Сейчас смотрят», 1–20 карточек tmdb, ни одной из истории.
  var TITLE = 'Новинки на торрентах';
  var MORE = '.items-line__more, .card-more';
  await waitHome();

  var items = lines();
  var titles = items.map(function (l) { return l.data.title; });
  var at = -1;
  items.forEach(function (l, i) { if (l.data.url === 'torrent_news') at = i; });
  Live.check(at !== -1, 'нет ряда «' + TITLE + '», ряды: ' + titles.join(' | '));
  var line = items[at];
  if (/ · неполный$/.test(line.data.title)) return 'wait: ряд собран до конца прохода по KP-истории: ' + line.data.title;
  Live.check(line.data.title === TITLE, 'заголовок ряда «' + line.data.title + '»');

  var last = -1;
  items.forEach(function (l, i) { if (URLS.indexOf(l.data.url) !== -1) last = i; });
  Live.check(at === last + 1, 'ряд не сразу за «Сейчас смотрят», ряды: ' + titles.join(' | '));
  Live.check(line.render(true).querySelector(MORE), 'у ряда нет «Ещё»');

  var cards = line.data.results;
  Live.check(cards.length >= 1 && cards.length <= 20, 'карточек в ряду ' + cards.length);
  var watched = {};
  Lampa.Favorite.get({ type: 'history' }).forEach(function (h) {
    if (h.source === 'tmdb' || h.source === 'cub') watched[recKey(h.id, isTv(h))] = true;
  });
  var kp = kpKeys() || [];
  cards.forEach(function (card) {
    var name = (card.title || card.name) + ' ' + card.id;
    var key = recKey(card.id, false);
    Live.check(card.source === 'tmdb', name + ', источник ' + card.source);
    Live.check(!watched[key], name + ' есть в истории');
    Live.check(kp.indexOf(key) === -1, name + ' — тайтл KP-истории');
  });
  return 'ok: ' + TITLE + ': ' + cards.length + ' карточек, страниц ' + line.data.total_pages +
    '; в истории ' + Object.keys(watched).length + ', KP-тайтлов ' + kp.length;
})()
