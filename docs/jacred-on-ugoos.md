# Свой JacRed, сервисы трейлеров и новинок на приставке (Debian chroot)

Lampa ищет торренты через парсер. По умолчанию это чужой публичный `jac.red` —
он работает, пока запросов немного, но отбивает нагрузку: замер на устройстве —
из 48 запросов подряд прошло 18, остальные получили отказ в соединении за ~160 мс
при таймауте 15 с. Поэтому парсер поднят свой, на самой приставке.

Jackett для этой роли не подходит: у него нет своей базы, он опрашивает трекеры
вживую (секунды на запрос), и массовый опрос просто перенёс бы проблему на
трекеры. JacRed держит собственную файловую БД и отвечает локально — это тот же
движок, который стоит за `jac.red`.

## Что развёрнуто

Всё лежит внутри одного каталога `/data/debian` на приставке.

| Что | Где | Версия / детали |
| --- | --- | --- |
| rootfs | `/data/debian` | Debian 13.6 armhf, образ linuxcontainers.org, 389 МБ |
| .NET | `/opt/dotnet` (внутри chroot) | ASP.NET Core Runtime 10.0.11 `linux-arm` |
| JacRed | `/opt/jacred` (внутри chroot) | 3.7.2, ассет `jacred-linux-arm.zip` (self-contained, 104 МБ) |
| База | `/opt/jacred/Data` | 4.8 ГБ, `fdb` из 256 шардов + `masterDb.bz`, ~1.25 млн ключей |
| Конфиг | `/opt/jacred/init.conf` | читается из корня приложения, **не** из `Data/init.conf` |
| HTTP | `http://127.0.0.1:9117` | `listenip: 127.0.0.1`, `opensync: true` |
| Python | `/usr/bin/python3` (внутри chroot) | 3.13 из Debian 13 (`python3`, `python3-venv`, `git`) |
| Сервис трейлеров | `/opt/trailer-search` (внутри chroot) | `trailer_service.py` + venv по [../tools/trailer-search.requirements.txt](../tools/trailer-search.requirements.txt) |
| HTTP трейлеров | `http://127.0.0.1:9118/trailer`, `POST /report` | только loopback; `.env` с токеном GitHub и ключами Langfuse |
| Сервис новинок | `/opt/torrent-news` (внутри chroot) | `torrent_news.py` (только stdlib) + `.env` с ключом TMDB + `state.json` (курсор, записи окна и их карточки TMDB) |
| HTTP новинок | `http://127.0.0.1:9119/news` | только loopback |

Про конфиг стоит запомнить: в дистрибутиве лежит `Data/init.conf`, и выглядит он
как рабочий файл настроек, но приложение его не читает — это шаблон. Без файла в
корне JacRed молча работает на встроенных умолчаниях, а они отличаются от
шаблона (например, `opensync` там `true`). Что реально применилось, видно в
`run.log` первой же строкой после баннера: `config (start) from init.conf
applied` против `config (default) applied`.

Lampa настроена на этот адрес: `jackett_url` = `http://127.0.0.1:9117`
(`Lampa.Storage`, синхронизируется с CUB-аккаунтом — менять только через
приложение или [../tools/README.md](../tools/README.md) `cdp.py`, не правкой файлов).
Смешанного контента нет: страница Lampa открыта по `http://lampa.mx`.

Краулинг трекеров намеренно НЕ включён: cron-задачи из `Data/crontab` не
установлены, приставка сама трекеры не опрашивает. `opensync: true` открывает `/sync/*` —
их читает сервис новинок; `listenip: 127.0.0.1` держит весь JacRed на loopback, из
домашней сети порт 9117 не отвечает. Как база пополняется — раздел «Откуда берутся новые
торренты».

## Сервис трейлеров

Плагин `kp-reactions-fix` ([lampa-config-review.md](lampa-config-review.md)) просит у него
русский трейлер карточки, когда у TMDB нет видео на `ru`, а у сериала с последним вышедшим
сезоном N ≥ 2 — всегда, трейлер сезона N:

