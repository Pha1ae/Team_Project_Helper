"""Upgrade stored project schemas without discarding legacy records."""


def upgrade_schedule(state):
    """Each legacy hour was the full interval; preserve both halves on upgrade."""
    if state.get("schedule_interval") == 30:
        return False
    for slots in state["templates"].values():
        slots[:] = sorted(set(slots) | {
            f"{d}|{int(h) + .5}" for d, h in (key.split("|") for key in slots) if h.isdigit()
        })
    for overrides in state["overrides"].values():
        for key, value in list(overrides.items()):
            day, h = key.split("|")
            if h.isdigit():
                overrides.setdefault(f"{day}|{int(h) + .5}", value)
    state["schedule_interval"] = 30
    return True
