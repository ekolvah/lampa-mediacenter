(async function () {
  // Рейтинг Кинопоиска от CUB (spec card-ratings, «Рейтинг на приставке»): метка «КП» видна и равна
  // kp_rating ответа CUB. Иностранный тайтл CUB отдаёт по id, русский — поиском по названию.
  var CARDS = [
    { id: 77338, title: '1+1', path: '/3/movie/77338?api_key=' + Lampa.TMDB.key() + '&language=ru' },
    { id: 265180, title: 'Левиафан', path: '/search/movie?language=ru&query=' + encodeURIComponent('Левиафан') }
  ];
  function ask(card) {
    return new Promise(function (ok, fail) {
      var request = new Lampa.Reguest();
      request.timeout(5000);
      request.silent(Lampa.Utils.protocol() + 'tmdb.' + Lampa.Manifest.cub_domain + card.path, ok, function (xhr) {
        fail(new Error('CUB, «' + card.title + '»: HTTP ' + xhr.status + ' ' + xhr.statusText));
      });
    });
  }
  var report = [];
  for (var i = 0; i < CARDS.length; i++) {
    var card = CARDS[i];
    var answer = await ask(card);
    var found = answer.results ? answer.results.filter(function (r) { return r.id === card.id; })[0] : answer;
    var rating = parseFloat(found && found.kp_rating);
    Live.check(rating > 0, 'CUB не дал kp_rating для «' + card.title + '»: ' + JSON.stringify(found || answer).slice(0, 200));
    var want = rating >= 10 ? '10' : rating.toFixed(1);
    Lampa.Activity.push({ url: '', component: 'full', source: 'tmdb', method: 'movie', id: card.id, card: { id: card.id, source: 'tmdb' } });
    var text = null;
    var shown = await Live.waitFor(function () {
      var a = Lampa.Activity.active();
      var label = a.component === 'full' && a.id === card.id && a.activity.render(true).querySelector('.rate--kp');
      text = label ? (label.classList.contains('hide') ? 'скрыта' : label.querySelector('div').textContent.trim()) : 'нет .rate--kp';
      return text === want;
    }, 4000);
    Lampa.Activity.backward();
    Live.check(shown, 'метка «КП» карточки «' + card.title + '»: ' + text + ', а в CUB ' + want);
    report.push(card.title + ' ' + want);
    await Live.waitFor(function () { return Lampa.Activity.active().component !== 'full'; }, 1000);
  }
  return 'ok: рейтинг Кинопоиска: ' + report.join(', ');
})()
