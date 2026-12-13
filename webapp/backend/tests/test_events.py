"""Tests for the interface-event recorder.

The point of this table is to answer "did anybody actually see this" later, so
the tests care about two things above all: a key nobody allowlisted never
lands, and an event that says it should count once really does count once even
when the page sends it on every render.
"""
import pytest
from fastapi.testclient import TestClient

from constants import today_hk
from main import app
from models import FeatureEvent, Tutor
from auth.dependencies import get_current_user
from tests.helpers import make_auth_token

AUTH_COOKIE = {"access_token": make_auth_token(99)}


@pytest.fixture(autouse=True)
def _as_tutor():
    app.dependency_overrides[get_current_user] = lambda: Tutor(
        id=99, user_email="me@example.com", tutor_name="Me", role="Tutor",
        is_active_tutor=True,
    )
    yield
    app.dependency_overrides.pop(get_current_user, None)


def _post(client, events):
    return client.post("/api/events", json={"events": events}, cookies=AUTH_COOKIE)


def test_records_allowlisted_events(client: TestClient, db_session):
    resp = _post(client, [
        {"event_key": "school_progress.shown", "entity_type": "session",
         "entity_id": 12, "context": {"school": "SRL-E"}},
        {"event_key": "school_progress.expanded", "entity_type": "session",
         "entity_id": 12},
    ])
    assert resp.status_code == 200
    assert resp.json()["recorded"] == 2
    rows = db_session.query(FeatureEvent).all()
    assert {r.event_key for r in rows} == {
        "school_progress.shown", "school_progress.expanded"}
    assert all(r.tutor_id == 99 and r.event_day is not None for r in rows)


def test_unknown_key_fails_the_batch(client: TestClient, db_session):
    resp = _post(client, [
        {"event_key": "school_progress.shown"},
        {"event_key": "school_progress.invented"},
    ])
    assert resp.status_code == 400
    assert "school_progress.invented" in resp.json()["detail"]
    assert db_session.query(FeatureEvent).count() == 0


def test_dedupe_key_lands_once(client: TestClient, db_session):
    event = {"event_key": "school_progress.shown", "dedupe_key": "sp-shown:12"}
    assert _post(client, [event]).json()["recorded"] == 1
    assert _post(client, [event]).json()["recorded"] == 0
    assert db_session.query(FeatureEvent).count() == 1
    # The tutor and the office's day are added server-side, so one person
    # cannot suppress another's event by guessing their key, and "once a day"
    # does not depend on the browser's clock.
    stored = db_session.query(FeatureEvent).first()
    assert stored.dedupe_key == f"99:sp-shown:12:{today_hk().isoformat()}"


def test_a_key_repeated_in_one_batch_lands_once(client: TestClient, db_session):
    """And does not take the rest of the batch down with it."""
    resp = _post(client, [
        {"event_key": "school_progress.shown", "dedupe_key": "sp-shown:12"},
        {"event_key": "school_progress.shown", "dedupe_key": "sp-shown:12"},
        {"event_key": "school_progress.expanded", "dedupe_key": "sp-expanded:12"},
    ])
    assert resp.json()["recorded"] == 2
    assert db_session.query(FeatureEvent).count() == 2


def test_undeduped_events_repeat(client: TestClient, db_session):
    event = {"event_key": "school_progress.answered_unsure"}
    _post(client, [event])
    _post(client, [event])
    assert db_session.query(FeatureEvent).count() == 2


def test_batch_size_is_capped(client: TestClient):
    resp = _post(client, [{"event_key": "school_progress.shown"}] * 21)
    assert resp.status_code == 422


def test_the_ask_keys_the_strip_sends_are_all_allowed():
    """The budget counts these keys, so a rename must not silently drop one."""
    from routers.curriculum import ASK_EVENT_KEYS
    from routers.events import ALLOWED_EVENT_KEYS

    assert set(ASK_EVENT_KEYS) <= ALLOWED_EVENT_KEYS


def test_search_counts_only_categories(client, db_session):
    keys = ["search.open.sidebar", "search.select.student", "search.results.records.empty"]
    assert _post(client, [{"event_key": key} for key in keys]).json() == {"recorded": 3}
    for extra in [{"context": {"term": "private"}}, {"entity_id": 2},
                  {"entity_type": "student"}, {"dedupe_key": "private"}]:
        assert _post(client, [{"event_key": keys[0], **extra}]).status_code == 400
    assert db_session.query(FeatureEvent).count() == 3


def _usage(client, role, days=7, headers=None):
    app.dependency_overrides[get_current_user] = lambda: Tutor(id=99, role=role)
    return client.get(f"/api/events/search-usage?days={days}", cookies=AUTH_COOKIE, headers=headers or {})


