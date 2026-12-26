(async function () {
  // Открытый тайтл уходит из ряда (spec kp-main-opened-movies, сценарий «Открытый фильм уходит из
  // рядов»; spec kp-main-opened-series, «Открытый сериал уходит из рядов»): первая карточка ряда ROW
  // открыта «ОК» -> её id в памяти MEMORY, в новой сборке Главной тайтла нет в этом ряду, в «Ещё» он
  // есть. ROW задают opened-movies.sh (ряды фильмов 0–1, память kp_opened_movies — плоский список id) и
  // opened-series.sh (ряд сериалов 2, kp_opened_series — id внутри ids записей). Обе памяти открытых шаг
  // возвращает к прежнему значению (keepStorage), чтобы проверка не прятала тайтл у пользователя.
  // Снимок — до сборки Главной шагом: любая сборка может дописать в kp_opened_series сериал из истории
  // (проверка сезона). Конца проверок сезона до снимка и до возврата памяти ждёт сама keepStorage.
  var SERIES = ROW === 2;
  var MEMORY = SERIES ? 'kp_opened_series' : 'kp_opened_movies';
  var KEYS = ['kp_opened_movies', 'kp_opened_series'];
  // Есть ли id в памяти: у фильмов — в списке, у сериалов — в ids одной из записей.
  var stored = function (memory, id) {
    if (!Array.isArray(memory)) return false;
    return SERIES ? memory.some(function (r) { return r && Array.isArray(r.ids) && r.ids.indexOf(id) !== -1; }) : memory.indexOf(id) !== -1;
  };
  var has = function (list, id) { return !!list && list.some(function (c) { return c.id === id; }); };
  // Свой ряд рекомендаций типа type: «Ещё» — экран ядра по Lampa.Recomends.get.
  var recs = function (title, type) {
    return {
      title: title,
      is: function (r) { return r.title === title; },
      more: async function (id) { return has(Lampa.Recomends.get(type), id); }
    };
  };
  var spec = [
    { title: 'Новинки на торрентах', is: function (r) { return r.url === NEWS_URL; },
      more: async function (id) {
        var answer = await newsAnswer();
        var at = answer.results.map(function (c) { return c.id; }).indexOf(id);
        return at !== -1 && has((await listOf({ url: NEWS_URL, page: Math.floor(at / 20) + 1 }) || {}).results, id);
      } },
    recs('Рекомендуем посмотреть фильмы', 'movie'),
    recs('Рекомендуем посмотреть сериалы', 'tv')
  ][ROW];

  await waitHome();
  return keepStorage(KEYS, opened);

  async function opened() {
    var line = lines().filter(function (l) { return spec.is(l.data) && l.data.results.length; })[0];
    Live.check(line, 'нет ряда «' + spec.title + '», ряды: ' + lines().map(function (l) { return l.data.title; }).join(' | '));
    var film = line.data.results[0];
    var el = cardEl(line, film.id);
    Live.check(el, 'нет элемента карточки ' + film.id + ' в ряду');
    enter(el);
    var full = await Live.waitFor(function () {
      var a = Lampa.Activity.active();
      return a.component === 'full' && String(a.id) === String(film.id);
    }, 10000);
    var a = Lampa.Activity.active();
    Live.check(full, 'открылось ' + a.component + ' id ' + a.id + ', а не карточка ' + film.id);
    var ids = [];
    var remembered = await Live.waitFor(function () {
      ids = Lampa.Storage.get(MEMORY, '[]');
      return stored(ids, film.id);
    }, 10000);
    Lampa.Activity.backward();
    await Live.waitFor(function () { return Lampa.Activity.active().component !== 'full'; }, 5000);
    Live.check(remembered, MEMORY + ' без ' + film.id + ': ' + JSON.stringify(ids).slice(-200));

    var again = (await loadMain(spec.title, spec.is)).filter(spec.is)[0];
    Live.check(!has(again.results, film.id), 'тайтл ' + film.id + ' остался в ряду «' + spec.title + '»');
    Live.check(await spec.more(film.id), 'тайтла ' + film.id + ' нет в «Ещё» ряда «' + spec.title + '»');
    return 'ok: «' + spec.title + '»: ' + (film.title || film.name) + ' ' + film.id + ' запомнен, ушёл из ряда (' +
      again.results.length + ' карточек), в «Ещё» есть';
  }
})()
