## Why

Сервис трейлеров (`tools/trailer_service.py`, библиотека `ekolvah/trailer-search`) иногда ставит первым
в «Трейлеры» чужой ролик. Сейчас чтобы это починить, пользователь вручную заводит issue в
`ekolvah/trailer-search` и пересказывает запрос по памяти. Важнее другое: кандидатов, из которых
выбирала библиотека, к этому моменту уже нет. Выдача YouTube меняется, и через несколько дней ошибка
может не повториться. Тогда кейс golden set (`tests/fixtures/trailer_golden.json`) собирать не из чего.

Нужна жалоба с пульта: один пункт меню карточки сам заводит issue со всем, что нужно для RED-теста в
библиотеке. Жаловаться нужно и на ролик TMDB: плагин берёт его вместо сервиса, если у фильма в TMDB
есть русский трейлер. Неверный ролик TMDB — довод пересмотреть, стоит ли на него полагаться, и для
этого нужны те же данные.

**Наблюдения, на которых стоит дизайн:**
- Меню «…» карточки. `app.min.js` с `http://lampa.mx` (скачан 2026-12-12), строка 48147:
  `Lampa.Listener.send('full', { link: _this, type: 'options', props: _this.props, options: options })`.
  Здесь же `ServiceKinopoisk.find(_this.card)`, то есть карточка доступна как `e.link.card`. Событие не
  шлётся для карточек из списка «Смотреть на Кинопоиске». Этот список плагин уже отключает (spec
  `tmdb-access`).
- Библиотека `trailer-search` v0.3.1 (`src/trailer_search/__init__.py`): `find_trailer(profile,
  retriever)` = `HeuristicStrategy().pick(profile, retriever.search_candidates(profile))`.
  `TrailerRetriever` — публичный `Protocol` с одним методом `search_candidates(profile) ->
  list[Candidate]`. У `Candidate` есть поля `video_id`, `title`, `channel`, `description`, `published_at`.
  Значит, пул можно записать обёрткой над ретривером, без внутренностей библиотеки.
- Формат кейса golden set (`tests/fixtures/trailer_golden.json` в `main`, прочитан через `gh api`
  2026-12-12): `{"film": {"ru_title", "original_title", "year", "cast"?}, "correct" (id или список),
  "candidates": [{"video_id", "title", "channel", "description", "published_at"}], "note",
  "tmdb_videos": [{"key", "iso_639_1", "type", "official", "site", "name"}]}`. Из 33 кейсов в 12
  `tmdb_videos` не пуст, `description` есть у 130 из 158 кандидатов. Значит, фикстура уже описывает
  выбор между пулом YouTube и видео TMDB.
- Когда плагин спрашивает сервис (`trailers()`, `plugins/kp-reactions-fix.js:531`): у фильма с русским
  видео TMDB — не спрашивает, первым идёт ролик TMDB; у сериала — спрашивает всегда; при отказе
  сервиса у сериала первым идёт ролик сезона из TMDB.
- Права GitHub. Страница «Permissions required for fine-grained personal access tokens»
  (https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens),
  раздел «Repository permissions for "Issues"»: `POST /repos/{owner}/{repo}/issues` — write,
  `GET /repos/{owner}/{repo}/issues` — read. Страница «Create an issue»
  (https://docs.github.com/en/rest/issues/issues#create-an-issue), про `labels`: «Only users with push
  access can set labels for new issues. Labels are silently dropped otherwise.» Там же: эндпоинты
  issues «may return both issues and pull requests». Создаёт ли `POST …/issues` несуществующую метку,
  документация не говорит. Поэтому метку `wrong-trailer` заводят заранее (design.md, решение 5).

## What Changes

- Плагин `kp-reactions-fix.js`: пункт «Неверный трейлер» в меню «…» любой карточки с трейлерами, и
  для ролика сервиса, и для ролика TMDB (spec `kp-card-trailers`).
- Сервис трейлеров: кэш хранит пул кандидатов рядом с ответом; `POST /report` заводит issue в
  `ekolvah/trailer-search`; на ролик TMDB — с поиском сервиса в момент жалобы (spec
  `trailer-search-service`; design.md, решения 1a и 6).
- Токен GitHub — fine-grained PAT в `.env` на приставке (design.md, решение 5).

## Capabilities

### New Capabilities

Нет.

### Modified Capabilities

- `trailer-search-service`: новое требование «Жалоба на трейлер»; кэш хранит пул кандидатов.
- `kp-card-trailers`: новое требование «Пункт «Неверный трейлер»».

## Impact

- `tools/trailer_service.py`: `RecordingRetriever`, `Found` в кэше, `IssueTracker` (Protocol) и
  `GithubIssues`, `issue_body`, `do_POST /report` (тело — `parse_query`), `read_token`.
- `tests/test_trailer_service.py`: двойник трекера в памяти, `post()` рядом с `get()`, тесты `/report`.
- `plugins/kp-reactions-fix.js`: `lastReport` в `trailers()`, пункт в `onFull` (`options`),
  `reportTrailer()`, `xhrReason()`, `serviceParams()`, параметры `/trailer` через `$.param`.
- `tests/js/kp-reactions-fix.test.js`: тесты пункта и запроса.
- `tests/live/kp-trailers/report-menu.js` (новый), `tests/live/kp-trailers.sh`: живой шаг — пункт в меню.
- `docs/jacred-on-ugoos.md`, раздел «Сервис трейлеров»: `/report`, токен в `.env`, метка.
- `docs/external-quotas.md`: GitHub REST — 2 запроса на жалобу.
- Вне репозитория (с разрешения пользователя): метка `wrong-trailer` в `ekolvah/trailer-search`;
  PAT создаёт пользователь; `.env` и новый `trailer_service.py` на приставке.
