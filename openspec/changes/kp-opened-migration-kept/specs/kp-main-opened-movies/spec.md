## MODIFIED Requirements

### Requirement: Перенос памяти новинок
При запуске, если в `Lampa.Storage` есть ключ `kp_torrent_news_opened`, плагин SHALL добавить в
начало памяти открытых фильмов его числовые id, которых там ещё нет, и удалить ключ
`kp_torrent_news_opened`. Если память открытых не записалась, плагин SHALL оставить ключ
`kp_torrent_news_opened` до следующего запуска и писать `console.warn` с префиксом плагина и именами
обоих ключей. Если ключ не массив, плагин SHALL писать `console.warn` с префиксом плагина и именем
ключа и удалить его без переноса.

#### Scenario: Ключ перенесён
- **WHEN** при запуске в `kp_torrent_news_opened` `[2, 4]`, а в `kp_opened_movies` `[4, 'tt1']`
- **THEN** в `kp_opened_movies` `[2, 4, 'tt1']`, ключа `kp_torrent_news_opened` нет

#### Scenario: Испорченный старый ключ
- **WHEN** при запуске в `kp_torrent_news_opened` `{}`
- **THEN** ключа `kp_torrent_news_opened` нет, память открытых не изменилась, в консоли предупреждение с префиксом плагина и `kp_torrent_news_opened`

#### Scenario: Перенос не записан
- **WHEN** при запуске в `kp_torrent_news_opened` `[2, 4]`, а запись `kp_opened_movies` отклонена хранилищем
- **THEN** в `kp_torrent_news_opened` по-прежнему `[2, 4]`, в консоли предупреждение с префиксом плагина, `kp_opened_movies` и `kp_torrent_news_opened`
