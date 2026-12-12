CLASP := npx -y @google/clasp@3.4.1
# Wrangler at an exact version (like clasp): a deploy does not depend on what npm publishes today.
WRANGLER_VERSION := 4.173.1
WRANGLER := npx -y wrangler@$(WRANGLER_VERSION)

.PHONY: help setup hooks lint login create clasp-config push deploy open dex dev pwa pwa-login pwa-serve landing icons boosters bench browser-bench

help:  ## list the targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-8s %s\n", $$1, $$2}'

PRE_COMMIT_VERSION := 4.7.0

setup: hooks  ## prepare a developer working copy (git hooks for now)

hooks:  ## install pre-commit and the git hooks (mandatory for everyone, including agents)
	@command -v pre-commit >/dev/null 2>&1 || { \
	  if command -v uv >/dev/null 2>&1; then uv tool install pre-commit==$(PRE_COMMIT_VERSION); \
	  elif command -v pipx >/dev/null 2>&1; then pipx install pre-commit==$(PRE_COMMIT_VERSION); \
	  else python3 -m pip install --user pre-commit==$(PRE_COMMIT_VERSION); fi; }
	pre-commit install --install-hooks

lint:  ## all pre-commit checks over the whole repository (as in CI)
	pre-commit run --all-files

login:  ## sign clasp in to Google (once, opens a browser)
	$(CLASP) login

create:  ## bind the script to a spreadsheet: make create SHEET=<id from the spreadsheet URL> (once; writes .clasp.json)
	@test -n "$(SHEET)" || (echo "Usage: make create SHEET=<spreadsheet id>"; exit 1)
	$(CLASP) create-script --title "Pokémon collection" --parentId $(SHEET) --rootDir src
	git checkout src/appsscript.json  # clasp overwrites the manifest with the default one when cloning

# .clasp.json is not kept in the repository (.gitignore). A checkout that had it tracked loses it on update; then it is
# restored from git history (the last version before removal); otherwise use .clasp.json.example or make create.
clasp-config:
	@test -f .clasp.json || { \
	  rev=$$(git rev-list -1 HEAD -- .clasp.json 2>/dev/null); \
	  if [ -n "$$rev" ] && { git show "$$rev:.clasp.json" || git show "$$rev^:.clasp.json"; } > .clasp.json 2>/dev/null; then echo ".clasp.json restored from git history ($$rev)"; \
	  else rm -f .clasp.json; echo "No .clasp.json: make create SHEET=<sheet id> or cp .clasp.json.example .clasp.json"; exit 1; fi; }

push: clasp-config  ## push the code to Apps Script
	$(CLASP) push --force

deploy: push  ## update the web app (the URL does not change)
	python3 -I tools/deploy.py

open:  ## open the script editor
	$(CLASP) open-script

dex:  ## regenerate the species list from PokeAPI
	SSL_CERT_FILE=/etc/ssl/cert.pem python3 -I tools/build_dex.py

pwa-login:  ## sign wrangler in to Cloudflare (once, opens a browser)
	$(WRANGLER) login

pwa:  ## publish the PWA (web/) to Cloudflare Workers
	$(WRANGLER) deploy

dev:  ## Worker + static files locally on http://localhost:8787 (secrets in .dev.vars)
	$(WRANGLER) dev

pwa-serve:  ## the PWA locally at http://localhost:8765
	python3 -m http.server 8765 -d web

landing:  ## landing pages /<code>/, about.html, sitemap.xml and Open Graph images from the dictionaries (after editing about.* or languages)
	python3 -I tools/build_landing.py
	tools/.venv/bin/python tools/make_og.py

icons:  ## redraw the PWA icons
	python3 -I tools/make_icons.py

boosters:  ## rebuild the pack index and pack prices (web/booster-index.json)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_booster_index.py

images:  ## upload missing card images to the R2 mirror (pokedex-images)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/mirror_images.py

phash:  ## photo recognition indexes: phash.json, embed.json (the existing projection), strip.json (the number strip), energy.json (basic energies)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_phash.py
	tools/.venv/bin/python tools/train_embed.py --reuse web/embed.json
	tools/.venv/bin/python tools/build_strip.py
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/build_energy.py

bench:  ## the photo recognition benchmark (tools/recog_bench.py): metrics and comparison with the baseline
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/recog_bench.py --compare pocket-v1

browser-bench:  ## the same recognition path in headless Chrome: time per photo and page, CPU throttling (THROTTLE=1,4,6)
	SSL_CERT_FILE=/etc/ssl/cert.pem tools/.venv/bin/python tools/browser_bench.py --throttle $(or $(THROTTLE),1)

load:  ## a production load check within Free (SHARE=<a short link code>, ~2k Worker invocations)
	SSL_CERT_FILE=/etc/ssl/cert.pem python3 tools/load_check.py $(if $(SHARE),--share $(SHARE))

test:  ## all tools/test_*.py checks (needs Node.js and Chrome); before every release
	@set -e; for t in tools/test_*.py; do echo "== $$t"; SSL_CERT_FILE=/etc/ssl/cert.pem python3 $$t; done
