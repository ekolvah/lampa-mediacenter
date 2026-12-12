(function () {
  // Меню «…» открыто пультом на карточке window.__kpCard: движок прислал options со своим
  // link.card, и пункт «Неверный трейлер» есть, только если его ключ совпал с карточкой, чей
  // список «Трейлеры» собрал плагин (change trailer-report-button). Пункт не выбирается: жалоба
  // настоящая, issue в ekolvah/trailer-search.
  var items = Array.prototype.map.call(document.querySelectorAll('.selectbox-item'), function (item) {
    return item.textContent.trim();
  });
  Live.check(items.length, 'меню «…» не открыто, контроллер ' + Lampa.Controller.enabled().name);
  Live.check(items[0] === 'Смотреть', 'первым в меню «' + items[0] + '», а не «Смотреть»: ' + items.join(', '));
  Live.check(items.indexOf('Неверный трейлер') !== -1,
    'в меню карточки ' + window.__kpCard + ' нет «Неверный трейлер»: ' + items.join(', '));
  return 'ok: карточка ' + window.__kpCard + ', меню: ' + items.join(', ');
})()
