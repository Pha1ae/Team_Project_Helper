"""Join project records to verified identities and account-wide timetables."""

import json

from .actions import action
from .projects import ProjectStore

SCHEDULE_OPS = {'template', 'availability', 'availability_batch', 'reset_week'}


def snapshot(project, raw, accounts, *, sample=False):
    # Legacy meetings remain readable, but the retired field is no longer exposed.
    project_state = {**raw, 'meetings': [
        {k: v for k, v in meeting.items() if k != 'attendance'} for meeting in raw['meetings']
    ]}
    if sample:
        return project_state
    roster = accounts.roster(project)
    templates = raw['templates'].copy()
    overrides = raw['overrides'].copy()
    for member in roster:
        actor = member['actor']
        templates.pop(actor, None)
        overrides.pop(actor, None)
        if member['slots'] is not None:
            templates[actor] = json.loads(member['slots'])
            overrides[actor] = json.loads(member['overrides'])
    return {
        **project_state,
        'memberNames': {m['actor']: m['display_name'] for m in roster if m['display_name']},
        'members': list(dict.fromkeys([*raw['members'], *(m['actor'] for m in roster)])),
        'templates': templates,
        'overrides': overrides,
        # One monotonic revision for the project, its verified roster and shared timetables.
        'revision': raw['revision'] + sum(1 + (m['revision'] or 0) + (m['profile_revision'] or 0) for m in roster),
    }


def mutate(store: ProjectStore, raw, accounts, user, actor, payload, *, sample=False):
    state = snapshot(store.project_id, raw, accounts, sample=sample)
    initial_revision = state['revision']
    op, data = payload['op'], payload.get('data', {})
    if not isinstance(data, dict):
        raise ValueError('올바른 JSON 객체가 필요합니다.')
    change = action(state, {'op': op, 'actor': actor, 'data': data})
    if sample:
        store.commit(state, change)
        return state
    if op in SCHEDULE_OPS:
        accounts.save_timetable(user, state['templates'].get(actor, []), state['overrides'].get(actor, {}))
        return snapshot(store.project_id, raw, accounts)

    stored = {**state, **{key: raw[key] for key in ('members', 'templates', 'overrides')},
              'revision': raw['revision'] + state['revision'] - initial_revision}
    stored.pop('memberNames', None)  # Display names are account data, never persisted into a project.
    store.commit(stored, change)
    return state
