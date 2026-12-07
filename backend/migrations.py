"""Upgrade stored schedules without changing historical meeting times."""

from .domain import clock_hour


def expand_schedule(values, interval):
    """Map each old slot through the end of its interval, preserving explicit edits."""
    is_mapping = isinstance(values, dict)
    original = values if is_mapping else dict.fromkeys(values, True)
    entries = []
    for key, value in original.items():
        day, hour = key.split('|')
        entries.append((day, int(clock_hour(hour) * 4), value))
    result = {}
    # A later explicit half-hour or quarter-hour overrides that part of an older hour.
    for day, index, value in sorted(entries, key=lambda row: row[1], reverse=True):
        size = interval // 15
        for tick in range(index, min(88, (index // size + 1) * size)):
            result.setdefault(f'{day}|{tick // 4 if tick % 4 == 0 else tick / 4}', value)
    return result if is_mapping else sorted(result)


def upgrade_schedule(state):
    interval = state.get('schedule_interval', 60)
    if interval == 15:
        return False
    for field in ('templates', 'overrides'):
        state[field] = {member: expand_schedule(values, interval) for member, values in state[field].items()}
    state['schedule_interval'] = 15
    return True
