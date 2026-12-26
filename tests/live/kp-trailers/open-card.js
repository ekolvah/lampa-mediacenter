(async function () {
  // Карточка фильма tmdb «1+1» (movie/77338) показывает «Трейлеры».
  await openCard(sourceCard('tmdb', 'movie', 77338));
  // Буфер resource timing забит картинками Lampa: без очистки запрос torrents-open.js в него не попадёт.
  performance.clearResourceTimings();
  return 'ok: «Трейлеры» есть, контроллер ' + Lampa.Controller.enabled().name;
})()