def test_usage_counts_accounts_once_and_limits_results_to_the_selected_days(client, db_session, monkeypatch):
    from datetime import date, timedelta
    from routers import events
    today = date(2027, 1, 5)
    monkeypatch.setattr(events, "today_hk", lambda: today)
    db_session.add_all(Tutor(id=i, user_email=f"{i}@example.com", tutor_name="Staff", role="Tutor",
                             is_active_tutor=i != 67) for i in range(61, 68))
    for offset, tutor, name in [
        (0, 67, "search.open.sidebar"), (0, 67, "search.select.student"),
        (7, 61, "search.open.sidebar"), (6, 62, "search.open.sidebar"),
        (0, 62, "search.open.sidebar"), (0, 62, "search.open.mobile"),
        (0, 63, "search.open.keyboard"), (0, 64, "search.open.return"),
        (0, 65, "school_progress.shown"), (0, 62, "search.select.suggestion"),
        (0, 62, "search.select.student"), (0, 62, "search.results.records.empty"),
        (0, 62, "search.results.courseware.matched"), (0, 63, "search.dismissed"),
        (-1, 66, "search.open.mobile"),
    ]:
        db_session.add(FeatureEvent(tutor_id=tutor, event_day=today - timedelta(days=offset), event_key=name))
    db_session.commit()
    response = _usage(client, "Supervisor")
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    data = response.json()
    assert data["sources"] == {"sidebar": 2, "keyboard": 1, "mobile": 1}
    assert data["staff"] == 2 and data["returns"] == 1 and data["dismissed"] == 1
    assert len(data["daily"]) == 7
    assert data["daily"][0] == {"day": "2026-12-30", "opens": 1, "staff": 1}
    assert data["daily"][1] == {"day": "2026-12-31", "opens": 0, "staff": 0}
    assert data["daily"][-1] == {"day": "2027-01-05", "opens": 3, "staff": 2}
    assert data["selections"]["suggestion"] == data["selections"]["student"] == 1
    assert data["results"]["records"] == {"empty": 1, "matched": 0}
    assert data["results"]["courseware"] == {"empty": 0, "matched": 1}
    assert "tutor_id" not in response.text
    assert _usage(client, "Admin", 30).json()["staff"] == 3


def test_usage_has_no_invented_pre_launch_days(client, monkeypatch):
    from routers import events
    monkeypatch.setattr(events, "today_hk", lambda: events.SEARCH_START)
    data = _usage(client, "Super Admin", 90).json()
    assert data["daily"] == [{"day": "2026-12-13", "opens": 0, "staff": 0}]
    assert data["staff"] == 0
    assert _usage(client, "Admin", 8).status_code == 422


@pytest.mark.parametrize("role,headers", [
    ("Tutor", {"X-Effective-Role": "Admin"}), ("Guest", {}),
    ("Super Admin", {"X-Effective-Role": "Tutor"}),
])
def test_usage_requires_admin_view(client, role, headers):
    assert _usage(client, role, headers=headers).status_code == 403


