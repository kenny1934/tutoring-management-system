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
    for offset, tutor, name in [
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
