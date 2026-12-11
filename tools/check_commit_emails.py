#!/usr/bin/env python3
"""Commit emails must be GitHub noreply: the repository is public, and a personal email stays in history forever.

  python3 tools/check_commit_emails.py               # the current author and committer (pre-commit git hook)
  python3 tools/check_commit_emails.py BASE..HEAD    # all commits of the range (CI for a pull request)

Allowed: <id>+<login>@users.noreply.github.com (or <login>@users.noreply.github.com);
for the committer also noreply@github.com — that is how GitHub signs commits made in the web UI.
"""
import subprocess
import sys

NOREPLY = '@users.noreply.github.com'
GITHUB_COMMITTER = 'noreply@github.com'
HINT = ('Set the address: git config user.email "<id>+<login>@users.noreply.github.com" '
        '(github.com/settings/emails → Keep my email addresses private).')


def ok(email, committer=False):
    email = email.strip().lower()
    return email.endswith(NOREPLY) or (committer and email == GITHUB_COMMITTER)


def git(*args):
    return subprocess.run(['git', *args], check=True, capture_output=True, text=True).stdout


def ident_email(var):
    out = git('var', var)  # "Name <email> time zone"
    return out[out.index('<') + 1:out.index('>')]


def main(argv):
    bad = []
    if argv:
        for line in git('log', '--format=%h%x09%ae%x09%ce', argv[0]).splitlines():
            sha, author, committer = line.split('\t')
            if not ok(author):
                bad.append(f'{sha}: author {author}')
            if not ok(committer, committer=True):
                bad.append(f'{sha}: committer {committer}')
    else:
        for var, who, committer in (('GIT_AUTHOR_IDENT', 'author', False), ('GIT_COMMITTER_IDENT', 'committer', True)):
            email = ident_email(var)
            if not ok(email, committer):
                bad.append(f'{who}: {email}')
    if bad:
        print('Not a GitHub noreply address:\n  ' + '\n  '.join(bad) + '\n' + HINT, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
