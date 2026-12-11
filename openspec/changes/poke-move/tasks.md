## 1. Код

- [x] 1.1 Имя «Poke»: словари, `index.html`, `shared.html`, `privacy.html`, манифест, лендинги, Open Graph, README
- [x] 1.2 `web/move.js` / `move-receive.js` / `move/`: проверка данных, перенос через iframe, подтверждение, отметка `movedTo`
- [x] 1.3 Worker `legacyRedirect` и `assets.run_worker_first`; CSP `frame-src`/`frame-ancestors`; SW v95
- [x] 1.4 `tools/test_move.py` (Node и Chrome с двумя адресами одного сайта)

## 2. Выкладка

- [ ] 2.1 `make pwa`; проверка на проде: имя «Poke», 301 с путём и параметрами, перенос гостевой коллекции, `/api/health`
- [ ] 2.2 Владелец: Search Console — `poke.zifter.dev` подтвердить и отправить `sitemap.xml`; для `cards.zifter.dev` —
      «Изменение адреса» (Change of Address) на `poke.zifter.dev`
