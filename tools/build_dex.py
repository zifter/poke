"""Генерирует DexData.js — список 1025 видов (номер, английское имя, поколение) для Apps Script.

Источник — PokeAPI GraphQL. Перезапускать после выхода нового поколения:
    SSL_CERT_FILE=/etc/ssl/cert.pem python3 -I tools/build_dex.py
"""
import json
import pathlib
import urllib.request

URL = "https://graphql.pokeapi.co/v1beta2"
QUERY = """{ pokemonspecies(order_by:{id:asc}) {
  id generation_id pokemonspeciesnames(where:{language_id:{_eq:9}}) { name } } }"""


def main() -> None:
    req = urllib.request.Request(
        URL,
        data=json.dumps({"query": QUERY}).encode(),
        headers={"content-type": "application/json", "user-agent": "pokemon-collection/1.0"},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        species = json.load(resp)["data"]["pokemonspecies"]
    rows = [[s["id"], s["pokemonspeciesnames"][0]["name"], s["generation_id"]] for s in species]
    out = pathlib.Path(__file__).resolve().parent.parent / "src" / "DexData.js"
    body = ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows)
    out.write_text(
        "// Сгенерировано build_dex.py — руками не править.\n"
        f"// [номер, имя, поколение], {len(rows)} видов.\nconst DEX = [\n{body}\n];\n",
        encoding="utf-8",
    )
    print(f"{out.name}: {len(rows)} видов, последний — {rows[-1]}")


if __name__ == "__main__":
    main()