```bash
# внутри chroot: в самом Android curl нет
curl 'http://127.0.0.1:9118/trailer?title=Зверь&original_title=The%20Beast&year=2026&series=0'
# {"video_id": "…", "title": "…", "confidence": …, "reason": "…"}; не нашёл — "video_id": null
curl 'http://127.0.0.1:9118/trailer?title=Джентльмены&original_title=The%20Gentlemen&year=2024&season=2&series=1'
# year — год 1-го сезона; ролика 2-го сезона нет — "video_id": null, reason "…; season 2 fallback"
```

Поиск на YouTube делает библиотека `ekolvah/trailer-search` (yt-dlp). `series=1` — ищется трейлер
сериала, `series=0` — фильма (ролики с пометкой сериала отсеиваются), без `series` тип неизвестен;
плагин шлёт тип карточки всегда. С `season` библиотека
при отсутствии ролика сезона берёт ролик другого сезона и пишет об этом в `reason`; сервис такой
ролик не отдаёт (`video_id: null`, WARNING в логе). Ответы, включая
«не нашёл», кэшируются в памяти на 24 ч (ключ — название, год, сезон и тип); ошибка YouTube не
кэшируется — `502` и ERROR в `/opt/trailer-search/run.log`. Без `title`, с нечисловым `year`,
`season` не от 1, `series` не `0`/`1` или с `season` вместе с `series=0` — `400`. Каждый ответ несёт
`Access-Control-Allow-Origin: *`: страница Lampa открыта с origin `http://lampa.mx`, и без
заголовка WebView отдаёт ей статус 0 вместо ответа.

### Жалоба «Неверный трейлер»

Пункт «Неверный трейлер» в меню «…» карточки есть, когда у неё есть хоть один трейлер. Плагин шлёт
`POST /report`: те же поля, что у `/trailer`, и показанный первым ролик (`video_id`, `shown` —
`service`, `tmdb` или `tmdb-season`, `tmdb_videos`, `source`, `id`). Сервис заводит issue в
`ekolvah/trailer-search` с метками `bug` и `wrong-trailer`. В теле issue готовый кейс golden set:
пул кандидатов поиска, `correct: null`. Ответ `201 {"number", "url"}`; повторная жалоба на тот же
запрос — `200` с уже открытым issue. Пул ролика сервиса берётся из кэша: если запись устарела —
`410`, если сервис выбрал уже другой ролик — `409`. На ролик TMDB сервис ищет заново: что выбрал бы
он сам. GitHub не ответил — `502` и ERROR в `run.log`. Метку `wrong-trailer` GitHub отбросил (её нет
в репозитории) — issue заведён, в ответе `labels_dropped` и WARNING. Жалоба снимает отметку
просмотра (`seen`, раздел про датасет) с этого ролика, каким бы ни был её исход; без токена `/report`
отвечает `503` и отметку не трогает.

Токен — `GITHUB_TOKEN=<токен>` в `/opt/trailer-search/.env`. Это fine-grained PAT с правом Issues
(read and write) только на `ekolvah/trailer-search`, создаёт его пользователь. Без токена сервис
стартует, но пишет WARNING, а `/report` отвечает `503`.

В том же `.env` лежат ключи датасета (раздел ниже). Файл в git не попадает, кладётся с компьютера,
затем перезапуск сервиса (раздел «Запуск»). `adb push` заменяет файл целиком, поэтому в нём должны
быть все три переменные — `GITHUB_TOKEN=<токен>`, `LANGFUSE_PUBLIC_KEY=<ключ>` и
`LANGFUSE_SECRET_KEY=<ключ>`:

```bash
adb push .env /data/debian/opt/trailer-search/.env
```

Метку `wrong-trailer` в `ekolvah/trailer-search` создают один раз:
`gh label create wrong-trailer --repo ekolvah/trailer-search`.

### Датасет запросов `lampa-requests`

После удачного поиска, которого не было в кэше, сервис в фоне добавляет запрос (`film`) и весь пул
кандидатов (`candidates`) в датасет Langfuse `lampa-requests`, если такого запроса там ещё нет. Ответ
`/trailer` этого не ждёт. Пустой пул не отправляется. Выбранного ролика в элементе нет. Поиск ради
жалобы на ролик TMDB тоже пополняет датасет.

