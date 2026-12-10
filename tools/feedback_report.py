"""Сводка обратной связи «на каком языке ваши карты?» с прода.

  python3 tools/feedback_report.py                 # сводка (публичная, без текстов)
  FEEDBACK_ADMIN_TOKEN=… python3 tools/feedback_report.py --messages   # плюс тексты (секрет ADMIN_TOKEN Worker)

Порог из плана (PUBLIC_LAUNCH_PLAN.md, 7.4): «не только английские» > 25% при ≥ 100 ответах в одном языке интерфейса.
"""
import json, os, sys, urllib.request

BASE = os.environ.get('SITE', 'https://poke.zifter.dev')


def get(path, token=None):
    req = urllib.request.Request(BASE + path, headers={'user-agent': 'feedback-report/1', **({'authorization': 'Bearer ' + token} if token else {})})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def main():
    stats = get('/api/feedback/stats')
    print(f"ответов: {stats['total']}, с языком карт: {stats['withLanguage']}, не только английские: {stats['notOnlyEnglish']}")
    print('языки карт:', ', '.join(f'{k} {v}' for k, v in sorted(stats['byCardLanguage'].items(), key=lambda x: -x[1])) or '—')
    for ui, row in sorted(stats['byInterface'].items(), key=lambda x: -x[1]['answers']):
        share = row['notOnlyEnglish'] / row['withLanguage'] if row['withLanguage'] else 0
        flag = '  ← порог' if row['withLanguage'] >= 100 and share > 0.25 else ''
        print(f"  интерфейс {ui}: {row['answers']} ответов, не только англ. {share:.0%}{flag}; "
              + ', '.join(f'{k} {v}' for k, v in row['byCardLanguage'].items()))
    if '--messages' in sys.argv:
        token = os.environ.get('FEEDBACK_ADMIN_TOKEN')
        if not token:
            sys.exit('нужен FEEDBACK_ADMIN_TOKEN')
        for m in get('/api/feedback/messages', token)['messages']:
            print(f"- [{m['ui']}; {m['langs'] or '—'}] {m['text']}")


if __name__ == '__main__':
    main()
