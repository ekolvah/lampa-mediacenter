(async function () {
  // KP-карточка без TMDB-тайтла: ни find, ни поиск по названию тайтл не находят, реакций нет, а
  // «Трейлеры» — один русский трейлер сервиса (change kp-trailer-without-title). Пример — первая
  // без тайтла из старых сериалов, которых TMDB годами не заводит (change
  // kp-trailer-no-title-stable-card): новинки TMDB заводит за дни.
  var ids = ['KP_1093784', 'KP_5088599', 'KP_1203028', 'KP_4314442'];
  var card, full;
  for (var i = 0; i < ids.length; i++) {
    card = kpCard(ids[i]);
    full = await cardFull(card);
    // enrich присваивает reactions при любом ответе reactionsGet: ключ есть — тайтл найден.
    if (!('reactions' in full)) break;
    card = null;
  }
  Live.check(card, 'TMDB-тайтл нашёлся у всех: ' + ids.join(', ') + '. Добавить в список старый сериал без TMDB-тайтла, не новинку');
  var first = await serviceFirst(card, full);
  await openCard(card);
  // Для playing.js: кнопкой «Трейлер» наружу отдаётся этот ролик.
  window.__kpRuTrailer = first;
  return 'ok: ' + card.id + ' без TMDB-тайтла, видео ' + full.videos.results.length + ', первым ' + first.key;
})()