def test_teaching_only_and_session_coverage(client, db_session):
    from datetime import timedelta
    from models import SessionLog, SessionExercise, LessonInk, HomeworkCompletion
    today = today_hk()
    for i, role in enumerate(["Tutor", "Admin", "Admin", "Supervisor", "Guest", "Tutor"], 1):
        db_session.add(Tutor(id=i, role=role, user_email=f"{i}@example.com", tutor_name="Private",
                             is_active_tutor=i != 3,
                             departure_effective_on={2: today, 6: today - timedelta(days=1)}.get(i)))
        for key in ("staff.active", "lesson.open", "lesson.open", "school_progress.shown"):
            db_session.add(FeatureEvent(tutor_id=i, event_day=today, event_key=key))
        db_session.add(SessionLog(id=i, tutor_id=i, student_id=i, session_date=today,
                                  session_status="Attended" if i != 2 else "Attended (Make-up)",
                                  performance_rating="⭐", notes="Private" if i == 1 else " "))
    db_session.add(SessionLog(id=7, tutor_id=1, student_id=1, session_date=today, session_status="Cancelled"))
    db_session.add(FeatureEvent(tutor_id=1, event_day=today - timedelta(days=7), event_key="staff.active"))
    for kind in ("CW", "Classwork", "Homework"):
        db_session.add(SessionExercise(session_id=1, exercise_type=kind, created_by="Private"))
    for i, status in enumerate(["Submitted", "Not Completed"], 1):
        db_session.add(HomeworkCompletion(current_session_id=i, student_id=i, completion_status=status))
        db_session.add(LessonInk(session_id=i, target_key="draft", page_index=0, updated_by="Private",
                                 strokes=[] if i == 1 else [{"x": 1}]))
    db_session.commit()
    url = "/api/events/teaching-usage"
    assert client.get(url, cookies=AUTH_COOKIE).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: Tutor(id=99, role="Supervisor")
    response = client.get(url, cookies=AUTH_COOKIE)
    assert response.status_code == 200
    assert "Private" not in response.text and "tutor_id" not in response.text
    data = response.json()
    assert data["eligible"] == data["staff"]["lesson.open"] == 2
    assert data["actions"]["lesson.open"] == 4
    assert data["tracking_start"] == str(today - timedelta(days=7))
    assert data["school_start"] == str(today)
    assert len(data["daily"]) == 7
    assert data["daily"][-1] == dict(day=str(today), active=2, shown=2, expanded=0)
    assert data["sessions"] == dict(attended=2, classwork=1, homework=1, reviewed=1, annotated=1, rated=2, notes=1)
    for metric, count in data["sessions"].items():
        result = client.get("/api/events/statistic", params={"metric": metric}, cookies=AUTH_COOKIE)
        assert result.status_code == 200
        detail = result.json()
        assert detail["total"] == sum(d["count"] for d in detail["daily"]) == count
        assert detail["base"] == (None if metric == "attended" else 2)
        assert detail["previous"] == 0
        assert all(person["active_days"] is None for person in detail["staff"])
        assert sum(detail["groups"]["Centre"].values()) == count
        if metric == "rated":
            assert detail["ratings"]["Centre"]["Unknown"] == {"★": 2}
        if metric == "classwork":
            assert detail["groups"]["Exercises per session"] == {"2": 1}
        if metric == "reviewed":
            assert detail["groups"]["Homework verdicts"] == {"Not Completed": 1}
    for metric in ("lesson.open", "eligible", "staff.active", "school_progress.shown"):
        result = client.get("/api/events/statistic", params={"metric": metric}, cookies=AUTH_COOKIE)
        assert result.headers["cache-control"] == "private, no-store"
        assert [person["name"] for person in result.json()["staff"]] == ["Private (#1)", "Private (#2)"]
        assert all(person["active_days"] == (None if metric == "eligible" else 1)
                   for person in result.json()["staff"])
        assert result.json()["total"] == (4 if metric == "lesson.open" else 2)
        assert "example.com" not in result.text


def test_daily_activity_is_server_deduped_and_category_only(client, db_session):
    event = {"event_key": "staff.active"}
    assert _post(client, [event, event]).json()["recorded"] == 1
    assert _post(client, [event]).json()["recorded"] == 0
    assert _post(client, [dict(event, entity_id=15)]).status_code == 400
    app.dependency_overrides[get_current_user] = lambda: Tutor(id=2, role="Admin", is_active_tutor=False)
    assert _post(client, [event, {"event_key": "lesson.open"}]).json()["recorded"] == 0


def test_search_detail_uses_the_same_people_and_days(client, db_session, monkeypatch):
    from datetime import date, timedelta
    from routers import events
    today = date(2027, 2, 1)
    monkeypatch.setattr(events, "today_hk", lambda: today)
    for i, name in enumerate(["Zoe", "Alex", "Excluded"], 1):
        db_session.add(Tutor(id=i, tutor_name=name, role="Tutor", user_email=f"{i}@example.com", is_active_tutor=i < 3))
    for i, offset, key in [(1, 0, "open.keyboard"), (1, 0, "open.sidebar"), (2, 0, "open.return"),
                           (2, 1, "open.mobile"), (2, 6, "open.sidebar"), (3, 0, "open.mobile"), (2, 8, "open.keyboard"),
                           (2, 0, "results.records.empty"), (1, 0, "results.courseware.matched")]:
        db_session.add(FeatureEvent(tutor_id=i, event_key="search." + key, event_day=today - timedelta(days=offset)))
    db_session.commit()
    url = "/api/events/statistic?metric="
    assert client.get(url + "eligible", cookies=AUTH_COOKIE).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: Tutor(id=99, role="Super Admin")
    assert client.get(url + "search.staff", cookies=AUTH_COOKIE, headers={"X-Effective-Role": "Tutor"}).status_code == 403
    def detail(key):
        return client.get(url + key, cookies=AUTH_COOKIE)
    assert detail("search.staff&day=2027-01-01").status_code == 422
    assert detail("private").status_code == 422
    data = detail("search.staff").json()
    assert data["total"] == 2 and data["previous"] == 1
    assert data["staff"] == [dict(name="Alex", active_days=2), dict(name="Zoe", active_days=1)]
    assert data["groups"]["Days used per person"] == {"1": 1, "2": 1}
    assert detail("search.staff&day=2027-02-01").json()["staff"] == [dict(name="Zoe", active_days=1)]
    assert detail("search.open").json()["total"] == 4
    assert detail("search.open&days=30").json()["staff"][0]["active_days"] == 3
    empty = detail("search.empty").json()
    assert (empty["total"], empty["base"], empty["staff"]) == (1, 2, [dict(name="Alex", active_days=1)])
