(function () {
  'use strict';

  // Карточка источников ядра tmdb и cub (обёртка их full; id карточки — TMDB id, видео и реакции даёт
  // сам источник). Если русского видео у TMDB нет, первым в «Трейлеры» ставится русский трейлер с
  // YouTube от сервиса трейлеров на приставке (docs/jacred-on-ugoos.md). У сериала, чей последний
  // вышедший сезон N ≥ 2, первым ставится трейлер сезона N: от сервиса, иначе из видео сезона в TMDB
  // (spec kp-card-trailers). Кнопка «Трейлер» в строке кнопок карточки запускает первый ролик этого
  // списка, пункт «Неверный трейлер» в меню «…» шлёт на него жалобу сервису (issue в
  // ekolvah/trailer-search). Рейтинг Кинопоиска — отдельным запросом к CUB после показа карточки, в
  // штатную метку KP (spec card-ratings). Не получен — console.warn.
  //
  // Главная источника tmdb (обёртка tmdb.main). Первыми — свои ряды: «Новинки на торрентах», «Новые
  // сезоны на торрентах», «Рекомендуем посмотреть фильмы», «Рекомендуем посмотреть сериалы»; ждут они
  // только сервис новинок. При прокрутке — штатные ряды ядра без его ряда рекомендаций
  // recomend_watch (spec kp-main-new-release-rows).
  // «Новинки на торрентах» — фильмы, что за 30 дней вышли на 3+ трекерах в 1080p+, от сервиса
  // tools/torrent_news.py на приставке по локальному JacRed (spec kp-main-torrent-news-row): в ряду 20
  // первых, в «Ещё» — весь список по 20. «Новые сезоны» — сезоны сериалов из поля seasons того же
  // ответа, дата выхода сезона по TMDB (spec kp-main-torrent-seasons-row). Сервис не ответил — Noty и
  // console.error; список устарел — « · устарел» и console.warn.
  // Рекомендации ядра плагин копит в отдельных списках типа kp_recs_movie/kp_recs_tv, и
  // Lampa.Recomends.get/page отдают их (spec kp-main-recommendations).
  // Открытые и просмотренные фильмы не показываются в рядах Главной, «Ещё» — всё (spec
  // kp-main-opened-movies): открытый фильм — в памяти kp_opened_movies (TMDB id, только на этом
  // устройстве), просмотренный — в истории. Не фильтруются «Продолжить просмотр» и расписание серий.
  // Открытые и просмотренные сериалы тоже скрыты, пока не выйдет сезон новее (spec
  // kp-main-opened-series): память kp_opened_series — записи { ids, s, n } с id сериала, сезоном при
  // открытии и последним известным сезоном, только на этом устройстве; просмотренный без записи — по
  // number_of_seasons истории. Сезон скрытого сериала спрашивается у TMDB после сборки, вернувшийся
  // сериал виден со следующей.
  //
  // DMCA. Ядро кладёт список CUB tmdb.<cub_domain>/blocked в lampa_settings.dcma, и по нему
  // карточки tmdb/cub таких тайтлов не открываются, а поиск их убирает. Плагин делает поле всегда
  // false — умолчанием ядра, запись ядра игнорируется (spec tmdb-access). Не удалось — Noty и
  // console.error. Карточку cub это не открывает: такие тайтлы режет сам сервер CUB (blocked: true).
  //
  // Кинопоиск. По списку CUB <cub_domain>/api/kinopoisk/list ядро ставит в карточке «Смотреть на
  // Кинопоиске» вместо своих кнопок и не шлёт плагинам события full, так что «Торренты» и «Трейлер»
  // плагина не появляются. Плагин до старта приложения включает выключатель ядра
  // lampa_settings.disable_features.kinopoisk (spec tmdb-access). Не удалось или приложение уже
  // стартовало — Noty и console.error.
  //
  // Метка сезона. На видимой карточке сериала (tmdb, cub; любой экран — обёртка Card.onVisible ядра) в
  // правом верхнем углу: «S4 6/10» — сезон последней вышедшей серии выходит, «S2 ✓» — вышел целиком,
  // серая «S ?» — сведений TMDB нет (spec card-season-badge). Запрос tv/<id> — не больше раза на
  // карточку (источник + id) за сессию, сбой тоже. Нет хука ядра — Noty и console.error.
  //
  // База торрентов. Раздачи ищет JacRed на приставке, а его база пополняется только синхронизацией
  // (docs/jacred-on-ugoos.md); когда она встаёт, поиск молча отвечает старой базой. При каждом
  // открытии экрана «Торренты» плагин спрашивает у JacRed /lastupdatedb и, если база не менялась
  // больше 2 суток, показывает Noty (spec jacred-freshness). JacRed не ответил или ответ не разобран —
  // Noty и console.error.

  // ---- Общее: константы, источники движка, помощники TMDB ----

  var DAY = 60 * 24; // life кэша движка — в минутах
  var TRAILER_SERVICE = 'http://127.0.0.1:9118/trailer';
  // Время последнего изменения базы JacRed, dd.MM.yyyy HH:mm в UTC (design.md jacred-stale-warning).
  var JACRED_UPDATED = 'http://127.0.0.1:9117/lastupdatedb';
  var JACRED_TIMEOUT_MS = 5000;
  // Больше срока поиска в сервисе (8 с): при зависшем YouTube успевает прийти его 502.
  var TRAILER_TIMEOUT_MS = 10000;
  // Жалоба «Неверный трейлер» (spec kp-card-trailers): для ролика TMDB сервис ищет заново (8 с),
  // затем два запроса к GitHub по 5 с.
  var TRAILER_REPORT = 'http://127.0.0.1:9118/report';
  var REPORT_TIMEOUT_MS = 25000;
  // Отметка досмотренного трейлера (spec kp-card-trailers, «Отметка просмотра трейлера»): страница
  // Lampa скрылась не позже SEEN_LAUNCH_MS после запуска ролика и вернулась не раньше SEEN_MIN_MS.
  var TRAILER_SEEN = 'http://127.0.0.1:9118/seen';
  var SEEN_LAUNCH_MS = 10000;
  var SEEN_MIN_MS = 60000;
  // Рейтинг Кинопоиска: сколько ждать ответа CUB.
  var RATING_TIMEOUT_MS = 5000;
  // Сколько Главная и страница «Ещё» торрент-ряда ждут сервис новинок: дольше экран пуст.
  var ROWS_TIMEOUT_MS = 5000;
  // Карточек в ряду рекомендаций Главной (у ядра 20) и карточек на странице его экрана «Ещё».
  var REC_ROW_LIMIT = 40;
  var REC_PAGE = 20;
  // Из скольких лучших по рейтингу TMDB ряд берёт случайные карточки (design.md recs-top-rated-pool, решение 1).
  var REC_POOL = 200;
  // Тайтлов в списке рекомендаций одного типа: весь круг сканов ядра по истории (design.md
  // kp-split-recommendations, решение 4); у ядра 100 на оба типа — рекомендации 5–7 последних сканов.
  var REC_TYPE_LIMIT = 500;
  // Сервис новинок на торрентах (docs/jacred-on-ugoos.md) и url его рядов: по url обёртка tmdb.list
  // узнаёт «Ещё» ряда. Карточек в ряду и на странице «Ещё» — REC_PAGE.
  var NEWS_SERVICE = 'http://127.0.0.1:9119/news';
  var NEWS_TITLE = 'Новинки на торрентах';
  var NEWS_URL = 'torrent_news';
  var SEASONS_TITLE = 'Новые сезоны на торрентах';
  var SEASONS_URL = 'torrent_seasons';
  // Торрент-ряды Главной в порядке показа: поле ответа сервиса, заголовок, url «Ещё», карточка записи.
  var TORRENT_ROWS = [
    {
      field: 'results', title: NEWS_TITLE, url: NEWS_URL,
      card: function (card) { return card; }
    },
    {
      field: 'seasons', title: SEASONS_TITLE, url: SEASONS_URL,
      card: function (entry) { return entry.card; }
    }
  ];
  // Штатные ряды Главной (row_name ядра), в которых открытое не скрывается.
  var WATCHING_ROWS = ['continue_watch', 'timetable_lately', 'timetable_recently'];
  // Память открытых фильмов (spec kp-main-opened-movies): плоский список id открытых фильмов, сравнивается
  // TMDB id; прежние записи KP_<n> и tt… не мешают. Без лимита (design.md opened-memory-no-limit, решение 1).
  var OPENED_KEY = 'kp_opened_movies';
  // Прежняя память открытых новинок: переносится в OPENED_KEY при запуске и удаляется
  // (design.md kp-main-hide-opened-movies, решение 6).
  var NEWS_OPENED_KEY = 'kp_torrent_news_opened';
  // Память открытых сериалов (spec kp-main-opened-series): записи { ids, s, n } — TMDB id сериала и
  // tt… (в прежних записях — и KP_<n>), сезон при последнем открытии s и последний известный сезон n, null — неизвестен;
  // без лимита (design.md opened-memory-no-limit, решение 1).
  var SERIES_KEY = 'kp_opened_series';
  // Прежняя память открытых сезонов торрент-ряда: удаляется при запуске
  // (design.md kp-main-hide-opened-series, решение 6).
  var SEASONS_OPENED_KEY = 'kp_torrent_seasons_opened';
  // Последний ответ сервиса новинок в этом запуске, { stale, results, seasons }: из него ряды и «Ещё».
  // null — ответа ещё не было. Пишет fetchNews().
  var newsAnswer = null;
  var DAY_MS = 24 * 60 * 60 * 1000;
  // База JacRed старше стольких суток — устарела: исправная синхронизируется раз в сутки.
  var STALE_DAYS = 2;

  var cub, tmdb;

  // Поля фильма и сериала: у сериала TMDB name/original_name, у фильма — title.
  function cardName(movie) {
    return movie.title || movie.name || originalName(movie);
  }

  function originalName(movie) {
    return movie.original_title || movie.original_name || '';
  }

  // tv — признак сериала от вызывающего: type сериала TMDB — его тип (Scripted…), а не 'tv'.
  function releaseDate(movie, tv) {
    return (tv ? movie.first_air_date : movie.release_date) || '';
  }

  // Последний вышедший сезон по последней вышедшей серии: { number, date, episode — её номер,
  // total — серий сезона по TMDB (0 — неизвестно), more — следующая объявленная серия из этого же
  // сезона }. cb(null) — вышедших серий нет, cb(null, 'error') — запрос не удался; предупреждение с id
  // уже в консоли. Анонсированный сезон без серий не считается.
  function lastSeason(title, cb) {
    tmdb.get('tv/' + title.id, {}, function (tv) {
      var episode = tv && tv.last_episode_to_air;
      if (!episode || !episode.season_number) {
        console.warn('kp-reactions-fix: no last episode', title.id);
        return cb(null);
      }
      var number = episode.season_number;
      var season = (tv.seasons || []).filter(function (s) { return s.season_number === number; })[0];
      var next = tv.next_episode_to_air;
      cb({
        number: number,
        date: episode.air_date || '',
        episode: episode.episode_number,
        total: (season && season.episode_count) || 0,
        more: !!next && next.season_number === number,
      });
    }, function () {
      console.warn('kp-reactions-fix: tv details failed', title.id);
      cb(null, 'error');
    }, { life: DAY });
  }

  function isObject(x) {
    return !!x && typeof x === 'object' && !Array.isArray(x);
  }

  // Причина сбоя «no Lampa.<путь>, …» для путей от Lampa ('Account.Bookmarks.get'), где нет функции;
  // '' — все на месте.
  function missingFns(paths) {
    var missing = paths.filter(function (path) {
      var fn = path.split('.').reduce(function (obj, key) { return obj && obj[key]; }, Lampa);
      return typeof fn !== 'function';
    });
    return missing.length ? 'no ' + missing.map(function (path) { return 'Lampa.' + path; }).join(', ') : '';
  }

  function isCoreSource(card) {
    return card.source === 'tmdb' || card.source === 'cub';
  }

  // Массив id ключа key, без кэша: откат ключа действует сразу. Не массив — предупреждение (lost —
  // что с ним стало) и пустой список.
  function readIds(key, lost) {
    var ids = Lampa.Storage.get(key, '[]');
    if (Array.isArray(ids)) return ids;
    console.warn('kp-reactions-fix: ' + key + ' corrupt, ' + lost, String(JSON.stringify(ids)).slice(0, 200));
    return [];
  }
  function readOpened() { return readIds(OPENED_KEY, 'starting over'); }

  // Массив ids — в ключ key. Сбой записи — предупреждение (note — дописка к нему): тайтл просто не
  // скрыт. Возвращает, записано ли.
  function writeIds(key, ids, note) {
    var saved = true;
    Lampa.Storage.set(key, ids, false, function (e) {
      saved = false;
      console.warn('kp-reactions-fix: ' + key + ' not saved' + (note || ''), e && e.name);
    });
    return saved;
  }

  // Открыт фильм: его id встаёт в конец памяти, уже записанный пропускается.
  function rememberOpened(id) {
    var stored = readOpened();
    if (stored.indexOf(id) < 0) writeIds(OPENED_KEY, stored.concat([id]));
  }

  function readSeries() { return readIds(SERIES_KEY, 'starting over'); }
  // Непустые id без повторов.
  function cleanIds(ids) {
    return ids.filter(function (id, i) { return id && ids.indexOf(id) === i; });
  }
  // Есть ли у записи памяти сериалов один из ids.
  function hasId(record, ids) {
    return isObject(record) && Array.isArray(record.ids) && record.ids.some(function (id) { return ids.indexOf(id) >= 0; });
  }
  // Номер записи памяти сериалов с одним из ids или -1.
  function seriesIndex(list, ids) {
    for (var i = 0; i < list.length; i++) {
      if (hasId(list[i], ids)) return i;
    }
    return -1;
  }
  // Правка памяти сериалов, прочитанной заново: fn(list) меняет её и возвращает true, если изменила.
  function editSeries(fn) {
    var list = readSeries();
    if (fn(list)) writeIds(SERIES_KEY, list);
  }

  // Открыт сериал: его запись встаёт в конец памяти с s = n = season, без сезона — s = n = n самой
  // поздней прежней записи. Все записи с общим id сливаются в одну, ids поздней — первыми
  // (design.md kp-opened-cross-source, решение 1).
  function rememberSeries(ids, season) {
    ids = cleanIds(ids);
    editSeries(function (list) {
      var old = [];
      var n = null;
      for (var i = list.length - 1; i >= 0; i--) {
        if (!hasId(list[i], ids)) continue;
        if (!old.length) n = list[i].n;
        old = old.concat(list.splice(i, 1)[0].ids);
      }
      var s = season || n || null;
      list.push({ ids: cleanIds(old.concat(ids)), s: s, n: s });
      return true;
    });
  }

  // Перенос прежней памяти открытых новинок: её id встают в начало памяти, ключ удаляется. Не
  // записалось — ключ остаётся до следующего запуска.
  function migrateNewsOpened() {
    var old = readIds(NEWS_OPENED_KEY, 'dropped');
    var merged = old.concat(readOpened().filter(function (id) { return old.indexOf(id) < 0; }));
    if (old.length && !writeIds(OPENED_KEY, merged, ', ' + NEWS_OPENED_KEY + ' kept')) return;
    window.localStorage.removeItem(NEWS_OPENED_KEY);
  }

  // ---- Карточка: трейлеры, кнопки, рейтинг ----

  // Сезон для трейлера: последний вышедший сезон сериала, если он второй или дальше; иначе null.
  // Вторым аргументом — номер последнего вышедшего сезона, null — неизвестен (решение 2).
  function trailerSeason(title, cb) {
    if (title.method !== 'tv') return cb(null, null);
    lastSeason(title, function (last) { cb(last && last.number >= 2 ? last : null, last ? last.number : null); });
  }

  // Список «Трейлеры»: видео TMDB, первым — русский трейлер сервиса; у сериала с последним
  // сезоном N ≥ 2 — трейлер сезона N, при отказе сервиса — из видео сезона в TMDB.
  function trailers(result, title, videos, season, done) {
    var list = (videos && videos.results) || [];
    if (!list.length) {
      console.warn('kp-reactions-fix: no videos', title.method, title.id);
    }
    result.videos = videos;
    var hasRu = list.some(function (v) { return v.iso_639_1 === 'ru'; });
    var movie = result.movie;
    var tv = title.method === 'tv';
    var params = serviceParams(movie, tv, season);
    // Жалоба — на первый ролик итогового списка; shown — откуда он (по умолчанию из видео TMDB).
    function finish(shown) {
      var first = shownFirst((result.videos && result.videos.results) || []);
      lastReport = first ? {
        source: movie.source || 'tmdb', id: movie.id, params: params,
        video_id: first.key, shown: shown || 'tmdb', tmdb_videos: list,
      } : null;
      done();
    }
    // Русский ролик TMDB не говорит, какого он сезона, поэтому у сериала сервис спрашивают всегда.
    if (hasRu && !season) return finish();

    var date = season ? season.date : releaseDate(movie, tv);
    ruTrailer(params, season, function (video) {
      if (video) {
        result.videos = { results: putFirst(video, date, list) };
        return finish('service');
      }
      if (!season) return finish();
      seasonTrailer(title, movie, season, function (trailer) {
        if (!trailer) return finish();
        result.videos = { results: putFirst(trailer, date, list) };
        finish('tmdb-season');
      });
    });
  }

  // Последний собранный список «Трейлеры»: его первый ролик и запрос сервиса для жалобы
  // «Неверный трейлер». null — роликов нет, пункта в меню нет.
  var lastReport = null;

  // Ролик, который Lampa покажет первым из видео TMDB: самый новый на языке tmdb_lang, а без
  // них — самый новый вообще. null — видео нет.
  function shownFirst(list) {
    var lang = Lampa.Storage.field('tmdb_lang');
    var own = list.filter(function (v) { return v.iso_639_1 === lang; });
    var group = own.length ? own : list;
    return newest(group) || group[0] || null;
  }

  function time(video) {
    return new Date(video.published_at).getTime();
  }

  // Самое новое видео по published_at; без даты не считается. null — датированных нет.
  function newest(list) {
    return list.reduce(function (max, v) { return time(v) > (max ? time(max) : -Infinity) ? v : max; }, null);
  }

  // Ролик первым в списке «Трейлеры» по ключам сортировки движка: язык tmdb_lang (до «Ещё»)
  // и published_at строго позже самого нового в списке — при равных датах порядок не задан.
  function putFirst(video, date, list) {
    var last = newest(list);
    var at = date;
    if (last && !(new Date(date).getTime() > time(last))) at = new Date(time(last) + 1000).toISOString();
    var first = {};
    for (var key in video) first[key] = video[key];
    first.iso_639_1 = Lampa.Storage.field('tmdb_lang');
    first.published_at = at;
    return [first].concat(list);
  }

  // Самый новый Trailer сезона из TMDB тем же путём, что и у движка. cb(null) — трейлера нет,
  // причина в console.warn. Колбэк движка для сезона может не прийти (seasonFix), поэтому срок.
  function seasonTrailer(title, movie, season, cb) {
    var finished = false;
    function finish(trailer, reason) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (!trailer) console.warn('kp-reactions-fix: no season trailer', cardName(movie), 'season ' + season.number, reason);
      cb(trailer);
    }
    var timer = setTimeout(function () { finish(null, 'timeout'); }, TRAILER_TIMEOUT_MS);

    tmdb.videos({ method: title.method + '/' + title.id + '/season', id: season.number }, function (videos) {
      var list = videos && Array.isArray(videos.results) ? videos.results : [];
      var trailer = newest(list.filter(function (v) { return v.type === 'Trailer'; }));
      finish(trailer, 'no trailer among ' + list.length + ' videos');
    });
  }

  // Запрос сервиса трейлеров: те же поля у GET /trailer и у жалобы POST /report. season —
  // трейлер этого сезона, tv — тип карточки (series=1|0), чтобы сериалу не достался трейлер
  // одноимённого фильма.
  function serviceParams(movie, tv, season) {
    var params = { title: cardName(movie) };
    var original = originalName(movie);
    var year = releaseDate(movie, tv).slice(0, 4);
    if (original) params.original_title = original;
    if (year) params.year = year;
    if (season) params.season = season.number;
    params.series = tv ? 1 : 0;
    return params;
  }

  // Причина неудачного запроса к сервису: HTTP-статус, statusText и error: detail из ответа.
  function xhrReason(xhr) {
    var body = xhr.responseJSON || {};
    var detail = [body.error, body.detail].filter(Boolean).join(': ');
    return ['HTTP ' + xhr.status, xhr.statusText, detail].filter(Boolean).join(' ');
  }

  // Русский трейлер с YouTube от сервиса трейлеров на приставке (tools/trailer_service.py),
  // в форме видео TMDB. cb(null) — ролика нет, причина уже в console.warn.
  function ruTrailer(params, season, cb) {
    var url = TRAILER_SERVICE + '?' + Object.keys(params).map(function (key) {
      return key + '=' + encodeURIComponent(params[key]);
    }).join('&');

    function fail(reason) {
      console.warn('kp-reactions-fix: no russian trailer', params.title, params.year || '', season ? 'season ' + season.number : '', reason);
      cb(null);
    }

    var request = new Lampa.Reguest();
    request.timeout(TRAILER_TIMEOUT_MS);
    request.silent(url, function (found) {
      if (!found || !found.video_id) return fail((found && found.reason) || 'empty answer');
      cb({ site: 'YouTube', key: found.video_id, name: found.title, type: 'Trailer' });
    }, function (xhr) {
      fail(xhrReason(xhr));
    });
  }

  // Жалоба «Неверный трейлер»: сервис заводит issue с пулом кандидатов в ekolvah/trailer-search
  // (spec kp-card-trailers). Итог — в Noty, неудача — ещё и в console.warn.
  function reportTrailer(report) {
    var data = Object.assign({}, report.params, {
      video_id: report.video_id,
      shown: report.shown,
      tmdb_videos: JSON.stringify(report.tmdb_videos),
      source: report.source,
      id: report.id,
    });
    var request = new Lampa.Reguest();
    request.timeout(REPORT_TIMEOUT_MS);
    request.silent(TRAILER_REPORT, function (issue) {
      Lampa.Noty.show('Жалоба: issue #' + issue.number + (issue.labels_dropped ? ' без метки' : ''));
    }, function (xhr) {
      var reason = xhrReason(xhr);
      console.warn('kp-reactions-fix: trailer report failed', report.params.title, reason);
      Lampa.Noty.show('Жалоба не отправлена: ' + reason);
    }, data);
  }

  // Ролик, запущенный во внешнем плеере из собранной карточки: {video_id, params, launched,
  // hidden_at}. null — запуска нет или он уже не засчитывается.
  var launch = null;

  // Обёртка Lampa.Android.openYoutube и слушатель visibilitychange (design.md trailer-seen-feed,
  // решение 1). Время — из Date.now() в обработчиках: таймеры в фоне стоят.
  function watchTrailerViews() {
    var android = Lampa.Android;
    if (!android || typeof android.openYoutube !== 'function') {
      console.warn('kp-reactions-fix: no Lampa.Android.openYoutube, trailer views not marked');
      return;
    }
    var openYoutube = android.openYoutube;
    android.openYoutube = function (id) {
      launch = lastReport ? { video_id: id, params: lastReport.params, launched: Date.now(), hidden_at: null } : null;
      return openYoutube.apply(this, arguments);
    };
    document.addEventListener('visibilitychange', function () {
      if (!launch) return;
      var now = Date.now();
      if (document.visibilityState === 'hidden') {
        if (launch.hidden_at !== null) return;
        // Фон позже окна — не плеер (кнопка Home после запуска, который не открылся).
        if (now - launch.launched > SEEN_LAUNCH_MS) launch = null;
        else launch.hidden_at = now;
        return;
      }
      var seen = launch;
      launch = null;
      if (seen.hidden_at !== null && now - seen.hidden_at >= SEEN_MIN_MS) sendSeen(seen);
    });
  }

  // POST /seen: сервис дописывает ролик в разметку датасета. Неудача — только console.warn:
  // отметка идёт фоном, а не действием владельца.
  function sendSeen(seen) {
    var request = new Lampa.Reguest();
    request.timeout(REPORT_TIMEOUT_MS);
    request.silent(TRAILER_SEEN, function () {}, function (xhr) {
      console.warn('kp-reactions-fix: trailer view not marked', seen.params.title, xhrReason(xhr));
    }, Object.assign({}, seen.params, { video_id: seen.video_id }));
  }

  function cardButton(cls, sprite, text, onEnter) {
    return $('<div class="full-start__button selector ' + cls + '">' +
      '<svg><use xlink:href="#sprite-' + sprite + '"></use></svg><span>' + text + '</span></div>')
      .on('hover:enter', onEnter);
  }

  // «Торренты» передаёт нажатие скрытой .view--torrent движка, как меню «Смотреть» (spec
  // card-buttons). Без parser_use движок оставляет её с классом hide — тогда кнопки нет.
  function torrentButton(body) {
    var torrent = body.find('.view--torrent:not(.hide)');
    if (!torrent.length) return null;
    return cardButton('button--kp-torrent', 'torrent', 'Торренты', function () {
      torrent.trigger('hover:enter');
    });
  }

  // «Трейлер» — первая кнопка (под фокусом пульта после открытия карточки), запускает первый ролик
  // списка «Трейлеры» с одного нажатия (spec kp-card-trailers).
  // Список собирает и ролик запускает сам движок: обработчик .view--trailer синхронно зовёт
  // Lampa.Select.show, кнопка на этот вызов его перехватывает.
  function trailerButton(body, name) {
    // Карточку без трейлеров движок оставляет без .view--trailer ещё до complite.
    var trailers = body.find('.view--trailer');
    if (!trailers.length) return null;
    return cardButton('button--kp-trailer', 'trailer', 'Трейлер', function () {
      var show = Lampa.Select.show;
      var list = null;
      Lampa.Select.show = function (params) { list = params; };
      try {
        trailers.trigger('hover:enter');
      } finally {
        Lampa.Select.show = show;
      }
      if (!list) return console.warn('kp-reactions-fix: trailer list not intercepted', name);

      var first = (list.items || []).filter(function (item) { return !item.separator; })[0];
      if (first) return list.onSelect(first);
      console.warn('kp-reactions-fix: no trailer for button', name);
      show.call(Lampa.Select, list);
    });
  }

  // «Трейлер» и «Торренты» встают на место «Смотреть», а он уходит в меню «…» (spec card-buttons).
  // Рейтинг Кинопоиска карточки tmdb/cub — в метку ядра .rate--kp (spec card-ratings): карточку не
  // задерживает. Его отдаёт CUB: тайтл по id, а с русским оригиналом — поиск, где берётся результат с
  // id карточки (design.md drop-kinopoisk-source, решение 3). Рейтинга нет — метки нет; ответ не
  // получен или не того вида — console.warn.
  function kpRating(e, movie, name) {
    if (!isCoreSource({ source: movie.source || (e.object || {}).source })) return;
    var type = movie.original_name ? 'tv' : 'movie';
    var russian = movie.original_language === 'ru';
    var url = Lampa.Utils.protocol() + 'tmdb.' + Lampa.Manifest.cub_domain + (russian
      ? '/search/' + type + '?language=ru&query=' + encodeURIComponent(name)
      : '/3/' + type + '/' + movie.id + '?api_key=' + Lampa.TMDB.key() + '&language=ru');
    function failed(reason) {
      console.warn('kp-reactions-fix: no Kinopoisk rating', name, reason);
    }

    var request = new Lampa.Reguest();
    request.timeout(RATING_TIMEOUT_MS);
    request.silent(url, function (answer) {
      if (!isObject(answer) || (russian && !Array.isArray(answer.results))) return failed('bad answer');
      var found = russian ? answer.results.filter(function (r) { return r && r.id === movie.id; })[0] : answer;
      var rating = parseFloat(found && found.kp_rating);
      if (!(rating > 0)) return;
      var label = e.body.find('.rate--kp');
      if (!label.length) return failed('no .rate--kp');
      label.removeClass('hide').find('> div').eq(0).text(rating >= 10 ? 10 : rating.toFixed(1));
    }, function (xhr) {
      failed(xhrReason(xhr));
    }, false, { cache: { life: DAY } });
  }

  // «Смотреть» удаляется из DOM, а не скрывается: onGroupButtons движка снимает с него hide
  // при каждом возврате в карточку.
  function onFull(e) {
    if (e.type === 'options') {
      var link = e.link;
      e.options.unshift({ title: 'Смотреть', onSelect: function () { link.emit('watch', {}); } });
      var report = lastReport;
      var card = link.card;
      if (report && card && report.source === (card.source || 'tmdb') && report.id === card.id) {
        e.options.push({ title: 'Неверный трейлер', onSelect: function () { reportTrailer(report); } });
      }
      return;
    }
    if (e.type !== 'complite') return;
    var movie = (e.data && e.data.movie) || {};
    var name = movie.title || movie.name || '';
    kpRating(e, movie, name);
    var play = e.body.find('.button--play');
    if (!play.length) return console.warn('kp-reactions-fix: no play button, no card buttons', name);
    var buttons = [trailerButton(e.body, name), torrentButton(e.body)].filter(Boolean);
    play.after(buttons).remove();
  }

  // Карточки источников ядра tmdb и cub (spec kp-card-trailers, «Трейлеры карточки TMDB»): id
  // карточки — TMDB id, видео и реакции уже в ответе full, трейлеры ставятся до отрисовки.
  function patchSourceCards() {
    var missing = [['tmdb.full', tmdb && tmdb.full], ['cub.full', cub && cub.full],
      ['tmdb.videos', tmdb && tmdb.videos], ['tmdb.get', tmdb && tmdb.get]]
      .filter(function (f) { return typeof f[1] !== 'function'; })
      .map(function (f) { return f[0]; });
    if (missing.length) {
      return console.error('kp-reactions-fix: no trailers for tmdb and cub cards, opening does not hide the title on main, missing', missing.join(', '));
    }

    [tmdb, cub].forEach(function (source) {
      var orgFull = source.full;
      source.full = function (params, oncomplite, onerror) {
        // Сезон — параллельно с ответом источника; решение — когда пришли оба.
        var title = { method: params.method, id: params.id };
        var result;
        var season;
        var number;
        var waiting = 2;
        function ready() {
          if (--waiting) return;
          if (!result || !result.movie) return oncomplite(result);
          if (title.method === 'tv') rememberSeries([title.id, result.movie.imdb_id], number);
          else if (title.method === 'movie') rememberOpened(title.id);
          trailers(result, title, result.videos, season, function () { oncomplite(result); });
        }

        trailerSeason(title, function (last, raw) {
          season = last;
          number = raw;
          ready();
        });
        return orgFull.call(source, params, function (answer) {
          result = answer;
          ready();
        }, onerror);
      };
    });
  }

  // ---- Главная tmdb: свои ряды, штатные ряды ядра под ними, «Ещё», рекомендации ----

  function homeFailed(reason) {
    console.error('kp-reactions-fix: main rows not built', reason);
    Lampa.Noty.show('Ряды Главной не построены: ' + reason);
  }

  function patchHome() {
    var missing = missingFns(['Api.sources.tmdb.main', 'Api.sources.tmdb.list']);
    if (missing) return homeFailed(missing);
    if ('__season_checks' in tmdb) return; // плагин подключён второй раз

    // Число незавершённых проверок сезона скрытых сериалов всех сборок (spec kp-main-opened-series,
    // «Счётчик проверок сезона») — только для живых проверок: его конца ждёт keepStorage (tests/live/lib.js).
    tmdb.__season_checks = 0;

    function recsFailed(reason) {
      console.error('kp-reactions-fix: recommendation rows not built', reason);
      Lampa.Noty.show('Ряды рекомендаций не построены: ' + reason);
    }

    // Ряд рекомендаций ядра типа media по образцу его ряда recomend_watch (spec
    // kp-main-recommendations): «Ещё» — штатный экран recomend. Рекомендаций нет — ряда нет.
    function recsRow(media, title, isHidden) {
      var all = Lampa.Recomends.get(media);
      if (!all.length) {
        console.warn('kp-reactions-fix: no recommendations', media);
        return null;
      }
      var results = all.filter(function (card) { return !isHidden(card); });
      if (!results.length) {
        console.warn('kp-reactions-fix: recommendations all opened', media);
        return null;
      }
      results.sort(function (a, b) { return b.vote_average - a.vote_average; });
      var pages = Math.ceil(all.length / REC_PAGE);
      return {
        results: Lampa.Arrays.shuffle(results.slice(0, REC_POOL)).slice(0, REC_ROW_LIMIT),
        title: title,
        total_pages: pages,
        page: 1,
        params: { emit: { onlyMore: function () { Lampa.Router.call('recomend', { media: media, total_pages: pages }); } } }
      };
    }

    function recsRows(isHidden) {
      return [recsRow('movie', 'Рекомендуем посмотреть фильмы', isHidden), recsRow('tv', 'Рекомендуем посмотреть сериалы', isHidden)].filter(Boolean);
    }

    // Запрос сервиса новинок: весь ответ — в newsAnswer, из него же страницы «Ещё». Ответ без массивов
    // всех торрент-рядов — сбой.
    function fetchNews(ok, fail) {
      var request = new Lampa.Reguest();
      request.timeout(ROWS_TIMEOUT_MS);
      request.silent(NEWS_SERVICE, function (json) {
        if (!json || !TORRENT_ROWS.some(function (spec) { return Array.isArray(json[spec.field]); })) {
          return fail('no results and seasons');
        }
        newsAnswer = json;
        ok(json);
      }, function (xhr) {
        fail(['HTTP ' + xhr.status, xhr.statusText].filter(Boolean).join(' '));
      });
    }

    // Записи ряда spec — карточки TMDB, размеченные source 'tmdb': его ждут закладки и карточка ядра.
    function tmdbCards(spec, list) {
      return list.map(function (entry) { return Object.assign({}, spec.card(entry), { source: 'tmdb' }); });
    }

    // Нет массива ряда spec в ответе news: console.error, Noty — только если notify.
    function torrentMissing(spec, news, notify) {
      var reason = 'no ' + spec.field;
      if (Array.isArray(news[spec.field])) return false;
      console.error('kp-reactions-fix: torrent news not loaded', reason);
      if (notify) Lampa.Noty.show('Ряд «' + spec.title + '» не построен: ' + reason);
      return true;
    }

    // Торрент-ряды: первые REC_PAGE не скрытых записей каждого описания. news — ответ сервиса или
    // причина сбоя. Нечего показать — ряда нет.
    function torrentRows(news, isHidden) {
      if (typeof news === 'string') {
        console.error('kp-reactions-fix: torrent news not loaded', news);
        var titles = TORRENT_ROWS.map(function (spec) { return '«' + spec.title + '»'; }).join(', ');
        Lampa.Noty.show('Ряды ' + titles + ' не построены: ' + news);
        return [];
      }
      var out = [];
      TORRENT_ROWS.forEach(function (spec) {
        if (torrentMissing(spec, news, true)) return;
        var list = news[spec.field];
        var results = tmdbCards(spec, list).filter(function (card) { return !isHidden(card); }).slice(0, REC_PAGE);
        var log = 'kp-reactions-fix: torrent news ' + spec.field;
        if (!results.length) return console.warn(log + ' ' + (list.length ? 'all opened' : 'empty'));
        var title = spec.title;
        if (news.stale) {
          console.warn(log + ' stale', news.stale);
          title += ' · устарел';
        }
        out.push({ results: results, title: title, url: spec.url, page: 1, total_pages: Math.ceil(list.length / REC_PAGE) });
      });
      return out;
    }

    // «Ещё» торрент-ряда spec: страница последнего ответа без фильтра; ответа ещё не было (Lampa
    // восстановила экран после перезапуска) — один запрос.
    function torrentList(spec, params, oncomplite, onerror) {
      function answer(news) {
        if (torrentMissing(spec, news, false)) return onerror();
        var page = pageOf(news[spec.field], params.page || 1);
        if (!page) return onerror();
        page.results = tmdbCards(spec, page.results);
        oncomplite(page);
      }
      if (newsAnswer) return answer(newsAnswer);
      fetchNews(answer, function (reason) {
        console.error('kp-reactions-fix: torrent news not loaded', reason);
        onerror();
      });
    }

    // «Ещё» рядов плагина: category_full зовёт list с url ряда и page 1, 2, …; остальные списки — ядру.
    var coreList = tmdb.list;
    tmdb.list = function (params, oncomplite, onerror) {
      var spec = TORRENT_ROWS.filter(function (s) { return params && s.url === params.url; })[0];
      if (!spec) return coreList.apply(tmdb, arguments);
      torrentList(spec, params, oncomplite, onerror);
    };

    // Отдельные списки фильмов и сериалов (design.md kp-split-recommendations, решение 1): ядро
    // держит общий recomends_list на 100, и сериалы вытесняют из него фильмы.
    var REC_KEYS = { movie: 'kp_recs_movie', tv: 'kp_recs_tv' };
    function readRecs(key) {
      var list = Lampa.Storage.get(key, '[]');
      if (Array.isArray(list) && list.every(function (e) { return isObject(e) && e.id != null; })) return list;
      console.warn('kp-reactions-fix: recommendations: bad ' + key, String(JSON.stringify(list)).slice(0, 200));
      return [];
    }
    var recLists = { movie: readRecs(REC_KEYS.movie), tv: readRecs(REC_KEYS.tv) };
    var idsKey = function (list) { return list.map(function (e) { return e.id; }).join(','); };

    // Тайтлы записи ядра встают в конец списка своего типа в её порядке; пишется изменившийся список.
    function mergeRecs(coreList) {
      var before = { movie: idsKey(recLists.movie), tv: idsKey(recLists.tv) };
      coreList.forEach(function (card) {
        var type = isTv(card) ? 'tv' : 'movie';
        recLists[type] = recLists[type].filter(function (e) { return e.id != card.id; });
        recLists[type].push(card);
      });
      Object.keys(REC_KEYS).forEach(function (type) {
        recLists[type] = recLists[type].slice(-REC_TYPE_LIMIT);
        if (idsKey(recLists[type]) === before[type]) return;
        Lampa.Storage.set(REC_KEYS[type], recLists[type], false, function (e) {
          console.warn('kp-reactions-fix: recommendations: ' + REC_KEYS[type] + ' not saved', e && e.name);
        });
      });
    }
    mergeRecs(Lampa.Storage.get('recomends_list', '[]'));
    Lampa.Storage.listener.follow('change', function (e) {
      if (e.name === 'recomends_list') mergeRecs(e.value);
    });

    // Замена Recomends.get ядра над списком типа (решение 2). Просмотренное — по id и типу, а не
    // только по id, как у ядра.
    function recsGet(type) {
      var tv = type == 'tv';
      var watched = {};
      coreHistory().forEach(function (h) { if (isTv(h) === tv) watched[h.id] = true; });
      return recLists[tv ? 'tv' : 'movie'].slice().reverse().filter(function (e) { return !watched[e.id]; });
    }
    recsGet.__kp_split = true; // только для живой проверки tests/live/main-recs.sh
    // Страница page списка «Ещё» по REC_PAGE карточек; за концом списка — null.
    function pageOf(list, page) {
      var results = list.slice((page - 1) * REC_PAGE, page * REC_PAGE);
      return results.length ? { results: results, total_pages: Math.ceil(list.length / REC_PAGE), page: page } : null;
    }
    // Копия page ядра над recsGet: её зовёт экран «Ещё».
    function recsPage(object, call, empty) {
      var result = pageOf(recsGet(object.media), object.page || 1);
      if (!result) return empty({ status: 404 });
      result.title = Lampa.Lang.translate('title_recomend_watch');
      call(result);
    }

    // Записи истории источников ядра: их id — TMDB id.
    function coreHistory() {
      return Lampa.Favorite.get({ type: 'history' }).filter(isCoreSource);
    }
    // Сериал ли запись истории или списка рекомендаций.
    function isTv(card) {
      return !!(card.number_of_seasons || card.first_air_date);
    }
    // Сериал ли карточка ряда: у записей сервиса новинок единственный признак — original_name.
    function isTvAny(card) {
      return isTv(card) || !!card.original_name;
    }

    // Скрытый тайтл рядов Главной, по TMDB id. Фильм (spec kp-main-opened-movies) — открытый или в
    // истории. Сериал (spec kp-main-opened-series) — по записи памяти сериалов, без неё — из истории.
    // Набор — на одну сборку Главной: память читается один раз, проверка сезона её не меняет.
    function hiddenSet() {
      var films = {};
      var shows = {}; // сериалы истории: id → наибольший number_of_seasons, 0 — неизвестно
      var records = {}; // id → запись памяти сериалов, первая с этим id
      readOpened().forEach(function (id) { films[id] = true; });
      coreHistory().forEach(function (h) {
        if (isTvAny(h)) shows[h.id] = Math.max(shows[h.id] || 0, h.number_of_seasons || 0);
        else films[h.id] = true;
      });
      readSeries().forEach(function (record) {
        if (!isObject(record) || !Array.isArray(record.ids)) return;
        record.ids.forEach(function (id) { if (!(id in records)) records[id] = record; });
      });
      var check = seasonCheck();
      return function isHidden(card) {
        if (!isTvAny(card)) return !!films[card.id];
        var record = records[card.id];
        var hidden = record ? record.s == null || record.n == null || record.n <= record.s : card.id in shows;
        if (hidden) check(card, record ? null : shows[card.id] || null);
        return hidden;
      };
    }
    // Проверка сезона скрытых сериалов одной сборки: возвращает check(card, s), который ставит сериал в
    // очередь один раз (s — сезон «отсечки» из истории); очередь по одному спрашивает последний вышедший
    // сезон и пишет его в память, прочитанную заново. Ряд не ждёт: вернувшийся сериал виден со
    // следующей сборки.
    function seasonCheck() {
      var queued = {};
      var queue = [];
      var running = false;
      function next() {
        if (running || !queue.length) return;
        running = true;
        var item = queue.shift();
        lastSeason(item.card, function (last, error) {
          tmdb.__season_checks--;
          if (last) recordSeason(item, last.number);
          else console.warn('kp-reactions-fix: season of hidden series not checked', cardName(item.card), error || 'no last episode');
          running = false;
          next();
        });
      }
      return function check(card, s) {
        if (queued[card.id]) return;
        queued[card.id] = true;
        queue.push({ card: card, s: s });
        tmdb.__season_checks++;
        next();
      };
    }
    // Сезон number скрытого сериала — в память: n — наибольший, s — он же, если был null; у сериала из
    // истории без записи — новая запись в конце (spec kp-main-opened-series, «Сезон скрытого сериала»).
    function recordSeason(item, number) {
      editSeries(function (list) {
        var i = seriesIndex(list, [item.card.id]);
        if (i < 0) {
          list.push({ ids: [item.card.id], s: item.s || number, n: number });
          return true;
        }
        var record = list[i];
        var n = Math.max(record.n || 0, number);
        var s = record.s == null ? number : record.s;
        if (n === record.n && s === record.s) return false;
        list[i] = Object.assign({}, record, { s: s, n: n });
        return true;
      });
    }

    // Порция штатных рядов: без ряда рекомендаций ядра (его заменяют свои), без скрытых карточек и
    // опустевших рядов. WATCHING_ROWS не фильтруются: в них то, что уже смотрят.
    function stockRows(rows, isHidden) {
      return rows.filter(function (row) { return row.row_name !== 'recomend_watch'; }).map(function (row) {
        if (WATCHING_ROWS.indexOf(row.row_name) >= 0) return row;
        return Object.assign({}, row, { results: (row.results || []).filter(function (card) { return !isHidden(card); }) });
      }).filter(function (row) { return row.results.length; });
    }

    // Штатные ряды одной сборки Главной (design.md drop-kinopoisk-source, решение 1): возвращает
    // подгрузку next(resolve, reject). Первый вызов запускает main ядра, следующие — подгрузку, которую
    // она вернула; опустевшую порцию заменяет следующая. main не дала ни одного ряда — больше её не зовут.
    function stockPortions(params, isHidden) {
      var coreNext = null;
      var failed = false;
      return function next(resolve, reject) {
        var skipped = false;
        function part(rows) {
          var out = stockRows(rows, isHidden);
          if (out.length) resolve(out);
          else if (coreNext) next(resolve, reject);
          else skipped = true; // ответ пришёл раньше, чем main вернула подгрузку
        }
        if (failed) return reject();
        if (coreNext) return coreNext(part, reject);
        coreNext = coreMain.call(tmdb, params, part, function () {
          failed = true;
          console.warn('kp-reactions-fix: core main rows not loaded');
          reject();
        });
        if (skipped) next(resolve, reject);
      };
    }

    var active = Lampa.Activity.active();
    if (active && active.component === 'main' && active.source === 'tmdb') homeFailed('main screen built before patch');
    var recsMissing = missingFns(['Recomends.get', 'Recomends.page', 'Router.call', 'Arrays.shuffle']);
    if (recsMissing) recsFailed(recsMissing);
    else {
      Lampa.Recomends.get = recsGet;
      Lampa.Recomends.page = recsPage;
    }

    // Главная: первая порция — свои ряды, ждёт только сервис новинок; своих нет — первая порция ядра.
    var coreMain = tmdb.main;
    tmdb.main = function (params, oncomplite, onerror) {
      var portions;
      function build(news) {
        var isHidden = hiddenSet();
        portions = stockPortions(params, isHidden);
        var rows = torrentRows(news, isHidden);
        if (!recsMissing) rows = rows.concat(recsRows(isHidden));
        if (rows.length) oncomplite(rows);
        else portions(oncomplite, onerror);
      }
      fetchNews(build, build);
      return function (resolve, reject) { portions(resolve, reject); };
    };
  }

  // ---- Метка сезона на карточках сериалов (spec card-season-badge) ----

  var SEASON_UNKNOWN = { text: 'S ?', kind: 'unknown' };
  // Итог метки за сессию по source + ':' + id карточки: { text, kind }, null — метки нет, массив —
  // запрос идёт, в нём колбэки ждущих карточек (design.md season-complete-badge, решение 5).
  var seasonMemo = {};

  function seasonLabel(last) {
    if (!last) return null;
    var complete = last.total > 0 && last.episode >= last.total && !last.more;
    if (complete) return { text: 'S' + last.number + ' ✓', kind: 'done' };
    var count = last.total > 0 ? last.episode + '/' + last.total : last.episode;
    return { text: 'S' + last.number + ' ' + count, kind: 'airing' };
  }

  // Итог метки карточки в cb. Запрос не удался — серая метка (решение 7).
  function seasonOf(data, cb) {
    lastSeason({ method: 'tv', id: data.id }, function (last, error) {
      cb(error ? SEASON_UNKNOWN : seasonLabel(last));
    });
  }

  // Сериал по правилу ядра: original_name, как в TimeTable.update.
  // Не isTv из patchHome(): тот читает записи истории (number_of_seasons/first_air_date), а не карточки.
  function isSeries(data) {
    return isCoreSource(data) && !!data.original_name;
  }

  function drawSeason(card, label) {
    if (!label) return;
    var view = card.html && card.html.querySelector('.card__view');
    if (!view) return console.warn('kp-reactions-fix: season badge: no .card__view', card.data.id);
    var el = document.createElement('div');
    el.className = 'card__season card__season--' + label.kind;
    el.textContent = label.text;
    view.appendChild(el);
  }

  function seasonVisible(card) {
    if (card.__kp_season) return;
    card.__kp_season = true;
    var data = card.data || {};
    if (!isSeries(data)) return;
    var key = data.source + ':' + data.id;
    var memo = seasonMemo[key];
    var draw = function (label) { drawSeason(card, label); };
    if (Array.isArray(memo)) return memo.push(draw);
    if (key in seasonMemo) return draw(memo);
    seasonMemo[key] = [draw];
    seasonOf(data, function (label) {
      var waiting = seasonMemo[key];
      seasonMemo[key] = label;
      waiting.forEach(function (fn) { fn(label); });
    });
  }

  // Правый верхний угол: слева вверху метка TV ядра, внизу — оценка, закладки и torrent-quality-badge.
  function injectSeasonStyle() {
    if (document.getElementById('kp-season-badge-style')) return;
    var style = document.createElement('style');
    style.id = 'kp-season-badge-style';
    style.textContent =
      '.card__season{position:absolute;right:.4em;top:.4em;z-index:1;padding:.2em .5em;' +
      'border-radius:.3em;font-size:.8em;font-weight:600;line-height:1.2;color:#fff;}' +
      '.card__season--airing{background:rgba(201,138,0,.9);}' +
      '.card__season--done{background:rgba(46,158,68,.9);}' +
      '.card__season--unknown{background:rgba(110,110,110,.85);}';
    document.head.appendChild(style);
  }

  // Модуль Card ядра общий для всех карточек всех экранов, onVisible — карточка стала видимой
  // (решение 2). Нет хука — Noty и console.error, остальное работает.
  function seasonFailed(reason) {
    console.error('kp-reactions-fix: season badge not installed', reason);
    Lampa.Noty.show('Метка сезона на карточках не работает: ' + reason);
  }

  function patchSeasonBadge() {
    var missing = missingFns(['Maker.map']);
    if (missing) return seasonFailed(missing);
    var Card = (Lampa.Maker.map('Card') || {}).Card;
    if (!Card || typeof Card.onVisible !== 'function') return seasonFailed('no Card.onVisible');
    if (Card.__kp_season) return;
    var orgVisible = Card.onVisible;
    Card.onVisible = function () {
      var result = orgVisible.apply(this, arguments);
      seasonVisible(this);
      return result;
    };
    Card.__kp_season = true;
    injectSeasonStyle();
  }

  // lampa_settings.dcma всегда false: ядро пишет список после сетевого ответа, до или после
  // старта плагина, поэтому сеттер, а не разовая запись. Переопределить нельзя — defineProperty
  // бросает TypeError.
  function disableDmca() {
    try {
      if (!window.lampa_settings) throw new Error('no window.lampa_settings');
      Object.defineProperty(window.lampa_settings, 'dcma', {
        get: function () { return false; },
        set: function () {},
        configurable: true,
        enumerable: true,
      });
    } catch (e) {
      var reason = e && e.message ? e.message : String(e);
      console.error('kp-reactions-fix: DMCA block not disabled', reason);
      Lampa.Noty.show('DMCA-блокировка не отключена: ' + reason);
    }
  }

  // Ядро читает флаг один раз, в startApp сразу после записи app_time_launch: при позднем старте
  // плагина список уже загружен.
  function disableKinopoisk() {
    try {
      if (!window.lampa_settings || !window.lampa_settings.disable_features) {
        throw new Error('no window.lampa_settings.disable_features');
      }
      window.lampa_settings.disable_features.kinopoisk = true;
      if (window.app_time_launch) throw new Error('app already started');
    } catch (e) {
      var reason = e && e.message ? e.message : String(e);
      console.error('kp-reactions-fix: Kinopoisk list not disabled', reason);
      Lampa.Noty.show('Кнопка «Смотреть на Кинопоиске» не отключена: ' + reason);
    }
  }

  // Свежесть базы JacRed: на каждое открытие «Торрентов» (activity init, не start — тот приходит
  // и при возврате из плеера).
  function checkJacred() {
    function unknown(reason) {
      console.error('kp-reactions-fix: JacRed freshness unknown', reason);
      Lampa.Noty.show('Свежесть базы торрентов не проверена: ' + reason);
    }

    var request = new Lampa.Reguest();
    request.timeout(JACRED_TIMEOUT_MS);
    request.silent(JACRED_UPDATED, function (answer) {
      var updated = answer && answer.lastupdatedb;
      var m = /^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)$/.exec(updated);
      if (!m) return unknown('bad answer: ' + updated);
      var age = new Date().getTime() - Date.UTC(m[3], m[2] - 1, m[1], m[4], m[5]);
      if (age <= STALE_DAYS * DAY_MS) return;
      var days = Math.floor(age / DAY_MS);
      console.warn('kp-reactions-fix: JacRed DB stale', updated);
      Lampa.Noty.show('База торрентов не обновлялась ' + days + ' дн. (с ' + updated + ' UTC): новых раздач в поиске нет');
    }, function (xhr) {
      unknown(['HTTP ' + xhr.status, xhr.statusText].filter(Boolean).join(' '));
    });
  }

  function startPlugin() {
    disableDmca();
    disableKinopoisk();
    Lampa.Listener.follow('activity', function (e) {
      if (e.type === 'init' && e.component === 'torrents') checkJacred();
    });
    cub = Lampa.Api.sources.cub;
    tmdb = Lampa.Api.sources.tmdb;
    migrateNewsOpened();
    window.localStorage.removeItem(SEASONS_OPENED_KEY);
    Lampa.Listener.follow('full', onFull);
    watchTrailerViews();
    patchSourceCards();
    patchSeasonBadge();
    patchHome();
  }

  if (window.Lampa && window.Lampa.Api) startPlugin();
  else Lampa.Listener.follow('app', function (e) {
    if (e.type == 'ready') startPlugin();
  });
})();
