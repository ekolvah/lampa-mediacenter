## 0. Delivery start

- [x] 0.1 `agent-process start_change kp-opened-cross-source --planner Claude --implementer Claude`
  (tracking issue 187), дальше работа в `.claude/worktrees/kp-opened-cross-source`.

## 1. RED

- [x] 1.1 `tests/js/kp-reactions-fix.test.js`: двойник источника `KP` получает `discovery().search(params,
  oncomplite)` — ответ из опции `kpsearch` через `answer()`/`reply()` (по умолчанию `[]`, `'never'` —
  ответа нет), вызовы в `calls.kpsearch`; без источника `KP` — `drop: ['Api.sources.KP']`. Тесты по
  таблице «Scenario → test map»: новые и переписанные «opened tmdb film remembered», «kp card without
  imdb stays», «opened tmdb series remembered, no extra request», «opened memory capped at 600».
- [x] 1.2 `agent-process check_red tests/test_plugin_js.py::test_plugin_js`, коммит RED.

## 2. Кавычки и поиск KP id

- [x] 2.1 `cleanTitle()`: серия символов, кроме букв, цифр и `-`, — один пробел (`/[^\p{L}\p{N}\-]+/gu`),
  комментарий об отличии от копии `kp_source.js` (design.md, решение 3). Проверка: `node --test
  tests/js/kp-reactions-fix.test.js`, тесты «title match ignores quotes», «opened tmdb series with
  quotes gets kp id».
- [x] 2.2 `pickMatch(results, want, year, tv)` из `searchByTitle()`; `resolveKpId(movie, tv, cb)` на нём
  (источник `KP` в момент вызова, группа типа карточки, не найден или нет `KP` —
  `console.warn('kp-reactions-fix: no KP match', …)` и `cb(null)`; срок `KP_SEARCH_TIMEOUT_MS` = 45 000); `rememberSeries` сливает все записи с общим id (design.md, решение 1);
  вызов из `ready()` обёртки `full`
  после записи `[title.id, imdb_id]`, по ответу `rememberOpened([kpId])` или `rememberSeries([title.id,
  kpId], number)`, `oncomplite` поиска не ждёт (design.md, решения 1–2). Проверка: тесты группы
  `kp-card-trailers` «title search …», новые «opened tmdb film: kp id by year», «… kp series not
  taken», «… not in kp: warn», «… without KP source: warn», «opened in tmdb hides kp card without
  imdb», «opened tmdb series not in kp: warn», «opened tmdb film: kp search timeout warns», «opened tmdb
  series folds two records», «… without season», переписанные из 1.1; коммит группы.

## 3. Доки

- [x] 3.1 `docs/external-quotas.md`: «карточка tmdb 1» в таблице и в «Запас», вечер с учётом 20
  открытий `tmdb`. `docs/lampa-config-review.md`, описание плагина: кавычки не важны при сравнении
  названий; фраза «KP-карточка без `imdb_id` с TMDB-тайтлом не сопоставляется» заменяется поиском
  KP id при открытии карточки `tmdb`/`cub`. Проверка: `python scripts/ci_check.py --only links`;
  коммит.

## 4. Verify

- [ ] 4.1 `/simplify`, коммит его правок.
- [ ] 4.2 `openspec validate --strict --all` и
  `pre-commit run --hook-stage manual --all-files --show-diff-on-failure`.

## 5. Deliver

- [ ] 5.1 `agent-process archive_change kp-opened-cross-source`, `gh pr create --draft --title
  "fix: kp-opened-cross-source" --body-file <report>` (живая проверка в теле — ожидает разрешения
  пользователя), `agent-process wait_for_pr <PR>`.
- [ ] 5.2 После архива, без отметки в репозитории. Только после разрешения пользователя и когда на
  приставке ничего не смотрят: снапшот `<дата>_kp-reactions-fix-<sha>`, подключение плагина на sha
  ветки, перезапуск Lampa, `bash tests/live/opened-movies.sh`, `bash tests/live/opened-series.sh`;
  открыть карточку `tmdb` новинки без `imdb_id` в Кинопоиске и проверить `KP_<n>` в памяти через
  `tools/cdp.py`; по CLAUDE.md — рестарт процесса и `screencap` Главной. Вывод — комментарием в PR.
  Только если всё зелёное: `gh pr ready <PR>`, затем `gh pr merge <PR> --auto --squash`.

## Scenario → test map

Тесты JS — `tests/js/kp-reactions-fix.test.js`. Живые — ждут задачи 5.2.

