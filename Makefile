CLASP := npx -y @google/clasp@3.4.1

.PHONY: help login create push deploy open dex

help:  ## список целей
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-8s %s\n", $$1, $$2}'

login:  ## авторизация clasp в Google (один раз, откроет браузер)
	$(CLASP) login

create:  ## создать Google-таблицу со скриптом (один раз; пишет .clasp.json)
	$(CLASP) create-script --type sheets --title "Pokémon collection" --rootDir src

push:  ## залить код в Apps Script
	$(CLASP) push --force

deploy: push  ## обновить веб-приложение (ссылка не меняется)
	python3 -I tools/deploy.py

open:  ## открыть редактор скрипта
	$(CLASP) open-script

dex:  ## перегенерировать список видов из PokeAPI
	SSL_CERT_FILE=/etc/ssl/cert.pem python3 -I tools/build_dex.py