Существующий элемент меняется только отметкой просмотра. Плагин запустил ролик из «Трейлеры»
карточки во внешнем плеере, страница Lampa ушла в фон не позже 10 с после запуска и вернулась не
раньше чем через 60 с — плагин шлёт `POST /seen` (поля `/trailer` и `video_id`). Сервис отвечает
`202` сразу, а в фоне дописывает ролик в `expectedOutput.seen` элемента этого запроса. Не дописывает,
с INFO `seen not marked, <причина>` в `run.log`: у элемента есть разметка владельца (`owner label`,
поле `correct`), ролика нет в пуле (`not in pool`), в его названии нет кириллицы (`no cyrillic`),
он уже отмечен (`already seen`). Элемента нет — WARNING, Langfuse не ответил — ERROR; отметка не
повторяется. Без ключей Langfuse `/seen` отвечает `503`.

Список запросов датасета сервис читает один раз, при первой отправке после старта, и заново после
ошибки. Langfuse не ответил — ERROR в `run.log`, запрос попадёт в датасет при следующем поиске мимо
кэша. Элемент, отправленный в архив в Langfuse, сервис после перезапуска считает отсутствующим и при
следующем поиске добавит снова.

Ключи Langfuse в `.env` (выше) создаёт пользователь: роль Developer, отдельно от ключей CI. Без них
датасет не пополняется, на старте WARNING, остальное работает.

Время открытия карточки «Зверь» (замер 2026-11-16): промах кэша сервиса — ~2,8 с
(сам поиск ~2–2,5 с, первый после загрузки ~6 с), попадание в кэш — ~0,1 с. Плагин ждёт
сервис не дольше 10 с, библиотека — не дольше 8 с.

Обновить yt-dlp (YouTube регулярно ломает старые версии): поднять пин в
`tools/trailer-search.requirements.txt` через PR, затем на приставке:

```bash
adb push tools/trailer-search.requirements.txt /data/debian/opt/trailer-search/requirements.txt
adb shell '/system/bin/sh /data/local/tmp/chroot-debian.sh -c "TMPDIR=/tmp /opt/trailer-search/venv/bin/pip install -r /opt/trailer-search/requirements.txt"'
```

и перезапустить сервис (раздел «Запуск»).

## Новинки на торрентах

Сервис `tools/torrent_news.py` раз в час читает изменения своей базы JacRed
(`/sync/fdb/torrents`, поэтому `opensync: true`) и отбирает фильмы и сезоны сериалов, у которых
за последние 30 дней появились первые раздачи 1080p и выше, не экранки, на 3+ трекерах. Фильм
сопоставляется с TMDB по названию и году (`search/movie`), сезон — по названию сериала
(`search/tv`) и дате выхода сезона не раньше чем за 365 дней до первой раздачи: у 1-го сезона это
`first_air_date` сериала, у остальных — дата сезона из `tv/{id}`. Сезон, который в `tv/{id}` есть, но
без даты, подходит, если его номер больше номеров всех сезонов с датой. Для найденной карточки
сервис ищет в JacRed все раздачи с этим названием (`/api/v1.0/torrents?search=…&exact=true`, ~5 с):
если такой же фильм или сезон уже раздавался больше 30 дней назад, он не новинка. Раздачи, которые
старше даты выхода в TMDB больше чем на 30 дней, не считаются — это тёзка. Отказ — WARNING
`not listed` в `run.log`, через сутки запись проверяется снова. В `seasons` одна запись на
сериал: `season` — наибольший из его сезонов, прошедших отбор. Оба списка — по убыванию
раздающих:

```bash
# внутри chroot
curl http://127.0.0.1:9119/news
# {"stale": null, "results": [<карточка фильма TMDB>, …],
#  "seasons": [{"season": <номер>, "card": <карточка сериала TMDB>}, …]}
```

