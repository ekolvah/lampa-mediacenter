(async function () {
  // Ротация рядов новинок (spec kp-main-new-release-rows, сценарий «Ротация на приставке»): 5 сборок
  // первой порции подгрузки дают больше одного набора id «Топ новинок: фильмы».
  var TOP = 'Топ новинок: фильмы';
  var KP = Lampa.Api.sources.KP;

  // id карточек ряда TOP первой порции подгрузки Главной KP.
  async function build() {
    var next;
    await new Promise(function (resolve, reject) {
      next = KP.main({}, resolve, function () { reject(new Error('KP.main: onerror')); });
    });
    var portion = await new Promise(function (resolve) { next(resolve, function () { resolve([]); }); });
    var top = portion.filter(function (r) { return r.title === TOP; })[0];
    Live.check(top, 'в первой порции подгрузки нет «' + TOP + '»');
    return top.results.map(function (c) { return c.id; }).join(',');
  }

  var sets = [];
  for (var i = 0; i < 5; i++) sets.push(await build());
  var distinct = sets.filter(function (s, k) { return sets.indexOf(s) === k; }).length;
  Live.check(distinct > 1, '«' + TOP + '»: 5 сборок дали один набор id');
  return 'ok: разных наборов «' + TOP + '» ' + distinct + ' из 5';
})()
