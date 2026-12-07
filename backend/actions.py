"""Project mutations keyed by the existing API operation names."""

import base64
import binascii
import datetime as dt
import re
from dataclasses import dataclass
from urllib.parse import urlsplit

from .config import END, START
from .migrations import expand_schedule
from .domain import (
    clock_hour,
    date,
    effective,
    quarter_hours,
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


MAX_UPLOAD = 10 * 1024 * 1024
MAX_NOTE_ATTACHMENTS = 5


def read_upload(payload):
    name = required(payload["name"], 255).replace("\\", "/").split("/")[-1]
    try:
        content = base64.b64decode(payload["content"], validate=True)
    except (ValueError, TypeError, binascii.Error):
        raise ValueError("파일 형식 오류") from None
    if not name or any(ord(c) < 32 or ord(c) == 127 for c in name):
        raise ValueError("파일 형식 오류")
    if not 0 < len(content) <= MAX_UPLOAD:
        raise ValueError("파일은 10MB 이하만 가능합니다.")
    return name, content


def note_uploads(record, payload):
    current = (record or {}).get("attachments", [])
    ids = {entry["id"] for entry in current}
    remove = payload.get("removeAttachments", [])
    uploads = payload.get("attachments", [])
    if (not isinstance(remove, list) or len(remove) > MAX_NOTE_ATTACHMENTS
            or any(not isinstance(i, str) or i not in ids for i in remove)
            or not isinstance(uploads, list) or any(not isinstance(item, dict) for item in uploads)):
        raise ValueError("첨부 파일 오류")
    entries = [entry for entry in current if entry["id"] not in remove]
    if len(entries) + len(uploads) > MAX_NOTE_ATTACHMENTS:
        raise ValueError("첨부 파일은 최대 5개까지 등록할 수 있습니다.")
    changes = [UploadChange(i) for i in dict.fromkeys(remove)]
    total = 0
    for item in uploads:
        name, content = read_upload(item)
        total += len(content)
        if total > MAX_UPLOAD:
            raise ValueError("파일은 10MB 이하만 가능합니다.")
        i = uid()
        entries.append({"id": i, "name": name, "size": len(content)})
        changes.append(UploadChange(i, content))
    return entries, changes


def action(s, o):
    op = o["op"]
    p = o.get("data", {})
    members = s["members"]
    who = member(o["actor"], members)
    if op == "note_tasks_create":
        create_note_tasks(s, p)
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
        if interval not in (15, 30, 60) or not isinstance(p["slots"], list) or len(p["slots"]) > 392:
            raise ValueError("시간표 오류")
        keys = {slot(k, True) for k in p["slots"]}
        s["templates"][who] = expand_schedule(keys, interval)
    elif op in ("availability", "availability_batch"):
        keys = [p["slot"]] if op == "availability" else p.get("slots")
        value = p.get("available")
        if type(value) is not bool or not isinstance(keys, list) or not 1 <= len(keys) <= 392:
            raise ValueError("시간표 오류")
        # Validate the entire stroke before mutating any of it.
        keys = {slot(key) for key in keys}
        ov = s["overrides"].setdefault(who, {})
        for key in keys:
            day, hour = key.split("|")
            base = f"{dt.date.fromisoformat(day).weekday()}|{hour}" in s["templates"].get(who, [])
            if value == base:
                ov.pop(key, None)
            else:
                ov[key] = value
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
            effective(s, m, f"{d}|{h}") for m in members for h in quarter_hours(start, end)
        ):
            raise ValueError("모든 팀원이 가능한 시간을 선택하세요.")
        s["meetings"].append(
            {
                "id": uid(),
                "title": required(p["title"], 200),
                "date": d,
                "start": start,
                "end": end,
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
    elif op == "note_save":
        record = lookup(s["notes"], p["id"]) if p.get("id") else None
        attachments, upload_change = note_uploads(record, p)
        new_tasks = [task(t, members=members) for t in p.get("tasks", [])]
        for t in new_tasks:
            submission(t, False)
        note = {
            "id": record["id"] if record else uid(),
            "title": required(p["title"], 200),
            "body": text(p.get("body", ""), 16000) if attachments else required(p["body"], 16000),
            "author": record["author"] if record else who,
            "date": date(p.get("date") or (record["date"] if record else today().isoformat())),
        }
        if attachments:
            note["attachments"] = attachments
        if record:
            note["original_body"] = record.get("original_body", record["body"])
            s["notes"][s["notes"].index(record)] = note
        else:
            s["notes"].append(note)
        s["tasks"].extend(new_tasks)
    elif op == "note_delete":
        note = lookup(s["notes"], p["id"])
        s["notes"].remove(note)
        upload_change = [UploadChange(f["id"]) for f in note.get("attachments", [])]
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
            name, content = read_upload(p)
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


def create_note_tasks(state, payload):
    """Validate the whole batch first; a retry of the same preview is a no-op."""
    note = lookup(state['notes'], payload.get('noteId'))
    batch_id = payload.get('batchId')
    if not isinstance(batch_id, str) or not re.fullmatch(r'[a-f0-9]{32}', batch_id):
        raise ValueError('업무 생성 요청을 확인하세요.')
    key = f"{note['id']}:{batch_id}"
    completed = state.get('noteTaskBatches', [])
    if key in completed:
        return
    drafts = payload.get('tasks')
    if not isinstance(drafts, list) or not 1 <= len(drafts) <= 20 or any(not isinstance(d, dict) for d in drafts):
        raise ValueError('한 번에 1~20개 업무를 생성할 수 있습니다.')
    prefix = f'note-ai:{key}:'
    if any(t.get('source', '').startswith(prefix) for t in state['tasks']):
        return
    new = [task({
        'name': draft.get('name'), 'note': draft.get('description', ''), 'person': draft.get('person', ''),
        'due': draft.get('due', ''), 'status': '할 일', 'source': prefix + str(i),
    }, members=state['members']) for i, draft in enumerate(drafts)]
    state['tasks'].extend(new)
    state['noteTaskBatches'] = [*completed[-127:], key]
    state['revision'] += 1