Клиент — ряды «Новинки на торрентах» (`results`) и «Новые сезоны на торрентах» (`seasons`)
плагина `kp-reactions-fix` на Главной
([lampa-config-review.md](lampa-config-review.md)). После каждого удачного опроса сервис
атомарно пишет курсор JacRed, отобранные записи окна и найденные для них карточки TMDB в
`/opt/torrent-news/state.json`; размер — в INFO `state saved` в `run.log`. После рестарта он сразу,
без запросов к JacRed и TMDB, отдаёт списки из файла, продолжает с сохранённого курсора (не раньше
«сейчас минус 30 дней») и ищет в TMDB и JacRed только записи без карточки. Рейтинг и постер карточки — на
момент её первого поиска, пока запись в окне. Файл не принимается, и сервис читает все 30 дней (~30 мин), если файла нет
или он записан другой версией скрипта (WARNING; так после каждого деплоя `torrent_news.py`), а
также если он не читается или не того вида (ERROR). Тогда до конца первого опроса `/news`
отдаёт `stale` «first poll not finished» с пустыми списками. У списков из файла `stale` — `null`,
пока первый удачный опрос не закончен, но не дольше 2 ч от старта; потом — причина. После
перезагрузки приставки JacRed поднимается позже сервиса, поэтому до первых собранных опросом
списков повтор идёт через 5, 10, 20, 40, 80, 160 и дальше 300 с, каждый отказ — ERROR в `run.log`.
Ошибка записи `state.json` — неудачный
опрос: ERROR, причина в `stale`, повтор через 5 минут. `stale` не `null` — список устарел или неполон: последний
удачный опрос старше 2 ч, упали опрос, TMDB или поиск в JacRed (записи, для которых он упал, в
список не попадают), в JacRed нет коллекций дольше 48 ч; причины
через `; `, каждая есть и ERROR в `/opt/torrent-news/run.log`. Плагин показывает такие ряды с
« · устарел» в заголовке и `console.warn`; сервис не ответил — рядов нет, `Lampa.Noty`
«Ряды «Новинки на торрентах», «Новые сезоны на торрентах» не построены: …» и `console.error`.

Ключ TMDB — `TMDB_API_KEY=<ключ>` в `/opt/torrent-news/.env`; без него сервис не стартует
(ERROR в `run.log`). Файл в git не попадает, кладётся с компьютера:

```bash
adb push .env /data/debian/opt/torrent-news/.env
```

## Запуск

После загрузки приставки все сервисы поднимаются сами: `/system/su.d/99chroot`
(SuperSU выполняет этот каталог при загрузке) запускает внутри chroot каждый
`/root/start.d/*.sh`. Никаких действий с ноутбука не требуется; новый сервис — новый
файл в `start.d/`, без правки `/system`.

Поднять вручную (например, после ручной остановки):

```bash
adb shell 'su -mm -c "/system/bin/sh /data/local/tmp/chroot-debian.sh /root/start.d/jacred.sh"'
adb shell 'su -mm -c "/system/bin/sh /data/local/tmp/chroot-debian.sh /root/start.d/trailer-search.sh"'
adb shell 'su -mm -c "/system/bin/sh /data/local/tmp/chroot-debian.sh /root/start.d/torrent-news.sh"'
```

Запускать только через `su -mm -c`. Под `adb root` сервис остаётся в группе процессов adbd и молча
умирает при `adb root` и `adb unroot`. Под `su` без `-mm` у команды своё пространство монтирования:
скрипт не узнаёт сервис, поднятый при загрузке, и запускает рядом второй. Запуск идемпотентен
(`start-stop-daemon`, pid-файл `<каталог сервиса>/<имя>.pid`): живой процесс —
`already running pid=…`, код 0; упал на старте — хвост `run.log`, код 1.

Перезапуск сервиса трейлеров (например, после обновления `trailer_service.py`):

```bash
adb shell 'su -mm -c "/system/bin/sh /data/local/tmp/chroot-debian.sh -c \"start-stop-daemon --stop --retry 5 --pidfile /opt/trailer-search/trailer-search.pid --exec /opt/trailer-search/venv/bin/python --remove-pidfile; bash /root/start.d/trailer-search.sh\""'
```

Перезапуск JacRed — с ожиданием конца старого процесса: после `pkill` он от 20 с до 1,5 минуты
дописывает базу.

