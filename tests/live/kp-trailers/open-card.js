(async function () {
  // Шаг 1: KP-карточка с imdb_id («1+1», tt1675434, наблюдение 2 design.md) показывает «Трейлеры».
  await openCard(kpCard('KP_535341'));
  // Буфер resource timing забит картинками Lampa: без очистки запрос torrents-open.js в него не попадёт.
  performance.clearResourceTimings();
  return 'ok: «Трейлеры» есть, контроллер ' + Lampa.Controller.enabled().name;
})()
