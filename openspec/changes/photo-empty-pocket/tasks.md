## 1. Пустой карман

- [x] 1.1 `texture` и `dropEmptyPockets` в `web/detect.js`, подключение в `detectCards`, опция `pockets: false`
- [x] 1.2 Подбор порогов на валидации (`--part val --types binder`)
- [x] 1.3 Тест `tools/test_detect.py`: пустая ячейка убирается, карта в достроенной ячейке остаётся
- [x] 1.4 Итоговый замер на тесте (`pocket-v1.json`)
- [x] 1.5 Service worker `v76`

## 2. Проверка

- [x] 2.1 `make test`
- [ ] 2.2 Реальные фото страниц биндера с пустыми карманами (`binder-real`, владелец пришлёт)
- [ ] 2.3 Android