```bash
adb shell 'su -mm -c "pkill JacRed; while pidof JacRed >/dev/null; do sleep 2; done; /system/bin/sh /data/local/tmp/chroot-debian.sh /root/start.d/jacred.sh"'
```

### Если после перезагрузки поиск не работает

Смотреть сюда, в порядке убывания вероятности:

```bash
adb shell cat /data/local/tmp/chroot-boot.log   # что сделал boot-хук: «<имя> rc=<код>: <вывод>»
adb logcat -d -s su.d chroot-boot               # выполнил ли SuperSU хук вообще
adb shell pidof JacRed                          # жив ли процесс
```

Хук пишет в оба места на каждом шаге и не молчит при отказе: если
`/data/local/tmp/chroot-debian.sh` или `/data/debian/root/start.d` не появились за пять
минут после загрузки, в лог уходит `GIVING UP` с причиной. Сбой одного сервиса не мешает
остальным: у каждого своя строка `rc=`.

## Скрипты

Лежат в [../tools/](../tools/) и раскладываются на устройство так (после `adb root`):

```bash
adb push tools/chroot-debian.sh   /data/local/tmp/chroot-debian.sh
adb push tools/chroot-boot.sh     /data/local/tmp/chroot-boot.sh
adb push tools/chroot-start.sh    /data/debian/root/chroot-start.sh
adb shell mkdir -p /data/debian/root/start.d
adb push tools/start.d/jacred.sh tools/start.d/trailer-search.sh tools/start.d/torrent-news.sh /data/debian/root/start.d/
adb push tools/trailer_service.py /data/debian/opt/trailer-search/trailer_service.py
adb shell mkdir -p /data/debian/opt/torrent-news
adb push tools/torrent_news.py /data/debian/opt/torrent-news/torrent_news.py
adb shell chmod 755 /data/local/tmp/chroot-debian.sh
# автозапуск: единственная запись в /system
adb shell 'mount -o rw,remount / &&
           mkdir -p /system/su.d &&
           cp /data/local/tmp/chroot-boot.sh /system/su.d/99chroot &&
           chmod 0700 /system/su.d /system/su.d/99chroot;
           mount -o ro,remount /'
```

`chroot-start.sh` и `start.d/` лежат внутри chroot (`/data/debian/root/`), потому что
андроидные каталоги в chroot не смонтированы: `/data/local/tmp` изнутри не виден,
и путь скрипта надо давать в системе координат chroot'а (`/root/…`).

venv сервиса трейлеров (один раз; `git` нужен pip для зависимости `git+https`):

```bash
adb shell '/system/bin/sh /data/local/tmp/chroot-debian.sh -c "export TMPDIR=/tmp; apt-get install -y --no-install-recommends python3 python3-venv git ca-certificates && python3 -m venv /opt/trailer-search/venv"'
```

затем `pip install` из раздела «Сервис трейлеров».

`chroot-debian.sh` — универсальный вход в chroot:

```bash
adb shell '/system/bin/sh /data/local/tmp/chroot-debian.sh -c "dotnet --info"'
```

## Откуда берутся новые торренты

JacRed отвечает только из своей базы — в отличие от Jackett он не идёт на трекеры
в момент запроса. Значит база должна пополняться сама, иначе поиск в Lampa
постепенно перестанет находить свежие релизы.

**Штатный механизм — синхронизация с `jac-red.ru`,** раз в два часа:

```json
"syncapi": "https://jac-red.ru",
"timeSync": 120,
```

Новые `syncapi` и `timeSync` применяются только после перезапуска JacRed.

