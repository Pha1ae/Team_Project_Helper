"""Built-in project fixtures and the one-time HISNet presentation update."""

import datetime as dt

from .config import END, MEMBERS, START
from .domain import task, today, uid
from .store import empty_project


def seed():
    return {
        "revision": 0,
        "members": MEMBERS,
        "tasks": [
            task(
                {
                    "name": "설문 문항 작성",
                    "person": MEMBERS[0],
                    "due": "2026-12-04",
                    "status": "완료",
                    "checks": [{"title": "문항 검토", "done": True}],
                }
            ),
            task(
                {
                    "name": "응답 데이터 분석",
                    "person": MEMBERS[1],
                    "due": "2026-12-08",
                    "status": "진행 중",
                    "note": "중복 응답 제거 및 그래프 작성",
                    "checks": [
                        {"title": "중복 응답 제거", "done": True},
                        {"title": "그래프 작성", "done": False},
                    ],
                }
            ),
            task(
                {
                    "name": "최종 보고서 작성",
                    "person": MEMBERS[2],
                    "due": "2026-12-10",
                    "note": "통계 결과 반영",
                }
            ),
            task(
                {
                    "name": "발표 자료 제작",
                    "person": MEMBERS[3],
                    "due": "2026-12-14",
                    "note": "보고서와 수치 일치 확인",
                }
            ),
        ],
        "templates": {},
        "overrides": {},
        "meetings": [],
        "notes": [
            {
                "id": uid(),
                "title": "조사 범위 확정",
                "body": "재학생 150명 대상으로 식당 만족도를 조사한다. 통계 자료를 보고서와 발표에 활용한다.",
                "author": MEMBERS[0],
                "date": "2026-12-01",
            }
        ],
        "files": [
            {
                "id": uid(),
                "title": "설문 응답 데이터 (예시)",
                "kind": "link",
                "url": "https://sheets.google.com/",
                "group": "sample-data",
                "note": "예시 링크 · Google Sheets",
                "author": MEMBERS[1],
                "created": "2026-12-03T09:00:00+09:00",
                "name": "",
            }
        ],
        "reminders": [],
        "brief": None,
    }


HISNET_MEMBERS = ("안성현", "배권우")
HISNET_REPORT_ID = "08b0b3da2cfa49babe5f934b25196667"
HISNET_CONTEXT = (
    "공학설계입문 중간 과제: 학생과 공지 게시자를 위한 HISNet 공지 탐색·판단 개선. "
    "학생 인터뷰와 직접 검색에서 정확한 키워드 의존과 신청 대상·마감일 확인 비용이 드러났다. "
    "최종안은 Concept A(시맨틱 검색, 세부 분류, D-day 및 종료 공지 보관)이다. "
    "보고서와 Figma 프로토타입까지 제작했으며 실제 서비스 개발과 정량 검증은 미완료다. "
    "검색 95%, 분류 99%, 진행 중 표시 98%, 개인 맞춤 95%는 목표이지 측정값이 아니다. "
    "다음 단계: HISNet 연동 가능성과 개발 기간·비용을 확인하고, 발견과 판단 중 어느 쪽이 "
    "더 큰 불편인지 비교한다. 검색·분류 정확도, 영어 접근성, 탐색 시간과 만족도를 측정한다. "
    "표시된 미기록 날짜와 후속 업무 분담은 데모용이다."
)


