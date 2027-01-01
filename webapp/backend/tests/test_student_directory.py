from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from auth.dependencies import get_current_user
from database import get_db
from models import Enrollment, Student, Tutor
from routers import enrollments, students
from services import student_directory


@pytest.fixture
def directory(db_session, monkeypatch):
    app = FastAPI()
    app.include_router(students.router)
    app.include_router(enrollments.router)
    monkeypatch.setattr(enrollments, "hk_now", lambda: SimpleNamespace(date=lambda: date(2027, 1, 4)))
    monkeypatch.setattr(enrollments, "billing_today", lambda day: day)
    tutors = [Tutor(id=i, tutor_name=name, user_email=f"{i}@example.test", role="Tutor")
              for i, name in enumerate(["Avery", "Lucas", "Nathan"], 1)]
    db_session.add_all(tutors)
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_current_user] = lambda: tutors[0]
    monkeypatch.setattr(students, "is_office_ip", lambda *args: False)
    monkeypatch.setattr(students, "hk_now", lambda: SimpleNamespace(date=lambda: date(2027, 1, 4)))
    for sid in range(1, 6):
        db_session.add(Student(id=sid, student_name=f"Student {sid}", school="A, B" if sid == 1 else "C",
                               grade="F2" if sid < 3 else "F3", home_location="MSB", phone="12345678"))
    db_session.flush()

    def add(sid, tutor, days, status="Paid"):
        db_session.add(Enrollment(student_id=sid, tutor_id=tutor, lessons_paid=4,
                                  first_lesson_date=date(2027, 1, 4) + timedelta(days=days),
                                  payment_status=status, enrollment_type="Regular"))

    add(1, 1, -7)
    add(1, 2, 0, "Pending Payment")
    add(1, 3, 28)
    add(2, 2, -70)
    add(3, 2, 14)
    add(4, 2, -1, "Cancelled")
    db_session.commit()
    with TestClient(app) as client:
        yield client


def test_second_tutor_before_pagination_and_all_current_classes(directory):
    response = directory.get("/students?include_overview=true&current_tutor_id=2&limit=1")
    assert response.status_code == 200
    row, = response.json()
    assert row["id"] == 1
    assert row["phone"] is None
    assert row["contacts"] is None
    assert [c["tutor_name"] for c in row["overview"]["classes"]] == ["Avery", "Lucas"]
    assert row["overview"]["next_start"] == "2027-02-01"
    assert directory.get("/students?current_tutor_id=2&offset=1").json() == []


def test_participation_before_pagination_and_multiple_choices(directory, monkeypatch):
    monkeypatch.setattr(student_directory, "participation_states_for_students",
                        lambda *args, **kw: {1: "Paused", 2: "Left"})
    monkeypatch.setattr(student_directory, "continuations",
                        lambda *args, **kw: {i: SimpleNamespace(terminated=True) for i in (1, 3)})
    query = "/students?include_overview=true&grades=F2&grades=F3&schools=A%2C%20B&schools=C"
    paused, = directory.get(query + "&participation=Paused&limit=1").json()
    assert paused["id"] == 1
    assert paused["overview"]["participation"] == "Paused"
    rows = directory.get(query + "&participation=Terminated").json()
    assert [row["id"] for row in rows] == [3, 2]
    assert rows[0]["overview"]["classes"] == []
    assert rows[0]["overview"]["next_start"] == "2027-01-18"
    assert rows[1]["overview"]["next_start"] is None
    assert [r["id"] for r in directory.get(query + "&participation=Active").json()] == [5, 4]
    assert directory.get("/students?participation=Other").status_code == 422


def test_dated_pause_and_report_return(directory, db_session, monkeypatch):
    from datetime import datetime
    from makeup_models import MakeupParticipation, MakeupParticipationEvent
    from models import TerminationRecord
    from services.makeup_entitlement import POLICY

    monkeypatch.setenv("MAKEUP_ENTITLEMENT_STORAGE_ENABLED", "true")
    db_session.add(TerminationRecord(student_id=2, year=2026, quarter=4,
                                     updated_at=datetime(2026, 12, 20), count_as_terminated=True))
    db_session.add(MakeupParticipation(id=1, student_id=1, academic_start=POLICY.academic_start, version=2))
    db_session.flush()
    for version, state, day in [(1, "Paused", 3), (2, "Active", 5)]:
        db_session.add(MakeupParticipationEvent(
            id=str(version), participation_id=1, version=version, status=state,
            effective_on=date(2027, 1, day), reason="test", idempotency_key=str(version),
            payload_hash="test", review_hash="test", snapshot={}, result={}, actor_name="Staff",
        ))
    db_session.commit()
    assert [r["id"] for r in directory.get("/students?participation=Paused").json()] == [1]
    url = "/students?participation=Terminated"
    assert [r["id"] for r in directory.get(url).json()] == [2]
    db_session.add(Enrollment(student_id=2, tutor_id=2, lessons_paid=4, first_lesson_date=date(2027, 1, 7),
                              payment_status="Paid", enrollment_type="Regular"))
    db_session.commit()
    assert directory.get(url).json() == []


