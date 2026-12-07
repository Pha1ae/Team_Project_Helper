"""Project mutations keyed by the existing API operation names."""

import base64
import binascii
import datetime as dt
from copy import deepcopy
from dataclasses import dataclass
from urllib.parse import urlsplit

from .config import END, START
from .domain import (
    clock_hour,
    date,
    effective,
    half_hours,
    lookup,
    member,
    now,
    required,
    slot,
    submission,
    task,
    text,
    today,
    uid,
)


@dataclass(frozen=True)
class UploadChange:
    file_id: str
    content: bytes | None = None  # None means delete after committing metadata.


def action(s, o):
    op = o["op"]
    p = o.get("data", {})
    members = s["members"]
    who = member(o["actor"], members)
    if op == "assistant_apply":
        apply_assistant_draft(s, p, who)
        return
    upload_change = None
    if op == "task_save":
        old = lookup(s["tasks"], p["id"]) if p.get("id") else None
        t = task(p, old, members)
        submission(t, bool(old and old["status"] == "완료"))
        if (
            not old
            and t["source"]
            and any(x.get("source") == t["source"] for x in s["tasks"])
        ):
            raise ValueError("이미 추가 업무가 등록되었습니다.")
        if old:
            s["tasks"][s["tasks"].index(old)] = t
        else:
            s["tasks"].append(t)
    elif op == "task_delete":
        s["tasks"].remove(lookup(s["tasks"], p["id"]))
    elif op == "task_status":
        t = lookup(s["tasks"], p["id"])
        status = p["status"]
        if status not in ["할 일", "진행 중", "완료"]:
            raise ValueError("상태 오류")
        was_complete = t["status"] == "완료"
        t["status"] = status
        submission(t, was_complete)
        if status == "완료":
            for c in t["checks"]:
                c["done"] = True
        elif t["checks"] and all(c["done"] for c in t["checks"]):
            for c in t["checks"]:
                c["done"] = False
    elif op == "check":
        t = lookup(s["tasks"], p["id"])
        was_complete = t["status"] == "완료"
        c = t["checks"][int(p["index"])]
        c["done"] = bool(p["done"])
        t["status"] = (
            "완료"
            if all(x["done"] for x in t["checks"])
            else "진행 중" if any(x["done"] for x in t["checks"]) else "할 일"
        )
        submission(t, was_complete)
    elif op == "template":
        interval = p.get("interval", 60)
        if interval not in (30, 60) or not isinstance(p["slots"], list) or len(p["slots"]) > 196:
            raise ValueError("시간표 오류")
        keys = {slot(k, True) for k in p["slots"]}
        if interval == 60:
            keys |= {f"{d}|{int(h) + .5}" for d, h in (k.split("|") for k in keys) if h.isdigit()}
        s["templates"][who] = sorted(keys)
    elif op == "availability":
        k = slot(p["slot"])
        v = p["available"]
        if type(v) is not bool:
            raise ValueError("시간표 오류")
        d, h = k.split("|")
        base = f"{dt.date.fromisoformat(d).weekday()}|{h}" in s["templates"].get(
            who, []
        )
        ov = s["overrides"].setdefault(who, {})
        if v == base:
            ov.pop(k, None)
        else:
            ov[k] = v
    elif op == "reset_week":
        d = dt.date.fromisoformat(date(p["start"]))
        ov = s["overrides"].setdefault(who, {})
        for k in list(ov):
            if d <= dt.date.fromisoformat(k.split("|")[0]) < d + dt.timedelta(days=7):
                del ov[k]
    elif op == "meeting_save":
        d = date(p["date"])
        start = clock_hour(p["start"])
        end = clock_hour(p["end"])
        if not START.isoformat() <= d <= END.isoformat() or not 8 <= start < end <= 22:
            raise ValueError("회의 시간 오류")
        if any(
            m["date"] == d and start < m["end"] and end > m["start"]
            for m in s["meetings"]
        ):
            raise ValueError("겹치는 회의가 있습니다.")
        if not all(
            effective(s, m, f"{d}|{h}") for m in members for h in half_hours(start, end)
        ):
            raise ValueError("모든 팀원이 가능한 시간을 선택하세요.")
        s["meetings"].append(
            {
                "id": uid(),
                "title": required(p["title"], 200),
                "date": d,
                "start": start,
                "end": end,
                "attendance": {},
                "location": text(p.get("location", ""), 300),
                "preparation": text(p.get("preparation", "")),
                "author": who,
            }
        )
    elif op == "meeting_details":
        existing = lookup(s["meetings"], p["id"])
        existing.update(
            title=required(p["title"], 200),
            location=text(p.get("location", ""), 300),
            preparation=text(p.get("preparation", "")),
        )
    elif op == "meeting_delete":
        s["meetings"].remove(lookup(s["meetings"], p["id"]))
    elif op == "attendance":
        m = lookup(s["meetings"], p["id"])
        person = member(p["person"], members)
        status = p["status"]
        if status not in ["미확인", "참석", "불참", "지각", "사유 있음"]:
            raise ValueError("출석 상태 오류")
        m["attendance"][person] = status
    elif op == "note_save":
        new_tasks = [task(t, members=members) for t in p.get("tasks", [])]
        for t in new_tasks:
            submission(t, False)
        record = lookup(s["notes"], p["id"]) if p.get("id") else None
        note = {
            "id": record["id"] if record else uid(),
            "title": required(p["title"], 200),
            "body": required(p["body"], 16000),
            "author": record["author"] if record else who,
            "date": date(p.get("date") or (record["date"] if record else today().isoformat())),
        }
        if record:
            note["original_body"] = record.get("original_body", record["body"])
            s["notes"][s["notes"].index(record)] = note
        else:
            s["notes"].append(note)
        s["tasks"].extend(new_tasks)
    elif op == "note_delete":
        s["notes"].remove(lookup(s["notes"], p["id"]))
    elif op == "file_add":
        title = required(p["title"], 200)
        note = text(p.get("note", ""))
        group = p.get("group", "")
        if group and not any(f["group"] == group for f in s["files"]):
            raise ValueError("자료 묶음이 없습니다.")
        group = group or uid()
        i = uid()
        kind = p["kind"]
        name = ""
        url = ""
        if kind == "link":
            url = required(p["url"], 2000)
            u = urlsplit(url)
            if u.scheme not in ("http", "https") or not u.netloc:
                raise ValueError("http 또는 https 링크를 입력하세요.")
        elif kind == "file":
            name = required(p["name"], 255).replace("\\", "/").split("/")[-1]
            try:
                content = base64.b64decode(p["content"], validate=True)
            except (ValueError, binascii.Error):
                raise ValueError("파일 형식 오류")
            if not name or not 0 < len(content) <= 10 * 1024 * 1024:
                raise ValueError("파일은 10MB 이하만 가능합니다.")
            upload_change = UploadChange(i, content)
        else:
            raise ValueError("자료 종류 오류")
        s["files"].append(
            {
                "id": i,
                "title": title,
                "kind": kind,
                "url": url,
                "group": group,
                "note": note,
                "author": who,
                "created": now(),
                "name": name,
            }
        )
    elif op == "file_delete":
        f = lookup(s["files"], p["id"])
        s["files"].remove(f)
        if f["kind"] == "file":
            upload_change = UploadChange(f["id"])
    elif op == "brief_save":
        s["brief"] = {"text": required(p["text"], 16000), "created": now()}
    elif op == "reminder_add":
        s["reminders"].append(
            {
                "id": uid(),
                "person": member(p["person"], members),
                "body": required(p["body"], 2000),
                "author": who,
                "created": now(),
                "read": False,
            }
        )
    elif op == "reminder_read":
        r = lookup(s["reminders"], p["id"])
        if r["person"] != who:
            raise ValueError("본인 알림만 읽을 수 있습니다.")
        r["read"] = True
    else:
        raise ValueError("지원하지 않는 작업입니다.")
    s["revision"] += 1
    return upload_change


