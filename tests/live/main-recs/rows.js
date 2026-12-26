(async function () {
  // Ряды рекомендаций на Главной tmdb (spec kp-main-recommendations, сценарии «Ряды на приставке»,
  // «Списки на приставке»).
  var TITLES = ['Рекомендуем посмотреть фильмы', 'Рекомендуем посмотреть сериалы'];
  await waitHome();
  var items = lines();
  var titles = items.map(function (l) { return l.data.title; });

  // 1. Сразу за торрент-рядами, если они есть, — оба ряда рекомендаций с «Ещё».
  var last = -1;
  items.forEach(function (l, i) { if (l.data.url === NEWS_URL || l.data.url === SEASONS_URL) last = i; });
  var recs = TITLES.map(function (title, k) {
    var line = items[last + 1 + k];
    Live.check(line && line.data.title === title, 'за торрент-рядами нет «' + title + '», ряды: ' + titles.join(' | '));
    return line;
  });
  // «Ещё» ядро дописывает ряду, только когда тот прокручен в видимую область (onVisible): листаем
  // Главную вниз, как пульт, пока «Ещё» не появится у последнего ряда рекомендаций.
  var more = function () { return recs[1].render(true).querySelector(MORE); };
  for (var down = 0; down < last + TITLES.length && !more(); down++) {
    Lampa.Controller.move('down');
    await Live.waitFor(more, 1000);
  }
  recs.forEach(function (line) {
    Live.check(line.render(true).querySelector(MORE), 'у «' + line.data.title + '» нет «Ещё»');
  });

  // 2. Карточки — TMDB, без тайтлов истории по id записей tmdb и cub.
  var watched = watchedKeys();
  recs.forEach(function (line, k) {
    line.data.results.forEach(function (card) {
      var name = '«' + line.data.title + '»: ' + (card.title || card.name) + ' ' + card.id;
      Live.check(card.source === 'tmdb', name + ', источник ' + card.source);
      Live.check(!watched[recKey(card.id, k === 1)], name + ' есть в истории');
    });
  });

  // 3. Отдельные списки типа: есть, не больше 500, тип совпадает, фильмов не меньше, чем в общем
  // списке ядра; ряд фильмов — из своего списка; get — замена плагина.
  var lists = { movie: Lampa.Storage.get('kp_recs_movie', '[]'), tv: Lampa.Storage.get('kp_recs_tv', '[]') };
  Object.keys(lists).forEach(function (type) {
    var list = lists[type];
    Live.check(Array.isArray(list) && list.length && list.length <= 500, 'kp_recs_' + type + ': ' + (Array.isArray(list) ? list.length : typeof list));
    Live.check(list.every(function (e) { return isTv(e) === (type === 'tv'); }), 'в kp_recs_' + type + ' тайтл другого типа');
  });
  var coreMovies = Lampa.Storage.get('recomends_list', '[]').filter(function (e) { return !isTv(e); }).length;
  Live.check(lists.movie.length >= coreMovies, 'фильмов в kp_recs_movie ' + lists.movie.length + ' < ' + coreMovies + ' в recomends_list');
  var movieIds = lists.movie.map(function (e) { return e.id; });
  recs[0].data.results.forEach(function (card) {
    Live.check(movieIds.indexOf(card.id) !== -1, (card.title || card.name) + ' ' + card.id + ' не из kp_recs_movie');
  });
  Live.check(Lampa.Recomends.get.__kp_split === true, 'Lampa.Recomends.get — не замена плагина');

  // 4. «Ещё» сериалов — штатный экран рекомендаций ядра для сериалов; экран берёт страницу через
  // Lampa.Recomends.page (замену плагина), запись её вызовов снимается после.
  var orgPage = Lampa.Recomends.page;
  var pageCalls = [];
  Lampa.Recomends.page = function (object, call, empty) {
    return orgPage.call(this, object, function (data) {
      pageCalls.push({ media: object.media, total_pages: data.total_pages });
      call(data);
    }, empty);
  };
  try {
    recs[1].data.params.emit.onlyMore();
    var shown = await Live.waitFor(function () { return Lampa.Activity.active().component === 'recomend' && pageCalls.length; }, 5000);
  } finally {
    Lampa.Recomends.page = orgPage;
  }
  var screen = Lampa.Activity.active();
  Live.check(shown && screen.media === 'tv', '«Ещё» сериалов открыл ' + screen.component + ', media ' + screen.media);
  var tvPages = Math.ceil(Lampa.Recomends.get('tv').length / 20);
  Live.check(pageCalls.some(function (p) { return p.media === 'tv' && p.total_pages === tvPages; }),
    'экран «Ещё» не взял страницу из Lampa.Recomends.page tv с ' + tvPages + ' стр.: ' + JSON.stringify(pageCalls));
  Lampa.Activity.backward();

  return 'ok: ' + recs.map(function (line) {
    return line.data.title + ': ' + line.data.results.length + ', страниц ' + line.data.total_pages;
  }).join('; ') + '; списки: фильмов ' + lists.movie.length + ', сериалов ' + lists.tv.length +
    ' (в recomends_list фильмов ' + coreMovies + '); «Ещё» сериалов — recomend tv';
})()
