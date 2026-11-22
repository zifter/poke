CLASP := npx -y @google/clasp@3.4.1

.PHONY: help login create push deploy open dex

help:  ## список целей
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-8s %s\n", $$1, $$2}'

login:  ## авторизация clasp в Google (один раз, откроет браузер)
	$(CLASP) login

create:  ## привязать скрипт к таблице: make create SHEET=<id из URL таблицы> (один раз; пишет .clasp.json)
	@test -n "$(SHEET)" || (echo "Нужно: make create SHEET=<id таблицы>"; exit 1)
	$(CLASP) create-script --title "Pokémon collection" --parentId $(SHEET) --rootDir src
	git checkout src/appsscript.json  # clasp при клонировании затирает манифест дефолтным

push:  ## залить код в Apps Script
	$(CLASP) push --force

deploy: push  ## обновить веб-приложение (ссылка не меняется)
	python3 -I tools/deploy.py

open:  ## открыть редактор скрипта
	$(CLASP) open-script

dex:  ## перегенерировать список видов из PokeAPI
	SSL_CERT_FILE=/etc/ssl/cert.pem python3 -I tools/build_dex.py