def test_one_time_uses_actual_schedule(directory, db_session):
    from models import SessionLog

    course = Enrollment(student_id=5, tutor_id=3, lessons_paid=1, first_lesson_date=date(2026, 12, 14),
                        payment_status="Paid", enrollment_type="One-Time")
    db_session.add(course)
    db_session.flush()
    for day, status in [(4, "Scheduled"), (10, "Cancelled")]:
        db_session.add(SessionLog(student_id=5, tutor_id=3, enrollment_id=course.id,
                                  session_date=date(2027, 1, day), session_status=status))
    db_session.commit()
    row, = directory.get("/students?current_tutor_id=3&include_overview=true").json()
    assert row["id"] == 5
    assert row["overview"]["classes"][0]["end"] == "2027-01-04"


@pytest.fixture
def shared_ids(directory, db_session):
    for sid, code in enumerate(["1383", "1383", "13830", "91383", "138"], 1):
        row = db_session.get(Student, sid)
        row.school_student_id = code
        if sid == 2:
            row.home_location = "MSA"
        if sid == 5:
            row.phone = "00001383"
    db_session.commit()
    return directory


def test_id_branch_intersects_scope_and_excludes_phone_and_partial_ids(shared_ids):
    url = "/students?search=1383&id_branch=MSB"
    assert [r["id"] for r in shared_ids.get(url).json()] == [1]
    assert shared_ids.get(url + "&location=MSA").json() == []
    assert shared_ids.get(url + "&grade=F3").json() == []
    assert shared_ids.get("/students?id_branch=MSB").json() == []
    assert shared_ids.get("/students?search=13%25&id_branch=MSB").json() == []
    assert [r["id"] for r in shared_ids.get("/students?search=1383&id_branch=MSA").json()] == [2]


def test_directory_id_order_and_phone_scope_across_pages(shared_ids, db_session, monkeypatch):
    url = "/students?search=1383&rank_id_matches=true&limit=2"
    assert [r["id"] for r in shared_ids.get(url).json()] == [2, 1]
    assert [r["id"] for r in shared_ids.get(url + "&offset=2").json()] == [4, 3]
    assert shared_ids.get(url + "&offset=4").json() == []
    assert [r["id"] for r in shared_ids.get(url + "&sort_order=asc").json()] == [1, 2]
    # Existing pickers retain their requested ordering.
    assert [r["id"] for r in shared_ids.get("/students?search=1383&limit=2").json()] == [4, 3]

    # SQLite has no JSON_SEARCH. No contact in this fixture matches the query.
    connection = db_session.connection().connection.driver_connection
    connection.create_function("json_search", 5, lambda *args: None)
    monkeypatch.setattr(students, "is_office_ip", lambda *args: True)
    try:
        assert [r["id"] for r in shared_ids.get(url + "&offset=4").json()] == [5]
        assert [r["id"] for r in shared_ids.get(url + "&id_branch=MSB").json()] == [1]
    finally:
        connection.create_function("json_search", 5, None)


def test_roster_includes_parallel_and_future_classes_separately(directory, db_session):
    db_session.query(Enrollment).update({"location": "MSB"})
    db_session.add_all([
        Enrollment(student_id=1, tutor_id=1, lessons_paid=4, first_lesson_date=date(2026, 12, 14),
                   payment_status="Paid", enrollment_type="Regular", location="MSA"),
        Enrollment(student_id=5, tutor_id=1, lessons_paid=4, first_lesson_date=None,
                   payment_status="Pending Payment", enrollment_type="Regular", location="MSB"),
        Enrollment(student_id=2, tutor_id=2, lessons_paid=4, first_lesson_date=date(2026, 12, 13),
                   payment_status="Paid", enrollment_type="Regular", location="MSB"),
        Enrollment(student_id=4, tutor_id=1, lessons_paid=1, first_lesson_date=date(2027, 1, 4),
                   payment_status="Paid", enrollment_type="Trial", location="MSB"),
    ])
    db_session.commit()
    url = "/enrollments/class-roster"
    response = directory.get(url)
    assert response.status_code == 200
    rows = response.json()
    assert sorted((r["student_id"], r["tutor_id"], r["upcoming"]) for r in rows) == [
        (1, 1, False), (1, 1, False), (1, 2, False), (1, 3, True), (3, 2, True), (5, 1, True)
    ]
    final, = directory.get(url + "?tutor_id=1&location=MSA").json()
    assert final["effective_end_date"] == "2027-01-04"
    assert final["home_location"] == "MSB"
    assert directory.get(url + "?tutor_id=2&location=MSA").json() == []
