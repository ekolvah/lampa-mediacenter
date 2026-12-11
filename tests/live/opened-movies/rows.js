(async function () {
  // Открытый тайтл уходит из рядов (spec kp-main-opened-movies, сценарий «Открытый фильм уходит из
  // рядов»; spec kp-main-opened-series): первая карточка ряда ROW открыта «ОК» -> её id в памяти MEMORY,
  // в новой сборке Главной тайтла нет в этом ряду, в «Ещё» он есть. ROW задают opened-movies.sh
  // (ряды фильмов 0–3, память kp_opened_movies — плоский список id) и opened-series.sh (ряды сериалов
  // 4–5, kp_opened_series — id внутри ids записей). Рядов «Топ новинок» на экране Главной нет до
  // прокрутки: их карточка открывается тем же Activity.push, что зовёт «ОК». Обе памяти открытых и
  // kp_now_watching_seen (открытие снимает подъём карточки) шаг возвращает к прежнему значению
  // (keepStorage), чтобы проверка не прятала тайтл у пользователя. Снимок — до сборки Главной шагом:
  // любая сборка может дописать в kp_opened_series сериал из KP-истории (проверка сезона).
  // Проверки сезона отвечают после сборки, поэтому шаг ждёт их конца (KP.__season_checks) до снимка и
  // до возврата памяти, в том числе после падения шага: иначе их запись переживёт возврат.
  var SERIES = ROW >= 4;
  var MEMORY = SERIES ? 'kp_opened_series' : 'kp_opened_movies';
  var KEYS = ['kp_opened_movies', 'kp_opened_series', 'kp_now_watching_seen'];
  var TOP = 'Топ новинок: фильмы';
  var TOP_SERIES = 'Топ новинок: сериалы';
  var inPages = async function (id, url) {
    for (var page = 1; page <= 5; page++) if (has((await listOf({ url: url, page: page }) || {}).results, id)) return true;
    return false;
  };
  // Есть ли id в памяти: у фильмов — в списке, у сериалов — в ids одной из записей.
  var stored = function (memory, id) {
    if (!Array.isArray(memory)) return false;
    return SERIES ? memory.some(function (r) { return r && Array.isArray(r.ids) && r.ids.indexOf(id) !== -1; }) : memory.indexOf(id) !== -1;
  };
  var KP = Lampa.Api.sources.KP;
  // Дождаться конца проверок сезона (не дольше 10 с); не дождался — текст причины, иначе ''.
  var seasonChecksDone = async function () {
    if (typeof KP.__season_checks !== 'number') return 'нет KP.__season_checks: плагин без счётчика проверок сезона';
    var done = await Live.waitFor(function () { return KP.__season_checks === 0; }, 10000);
    return done ? '' : 'проверки сезона не закончились за 10 с: ' + KP.__season_checks;
  };
  var has = function (list, id) { return !!list && list.some(function (c) { return c.id === id; }); };
  var spec = [
    { title: 'Сейчас смотрят фильмы', is: function (r) { return r.url === URLS[0]; },
      more: async function (id) { return has((await listOf({ url: URLS[0], page: 1 }) || {}).results, id); } },
    { title: 'Новинки на торрентах', is: function (r) { return r.url === NEWS_URL; },
      more: async function (id) {
        var answer = await newsAnswer();
        var at = answer.results.map(function (c) { return c.id; }).indexOf(id);
        return at !== -1 && has((await listOf({ url: NEWS_URL, page: Math.floor(at / 20) + 1 }) || {}).results, id);
      } },
    { title: 'Рекомендуем посмотреть фильмы', is: function (r) { return r.title.indexOf('Рекомендуем посмотреть фильмы') === 0; },
      more: async function (id) { return has(Lampa.Recomends.get('movie'), id); } },
    { title: TOP, is: function (r) { return r.title === TOP; }, more: inPages },
    { title: TOP_SERIES, is: function (r) { return r.title === TOP_SERIES; }, more: inPages },
    { title: 'Новые сезоны на торрентах', is: function (r) { return r.url === SEASONS_URL; },
      more: async function (id) {
        var answer = await newsAnswer();
        var at = answer.seasons.map(function (e) { return e.card.id; }).indexOf(id);
        return at !== -1 && has((await listOf({ url: SEASONS_URL, page: Math.floor(at / 20) + 1 }) || {}).results, id);
      } }
  ][ROW];

  await waitHome();
  var pending = await seasonChecksDone();
  Live.check(!pending, pending);
  return keepStorage(KEYS, async function () {
    var failed = true;
    try {
      var result = await opened();
      failed = false;
      return result;
    } finally {
      pending = await seasonChecksDone();
      // Причина падения шага важнее: её не перекрываем.
      if (!failed) Live.check(!pending, pending);
    }
  });

  async function opened() {
    var line = lines().filter(function (l) { return spec.is(l.data) && l.data.results.length; })[0];
    var row = line ? line.data : (await loadMain(spec.is)).filter(spec.is)[0];
    Live.check(row && row.results.length, 'нет ряда «' + spec.title + '»');
    var film = row.results[0];

    if (line) {
      var el = cardEl(line, film.id);
      Live.check(el, 'нет элемента карточки ' + film.id + ' в ряду');
      enter(el);
    } else {
      Lampa.Activity.push({ url: '', component: 'full', id: film.id, method: SERIES ? 'tv' : 'movie', card: film, source: film.source || 'KP' });
    }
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

    var again = (await loadMain(spec.is)).filter(spec.is)[0];
    Live.check(!has(again && again.results, film.id), 'тайтл ' + film.id + ' остался в ряду «' + spec.title + '»');
    Live.check(await spec.more(film.id, row.url), 'тайтла ' + film.id + ' нет в «Ещё» ряда «' + spec.title + '»');
    return 'ok: «' + spec.title + '»: ' + (film.title || film.name) + ' ' + film.id + ' запомнен, ушёл из ряда (' +
      (again ? again.results.length : 0) + ' карточек), в «Ещё» есть';
  }
})()
