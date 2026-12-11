(async function () {
  // Новые карточки первыми (spec now-watching-new-releases): ID — карточка, забытая шагом
  // new-first. OPENED false — «Новая карточка первой»: она первая в ряду фильмов; затем, как только
  // в памяти появился её TMDB-тайтл t, открывается карточка этого тайтла тем же tmdb.full, что зовёт
  // ядро для истории и «Рекомендуем посмотреть» («Открыта карточка TMDB»). Память открытых, которую
  // tmdb.full пишет после ответа, возвращается к прежней (keepStorage): шаг проверяет новизну, а не
  // скрытие, и не прячет фильм у пользователя. OPENED true — она уже не первая, в памяти не новая.
  await waitHome();
  var row = rowOf(URLS[0]);
  Live.check(row, 'нет ряда фильмов');
  var ids = row.data.results.map(function (c) { return c.id; });
  var at = ids.indexOf(ID);
  Live.check(at !== -1, ID + ' нет в ряду фильмов');
  var entry = (Lampa.Storage.get(SEEN_KEY, '{}')[URLS[0]] || {})[ID];
  Live.check(entry, ID + ' нет в памяти ряда фильмов');

  if (OPENED) {
    Live.check(at > 0, 'открытая ' + ID + ' всё ещё первая в ряду');
    Live.check(entry.f === 0, 'открытая ' + ID + ' в памяти новая: f ' + entry.f);
    return 'ok: открытая ' + ID + ' на месте ' + at;
  }

  Live.check(at === 0, ID + ' не первая в ряду, а на месте ' + at);
  Live.check(entry.f > 0, ID + ' в памяти не новая');
  // Ожидания укладываются в 20 с, которые cdp.py ждёт ответа страницы: тайтл к этому шагу (после
  // sleep 15) уже найден — 5 с; ответ tmdb.full — 12 с (таймаут трейлера 10 с плюс запрос).
  var titled = await Live.waitFor(function () {
    entry = Lampa.Storage.get(SEEN_KEY, '{}')[URLS[0]][ID];
    return entry && entry.t;
  }, 5000);
  Live.check(titled, 'у ' + ID + ' (' + row.data.results[0].title + ') нет TMDB-тайтла t за 5 с');
  var title = entry.t.split('/');
  await keepStorage(['kp_opened_movies', 'kp_opened_series'], async function () {
    var answered = false;
    var done = function () { answered = true; };
    Lampa.Api.sources.tmdb.full({ method: title[0], id: +title[1] }, done, done);
    // Новизна снимается сразу при вызове; проверяется после ответа, чтобы ключи не вернулись раньше записи.
    entry = Lampa.Storage.get(SEEN_KEY, '{}')[URLS[0]][ID];
    Live.check(await Live.waitFor(function () { return answered; }, 12000),
      'нет ответа tmdb.full ' + entry.t + ' за 12 с: ids тайтла могут дописаться в память открытых позже, после возврата ключей');
    Live.check(entry.f === 0, 'после открытия tmdb ' + entry.t + ' ' + ID + ' в памяти новая: f ' + entry.f);
  });
  return 'ok: ' + ID + ' первая, карточка tmdb ' + entry.t + ' открыта, память открытых возвращена';
})()
