(async function () {
  // «Ещё» торрент-ряда (сценарии «Ряд на приставке» spec kp-main-torrent-news-row и
  // kp-main-torrent-seasons-row): на 1-й странице сетки — карточки первых 20 записей поля FIELD
  // ответа сервиса, в его порядке. FIELD ('results' | 'seasons') и ROW_URL (url ряда) задаёт
  // torrent-news.sh. Шаг идёт после home. Карточки, которые скрыл plugins/torrent-quality-badge.js
  // (вердикт miss в его кэше), не ждём: пропажа без вердикта — FAIL.
  await waitHome();
  var line = lines().filter(function (l) { return l.data.url === ROW_URL; })[0];
  Live.check(line, 'нет ряда ' + ROW_URL);

  var answer = await newsAnswer();
  var first = answer[FIELD].slice(0, 20).map(function (entry) { return entry.card || entry; });

  var more = line.render(true).querySelector(MORE);
  Live.check(more, 'у ряда нет «Ещё»');
  enter(more);
  function grid() {
    var a = Lampa.Activity.active();
    return a.component === 'category_full' && a.url === ROW_URL && a.activity.component;
  }
  var opened = await Live.waitFor(function () { var g = grid(); return g && g.items && g.items.length; }, 5000);
  var a = Lampa.Activity.active();
  Live.check(opened, '«Ещё» открыло ' + a.component + ' url ' + a.url + ', а не сетку ' + ROW_URL);
  var got = grid().items.map(function (card) { return card.data && card.data.id; });
  Lampa.Activity.backward();
  var badge = window.torrent_quality_badge_plugin;
  var verdicts = Lampa.Storage.cache('torrent_filter_badge_cache', 500, {});
  var hidden = [], want = [];
  first.forEach(function (card) {
    var verdict = badge && verdicts[badge.verdictKey(card)];
    (verdict && verdict.miss && got.indexOf(card.id) < 0 ? hidden : want).push(card.id);
  });
  Live.check(JSON.stringify(got) === JSON.stringify(want),
    '1-я страница «Ещё» ' + JSON.stringify(got) + ' вместо первых 20 ответа ' + JSON.stringify(want) +
    ' без скрытых плагином бейджей ' + JSON.stringify(hidden));
  return 'ok: «Ещё» ' + ROW_URL + ' — ' + got.length + ' карточек в порядке ' + FIELD + ' (' + answer[FIELD].length + ' всего), скрыты плагином бейджей: ' + JSON.stringify(hidden);
})()
