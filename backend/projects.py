"""Project catalog and project-specific data paths.

The default project reads the existing data/project.json and data/uploads.
New projects use separate folders. Call catalog and state methods under LOCK.
"""

import logging
from dataclasses import dataclass

from .config import DATA, ROOT
from .demo_data import HISNET_REPORT_ID, add_hisnet_demo, seed, seed_hisnet
from .domain import now, required, text, uid
from .migrations import upgrade_schedule
from .store import empty_project, read_json, write_json

LOGGER = logging.getLogger(__name__)

DEFAULT_PROJECT = {
    "id": "default",
    "name": "교내 식당 만족도 조사",
    "description": "기본 프로젝트 · 기존 데이터",
}
HISNET_PROJECT = {
    "id": "08b0b3da2cfa49babe5f934b25196666",
    "name": "HISNet 공지 시스템 개선",
    "description": "공학설계입문 중간 과제 · 실제 자료 기반 예시 · 미기록 일자 및 후속 분담은 데모",
}
BUILT_IN_IDS = {DEFAULT_PROJECT["id"], HISNET_PROJECT["id"]}
REGISTRY = DATA / "projects.json"


def list_projects():
    additional = read_json(REGISTRY) if REGISTRY.exists() else []
    return [DEFAULT_PROJECT, HISNET_PROJECT, *(p for p in additional if not p.get("deleted"))]


def find_project(project_id):
    return next((p for p in list_projects() if p["id"] == project_id), None)


def create_project(payload):
    projects = read_json(REGISTRY) if REGISTRY.exists() else []
    project = {
        "id": uid(),
        "name": required(payload["name"], 80),
        "description": text(payload.get("description", ""), 240),
        "created": now(),
    }
    ProjectStore(project["id"]).write(empty_project())
    write_json(REGISTRY, [*projects, project])
    return project


def manage_project(project_id, payload=None):
    """Edit or remove a listed user project; keep deleted data for recovery."""
    projects = read_json(REGISTRY) if REGISTRY.exists() else []
    info = next((p for p in projects if p['id'] == project_id and not p.get('deleted')), None)
    if not info or project_id in BUILT_IN_IDS:
        raise ValueError('프로젝트 또는 항목을 찾을 수 없습니다.')
    if payload is None:
        info['deleted'] = now()
    else:
        info.update(name=required(payload.get('name'), 80), description=text(payload.get('description', ''), 240))
    write_json(REGISTRY, projects)
    return info


@dataclass(frozen=True)
class ProjectStore:
    project_id: str

    @property
    def folder(self):
        return DATA if self.project_id == "default" else DATA / "projects" / self.project_id

    @property
    def path(self):
        return self.folder / "project.json"

    @property
    def uploads(self):
        return self.folder / "uploads"

    def read(self):
        if self.path.exists():
            state = read_json(self.path)
            changed = upgrade_schedule(state)
            if self.project_id == HISNET_PROJECT["id"]:
                changed = add_hisnet_demo(state) or changed
            if changed:
                state["revision"] += 1
                self.write(state)
            return state
        if self.project_id == HISNET_PROJECT["id"]:
            state = seed_hisnet()
            target = self.uploads / HISNET_REPORT_ID
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((ROOT / "backend" / "hisnet-final-report.pdf").read_bytes())
        else:
            state = seed() if self.project_id == "default" else empty_project()
        upgrade_schedule(state)
        if self.project_id == HISNET_PROJECT["id"]:
            add_hisnet_demo(state)
        self.write(state)
        return state

    def write(self, state):
        write_json(self.path, state)

    @staticmethod
    def _remove_upload(target):
        try:
            target.unlink(missing_ok=True)
        except OSError as error:
            LOGGER.warning("Could not remove unused upload %s: %s", target, error)

    def file_path(self, entry):
        return self.uploads / entry['id']

    def commit(self, state, change):
        changes = change if isinstance(change, list) else [change] if change is not None else []
        written = []
        try:
            for item in changes:
                if item.content is not None:
                    target = self.uploads / item.file_id
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open('xb') as stream:
                        written.append(target)
                        stream.write(item.content)
            self.write(state)
        except Exception:
            for target in written:
                self._remove_upload(target)
            raise
        for item in changes:
            if item.content is None:
                self._remove_upload(self.uploads / item.file_id)
