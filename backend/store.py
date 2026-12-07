"""Project-state defaults, JSON persistence and the shared read/write lock."""

import json
import threading

LOCK = threading.RLock()


def empty_project():
    return {
        "revision": 0,
        "members": [],
        "schedule_interval": 30,
        "tasks": [],
        "templates": {},
        "overrides": {},
        "meetings": [],
        "notes": [],
        "files": [],
        "reminders": [],
        "brief": None,
    }


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)
