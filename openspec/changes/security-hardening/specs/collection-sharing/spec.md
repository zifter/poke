## ADDED Requirements

### Requirement: Общая ссылка Apps Script только на свой бэкенд

Страница общей коллекции SHALL запрашивать по ссылке вида `#s/<deployment>/<id>` только бэкенд приложения
(`DEFAULT_SYNC_URL`). Для другого deployment страница SHALL NOT обращаться к нему и SHALL показывать «ссылка не найдена».

#### Scenario: Ссылка на чужой Apps Script

- **WHEN** открыта `https://cards.zifter.dev/shared#s/<чужой deployment>/<id>`
- **THEN** запроса к `script.google.com` нет, показано «ссылка не найдена» и приглашение

#### Scenario: Прежние ссылки

- **WHEN** открыта короткая ссылка `#s.<код>`, ссылка Drive `#d/…` или короткая ссылка Drive
- **THEN** коллекция показывается, как раньше
