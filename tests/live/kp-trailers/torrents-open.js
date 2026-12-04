(async function () {
  // После OK на «Торренты» (plugins/kp-reactions-fix.js, spec card-buttons) открыт список
  // торрентов этой карточки: активный компонент torrents, его карточка — открытая openCard.
  var ID = window.__kpCard;
  var opened = await Live.waitFor(function () { return Lampa.Activity.active().component === 'torrents'; }, 10000);
  var active = Lampa.Activity.active();
  Live.check(opened, 'список торрентов не открылся: ' + active.component);
  var movie = active.movie || {};
  Live.check(movie.id === ID, 'торренты открыты для ' + movie.id + ', а не ' + ID);
  // Открытие «Торрентов» проверяет свежесть базы JacRed (spec jacred-freshness).
  var checked = await Live.waitFor(function () {
    return performance.getEntriesByType('resource').some(function (r) { return r.name.indexOf('127.0.0.1:9117/lastupdatedb') >= 0; });
  }, 5000);
  Live.check(checked, 'нет запроса 127.0.0.1:9117/lastupdatedb за 5 с после открытия торрентов');
  return 'ok: торренты ' + ID + ', свежесть JacRed запрошена';
})()
