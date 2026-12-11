"""Сводка обратной связи с прода.

Вопрос «на каком языке ваши карты?» убран из окна 2026-12-11 (openspec feedback-text-only): новые ответы — только
текст, языки карт есть только в старых ответах. Сводка по языкам считает старые ответы как раньше.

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
    print(f"ответов: {stats['total']}, с языком карт (старые ответы): {stats.get('withLanguage', 0)}, не только английские: {stats.get('notOnlyEnglish', 0)}")
    print('языки карт:', ', '.join(f'{k} {v}' for k, v in sorted(stats.get('byCardLanguage', {}).items(), key=lambda x: -x[1])) or '—')
    for ui, row in sorted(stats['byInterface'].items(), key=lambda x: -x[1]['answers']):
        share = row.get('notOnlyEnglish', 0) / row['withLanguage'] if row.get('withLanguage') else 0
        flag = '  ← порог' if row.get('withLanguage', 0) >= 100 and share > 0.25 else ''
        print(f"  интерфейс {ui}: {row['answers']} ответов, не только англ. {share:.0%}{flag}; "
              + ', '.join(f'{k} {v}' for k, v in row.get('byCardLanguage', {}).items()))
    if '--messages' in sys.argv:
        token = os.environ.get('FEEDBACK_ADMIN_TOKEN')
        if not token:
            sys.exit('нужен FEEDBACK_ADMIN_TOKEN')
        for m in get('/api/feedback/messages', token)['messages']:
            print(f"- [{m.get('ui', '?')}; {m.get('langs') or '—'}] {m.get('text', '')}")


if __name__ == '__main__':
    main()
