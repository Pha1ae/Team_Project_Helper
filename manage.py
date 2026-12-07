"""Local maintenance for binding existing project identities to verified email."""

import argparse
import sys

from backend import config
from backend.accounts import Accounts, AuthSettings, normalize_email
from backend.projects import ProjectStore, find_project, list_projects
from backend.store import LOCK


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('projects', help='List existing project IDs and names')
    members = commands.add_parser('members', help='List legacy member names for a project')
    members.add_argument('project')
    bind = commands.add_parser('bind', help='Reserve a legacy identity for a verified email')
    bind.add_argument('project')
    bind.add_argument('email')
    bind.add_argument('--member', required=True, help='Exact legacy member name')
    bind.add_argument('--owner', action='store_true', help='Also give this member the right to invite')
    args = parser.parse_args()

    with LOCK:
        if args.command == 'projects':
            for project in list_projects():
                print(project['id'], project['name'])
            return
        if not find_project(args.project):
            parser.error('Project not found.')
        state = ProjectStore(args.project).read()
        if args.command == 'members':
            print('\n'.join(state['members']))
            return
        try:
            email = normalize_email(args.email)
            if args.member not in state['members']:
                raise ValueError('Unknown legacy identity. Use the members command to list existing members.')
            accounts = Accounts(config.DATA / 'accounts.sqlite3', AuthSettings.from_env(8000).secret)
            imported = accounts.bind_legacy(args.project, email, args.member, args.owner,
                                            state['templates'].get(args.member, []),
                                            state['overrides'].get(args.member, {}))
        except ValueError as error:
            parser.error(str(error))
    print('Identity reserved. The recipient must verify that email before gaining access.')
    if imported:
        print('The legacy timetable was imported into the shared account timetable.')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