def seed_hisnet():
    state = empty_project()
    first, second = HISNET_MEMBERS
    state["members"] = list(HISNET_MEMBERS)

    def work(owner, title, checks, *, due="", note="", done=True):
        if due:
            note += (" " if note else "") + "마감일은 데모용입니다."
        return task({
            "name": title, "person": owner, "due": due, "note": note,
            "status": "완료" if done else "할 일",
            "checks": [{"title": check, "done": done} for check in checks],
        }, members=HISNET_MEMBERS)

    state["tasks"] = [
        work(first, "현재 신청 가능한 교내 활동 조사", [
            "모집 중인 행사·장학금 직접 검색", "신청 대상과 마감일을 목록에서 확인할 수 있는지 기록",
            "본문을 다시 열어야 했던 사례 정리",
        ], note="실제 조사 기간: 2026-10-20~10-23."),
        work(second, "게시판 분류 및 탐색 구조 조사", [
            "게시판 카테고리와 이동 경로 비교", "행사명을 모를 때와 정확한 검색어가 있을 때의 탐색 비교",
            "학생의 검색 목적과 게시판 분류가 어긋나는 사례 정리",
        ], note="실제 조사 기간: 2026-10-20~10-23."),
        work(first, "학생 인터뷰 및 조사 결과 통합", [
            "최근 공지 탐색 경험 인터뷰", "검색 과정에서 막힌 지점 기록",
            "발견 문제와 신청 가능 여부 판단 문제를 구분",
        ], note="두 조원이 공동 수행. 카드 담당자는 데모 표시용."),
        work(first, "사용자 요구 및 기능 정의", [
            "정확한 검색어 없이 관련 공지를 찾고 신청 가능 여부를 판단하는 요구 정리",
            "필수 요구사항: 검색 정확도 95%, 카테고리 분류 정확도 99%",
            "진행 중 표시 98%, 개인 맞춤 일치율 95%를 검증 전 목표로 구분",
        ], due="2026-10-27", note="공동 설계 작업. 카드 담당자는 데모 표시용."),
        work(first, "Morphological Chart 및 설계 대안 정리", [
            "A 시맨틱 검색, B AI 기반, C 복수 해시태그 비교",
            "공지 제목·게시자·카테고리·신청 대상·게시 기간·마감일·장소·링크를 공통 등록 필드로 정리",
        ], due="2026-10-29", note="설계 대안은 공동 논의. 발표 담당: 안성현."),
        work(second, "Decision Matrix 및 최종안 선정", [
            "검색 35%, 탐색 25%, 유효 공지 20%, 유지 가능성 20%로 평가",
            "A 4.55(PASS), B 4.10(FAIL), C 4.30(PASS) 기록",
            "A 선정 근거와 카테고리 관리·모델 유지 비용 정리",
        ], due="2026-10-30", note="공동 평가. 평가와 최종안 발표 담당: 배권우."),
        work(second, "Figma 프로토타입 및 최종 보고서 정리", [
            "Concept A 기반 공지 검색·탐색 화면 제작",
            "문제 정의, 사용자 조사, 요구사항, 대안 평가 및 최종안을 보고서로 정리",
            "프로토타입과 실제 서비스 구현·검증의 범위를 구분",
        ], due="2026-11-04", note="팀 결과물. 카드 담당자는 데모 표시용."),
        work(first, "발표 준비: 문제·요구·대안", [
            "Problem & Need (1분)", "Functions & Requirements (1분 10초)",
            "Means & Alternatives (1분 20초)",
        ], due="2026-11-06", note="실제 발표 분담. 발표 준비 상태를 반영하며 발표일은 확정하지 않음."),
        work(second, "발표 준비: 평가·최종안·회고", [
            "Evaluation & Trade-offs (1분)", "Final Concept & Rationale (1분)",
            "Reflection / AI Use (1분)", "발표 예상 질문 정리",
        ], due="2026-11-06", note="실제 발표 분담. 발표 준비 상태를 반영하며 발표일은 확정하지 않음."),
        work(second, "HISNet 연동 및 구현 비용 검토", [
            "기존 HISNet과의 기술적 연동 가능성 확인", "개발 기간과 운영·유지 비용 추정",
        ], note="미해결 사항. 후속 담당은 데모용이며 실제 배정은 미정.", done=False),
        work(second, "시맨틱 검색 및 분류 정확도 검증", [
            "한국어·영어 질의와 정답 카테고리 기준표 구성", "검색 95%, 분류 99% 목표를 실제 측정값과 비교",
            "진행 중 표시와 개인 맞춤 정확도도 별도로 측정",
        ], note="미해결 사항. 후속 담당은 데모용이며 성능은 아직 미검증.", done=False),
        work(first, "정보 발견·판단 및 접근성 사용성 검증", [
            "발견과 판단 흐름의 불편을 각각 비교", "외국인 학생의 영어 정보 접근성 확인",
            "탐색 시간 및 만족도 측정",
        ], note="미해결 사항. 후속 담당은 데모용이며 실제 배정은 미정.", done=False),
    ]

    def stage(title, date, owner, body, recorded=False):
        date_note = (
            "10/23은 조사 결과 기록일이며 별도 회의 개최 여부는 확인되지 않음."
            if recorded else "표시 날짜는 단계 구분을 위한 데모용이며 실제 회의일은 미기록."
        )
        return {
            "id": uid(), "title": title, "body": date_note + "\n\n" + body,
            "author": owner, "date": date,
        }

    state["notes"] = [
        stage("01 · 주제 선정과 조사 계획", "2026-10-19", second,
              "교내 공지와 행사가 홈페이지·카카오톡·실물 게시판에 분산돼 있다. 정확한 키워드 의존, "
              "제목만으로 대상과 마감 판단이 어려운 점, 게시판 분류 불일치를 가설로 세웠다. "
              "안성현은 모집 현황과 신청 가능 여부, 배권우는 카테고리와 탐색 경로를 조사한다. 인터뷰와 결과 정리는 공동 수행."),
        stage("02 · 10/23 사용자 조사 결과", "2026-10-23", first,
              "10/20~10/23 학생 인터뷰와 HISNet 직접 검색을 진행했다. 정확한 검색어가 없으면 찾기 어려웠고, "
              "신청 가능한 행사를 찾으려면 공지를 하나씩 열어야 했다. 여러 조건 조합도 어려웠다. "
              "발견과 유효성 판단 문제가 모두 관찰됐으나 어느 쪽이 더 큰 불편인지는 판단하지 못했다.", recorded=True),
        stage("03 · 사용자 요구 및 설계 대안", "2026-10-27", first,
              "목표는 관련 정보를 발견하고 신청 대상과 현재 유효성을 빠르게 판단하는 것이다. "
              "검색 95%, 분류 99%를 필수 설계 목표로 잡았다. 진행 중 표시 98%, 개인 맞춤 95%도 목표이며 측정값이 아니다. "
              "Morphological Chart를 바탕으로 A(시맨틱 검색), B(AI 중심), C(복수 해시태그)를 구성했다."),
        stage("04 · Decision Matrix와 Concept A 선정", "2026-10-30", second,
              "검색 35%·탐색 25%·유효 공지 20%·유지 20%. A 4.55(PASS), B 4.10(FAIL), C 4.30(PASS). "
              "A의 시맨틱 검색, 세부 카테고리, D-day 정렬과 종료 공지 보관을 채택했다. "
              "카테고리 관리와 모델 운영 비용은 남은 절충점이다. 점수는 설계 대안 평가이며 성능 실측이 아니다."),
        stage("05 · 결과물 및 발표 준비", "2026-11-06", second,
              "Concept A 기반 Figma 프로토타입과 보고서를 정리했다. 안성현은 문제·기능 및 요구·대안, "
              "배권우는 평가·최종안·회고 및 AI 사용을 발표한다. 실제 개발과 효과 검증은 범위 밖이었다. "
              "연동·비용, 정확도, 영어 접근성, 발견과 판단의 우선순위, 탐색 시간과 만족도 검증은 후속 과제로 남겼다."),
    ]
    # Resource timestamps are demo metadata, not the creation dates of originals.
    created = "2026-11-06T09:00:00+09:00"
    figma = uid()
    state["files"] = [
        {"id": figma, "title": "HISNet 개선 UI 프로토타입", "kind": "link", "group": figma,
         "url": "https://www.figma.com/design/yWkOv1I6i3nQGhe9BQ15KP/%EC%A0%9C%EB%AA%A9-%EC%97%86%EC%9D%8C?node-id=12-2161&t=Ahlh7z84A2grtJh7-0",
         "note": "Concept A 기반 Figma 화면. 표시 등록일은 데모용.", "author": second, "created": created, "name": ""},
        {"id": HISNET_REPORT_ID, "title": "Campus Design Challenge 최종 보고서", "kind": "file",
         "group": HISNET_REPORT_ID, "url": "", "note": "팀 원본 PDF. 표시 등록일은 데모용.",
         "author": first, "created": created, "name": "Campus Design Challenge.pdf"},
    ]
    state["brief"] = {"text": HISNET_CONTEXT, "created": created}
    return state


