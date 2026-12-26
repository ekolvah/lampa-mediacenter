(async function () {
  // Штатные ряды подгрузки (spec kp-main-recommendations, «Штатные ряды на приставке»): ряд tmdb_* есть,
  // recomend_watch нет, в рядах tmdb_* нет фильмов из памяти открытого и истории. Сборка пишет память
  // открытых сериалов (проверка сезона) — её возвращает keepStorage.
  await waitHome();
  var isStock = function (row) { return /^tmdb_/.test(row.row_name || ''); };
  var opened = Lampa.Storage.get('kp_opened_movies', '[]');
  var watched = watchedKeys();
  var rows = await keepStorage(['kp_opened_movies', 'kp_opened_series'], function () {
    return loadMain('tmdb_*', isStock);
  });
  Live.check(!rows.some(function (r) { return r.row_name === 'recomend_watch'; }), 'в сборке есть ряд ядра recomend_watch');
  var stock = rows.filter(isStock);
  stock.forEach(function (row) {
    row.results.forEach(function (card) {
      if (isTv(card) || card.name) return;
      var name = '«' + row.title + '»: ' + card.title + ' ' + card.id;
      Live.check(opened.indexOf(card.id) === -1, name + ' есть в памяти открытого');
      Live.check(!watched[recKey(card.id, false)], name + ' есть в истории');
    });
  });
  return 'ok: штатные ряды: ' + stock.map(function (r) { return r.title + ' ' + r.results.length; }).join(', ');
})()
