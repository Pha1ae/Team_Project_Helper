"""Validation and shared project data rules."""

import datetime as dt
import re
import uuid

from .config import END, MEMBERS, START


def uid():
    return uuid.uuid4().hex


def now():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(
        timespec="seconds"
    )


def today():
    return dt.date.fromisoformat(now()[:10])


def text(v, limit=4000):
    if not isinstance(v, str) or len(v) > limit:
        raise ValueError("텍스트 형식 또는 길이를 확인하세요.")
    return v.strip()


def required(v, limit=4000):
    v = text(v, limit)
    if not v:
        raise ValueError("필수 항목을 입력하세요.")
    return v


def member(v, members=MEMBERS):
    if v not in members:
        raise ValueError("팀원을 선택하세요.")
    return v


def date(v, optional=False):
    if optional and not v:
        return ""
    if not isinstance(v, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        raise ValueError("날짜 형식을 확인하세요.")
    return dt.date.fromisoformat(v).isoformat()


def clock_hour(v):
    value = str(v)
    if re.fullmatch(r"\d{1,2}:(?:00|15|30|45)", value):
        h, minute = map(int, value.split(":"))
        return h if not minute else h + minute / 60
    if not re.fullmatch(r"\d{1,2}(?:\.(?:0|25|5|75))?", value):
        raise ValueError("15분 단위 시간을 선택하세요.")
    number = float(value)
    return int(number) if number.is_integer() else number


def quarter_hours(start=8, end=22):
    return [i // 4 if i % 4 == 0 else i / 4 for i in range(int(start * 4), int(end * 4))]


def slot(s, weekly=False):
    a, b = s.split("|")
    h = clock_hour(b)
    if not 8 <= h < 22:
        raise ValueError("시간 범위 오류")
    if weekly:
        if not 0 <= int(a) < 7:
            raise ValueError("요일 오류")
        return f"{int(a)}|{h}"
    if not START <= dt.date.fromisoformat(date(a)) <= END:
        raise ValueError("학기 범위 오류")
    return f"{a}|{h}"


def task(o, old=None, members=MEMBERS):
    status = o.get("status", "할 일")
    if status not in ["할 일", "진행 중", "완료"]:
        raise ValueError("상태 오류")
    checks = o.get("checks", old.get("checks", []) if old else [])
    if not isinstance(checks, list) or len(checks) > 40:
        raise ValueError("체크리스트 오류")
    checks = [
        {"title": required(c["title"], 250), "done": bool(c.get("done"))}
        for c in checks
    ]
    if status == "완료":
        checks = [dict(c, done=True) for c in checks]
    elif "status" not in o and "checks" in o and checks and all(c["done"] for c in checks):
        status = "완료"
    result = {
        "id": old["id"] if old else uid(),
        "name": required(o["name"], 200),
        "person": "" if o["person"] == "" else member(o["person"], members),
        "due": date(o.get("due", ""), True),
        "note": text(o.get("note", "")),
        "status": status,
        "checks": checks,
        "source": old.get("source", "") if old else text(o.get("source", ""), 100),
    }


    if status == "완료" and old and old["status"] == "완료":
        for key in ("submitted_at", "submitted_due", "submitted_demo"):
            if key in old:
                result[key] = old[key]
    return result


def submission(task, was_complete):
    if task["status"] == "완료":
        if not was_complete:
            task.update(submitted_at=now(), submitted_due=task["due"])
    else:
        for key in ("submitted_at", "submitted_due", "submitted_demo"):
            task.pop(key, None)


def lookup(items, i):
    for x in items:
        if x["id"] == i:
            return x
    raise ValueError("항목을 찾을 수 없습니다. 새로고침하세요.")


def effective(s, m, k):
    d, h = k.split("|")
    base = f"{dt.date.fromisoformat(d).weekday()}|{h}"
    return s["overrides"].get(m, {}).get(k, base in s["templates"].get(m, []))