def add_hisnet_demo(state):
    """Fill only recognizably untouched demo tasks; never replace user records."""
    if state.get("has_presentation_demo"):
        return False
    today_date = today()
    demo_deadlines = {
        "HISNet 연동 및 구현 비용 검토": 2,
        "시맨틱 검색 및 분류 정확도 검증": 4,
        "정보 발견·판단 및 접근성 사용성 검증": 3,
    }
    completion_samples = {
        "사용자 요구 및 기능 정의": ("2026-10-27", "2026-10-27T18:00:00+09:00"),
        "Decision Matrix 및 최종안 선정": ("2026-10-30", "2026-10-31T10:00:00+09:00"),
    }
    expected = {t["name"]: t for t in seed_hisnet()["tasks"]}
    for task_record in state["tasks"]:
        title = task_record["name"]
        original = expected.get(title)
        if not original or any(task_record.get(k) != original[k] for k in ("person", "note", "status", "due", "checks")):
            continue
        if title in demo_deadlines:
            task_record["due"] = (today_date + dt.timedelta(days=demo_deadlines[title])).isoformat()
            task_record["note"] += " 표시 마감일은 데모용."
        if title in completion_samples and not task_record.get("submitted_at"):
            deadline, submitted_at = completion_samples[title]
            task_record.update(submitted_at=submitted_at, submitted_due=deadline, submitted_demo=True)
    monday = today_date - dt.timedelta(days=today_date.weekday())
    week_end = monday + dt.timedelta(days=6)
    if not any(monday.isoformat() <= m["date"] <= week_end.isoformat() for m in state["meetings"]):
        demo_date = min(week_end, END) if START <= today_date <= END else today_date
        state["meetings"].append({
            "id": uid(), "title": "HISNet 후속 검증 준비 (데모)", "date": demo_date.isoformat(),
            "start": 19, "end": 19.5, "author": HISNET_MEMBERS[0], "attendance": {},
            "location": "도서관 스터디룸 (데모)", "preparation": "Figma 화면과 검색 정확도 검증용 사례 2개 준비.",
        })
    state["has_presentation_demo"] = True
    return True
