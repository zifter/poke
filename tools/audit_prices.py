"""Price coverage of the latest sets from a saved pull response (no network or secrets)."""
import argparse
import json
from datetime import date
from collections import Counter

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('pull')
parser.add_argument('--since', type=int, default=date.today().year - 2)
args = parser.parse_args()
data = json.load(open(args.pull))
rows = [dict(zip(data['catalogCols'], r)) for r in data['catalog']]
fields = ['cm_trend', 'cm_avg30', 'cm_low', 'cm_rev_trend', 'tcg_market', 'tcg_rev_market']
def priced(row):
    return any(float(row.get(k) or 0) > 0 for k in fields)
report = []
for s in data['sets']:
    if int(str(s[6])[:4] or 0) < args.since:
        continue
    cards = [r for r in rows if r['set_id'] == s[0]]
    report.append(dict(id=s[0], name=s[1], release=s[6], total=len(cards),
                       priced=sum(map(priced, cards)),
                       sources=dict(Counter(r.get('price_source') or 'legacy' for r in cards if priced(r))),
                       missing=[r['card_id'] for r in cards if not priced(r)]))
print(json.dumps(report, ensure_ascii=False, indent=2))
