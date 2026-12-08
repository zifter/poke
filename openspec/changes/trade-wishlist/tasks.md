## 1. Бэкенд

- [x] 1.1 Apps Script: `submitTrade` без токена, сверка с подборкой, лист `TradeRequests`, операции `trades`/`tradeStatus`/`tradeDelete`.
- [x] 1.2 Worker и Durable Object Drive: `/api/shared/<account>/<id>/trade`, `/api/shared/resolve/trade`, таблица `trades`, те же операции.

## 2. Интерфейс

- [x] 2.1 Страница просмотра: режим выбора, черновик, проверка списка, имя/контакт/комментарий, отправка и ошибки.
- [x] 2.2 Окно «Поделиться»: раздел «Запросы на обмен», значок новых на кнопке.

## 3. Проверка

- [x] 3.1 `tools/test_trade_requests.py` (Apps Script в Node, оба экрана в Chrome), `tools/test_drive_oauth.py` (Durable Object).
- [ ] 3.2 После деплоя: отправка с телефона по реальной ссылке владельца и появление запроса в таблице.