def apply_assistant_draft(state, payload, who):
    # Validate the whole selected set against a copy, then persist once in ProjectStore.
    if payload.get("revision") != state["revision"]:
        raise ValueError("프로젝트가 변경되었습니다. AI 제안을 다시 생성하세요.")
    tasks = payload.get("tasks", [])
    note, meeting, template = (payload.get(k) for k in ("note", "meeting", "template"))
    if not isinstance(tasks, list) or len(tasks) > 20:
        raise ValueError("한 번에 최대 20개 업무를 적용할 수 있습니다.")
    if not (tasks or note or meeting or template):
        raise ValueError("적용할 항목을 선택하세요.")
    work = deepcopy(state)

    def apply(op, data):
        action(work, {"op": op, "actor": who, "data": data})

    if note:
        allowed = {k: note[k] for k in ("id", "title", "date", "body") if k in note}
        apply("note_save", allowed)
    for draft in tasks:
        allowed = {k: draft[k] for k in ("id", "name", "person", "due", "note", "checks") if k in draft}
        if draft.get("id"):
            original = lookup(work["tasks"], draft["id"])
            # Updating metadata must not undo checked boxes or reopen a task.
            allowed.update(status=original["status"], checks=original["checks"])
        apply("task_save", allowed)
    if meeting:
        apply("meeting_save", meeting)
    if template:
        apply("template", template)
    state.update(work)
