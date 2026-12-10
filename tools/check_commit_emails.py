#!/usr/bin/env python3
"""Адреса в коммитах — только GitHub noreply: репозиторий публичный, личная почта в истории остаётся навсегда.

  python3 tools/check_commit_emails.py               # текущие автор и коммиттер (git-хук pre-commit)
  python3 tools/check_commit_emails.py BASE..HEAD    # все коммиты диапазона (CI для pull request)

Разрешено: <id>+<login>@users.noreply.github.com (или <login>@users.noreply.github.com);
коммиттером ещё noreply@github.com — так GitHub подписывает коммиты, сделанные в веб-интерфейсе.
"""
import subprocess
import sys

NOREPLY = '@users.noreply.github.com'
GITHUB_COMMITTER = 'noreply@github.com'
HINT = ('Настройте адрес: git config user.email "<id>+<login>@users.noreply.github.com" '
        '(github.com/settings/emails → Keep my email addresses private).')


def ok(email, committer=False):
    email = email.strip().lower()
    return email.endswith(NOREPLY) or (committer and email == GITHUB_COMMITTER)


def git(*args):
    return subprocess.run(['git', *args], check=True, capture_output=True, text=True).stdout


def ident_email(var):
    out = git('var', var)  # "Имя <почта> время зона"
    return out[out.index('<') + 1:out.index('>')]


def main(argv):
    bad = []
    if argv:
        for line in git('log', '--format=%h%x09%ae%x09%ce', argv[0]).splitlines():
            sha, author, committer = line.split('\t')
            if not ok(author):
                bad.append(f'{sha}: автор {author}')
            if not ok(committer, committer=True):
                bad.append(f'{sha}: коммиттер {committer}')
    else:
        for var, who, committer in (('GIT_AUTHOR_IDENT', 'автор', False), ('GIT_COMMITTER_IDENT', 'коммиттер', True)):
            email = ident_email(var)
            if not ok(email, committer):
                bad.append(f'{who}: {email}')
    if bad:
        print('Адрес не GitHub noreply:\n  ' + '\n  '.join(bad) + '\n' + HINT, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