| Capability | Scenario | Test |
| --- | --- | --- |
| kp-card-trailers | Совпадение не первым результатом | «title match skips first result with other title» |
| kp-card-trailers | Совпадение по оригинальному названию | «original title matches when russian differs» |
| kp-card-trailers | Сравнение без регистра, ё и пунктуации | «title match ignores case, yo and punctuation» |
| kp-card-trailers | Кавычки не важны | «title match ignores quotes» (новый) |
| kp-card-trailers | Сериал ищется среди сериалов | «tv card searches tv by first air date year» |
| kp-card-trailers | Сериал без type | «kp card badge via resolveTitle» |
| kp-card-trailers | Нет года, совпадение одно | «no year single match searches without year» |
| kp-card-trailers | Нет года, совпадений несколько | «no year ambiguous title warns, no videos» |
| kp-card-trailers | Нет совпадения названия | «no title match warns with title and year» |
| kp-card-trailers | Поиск не удался | «search error warns with title and year, card opens» |
| kp-card-trailers | Год Кинопоиска на год раньше | «title search retries without year within one» |
| kp-card-trailers | Год дальше чем на 1 | «title search retry rejects year off by two» |
| kp-card-trailers | Результат без даты | «title search retry rejects undated result» |
| kp-main-opened-movies | Открыт фильм из Кинопоиска | «opened kp film remembered» |
| kp-main-opened-movies | Открыт фильм tmdb | «opened tmdb film remembered» (переписан: `KP_1`, один поиск) |
| kp-main-opened-movies | Фильм Кинопоиска выбран по году | «opened tmdb film: kp id by year» (новый) |
| kp-main-opened-movies | Сериал Кинопоиска не берётся для фильма | «opened tmdb film: kp series not taken» (новый) |
| kp-main-opened-movies | Фильма нет в Кинопоиске | «opened tmdb film not in kp: warn» (новый) |
| kp-main-opened-movies | Поиск не ответил | «opened tmdb film: kp search timeout warns» (новый, `kpsearch: 'never'`, `fire()` таймера) |
| kp-main-opened-movies | Источника KP нет | «opened cub film without KP source: warn» (новый) |
| kp-main-opened-movies | Повторное открытие не пишет | «opened same film again: no write» (с `KP_1` в памяти) |
| kp-main-opened-movies | Фильм без imdb и без тайтла | «opened kp film without imdb and title» |
| kp-main-opened-movies | Сериал не запоминается | «opened tv not remembered» |
| kp-main-opened-movies | Ошибка карточки не запоминается | «opened full error not remembered» |
| kp-main-opened-movies | Не больше 600 | «opened memory capped at 600» (переписан: три новых id) |
| kp-main-opened-movies | Испорченная память | «opened memory corrupt: warn» |
| kp-main-opened-movies | Память не записана | «opened memory not saved warns» |
| kp-main-opened-movies | Открыт в tmdb — скрыт в KP | «opened in tmdb hides kp card» |
| kp-main-opened-movies | Открыт в KP — скрыт в tmdb | «opened in kp hides tmdb card» |
| kp-main-opened-movies | Просмотрен — скрыт | «history hides kp card by imdb» |
| kp-main-opened-movies | Открыт в tmdb — скрыт в KP без imdb | «opened in tmdb hides kp card without imdb» (новый) |
| kp-main-opened-movies | Без imdb не сопоставить | «kp card without imdb stays» (переписан: поиск KP не нашёл) |
| kp-main-opened-movies | Сериал не скрывается | «opened tv card not hidden» |
| kp-main-opened-series | Открыт сериал из Кинопоиска | «opened kp series remembered» |
| kp-main-opened-series | Открыт сериал tmdb | «opened tmdb series remembered, no extra request» (переписан: `KP_7`, один поиск KP) |
| kp-main-opened-series | Название с кавычками | «opened tmdb series with quotes gets kp id» (новый) |
| kp-main-opened-series | Сериала нет в Кинопоиске | «opened tmdb series not in kp: warn» (новый) |
| kp-main-opened-series | Первый сезон | «opened series season 1 remembered» |
| kp-main-opened-series | Сезон не получен | «opened series without season: null» |
| kp-main-opened-series | Повторное открытие | «opened series again resets s, moves last» |
| kp-main-opened-series | Повторное открытие без сезона | «opened series again without season: s from n» |
| kp-main-opened-series | Один сериал — одна запись | «opened series merged by imdb» |
| kp-main-opened-series | Две записи одного сериала сливаются | «opened tmdb series folds two records» (новый) |
| kp-main-opened-series | Две записи сливаются без сезона | «opened tmdb series folds two records without season» (новый) |
| kp-main-opened-series | Фильм не запоминается | «opened film not in series memory» |
| kp-main-opened-series | Ошибка карточки не запоминается | «opened series full error not remembered» |
| kp-main-opened-series | Не больше 300 | «series memory capped at 300» |
| kp-main-opened-series | Испорченная память | «series memory corrupt: warn» |
| kp-main-opened-series | Память не записана | «series memory not saved warns» |
| kp-main-opened-series | Старый ключ удалён | «seasons opened key removed at start» |
