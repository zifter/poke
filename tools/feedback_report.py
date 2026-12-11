"""A production feedback summary.

The "what language are your cards in?" question was removed from the dialog on 2026-12-11 (OpenSpec feedback-text-only): new answers are
text only; card languages exist only in old answers. The per-language summary counts old answers as before.

  python3 tools/feedback_report.py                 # the summary (public, without texts)
  FEEDBACK_ADMIN_TOKEN=… python3 tools/feedback_report.py --messages   # plus the texts (the Worker's ADMIN_TOKEN secret)

The threshold from the plan (PUBLIC_LAUNCH_PLAN.md, 7.4): "not only English" > 25% with ≥ 100 answers in one interface language.
"""
import json, os, sys, urllib.request

BASE = os.environ.get('SITE', 'https://poke.zifter.dev')


def get(path, token=None):
    req = urllib.request.Request(BASE + path, headers={'user-agent': 'feedback-report/1', **({'authorization': 'Bearer ' + token} if token else {})})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def main():
    stats = get('/api/feedback/stats')
    print(f"answers: {stats['total']}, with a card language (old answers): {stats.get('withLanguage', 0)}, not only English: {stats.get('notOnlyEnglish', 0)}")
    print('card languages:', ', '.join(f'{k} {v}' for k, v in sorted(stats.get('byCardLanguage', {}).items(), key=lambda x: -x[1])) or '—')
    for ui, row in sorted(stats['byInterface'].items(), key=lambda x: -x[1]['answers']):
        share = row.get('notOnlyEnglish', 0) / row['withLanguage'] if row.get('withLanguage') else 0
        flag = '  ← threshold' if row.get('withLanguage', 0) >= 100 and share > 0.25 else ''
        print(f"  interface {ui}: {row['answers']} answers, not only English {share:.0%}{flag}; "
              + ', '.join(f'{k} {v}' for k, v in row.get('byCardLanguage', {}).items()))
    if '--messages' in sys.argv:
        token = os.environ.get('FEEDBACK_ADMIN_TOKEN')
        if not token:
            sys.exit('FEEDBACK_ADMIN_TOKEN is required')
        for m in get('/api/feedback/messages', token)['messages']:
            print(f"- [{m.get('ui', '?')}; {m.get('langs') or '—'}] {m.get('text', '')}")


if __name__ == '__main__':
    main()
