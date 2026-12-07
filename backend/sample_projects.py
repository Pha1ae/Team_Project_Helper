"""Package-owned HISNet template and storage for private sample workspaces."""

import datetime as dt
import json
import logging
import shutil
from dataclasses import dataclass
from typing import TYPE_CHECKING

from . import projects
from .config import END, START
from .demo_data import HISNET_MEMBERS, HISNET_REPORT_ID, add_hisnet_demo, seed_hisnet
from .domain import quarter_hours, now, required, text, uid
from .projects import ProjectStore
from .migrations import upgrade_schedule

if TYPE_CHECKING:
    from .accounts import Accounts

LOGGER = logging.getLogger(__name__)
SAMPLE_MEMBERS = ('예시 팀원 A', '예시 팀원 B')
SAMPLE_ACTOR = SAMPLE_MEMBERS[0]
SAMPLE_NAME = 'HISNet 공지 시스템 개선'
SAMPLE_DESCRIPTION = '업무, 회의, 자료와 일정 조율을 연습하는 개인 예시입니다.'


def state_from_template():
    """Seed only from packaged HISNet fixtures, never from a live project."""
    state = seed_hisnet()
    add_hisnet_demo(state)
    aliases = dict(zip(HISNET_MEMBERS, SAMPLE_MEMBERS))
    state['members'] = list(SAMPLE_MEMBERS)
    for kind in ('tasks', 'notes', 'meetings', 'files'):
        for record in state[kind]:
            for key in ('author', 'person'):
                if record.get(key) in aliases:
                    record[key] = aliases[record[key]]
            for key in ('body', 'note'):
                if isinstance(record.get(key), str):
                    for original, alias in aliases.items():
                        record[key] = record[key].replace(original, alias)
    report = next(file for file in state['files'] if file['id'] == HISNET_REPORT_ID)
    report.update(id=uid(), sample_asset='hisnet-report')
    report['group'] = report['id']

    slots = [{f'{day}|{hour}' for day in days for hour in quarter_hours(start, end)}
             for days, start, end in [((0, 2, 4), 17, 20), ((0, 2, 3), 18, 21)]]
    for meeting in state['meetings']:
        date = min(max(dt.date.fromisoformat(meeting['date']), START), END)
        meeting['date'] = date.isoformat()
        for person_slots in slots:
            person_slots.update(f'{date.weekday()}|{h}' for h in quarter_hours(meeting['start'], meeting['end']))
    state['schedule_interval'] = 15
    state['templates'] = {actor: sorted(hours) for actor, hours in zip(SAMPLE_MEMBERS, slots)}
    return state


def metadata(row):
    return {'id': row['id'], 'name': row['name'], 'description': row['description'],
            'created': row['created'], 'isSample': True, 'canManage': True}


def owned_sample(db, email):
    row = db.execute('SELECT id, name, description, created FROM sample_projects WHERE email=?', (email,)).fetchone()
    return metadata(row) if row else None


def insert_sample(db, email):
    info = {'id': uid(), 'name': SAMPLE_NAME, 'description': SAMPLE_DESCRIPTION, 'created': now()}
    db.execute('INSERT INTO sample_projects (id,email,name,description,created,state) VALUES (?,?,?,?,?,?)', (
        info['id'], email, info['name'], info['description'], info['created'],
        json.dumps(state_from_template(), ensure_ascii=False),
    ))
    return metadata(info)


@dataclass(frozen=True)
class SampleStore(ProjectStore):
    accounts: "Accounts"

    @property
    def folder(self):
        return projects.DATA / 'samples' / self.project_id

    def read(self):
        with self.accounts.connection() as db:
            row = db.execute('SELECT state FROM sample_projects WHERE id=?', (self.project_id,)).fetchone()
            state = json.loads(row['state'])
        if upgrade_schedule(state):
            state['revision'] += 1
            self.write(state)
        return state

    def write(self, state):
        with self.accounts.connection(write=True) as db:
            db.execute('UPDATE sample_projects SET state=? WHERE id=?', (
                json.dumps(state, ensure_ascii=False), self.project_id,
            ))

    def edit(self, email, payload):
        name = required(payload.get('name'), 80)
        description = text(payload.get('description', ''), 240)
        with self.accounts.connection(write=True) as db:
            db.execute('UPDATE sample_projects SET name=?,description=? WHERE id=? AND email=?', (
                name, description, self.project_id, email,
            ))
            return owned_sample(db, email)

    def delete(self, email):
        with self.accounts.connection(write=True) as db:
            deleted = db.execute('DELETE FROM sample_projects WHERE id=? AND email=?', (self.project_id, email)).rowcount
        if not deleted:
            return
        try:
            shutil.rmtree(self.folder)
        except FileNotFoundError:
            pass
        except OSError as error:
            LOGGER.warning('Could not remove files for deleted sample %s: %s', self.project_id, error)

    def file_path(self, entry):
        if entry.get('sample_asset') == 'hisnet-report':
            # Only seeded metadata can reference this read-only packaged resource.
            return projects.ROOT / 'backend' / 'hisnet-final-report.pdf'
        return super().file_path(entry)
