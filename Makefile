CLASP := npx -y @google/clasp@3.4.1
# Wrangler at an exact version (like clasp): a deploy does not depend on what npm publishes today.
WRANGLER_VERSION := 4.173.1
WRANGLER := npx -y wrangler@$(WRANGLER_VERSION)

.PHONY: help setup hooks lint login create clasp-config push deploy open dex dev pwa pwa-login pwa-serve landing icons boosters bench browser-bench

help:  ## список целей
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-8s %s\n", $$1, $$2}'

PRE_COMMIT_VERSION := 4.7.0

setup: hooks  ## подготовка рабочей копии разработчика (сейчас — git-хуки)

hooks:  ## поставить pre-commit и git-хуки (обязательно для всех, включая агентов)
	@command -v pre-commit >/dev/null 2>&1 || { \
	  if command -v uv >/dev/null 2>&1; then uv tool install pre-commit==$(PRE_COMMIT_VERSION); \
	  elif command -v pipx >/dev/null 2>&1; then pipx install pre-commit==$(PRE_COMMIT_VERSION); \
	  else python3 -m pip install --user pre-commit==$(PRE_COMMIT_VERSION); fi; }
	pre-commit install --install-hooks

lint:  ## все проверки pre-commit по всему репозиторию (как в CI)
	pre-commit run --all-files

login:  ## авторизация clasp в Google (один раз, откроет браузер)
	$(CLASP) login

create:  ## привязать скрипт к таблице: make create SHEET=<id из URL таблицы> (один раз; пишет .clasp.json)
	@test -n "$(SHEET)" || (echo "Нужно: make create SHEET=<id таблицы>"; exit 1)
	$(CLASP) create-script --title "Pokémon collection" --parentId $(SHEET) --rootDir src
	git checkout src/appsscript.json  # clasp при клонировании затирает манифест дефолтным

# .clasp.json is not kept in the repository (.gitignore). A checkout that had it tracked loses it on update; then it is
# restored from git history (the last version before removal); otherwise use .clasp.json.example or make create.
clasp-config:
	@test -f .clasp.json || { \
	  rev=$$(git rev-list -1 HEAD -- .clasp.json 2>/dev/null); \
	  if [ -n "$$rev" ] && { git show "$$rev:.clasp.json" || git show "$$rev^:.clasp.json"; } > .clasp.json 2>/dev/null; then echo ".clasp.json restored from git history ($$rev)"; \
	  else rm -f .clasp.json; echo "No .clasp.json: make create SHEET=<sheet id> or cp .clasp.json.example .clasp.json"; exit 1; fi; }

push: clasp-config  ## push the code to Apps Script
	$(CLASP) push --force

deploy: push  ## обновить веб-приложение (ссылка не меняется)
	python3 -I tools/deploy.py

open:  ## открыть редактор скрипта
	$(CLASP) open-script

dex:  ## перегенерировать список видов из PokeAPI
	SSL_CERT_FILE=/etc/ssl/cert.pem python3 -I tools/build_dex.py

pwa-login:  ## авторизация wrangler в Cloudflare (один раз, откроет браузер)
	$(WRANGLER) login

pwa:  ## опубликовать PWA (web/) на Cloudflare Workers
	$(WRANGLER) deploy

dev:  ## Worker + static files locally on http://localhost:8787 (secrets in .dev.vars)
	$(WRANGLER) dev

pwa-serve:  ## PWA локально на http://localhost:8765
	python3 -m http.server 8765 -d web

landing:  ## лендинги /<код>/, about.html, sitemap.xml и картинки Open Graph из словарей (после правки about.* или языков)
	python3 -I tools/build_landing.py
	tools/.venv/bin/python tools/make_og.py

icons:  ## перерисовать иконки PWA
	python3 -I tools/make_icons.py

boosters:  ## перестроить индекс паков и цены паков (web/booster-index.json)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_booster_index.py

images:  ## залить недостающие картинки карт в зеркало R2 (pokedex-images)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/mirror_images.py

phash:  ## индексы для распознавания фото: phash.json, embed.json (прежняя проекция), strip.json (полоса номера)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_phash.py
	tools/.venv/bin/python tools/train_embed.py --reuse web/embed.json
	tools/.venv/bin/python tools/build_strip.py

bench:  ## бенчмарк распознавания фото (tools/recog_bench.py): метрики и сравнение с базовой линией
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/recog_bench.py --compare pocket-v1

browser-bench:  ## тот же путь распознавания в headless Chrome: время на фото и страницу, замедление CPU (THROTTLE=1,4,6)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/browser_bench.py --throttle $(or $(THROTTLE),1)

load:  ## нагрузочная проверка прода в пределах Free (SHARE=<код короткой ссылки>, ~2 тыс. вызовов Worker)
	SSL_CERT_FILE=/etc/ssl/cert.pem python3 tools/load_check.py $(if $(SHARE),--share $(SHARE))

test:  ## все проверки tools/test_*.py (нужны Node.js и Chrome); перед каждым релизом
	@set -e; for t in tools/test_*.py; do echo "== $$t"; SSL_CERT_FILE=/etc/ssl/cert.pem python3 $$t; done