Шаблонный `sync.jacred.stream` отсюда не работает: его Cloudflare отвечает нашему
IP страницей «Sorry, you have been blocked». Это гео-правило WAF, а не реакция на
наш трафик (jacred-fdb/jacred#197). Сам JacRed такой блок не показывает: в
`run.log` на каждом цикле видно только `missing fbd — upgrade syncapi host` и
`added 0` (то же — при отсутствии сети), поиск продолжает отвечать из старой базы. Годится только экземпляр, у которого
`GET <syncapi>/sync/conf` отдаёт JSON с `"fbd":true`:

```bash
curl -s https://jac-red.ru/sync/conf     # {"fbd":true,...}
```

`timeSync` — минуты. Проход начинается сразу при старте, а не по истечении
интервала, и идёт пачками примерно по 2000 раздач, пока в ответе `nextread=True`;
курсор сохраняется в `lastsync.txt`, поэтому перезапуск продолжает с того же
места, а не с начала. Кредов трекеров и FlareSolverr для этого не нужно.

Почему 120: пауза после прохода одна и та же, удался он или нет (`timeSync` плюс 1–5 минут), а первый
проход при загрузке может опередить Wi‑Fi и сорваться. Реже — дольше ждать повтора; чаще — больше
записи на eMMC: каждый проход, даже пустой, целиком переписывает `Data/masterDb.bz` (66 МБ, 24–39 с).

Скорость — пачка ~2000 раздач за 13–18 с. Источник может отметить одним временем десятки тысяч раздач:
тогда дата в логе стоит на месте, пачки идут одна за другой, и проход за сутки занимает около 17 минут
(~50 пачек). Первый догон после переливки дампа, где отставание измеряется неделями, ещё дольше.

Не путать с `opensync` — это про обратное направление: отдавать наши
`/sync/torrents`, `/sync/fdb`, `/sync/conf`. У нас `true`, но только на loopback
(`listenip: 127.0.0.1`): их читает сервис новинок.

Курсор — `Data/temp/lastsync.txt`, одно число: 100-наносекундные интервалы от
1601-01-01 (`DateTime.ToFileTimeUtc`, а не тики .NET от года 1). Пересчёт:

```python
from datetime import datetime, timezone
ticks = int((datetime(2026, 8, 1, tzinfo=timezone.utc).timestamp() + 11644473600) * 10**7)
```

Это может понадобиться после переливки дампа: в дампе курсор приезжает свой, и
он может оказаться сильно старее самих данных — тогда первый проход часами
перезаписывает то, что и так есть. Лечится остановкой JacRed, записью в
`lastsync.txt` даты чуть раньше сборки дампа и запуском. Проверять обязательно:
если ошибиться с эпохой, курсор уедет в будущее и синхронизация замолчит
навсегда — в `run.log` не будет строк `sync: [N]`.

**Свой краулинг трекеров не включён и на этой приставке невозможен.** Готовые
задания в `Data/crontab` (`/cron/rutracker/parse` и прочие) требуют FlareSolverr
на `127.0.0.1:8191` для трекеров за Cloudflare — это headless Chrome, для armv7
с 2 ГБ ОЗУ его нет. Плюс логины к трекерам и постоянная нагрузка на них.

**Полная переливка дампа** — редкая ручная операция, если база разъехалась или
нужно начать с нуля:

```bash
# внутри chroot, /opt/jacred
curl -A "Mozilla/5.0" -o db.archive https://sync.jacred.stream/latest.tar.zst.zip
zstd -d db.archive -c | tar -xf - -C Data
rm db.archive        # 1.3 ГБ, на приставке места немного
```

Дамп есть только на `sync.jacred.stream`, который нас блокирует (см. выше), а
`jac-red.ru/latest.tar.zst.zip` отвечает `404`. Поэтому переливка сейчас возможна
только с другого IP. Два подвоха, оба стоили времени: Cloudflare отдаёт файл только с браузерным
User-Agent (на дефолтный UA `curl` — `403`), и под расширением `.zip` лежит сырой
`.tar.zst`, поэтому распаковка через `zstd`, а не `unzip`. Архив — 1.3 ГБ,
на диске разворачивается в 4.8 ГБ; после старта индекс перестраивается за ~4 с.

Проверить, что синхронизация идёт:

```bash
adb shell su -c 'grep -c "^sync:" /data/debian/opt/jacred/run.log'
adb shell su -c 'grep "^sync:" /data/debian/opt/jacred/run.log | tail -5'
```

В строках вида `sync: [12] time=… (2026-02-04 12:03:28) | 1995 torrents,
nextread=True` дата — это докуда база догналась.
Если в хвосте лога вместо таких строк `missing fbd` и `added 0`, то либо `syncapi` отдаёт не данные,
либо в момент прохода не было сети. Если `<syncapi>/sync/conf` изнутри chroot отвечает `"fbd":true`,
сервер исправен, и JacRed сам повторит проход через `timeSync`.

Застрявшую синхронизацию видно и без лога: плагин `kp-reactions-fix.js` при
каждом открытии «Торрентов» спрашивает `GET /lastupdatedb` и показывает в Lampa
одно из двух уведомлений:

- «База торрентов не обновлялась N дн. (с … UTC)» — последнее пополнение базы
  старше двух суток. Начинать с `grep "^sync:" run.log` (команды выше): нет
  свежих строк или в них `added 0` — синхронизация не доходит до сервера; там же, как отличить
  неисправный сервер от отсутствия сети.
- «Свежесть базы торрентов не проверена: …» — JacRed не ответил или ответил не
  датой; причина в тексте и в консоли WebView. Обычно это значит, что JacRed не
  запущен (раздел «Запуск»).

Синхронизация пишет в лог файловой БД примерно 33 МБ в минуту, поэтому в конфиге
он ограничен: `logFdbMaxSizeMb: 32`, `logFdbMaxFiles: 2`. Без ограничения
(`0` — так в шаблоне) первый же долгий проход съедает гигабайты на eMMC.

## Откат

Только сервис трейлеров: остановить его (команда `--stop` из «Запуск»), удалить
`/data/debian/root/start.d/trailer-search.sh` и `/data/debian/opt/trailer-search`. Плагин
без сервиса работает как раньше: TMDB-видео и `console.warn`, что русского трейлера нет.

Только сервис новинок: остановить его
(`start-stop-daemon --stop --retry 5 --pidfile /opt/torrent-news/torrent-news.pid --remove-pidfile`
внутри chroot), удалить `/data/debian/root/start.d/torrent-news.sh` и `/data/debian/opt/torrent-news`.
Плагин без сервиса строит Главную без ряда, с `Lampa.Noty` и `console.error`; `opensync`
в `init.conf` можно вернуть в `false`.

Всю установку:

```bash
adb shell 'rm -rf /data/debian'
adb shell 'mount -o rw,remount / && rm -rf /system/su.d && mount -o ro,remount /'
```

Первая команда убирает саму установку, вторая — автозапуск. Отдельно вернуть в
Lampa прежний адрес парсера (`jackett_url` → `Jac.red`) — через приложение или
`cdp.py`.

Про `/system`: это единственное, что установка пишет за пределами
`/data/debian`, — один каталог с одним скриптом внутри, ничего существующего не
изменяется. Сделано осознанно, ради автозапуска: без него после каждой
перезагрузки поиск торрентов молча переставал работать. Точка входа выбрана не
наугад — `strings /system/xbin/su` на устройстве содержит
`for i in $(ls /system/su.d/); do log -p i -t su.d Running /system/su.d/$i; ...`,
то есть SuperSU 2.82 выполняет этот каталог сам. `init.d` на прошивке нет,
systemless-режима SuperSU (`/su`) — тоже.

## Ограничения платформы

Ядро приставки — `4.9.113 armv7l`, `zygote32`, `/system/lib64` отсутствует:
только 32-битные armhf-сборки. .NET 10 на arm32 поддерживается, но лишь на
Y2038-совместимом glibc — отсюда именно Debian 13, а не более старый.
Официальный установщик JacRed (`jacred.sh`) эту архитектуру не ставит, его
`detect_arch` знает только amd64 и arm64, поэтому ассет разворачивался вручную.

В chroot протекает андроидный `TMPDIR=/data/local/tmp`, которого там нет (на нём падает
postinst `ca-certificates`), поэтому `start.d/*.sh` и команды выше задают `TMPDIR=/tmp`.

Внутри chroot понадобился `/etc/apt/apt.conf.d/99android` с
`APT::Sandbox::User "root";`: apt сбрасывает привилегии на пользователя `_apt`, а
Android не даёт сокет процессам без группы `inet` (3003) — без этого apt падает
с «Could not resolve».

Chroot выбран вместо proot/Termux потому, что на приставке есть root, `/data`
смонтирован без `noexec`, а `busybox`, `tar` и `chroot` есть в самой системе —
прослойка не нужна.
