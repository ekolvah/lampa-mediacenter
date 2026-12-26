(async function () {
  // Шаг 3: скрывать по одной (под фокусом), пока в результатах не останется 3:
  // ряд добирает каскадом, в конце — 3 карточки подряд и «Ещё».
  // Лимит — длина results на входе: каждое скрытие снимает хотя бы одну карточку,
  // а число новинок ряда «Сейчас смотрят» зависит от коллекции (issue #85).
  var line = HC.owned();
  var start = line.data.results.length;
  // Ряд торрентов после фильтра бывает короче: каскада в нём нет, это видно в выводе. Ряды
  // рекомендаций обязаны быть длиннее — на них каскад проверяется в каждом прогоне сценария.
  var isShort = start <= 3;
  HC.check(!isShort || (start && / на торрентах$/.test(line.data.title)), '«' + line.data.title + '»: карточек ' + start +
    ', каскад не проверить');
  var left = Math.min(start, 3);
  var guard = start;
  while (line.data.results.length > 3 && guard--) {
    await HC.hide(line, HC.focusedCard(line));
  }
  HC.check(line.data.results.length <= 3, '«' + line.data.title + '»: лимит скрытий исчерпан, результатов ' +
    line.data.results.length + ' из ' + start);
  var cards = HC.cards(line);
  HC.check(cards.length === left, '«' + line.data.title + '»: карточек ' + cards.length + ' вместо ' + left);
  cards.forEach(function (it, i) { HC.check(it.data === line.data.results[i], 'карточки не по порядку результатов'); });
  HC.check(line.more && line.items[line.items.length - 1] === line.more, 'в конце ряда нет «Ещё»');
  return 'ok: «' + line.data.title + '» карточек: ' + left + ' + Ещё' + (isShort ? ', каскада не было: ряд короткий' : '');
})()
