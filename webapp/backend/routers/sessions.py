"""
Sessions API endpoints.
Provides read-only access to session log data.
"""
import base64
import html as html_mod
import hmac
import json
from auth.jwt_handler import SECRET_KEY
import logging
import os
import re
import time
from urllib.parse import urlparse, quote
import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from utils.time_slots import same_time_slot, time_slot_matches
from sqlalchemy.orm import Session, joinedload
from utils.employment import sessions_after_last_day_clause, works_at
from utils.query_helpers import session_with_relations, get_handover_prospect
from sqlalchemy import func, or_, text, exists
from sqlalchemy.exc import SQLAlchemyError, IntegrityError
from typing import List, Optional
from datetime import date
from database import get_db
from billing.guards import assert_legacy_enrollments_mutable, lock_billing_session
from billing.schedules import prepare_schedule_change, finish_schedule_change
from models import SessionLog, Student, Tutor, SessionExercise, Holiday, ExamRevisionSlot, CalendarEvent, Enrollment, ExtensionRequest, SummerSession
from schemas import BulkTutorChangeRequest, BulkTutorChangeResponse, SessionResponse, DetailedSessionResponse, SessionExerciseResponse, UpcomingTestAlert, CalendarEventResponse, LinkedSessionInfo, ExerciseSaveRequest, RateSessionRequest, SessionUpdate, BulkExerciseAssignRequest, BulkExerciseAssignResponse, MakeupSlotSuggestion, StudentInSlot, ScheduleMakeupRequest, ScheduleMakeupResponse, CalendarEventCreate, CalendarEventUpdate, UncheckedAttendanceReminder, UncheckedAttendanceCount, AgedPendingMakeupsCount, ExerciseHistorySession, ExerciseHistoryResponse, HandoverProspectInfo
from datetime import date, timedelta, datetime, timezone
from constants import hk_now, today_hk, PENDING_MAKEUP_STATUSES, COMPLETED_STATUSES, ATTENDABLE_STATUSES
from services.attendance import mark_attended
from services.makeup_entitlement import assert_makeup_entitlement, eligibility_for_sessions, entitlement_enabled
from services.unlisted_lessons import fill_unlisted_lessons
from routers.homework import load_homework_to_check
from services.payment_dates import payment_due_dates
from utils.response_builders import build_session_response as _build_session_response, build_linked_session_info as _build_linked_session_info, batch_find_root_original_session_dates, batch_load_summer_slots, borrowed_lesson_number
from utils.rate_limiter import check_user_rate_limit
from utils.makeup_validators import (
    find_root_original_session as _find_root_original_session,
    validate_makeup_constraints,
    is_summer_session as _is_summer_session,
    assert_summer_reschedule_deadline as _assert_summer_reschedule_deadline,
)
from routers.summer_course import _effective_lesson_number
from collections import Counter
from auth.dependencies import get_current_user, get_session_with_owner_check, require_admin_write, reject_read_only, ADMIN_WRITE_ROLES

router = APIRouter()
logger = logging.getLogger(__name__)


def _verify_session_ownership(session: SessionLog, current_user: Tutor, action: str = "modify"):
    """Raise 403 if user doesn't own the session and isn't admin."""
    is_owner = session.tutor_id == current_user.id
    is_admin = current_user.role in ADMIN_WRITE_ROLES
    if not (is_owner or is_admin):
        raise HTTPException(status_code=403, detail=f"You can only {action} your own sessions")


# Fields a PATCH may carry and still count as a lesson-number-only edit.
_LESSON_NUMBER_FIELDS = frozenset({"lesson_number", "clear_lesson_number"})
_LESSON_NUMBER_ONLY_FIELDS = _LESSON_NUMBER_FIELDS | {"force_lesson_duplicate"}


def _is_lesson_number_only_update(request: SessionUpdate) -> bool:
    """True when the PATCH touches nothing beyond lesson_number (set or
    clear, optionally with the duplicate-override flag). Keyed off
    model_fields_set so a field added to SessionUpdate later can never
    silently ride through the ownership exemption."""
    provided = request.model_fields_set
    return (
        bool(provided & _LESSON_NUMBER_FIELDS)
        and provided <= _LESSON_NUMBER_ONLY_FIELDS
    )


@router.post("/sessions/bulk-change-tutor", response_model=BulkTutorChangeResponse)
def bulk_change_tutor(
    request: BulkTutorChangeRequest,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db),
):
    """Reassign selected sessions in one transaction, without other session edits.

    Do not call update_session here: its broader scheduling workflow can also
    change linked records. Only tutor_id and the existing audit fields are set.
    """
    from services.departure_guard import check_assignment

    tutor = db.query(Tutor).filter(Tutor.id == request.tutor_id).first()
    if tutor is None or not tutor.is_active_tutor:
        raise HTTPException(status_code=400, detail="Choose an active teaching tutor.")

    ids = sorted(set(request.session_ids))
    sources = db.query(SessionLog.id, SessionLog.student_id).filter(SessionLog.id.in_(ids)).all()
    missing = sorted(set(ids) - {row.id for row in sources})
    if missing:
        raise HTTPException(status_code=404, detail={
            "message": "Some selected sessions no longer exist. Refresh and select them again.",
            "session_ids": missing,
        })

    # Match the existing billing/entitlement lock order across students so two
    # overlapping batches acquire their locks in the same order.
    for source in sorted(sources, key=lambda row: (row.student_id or 0, row.id)):
        lock_billing_session(db, source.id)
    sessions = db.query(SessionLog).filter(SessionLog.id.in_(ids)).order_by(
        SessionLog.id
    ).populate_existing().with_for_update().all()
    if len(sessions) != len(ids):
        raise HTTPException(status_code=409, detail="The selection changed. Refresh and try again.")

    changed = [session for session in sessions if session.tutor_id != tutor.id]
    issues = []
    for session in changed:
        try:
            if not works_at(tutor, session.location, session.session_date):
                raise HTTPException(status_code=400, detail="This tutor does not cover this branch on this date.")
            departure_issue = check_assignment(db, tutor.id, session.session_date)
            if departure_issue:
                raise HTTPException(status_code=400, detail=departure_issue)
            if not session.make_up_for_id and session.enrollment_id:
                assert_legacy_enrollments_mutable(
                    db, [session.enrollment_id], structural=True, action="review schedule changes"
                )
            if session.make_up_for_id or session.session_status == "Make-up Class":
                assert_makeup_entitlement(db, session, session.session_date, existing_booking=True)
        except HTTPException as exc:
            detail = exc.detail
            issues.append({
                "session_id": session.id,
                "message": detail.get("message", str(detail)) if isinstance(detail, dict) else str(detail),
            })
    if issues:
        raise HTTPException(status_code=409, detail={
            "message": "No sessions were changed. Review the affected sessions and try again.",
            "issues": issues,
        })

    modified_at = hk_now()
    for session in changed:
        session.tutor_id = tutor.id
        session.last_modified_by = admin.user_email
        session.last_modified_time = modified_at
    result = BulkTutorChangeResponse(
        changed_session_ids=[session.id for session in changed],
        unchanged_session_ids=[session.id for session in sessions if session not in changed],
    )
    db.commit()
    return result


@router.get("/sessions", response_model=List[SessionResponse])
def get_sessions(
    student_id: Optional[int] = Query(None, description="Filter by student ID"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID"),
    enrollment_id: Optional[int] = Query(None, description="Filter by enrollment ID"),
    location: Optional[str] = Query(None, description="Filter by location"),
    session_status: Optional[str] = Query(None, description="Filter by session status"),
    financial_status: Optional[str] = Query(None, description="Filter by financial status"),
    from_date: Optional[date] = Query(None, description="Filter by session_date >= this date"),
    to_date: Optional[date] = Query(None, description="Filter by session_date <= this date"),
    pending_makeups: bool = Query(False, description="Load the pending-makeup worklist"),
    include_history: bool = Query(False, description="Include earlier pending makeups"),
    after_last_day: bool = Query(False, description="Only sessions dated after their tutor's last working day"),
    limit: int = Query(100, ge=1, le=2000, description="Maximum number of results"),
    offset: int = Query(0, ge=0, description="Number of results to skip"),
    db: Session = Depends(get_db)
):
    """
    Get list of sessions with optional filters.

    - **student_id**: Filter by specific student
    - **tutor_id**: Filter by specific tutor
    - **enrollment_id**: Filter by specific enrollment
    - **location**: Filter by location
    - **session_status**: Filter by session status (supports comma-separated for multiple statuses)
    - **financial_status**: Filter by financial status (Paid, Unpaid, Waived)
    - **from_date**: Filter sessions from this date
    - **to_date**: Filter sessions up to this date
    - **limit**: Maximum number of results (default 100, max 500)
    - **offset**: Pagination offset (default 0)
    """
    query = db.query(SessionLog).options(
        *session_with_relations(),
        joinedload(SessionLog.extension_request),
        joinedload(SessionLog.enrollment)
    )

    # Apply filters
    if student_id:
        query = query.filter(SessionLog.student_id == student_id)

    if tutor_id:
        query = query.filter(SessionLog.tutor_id == tutor_id)

    if enrollment_id:
        query = query.filter(SessionLog.enrollment_id == enrollment_id)

    if location:
        query = query.filter(SessionLog.location == location)

    if session_status:
        # Support comma-separated multiple statuses
        statuses = [s.strip() for s in session_status.split(',')]
        if len(statuses) == 1:
            query = query.filter(SessionLog.session_status == statuses[0])
        else:
            query = query.filter(SessionLog.session_status.in_(statuses))

    if financial_status:
        query = query.filter(SessionLog.financial_status == financial_status)

    if pending_makeups:
        query = query.filter(SessionLog.session_status.in_(PENDING_MAKEUP_STATUSES))
        if not include_history:
            earliest = hk_now().date() - timedelta(days=120)
            if entitlement_enabled():
                from billing.calculator import BillingPolicy
                earliest = min(earliest, BillingPolicy().academic_start)
            query = query.filter(SessionLog.session_date >= earliest)
    else:
        if from_date:
            query = query.filter(SessionLog.session_date >= from_date)
        if to_date:
            query = query.filter(SessionLog.session_date <= to_date)

    if after_last_day:
        # Lessons standing in the diary for somebody who will not be there.
        # The cut-off is per tutor, which is why this cannot be expressed with
        # from_date, and it is deliberately not restricted to the future: work
        # left behind by a departure stays listed until somebody moves it.
        query = query.join(Tutor, SessionLog.tutor_id == Tutor.id).filter(
            sessions_after_last_day_clause()
        )

    # Keep same-day lessons and pagination in a consistent newest-first order.
    query = query.order_by(
        SessionLog.session_date.desc(), SessionLog.time_slot.desc(), SessionLog.id.desc()
    )

    # Apply pagination
    sessions = query.offset(offset).limit(limit).all()

    # Collect linked session IDs for batch loading
    linked_ids = set()
    for session in sessions:
        if session.rescheduled_to_id:
            linked_ids.add(session.rescheduled_to_id)
        if session.make_up_for_id:
            linked_ids.add(session.make_up_for_id)

    # Load linked sessions in one query
    linked_sessions = {}
    if linked_ids:
        linked_query = db.query(SessionLog).options(
            joinedload(SessionLog.tutor)
        ).filter(SessionLog.id.in_(linked_ids)).all()
        linked_sessions = {s.id: s for s in linked_query}

    # Batch-resolve root original session dates for makeup sessions
    root_dates = batch_find_root_original_session_dates(sessions, db)

    # Batch-resolve summer class identity for summer-published rows
    summer_slots = batch_load_summer_slots(sessions, db)

    # Resolve eligibility once for the whole page rather than once per row.
    makeup_eligibilities = eligibility_for_sessions(db, [row.id for row in sessions])

    due = payment_due_dates(db, (row.enrollment for row in sessions))
    # Build response with related data
    result = []
    for session in sessions:
        session_data = _build_session_response(session, db, root_dates=root_dates, summer_slots=summer_slots, linked_sessions=linked_sessions, makeup_eligibilities=makeup_eligibilities, due_dates=due)

        # Add linked session info
        if session.rescheduled_to_id and session.rescheduled_to_id in linked_sessions:
            linked = linked_sessions[session.rescheduled_to_id]
            session_data.rescheduled_to = _build_linked_session_info(linked, linked.tutor)
        if session.make_up_for_id and session.make_up_for_id in linked_sessions:
            linked = linked_sessions[session.make_up_for_id]
            session_data.make_up_for = _build_linked_session_info(linked, linked.tutor)

        result.append(session_data)

    return result


@router.get("/sessions/student/{student_id}/exercise-history", response_model=ExerciseHistoryResponse)
def get_exercise_history(
    student_id: int,
    before_date: Optional[date] = Query(None, description="Cursor: only return sessions before this date"),
    limit: int = Query(10, ge=1, le=50, description="Number of sessions to return"),
    exclude_session_id: Optional[int] = Query(None, description="Exclude this session from results"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Get paginated exercise history for a student, grouped by session."""
    query = db.query(SessionLog).options(
        joinedload(SessionLog.exercises)
    ).filter(
        SessionLog.student_id == student_id,
        SessionLog.session_status.in_(COMPLETED_STATUSES),
    )

    if before_date:
        query = query.filter(SessionLog.session_date < before_date)

    if exclude_session_id:
        query = query.filter(SessionLog.id != exclude_session_id)

    query = query.order_by(SessionLog.session_date.desc())

    # Fetch limit+1 to check if there are more
    sessions = query.limit(limit + 1).all()
    has_more = len(sessions) > limit
    sessions = sessions[:limit]

    # Filter to only sessions with exercises and build response
    result_sessions = []
    for s in sessions:
        if s.exercises:
            result_sessions.append(ExerciseHistorySession(
                session_id=s.id,
                session_date=s.session_date,
                time_slot=s.time_slot,
                exercises=[SessionExerciseResponse.model_validate(ex) for ex in s.exercises],
            ))

    return ExerciseHistoryResponse(sessions=result_sessions, has_more=has_more)


# ============================================================================
# UNCHECKED ATTENDANCE ENDPOINTS
# (Must be declared before /sessions/{session_id} to avoid route conflicts)
# ============================================================================

@router.get("/sessions/unchecked-attendance", response_model=List[UncheckedAttendanceReminder])
def get_unchecked_attendance(
    location: Optional[str] = Query(None, description="Filter by location"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID"),
    urgency: Optional[str] = Query(None, description="Filter by urgency level: critical, high, medium, low"),
    db: Session = Depends(get_db)
):
    """
    Get sessions with unchecked attendance (past sessions still marked as Scheduled, Make-up Class, or Trial Class).

    - **location**: Filter by session location
    - **tutor_id**: Filter by specific tutor
    - **urgency**: Filter by urgency level (critical=7+ days, high=4-7, medium=2-3, low=0-1)

    Returns list of sessions that need attendance marking, sorted by most overdue first.
    """
    # Build dynamic query based on provided filters
    base_query = """
        SELECT
            uar.session_id,
            uar.session_date,
            uar.time_slot,
            uar.location,
            uar.session_status,
            uar.tutor_id,
            uar.tutor_name,
            uar.student_id,
            uar.student_name,
            uar.school_student_id,
            SUBSTRING_INDEX(uar.grade_stream, ' ', 1) as grade,
            s2.lang_stream,
            uar.school,
            uar.days_overdue,
            uar.urgency_level,
            sl.lesson_number
        FROM unchecked_attendance_reminders uar
        LEFT JOIN students s2 ON uar.student_id = s2.id
        LEFT JOIN session_log sl ON sl.id = uar.session_id
        WHERE 1=1
    """
    params = {}

    if location:
        base_query += " AND uar.location = :location"
        params["location"] = location

    if tutor_id:
        base_query += " AND uar.tutor_id = :tutor_id"
        params["tutor_id"] = tutor_id

    if urgency:
        base_query += " AND LOWER(uar.urgency_level) = LOWER(:urgency)"
        params["urgency"] = urgency

    base_query += " ORDER BY uar.days_overdue DESC, uar.session_date DESC LIMIT 500"
    query = text(base_query)

    logger.info(f"Unchecked attendance query - location: {location}, tutor_id: {tutor_id}, urgency: {urgency}")
    result = db.execute(query, params)

    rows = result.fetchall()
    return [
        UncheckedAttendanceReminder(
            session_id=row.session_id,
            session_date=row.session_date,
            time_slot=row.time_slot,
            location=row.location,
            session_status=row.session_status,
            tutor_id=row.tutor_id,
            tutor_name=row.tutor_name,
            student_id=row.student_id,
            student_name=row.student_name,
            school_student_id=row.school_student_id,
            grade=row.grade,
            lang_stream=row.lang_stream,
            school=row.school,
            days_overdue=row.days_overdue,
            urgency_level=row.urgency_level,
            lesson_number=row.lesson_number,
        )
        for row in rows
    ]


@router.get("/sessions/unchecked-attendance/count", response_model=UncheckedAttendanceCount)
def get_unchecked_attendance_count(
    location: Optional[str] = Query(None, description="Filter by location"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID"),
    db: Session = Depends(get_db)
):
    """
    Get count of sessions with unchecked attendance.

    Returns total count and count of critical (>7 days overdue) sessions.
    Used for notification bell badge.
    """
    # Build dynamic query based on provided filters
    base_query = """
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN days_overdue > 7 THEN 1 ELSE 0 END) as critical
        FROM unchecked_attendance_reminders
        WHERE 1=1
    """
    params = {}

    if location:
        base_query += " AND location = :location"
        params["location"] = location

    if tutor_id:
        base_query += " AND tutor_id = :tutor_id"
        params["tutor_id"] = tutor_id

    result = db.execute(text(base_query), params)

    row = result.fetchone()
    return UncheckedAttendanceCount(
        total=row.total or 0,
        critical=row.critical or 0
    )


@router.get("/sessions/aged-pending-makeups/count", response_model=AgedPendingMakeupsCount)
def get_aged_pending_makeups_count(
    tutor_id: int = Query(..., description="Filter by assigned tutor ID"),
    threshold_days: int = Query(30, ge=1, le=60, description="Minimum days old to count"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Count pending make-up sessions aged past a threshold.

    Traces each pending make-up back to its root original session date
    and counts those where (today - root_original_date) >= threshold_days.

    Filters by assigned tutor via the student's latest active Regular enrollment.

    Every open tab polls this every 30 seconds for the notification bell, so
    it has to cost the same handful of queries however many make-ups are
    pending across the school. It is declared with a plain def so that FastAPI
    runs it in the thread pool. Its queries block, and inside an async def
    they would hold the server's event loop, which stalls every other request
    and, under load, the health check as well.

    Returns:
    - count: total pending makeups aged >= threshold_days
    - critical: subset aged >= 45 days
    """
    today = hk_now().date()

    pending_sessions = db.query(SessionLog).filter(
        SessionLog.session_status.in_(PENDING_MAKEUP_STATUSES),
        SessionLog.student_id.isnot(None),
    ).all()
    if not pending_sessions:
        return AgedPendingMakeupsCount(count=0, critical=0)

    # A student belongs to the tutor on their latest active Regular enrollment,
    # meaning the one with the most recent first lesson. MySQL sorts a missing
    # first lesson date last when ordering newest first, so such an enrollment
    # only wins when the student has nothing else, and date.min does the same.
    latest: dict[int, tuple] = {}
    enrollments = db.query(
        Enrollment.student_id, Enrollment.tutor_id, Enrollment.first_lesson_date, Enrollment.id,
    ).filter(
        Enrollment.student_id.in_(list({s.student_id for s in pending_sessions})),
        Enrollment.enrollment_type == 'Regular',
        Enrollment.payment_status != 'Cancelled',
    ).all()
    for student_id, enrollment_tutor_id, first_lesson_date, enrollment_id in enrollments:
        rank = (first_lesson_date or date.min, enrollment_id)
        if student_id not in latest or rank > latest[student_id][0]:
            latest[student_id] = (rank, enrollment_tutor_id)

    mine = [
        s for s in pending_sessions
        if s.student_id in latest and latest[s.student_id][1] == tutor_id
    ]

    # A make-up that was itself rescheduled is aged from the lesson that was
    # first missed. Sessions that are not make-ups are left out of root_dates
    # and count from their own date.
    root_dates = batch_find_root_original_session_dates(mine, db)

    eligibility = eligibility_for_sessions(db, [row.id for row in mine])
    count = 0
    critical = 0
    for session in mine:
        policy = eligibility.get(session.id)
        if policy is not None:
            if not policy.can_book:
                continue
            days_left = (policy.valid_until - today).days if policy.valid_until else None
            days_old = (today - root_dates.get(session.id, session.session_date)).days
            if days_old >= threshold_days or (days_left is not None and days_left <= 30):
                count += 1
            if days_left is not None and 0 <= days_left <= 14:
                critical += 1
            continue
        days_old = (today - root_dates.get(session.id, session.session_date)).days
        if days_old >= threshold_days:
            count += 1
        if days_old >= 45:
            critical += 1

    return AgedPendingMakeupsCount(count=count, critical=critical)


_drive_sa_key_data: dict | None = None
_drive_oauth_service = None
_drive_oauth_creds = None


def _get_drive_service_for_user(user_email: str):
    """Get a Drive API service impersonating user_email via domain-wide delegation. Returns None on failure."""
    import json
    from google.auth.transport.requests import Request
    from googleapiclient.discovery import build
    global _drive_sa_key_data

    sa_key_b64 = os.environ.get("GOOGLE_SA_KEY_B64")
    if not sa_key_b64:
        return None
    try:
        if _drive_sa_key_data is None:
            _drive_sa_key_data = json.loads(base64.b64decode(sa_key_b64))
        from google.oauth2 import service_account as sa_module
        creds = sa_module.Credentials.from_service_account_info(
            _drive_sa_key_data,
            scopes=["https://www.googleapis.com/auth/drive.metadata.readonly"],
            subject=user_email,
        )
        creds.refresh(Request())
        return build("drive", "v3", credentials=creds)
    except Exception as e:
        logging.warning(f"[drive] Service account delegation for {user_email} failed: {e}")
        return None


def _get_drive_service_oauth():
    """Get or create a cached Drive API service using OAuth user credentials (admin fallback)."""
    from google.oauth2.credentials import Credentials
    from google.auth.transport.requests import Request
    from googleapiclient.discovery import build
    global _drive_oauth_service, _drive_oauth_creds

    if _drive_oauth_service is not None:
        if not _drive_oauth_creds.valid:
            _drive_oauth_creds.refresh(Request())
        return _drive_oauth_service

    drive_refresh_token = os.environ.get("GOOGLE_DRIVE_REFRESH_TOKEN")
    client_id = os.environ.get("GOOGLE_CLIENT_ID")
    client_secret = os.environ.get("GOOGLE_CLIENT_SECRET")
    if not all([drive_refresh_token, client_id, client_secret]):
        return None
    _drive_oauth_creds = Credentials(
        token=None,
        refresh_token=drive_refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=client_id,
        client_secret=client_secret,
        scopes=["https://www.googleapis.com/auth/drive.metadata.readonly"]
    )
    _drive_oauth_creds.refresh(Request())
    _drive_oauth_service = build("drive", "v3", credentials=_drive_oauth_creds)
    return _drive_oauth_service


def _fetch_drive_title(doc_id: str, emails: list[str]) -> str:
    """Try fetching a Drive file title by impersonating each email, then OAuth fallback."""
    for email in emails:
        service = _get_drive_service_for_user(email)
        if not service:
            continue
        try:
            meta = service.files().get(fileId=doc_id, fields="name", supportsAllDrives=True).execute()
            title = meta.get("name", "")
            if title:
                return title
        except Exception as e:
            logging.info(f"[drive] Delegation as {email} could not access file {doc_id}: {e}")

    # Fallback: OAuth admin credentials
    service = _get_drive_service_oauth()
    if service:
        try:
            meta = service.files().get(fileId=doc_id, fields="name", supportsAllDrives=True).execute()
            return meta.get("name", "")
        except Exception as e:
            logging.error(f"[url-metadata] Drive API OAuth fallback error: {type(e).__name__}: {e}")

    return ""


_wolfram_cache: dict[str, str] = {}
_wolfram_cache_times: dict[str, float] = {}
WOLFRAM_CACHE_TTL = 86400  # 24 hours
WOLFRAM_CACHE_MAX = 200


@router.get("/sessions/wolfram-query")
async def wolfram_query(
    q: str = Query(..., max_length=500),
    current_user: Tutor = Depends(get_current_user),
):
    """Query Wolfram Alpha Simple API. Returns base64 PNG image of results."""
    appid = os.environ.get("WOLFRAM_APPID")
    if not appid:
        return {"image": None, "error": "Wolfram Alpha is not configured"}

    cache_key = q.strip().lower()
    now = time.time()
    if cache_key in _wolfram_cache and now - _wolfram_cache_times[cache_key] < WOLFRAM_CACHE_TTL:
        return {"image": _wolfram_cache[cache_key], "error": None, "cached": True}

    encoded_q = quote(q, safe='')
    api_url = f"https://api.wolframalpha.com/v1/simple?appid={appid}&i={encoded_q}&width=500&background=white&foreground=black&fontsize=16"

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(api_url)
            if resp.status_code == 403:
                return {"image": None, "error": "Daily API limit reached. Try again tomorrow."}
            if resp.status_code != 200:
                return {"image": None, "error": "No results found"}
            image_b64 = base64.b64encode(resp.content).decode()
            # Evict oldest entries if cache is full
            if len(_wolfram_cache) >= WOLFRAM_CACHE_MAX:
                oldest = min(_wolfram_cache_times, key=_wolfram_cache_times.get)  # type: ignore[arg-type]
                del _wolfram_cache[oldest]
                del _wolfram_cache_times[oldest]
            _wolfram_cache[cache_key] = image_b64
            _wolfram_cache_times[cache_key] = now
            return {"image": image_b64, "error": None}
    except Exception as e:
        logging.error(f"[wolfram-query] Error: {type(e).__name__}: {e}")
        return {"image": None, "error": "Query failed — please try again"}


@router.get("/sessions/url-metadata")
async def get_url_metadata(
    url: str = Query(..., max_length=2048),
    session_id: Optional[int] = Query(None),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Fetch the page title from a URL. Uses Drive API for Google Docs, HTML <title> for others."""
    parsed = urlparse(url)
    if parsed.scheme != "https":
        return {"title": ""}

    # Google Docs/Slides/Sheets: try delegation as current user, then session tutor, then OAuth
    if parsed.hostname == "docs.google.com":
        doc_id_match = re.search(r'/d/([a-zA-Z0-9_-]+)', parsed.path)
        if not doc_id_match:
            return {"title": ""}
        emails = [current_user.user_email]
        if session_id:
            session_tutor = db.query(Tutor.user_email).join(SessionLog, SessionLog.tutor_id == Tutor.id).filter(SessionLog.id == session_id).scalar()
            if session_tutor and session_tutor != current_user.user_email:
                emails.append(session_tutor)
        title = _fetch_drive_title(doc_id_match.group(1), emails)
        return {"title": title}

    # YouTube: use oEmbed API (title is at 600KB+ in their HTML, too deep for streaming)
    if parsed.hostname in ("www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"):
        try:
            oembed_url = f"https://www.youtube.com/oembed?url={quote(url, safe='')}&format=json"
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(oembed_url)
                if resp.status_code == 200:
                    return {"title": resp.json().get("title", "")[:500]}
            return {"title": ""}
        except Exception as e:
            logging.error(f"[url-metadata] YouTube oEmbed error: {type(e).__name__}: {e}")
            return {"title": ""}

    # All other HTTPS URLs: stream HTML and parse <title> from first 500KB
    try:
        async with httpx.AsyncClient(follow_redirects=True, max_redirects=3, timeout=5.0) as client:
            async with client.stream("GET", url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}) as resp:
                if resp.status_code not in (200, 202):
                    return {"title": ""}
                chunks: list[str] = []
                total = 0
                found_title = False
                async for chunk in resp.aiter_text():
                    chunks.append(chunk)
                    total += len(chunk)
                    if '</title>' in chunk.lower():
                        found_title = True
                    if found_title or total >= 500_000:
                        break
                text = "".join(chunks)
            title_match = re.search(r'<title[^>]*>(.*?)</title>', text, re.IGNORECASE | re.DOTALL)
            if not title_match:
                return {"title": ""}
            title = title_match.group(1).strip()
            for suffix in [" - YouTube", " | Desmos", " - GeoGebra", " – GeoGebra",
                           " - PhET Interactive Simulations", " | Kahoot!", " | Quizizz",
                           " | Wayground", " – Mathigon"]:
                if title.endswith(suffix):
                    title = title[:-len(suffix)].strip()
                    break
            title = html_mod.unescape(title)
            return {"title": title[:500]}
    except Exception as e:
        logging.error(f"[url-metadata] HTML fetch error for {parsed.hostname}: {type(e).__name__}: {e}")
        return {"title": ""}


@router.get("/sessions/{session_id}", response_model=DetailedSessionResponse)
async def get_session_detail(
    session_id: int,
    db: Session = Depends(get_db)
):
    """
    Get detailed information for a specific session including exercises and homework completion.

    - **session_id**: The session's database ID

    Returns:
    - Session basic information
    - Student and tutor details
    - Session exercises (classwork and homework)
    - Homework completion tracking for this student
    """
    # Load session with basic relationships only
    session = db.query(SessionLog).options(
        joinedload(SessionLog.student),
        joinedload(SessionLog.tutor),
        joinedload(SessionLog.extension_request),
        joinedload(SessionLog.enrollment)
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Build basic session data
    session_data = DetailedSessionResponse.model_validate(session)
    session_data.makeup_eligibility = eligibility_for_sessions(db, [session.id]).get(session.id)
    session_data.student_name = session.student.student_name if session.student else None
    session_data.tutor_name = session.tutor.tutor_name if session.tutor else None
    session_data.school_student_id = session.student.school_student_id if session.student else None
    session_data.grade = session.student.grade if session.student else None
    session_data.lang_stream = session.student.lang_stream if session.student else None
    session_data.school = session.student.school if session.student else None

    # Extension request info
    if session.extension_request:
        session_data.extension_request_id = session.extension_request.id
        session_data.extension_request_status = session.extension_request.request_status

    # Enrollment payment status
    if session.enrollment:
        session_data.enrollment_payment_status = session.enrollment.payment_status
        session_data.enrollment_payment_due_date = payment_due_dates(db, [session.enrollment]).get(session.enrollment_id)

    # Load previous session (most recent attended session for same student, any tutor)
    previous_session = db.query(SessionLog).options(
        joinedload(SessionLog.student),
        joinedload(SessionLog.tutor)
    ).filter(
        SessionLog.student_id == session.student_id,
        SessionLog.session_date < session.session_date,
        SessionLog.session_status.in_(['Attended', 'Attended (Make-up)'])
    ).order_by(SessionLog.session_date.desc()).first()

    if session.student_id:
        prospect = get_handover_prospect(db, session.student_id)
        if prospect:
            session_data.handover_prospect = HandoverProspectInfo.model_validate(prospect)
            # Excluding the current session lets the hint persist after the tutor marks it Attended.
            has_prior_attended = db.query(exists().where(
                SessionLog.student_id == session.student_id,
                SessionLog.tutor_id == session.tutor_id,
                SessionLog.id != session.id,
                SessionLog.session_date <= session.session_date,
                SessionLog.session_status.in_(COMPLETED_STATUSES),
            )).scalar()
            session_data.show_handover_first_lesson = not has_prior_attended

    # Batch load linked sessions (rescheduled_to and make_up_for) in a single query
    linked_ids = [id for id in [session.rescheduled_to_id, session.make_up_for_id] if id]
    linked_sessions_map = {}
    if linked_ids:
        linked_sessions = db.query(SessionLog).options(
            joinedload(SessionLog.tutor)
        ).filter(SessionLog.id.in_(linked_ids)).all()
        linked_sessions_map = {s.id: s for s in linked_sessions}

    # Summer make-up origins hand lesson_number to the successor; borrow it
    # back for display so the detail popover keeps the badge.
    if session_data.lesson_number is None and session.rescheduled_to_id:
        session_data.moved_lesson_number = borrowed_lesson_number(
            session, linked_sessions_map.get(session.rescheduled_to_id)
        )

    # Batch load exercises for all related sessions (main + previous) in a single query
    session_ids_for_exercises = {session_id}
    if previous_session:
        session_ids_for_exercises.add(previous_session.id)

    all_exercises = db.query(SessionExercise).filter(
        SessionExercise.session_id.in_(session_ids_for_exercises)
    ).order_by(*SessionExercise.display_order()).all()

    # Group exercises by session ID
    exercises_by_session = {}
    for ex in all_exercises:
        if ex.session_id not in exercises_by_session:
            exercises_by_session[ex.session_id] = []
        exercises_by_session[ex.session_id].append(ex)

    # Set exercises for main session
    session_data.exercises = [
        SessionExerciseResponse.model_validate(exercise)
        for exercise in exercises_by_session.get(session_id, [])
    ]

    # Homework still open for this session, going back up to three sat sessions
    session_data.homework_completion = load_homework_to_check(db, [session_id]).get(session_id, [])

    # Build previous session data with pre-loaded exercises
    if previous_session:
        prev_session_data = DetailedSessionResponse.model_validate(previous_session)
        prev_session_data.student_name = previous_session.student.student_name if previous_session.student else None
        prev_session_data.tutor_name = previous_session.tutor.tutor_name if previous_session.tutor else None
        prev_session_data.school_student_id = previous_session.student.school_student_id if previous_session.student else None
        prev_session_data.grade = previous_session.student.grade if previous_session.student else None
        prev_session_data.lang_stream = previous_session.student.lang_stream if previous_session.student else None
        prev_session_data.school = previous_session.student.school if previous_session.student else None

        # Use pre-loaded exercises
        prev_session_data.exercises = [
            SessionExerciseResponse.model_validate(exercise)
            for exercise in exercises_by_session.get(previous_session.id, [])
        ]

        session_data.previous_session = prev_session_data

    # Navigation: previous session (most recent non-cancelled session before current)
    nav_previous = db.query(SessionLog).filter(
        SessionLog.student_id == session.student_id,
        SessionLog.session_date < session.session_date,
        SessionLog.session_status.in_(['Scheduled', 'Make-up Class', 'Trial Class', 'Attended', 'Attended (Make-up)'])
    ).order_by(SessionLog.session_date.desc(), SessionLog.time_slot.desc()).first()

    if nav_previous:
        session_data.nav_previous_id = nav_previous.id

    # Navigation: next session (next valid session after current)
    nav_next = db.query(SessionLog).filter(
        SessionLog.student_id == session.student_id,
        SessionLog.session_date > session.session_date,
        SessionLog.session_status.in_(['Scheduled', 'Make-up Class', 'Trial Class', 'Attended', 'Attended (Make-up)'])
    ).order_by(SessionLog.session_date.asc(), SessionLog.time_slot.asc()).first()

    if nav_next:
        session_data.nav_next_id = nav_next.id

    # Use pre-loaded linked sessions
    if session.rescheduled_to_id and session.rescheduled_to_id in linked_sessions_map:
        linked = linked_sessions_map[session.rescheduled_to_id]
        session_data.rescheduled_to = _build_linked_session_info(linked, linked.tutor)

    if session.make_up_for_id and session.make_up_for_id in linked_sessions_map:
        linked = linked_sessions_map[session.make_up_for_id]
        session_data.make_up_for = _build_linked_session_info(linked, linked.tutor)

    return session_data


@router.patch("/sessions/{session_id}/attended", response_model=SessionResponse)
async def mark_session_attended(
    session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Mark a session as attended.

    Updates session status based on current status:
    - Scheduled -> Attended
    - Trial Class -> Attended
    - Make-up Class -> Attended (Make-up)

    Also sets attendance tracking fields and audit columns.
    Requires authentication. Tutors can only modify their own sessions.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Check ownership: tutor can only modify their own sessions, admins can modify any
    _verify_session_ownership(session, current_user)

    # Validate current status allows marking as attended
    valid_statuses = ATTENDABLE_STATUSES
    if session.session_status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot mark attended: current status is '{session.session_status}'"
        )

    # The status, the status before it (for undo) and who marked it. Filling
    # in a lesson that was taught before it was in CSM marks attendance the
    # same way, through the same helper.
    mark_attended(session, marked_by=current_user.user_email)

    db.commit()
    db.refresh(session)

    # Build response with related data
    session_data = _build_session_response(session, db)

    return session_data


@router.patch("/sessions/{session_id}/no-show", response_model=SessionResponse)
async def mark_session_no_show(
    session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Mark a session as No Show.

    Updates session status to 'No Show' from valid starting statuses.
    Requires authentication. Tutors can only modify their own sessions.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Check ownership
    _verify_session_ownership(session, current_user)

    # Validate current status
    valid_statuses = ATTENDABLE_STATUSES
    if session.session_status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot mark no show: current status is '{session.session_status}'"
        )

    # Store previous status and update
    session.previous_session_status = session.session_status
    session.session_status = "No Show"

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    # Build response
    session_data = _build_session_response(session, db)

    return session_data


@router.patch("/sessions/{session_id}/reschedule", response_model=SessionResponse)
async def mark_session_rescheduled(
    session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Mark a session as Rescheduled - Pending Make-up.

    Updates session status to indicate it needs a make-up class scheduled.
    Requires authentication.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Validate current status
    valid_statuses = ATTENDABLE_STATUSES
    if session.session_status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot reschedule: current status is '{session.session_status}'"
        )

    # Store previous status and update
    session.previous_session_status = session.session_status
    session.session_status = "Rescheduled - Pending Make-up"

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    # Build response
    session_data = _build_session_response(session, db)

    return session_data


@router.patch("/sessions/{session_id}/sick-leave", response_model=SessionResponse)
async def mark_session_sick_leave(
    session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Mark a session as Sick Leave - Pending Make-up.

    Updates session status to indicate student was sick and needs make-up.
    Requires authentication.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Validate current status
    valid_statuses = ATTENDABLE_STATUSES
    if session.session_status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot mark sick leave: current status is '{session.session_status}'"
        )

    # Store previous status and update
    session.previous_session_status = session.session_status
    session.session_status = "Sick Leave - Pending Make-up"

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    # Build response
    session_data = _build_session_response(session, db)

    return session_data


@router.patch("/sessions/{session_id}/weather-cancelled", response_model=SessionResponse)
async def mark_session_weather_cancelled(
    session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Mark a session as Weather Cancelled - Pending Make-up.

    Updates session status to indicate class was cancelled due to weather.
    Requires authentication.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Validate current status
    valid_statuses = ATTENDABLE_STATUSES
    if session.session_status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot mark weather cancelled: current status is '{session.session_status}'"
        )

    # Store previous status and update
    session.previous_session_status = session.session_status
    session.session_status = "Weather Cancelled - Pending Make-up"

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    # Build response
    session_data = _build_session_response(session, db)

    return session_data


# ============================================
# Undo/Redo Endpoints
# ============================================

def _redo_signature(session, actor_id, status, expires):
    """Bind the toast to the actor, requested transition and persisted state after Undo."""
    state = [
        "session-redo", actor_id, status, expires, session.id, session.student_id,
        session.session_status, session.previous_session_status, session.last_modified_time,
        session.last_modified_by, session.tutor_id, session.session_date, session.time_slot,
        session.location, session.enrollment_id, session.make_up_for_id, session.rescheduled_to_id,
    ]
    message = json.dumps(state, default=str).encode()
    return hmac.digest(SECRET_KEY.encode(), message, "sha256").hex()


def _check_redo(session, actor_id, status, token):
    expires, _, signature = token.partition(".") if isinstance(token, str) else ("", "", "")
    if (not expires.isascii() or not expires.isdigit() or len(expires) > 12
            or int(expires) < time.time() or not signature.isascii()
            or not hmac.compare_digest(signature, _redo_signature(session, actor_id, status, expires))):
        raise HTTPException(status_code=409, detail="This session changed or the undo expired. Refresh and try again.")


@router.patch("/sessions/{session_id}/undo", response_model=SessionResponse)
async def undo_session_status(
    session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Undo the last status change on a session.

    Reverts session_status to previous_session_status and clears the undo history.
    Cannot undo if a make-up has been booked (use cancel-makeup instead).
    Requires authentication.

    Returns the session with `undone_from_status` field indicating what was undone.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).filter(SessionLog.id == session_id).populate_existing().with_for_update().first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Validate we have something to undo
    if not session.previous_session_status:
        raise HTTPException(
            status_code=400,
            detail="No previous status to revert to"
        )

    # Prevent undo when make-up is booked
    if "Make-up Booked" in session.session_status:
        raise HTTPException(
            status_code=400,
            detail="Cannot undo: a make-up session has been booked. Use 'Cancel Make-up' first."
        )

    if not session.make_up_for_id and "Cancelled" in (session.session_status, session.previous_session_status) and session.enrollment_id:
        assert_legacy_enrollments_mutable(
            db, [session.enrollment_id], structural=True, action="review schedule changes"
        )

    if session.previous_session_status == "Make-up Class" and session.session_date >= hk_now().date():
        correction = session.session_status in (*COMPLETED_STATUSES, "No Show", *PENDING_MAKEUP_STATUSES)
        assert_makeup_entitlement(db, session, session.session_date, existing_booking=correction)

    # Pending lessons release their slot. Another booking may now occupy it.
    if session.session_status in PENDING_MAKEUP_STATUSES and session.previous_session_status == "Make-up Class":
        conflict = db.query(SessionLog.id).filter(
            SessionLog.student_id == session.student_id, SessionLog.id != session.id,
            SessionLog.session_date == session.session_date,
            time_slot_matches(SessionLog.time_slot, session.time_slot),
            SessionLog.active_student_slot_guard.isnot(None),
        ).with_for_update().first()
        if conflict:
            raise HTTPException(status_code=409, detail="Another lesson already occupies this slot.")

    # Store the status we're undoing from (for redo toast)
    undone_from_status = session.session_status

    # Revert to previous status
    session.session_status = session.previous_session_status
    session.previous_session_status = None  # Clear to prevent double-undo

    # Clear attendance fields if undoing from Attended status
    if undone_from_status in COMPLETED_STATUSES:
        session.attendance_marked_by = None
        session.attendance_mark_time = None

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    # Read back MySQL's stored timestamp precision while we still hold the row lock.
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if "unique_active_" in str(exc) or "UNIQUE constraint failed: session_log." in str(exc):
            raise HTTPException(status_code=409, detail="Another lesson occupies this slot or make-up.") from exc
        raise
    db.refresh(session, with_for_update=True)
    expires = str(int(time.time()) + 60)
    signature = _redo_signature(session, current_user.id, undone_from_status, expires)
    db.commit()

    response = _build_session_response(session, db)
    # Convert to dict and add undone_from_status for redo toast
    response_dict = response.model_dump()
    response_dict["undone_from_status"] = undone_from_status
    response_dict["redo_token"] = f"{expires}.{signature}"
    return response_dict


@router.patch("/sessions/{session_id}/redo", response_model=SessionResponse)
async def redo_session_status(
    session_id: int,
    status: str = Query(..., description="Status to restore"),
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db),
    redo_token: str = Body("", embed=True, max_length=100),
):
    """
    Redo a recently undone status change (called from toast).

    Restores the session to the specified status and stores current as previous.
    Requires authentication.
    """
    lock_billing_session(db, session_id)

    session = db.query(SessionLog).filter(SessionLog.id == session_id).populate_existing().with_for_update().first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    if not session.make_up_for_id and "Cancelled" in (session.session_status, status) and session.enrollment_id:
        assert_legacy_enrollments_mutable(
            db, [session.enrollment_id], structural=True, action="review schedule changes"
        )

    _check_redo(session, current_user.id, status, redo_token)

    if status == "Make-up Class" and session.session_date >= hk_now().date():
        assert_makeup_entitlement(db, session, session.session_date)

    # Store current status as previous (for undo again if needed)
    session.previous_session_status = session.session_status
    session.session_status = status

    # Re-set attendance fields if restoring to Attended
    if status in COMPLETED_STATUSES:
        session.attendance_marked_by = current_user.user_email
        session.attendance_mark_time = hk_now()

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    return _build_session_response(session, db)


# ============================================
# Make-up Scheduling Endpoints
# ============================================


# _find_root_original_session moved to utils/makeup_validators.py


def _get_makeup_raw_data(
    original_session: SessionLog,
    original_student: Student,
    candidate_tutor_id: int,
    active_students: List[dict],
    slot_date: date,
    today: date
) -> dict:
    """
    Get raw compatibility data for a make-up slot.

    Returns raw counts and flags for frontend-side weighted scoring.
    This allows users to adjust weights and re-sort instantly.
    """
    # Count matching students (density-based)
    matching_grade_count = sum(
        1 for s in active_students
        if original_student.grade and s.get("grade") == original_student.grade
    )
    matching_school_count = sum(
        1 for s in active_students
        if original_student.school and s.get("school") == original_student.school
    )
    matching_lang_count = sum(
        1 for s in active_students
        if original_student.lang_stream and s.get("lang_stream") == original_student.lang_stream
    )

    # Calculate days from today
    days_away = (slot_date - today).days if slot_date >= today else 0

    return {
        "is_same_tutor": candidate_tutor_id == original_session.tutor_id,
        "matching_grade_count": matching_grade_count,
        "matching_school_count": matching_school_count,
        "matching_lang_count": matching_lang_count,
        "days_away": days_away,
        "current_students": len(active_students),
    }


def _resolve_effective_lessons(db: Session, sessions: List[SessionLog]) -> dict[int, int]:
    """Map session_log.id -> effective lesson number for summer-linked rows.

    Same precedence as summer_course._effective_lesson_number: the live
    session_log value wins; rows carrying NULL fall back to the frozen
    SummerSession override, then the slot-level SummerLesson default.
    Rows with no resolvable lesson are omitted.
    """
    resolved: dict[int, int] = {}
    unresolved_by_ss: dict[int, list[int]] = {}
    for s in sessions:
        if s.summer_session_id is None:
            continue
        if s.lesson_number is not None:
            resolved[s.id] = s.lesson_number
        else:
            unresolved_by_ss.setdefault(s.summer_session_id, []).append(s.id)

    if unresolved_by_ss:
        summer_rows = db.query(SummerSession).options(
            joinedload(SummerSession.lesson)
        ).filter(SummerSession.id.in_(unresolved_by_ss.keys())).all()
        for ss in summer_rows:
            lesson_number = _effective_lesson_number(ss)
            if lesson_number is not None:
                for session_id in unresolved_by_ss[ss.id]:
                    resolved[session_id] = lesson_number
    return resolved


def _get_lesson_match_data(
    active_students: List[dict],
    original_grade: Optional[str],
    missed_lesson: Optional[int],
) -> dict:
    """Summer lesson signals for one candidate slot.

    Pool = same-grade summer students in the slot with a resolvable lesson
    number; other grades are different course material and never count.
    Majority ties resolve toward the missed lesson when it participates,
    otherwise the slot has no single identity and reports no majority.
    """
    empty = {
        "missed_lesson": missed_lesson,
        "matching_lesson_count": 0,
        "slot_majority_lesson": None,
        "majority_lesson_count": 0,
    }
    if original_grade is None:
        return empty

    pool = [
        s["lesson_number"]
        for s in active_students
        if s["lesson_number"] is not None and s["grade"] == original_grade
    ]
    counts = Counter(pool)
    if not counts:
        return empty

    top = max(counts.values())
    tied = [lesson for lesson, count in counts.items() if count == top]
    if missed_lesson in tied:
        majority_lesson = missed_lesson
    elif len(tied) == 1:
        majority_lesson = tied[0]
    else:
        majority_lesson = None

    return {
        "missed_lesson": missed_lesson,
        "matching_lesson_count": counts.get(missed_lesson, 0),
        "slot_majority_lesson": majority_lesson,
        "majority_lesson_count": top if majority_lesson is not None else 0,
    }


@router.get("/sessions/{session_id}/makeup-suggestions", response_model=List[MakeupSlotSuggestion])
def get_makeup_suggestions(
    session_id: int,
    response: Response,
    days_ahead: int = Query(30, ge=1, le=60, description="Days ahead to search for slots"),
    db: Session = Depends(get_db)
):
    """
    Get scored slot suggestions for scheduling a make-up session.

    Returns available slots at the same location, scored by compatibility:
    - Same tutor: +100 points
    - Same grade students: +50 points
    - Same school students: +30 points
    - Same language stream: +20 points
    - Available capacity: +10 points per empty spot

    Only includes slots with capacity (< 8 active students).
    Only counts "Scheduled" and "Make-up Class" sessions.
    """
    # Set cache headers for browser caching (2 minutes)
    response.headers["Cache-Control"] = "private, max-age=120"

    # Get the original session
    original_session = db.query(SessionLog).options(
        joinedload(SessionLog.student),
        joinedload(SessionLog.tutor)
    ).filter(SessionLog.id == session_id).first()

    if not original_session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Validate it's a pending make-up session
    if "Pending Make-up" not in original_session.session_status:
        raise HTTPException(
            status_code=400,
            detail=f"Session status must be 'Pending Make-up', got '{original_session.session_status}'"
        )

    # Already has make-up scheduled?
    if original_session.rescheduled_to_id:
        raise HTTPException(
            status_code=400,
            detail="Make-up already scheduled for this session"
        )

    original_student = original_session.student
    location = original_session.location

    # Summer make-ups additionally match on lesson number: the point is to
    # land the student in a class teaching the material they missed.
    is_summer_makeup = original_session.summer_session_id is not None

    # Query date range
    start_date = hk_now().date()
    end_date = start_date + timedelta(days=days_ahead)

    # Get holidays in the range first (small query)
    holidays = db.query(Holiday).filter(
        Holiday.holiday_date >= start_date,
        Holiday.holiday_date <= end_date
    ).all()
    holiday_dates = {h.holiday_date for h in holidays}

    # Optimized: First query to get slot counts and identify non-full slots (< 8 students)
    # This filters out full slots at DB level instead of loading all sessions
    active_statuses = ["Scheduled", "Make-up Class"]
    slot_counts = db.query(
        SessionLog.session_date,
        SessionLog.time_slot,
        SessionLog.tutor_id,
        func.count(SessionLog.id).label('slot_count')
    ).filter(
        SessionLog.location == location,
        SessionLog.session_date >= start_date,
        SessionLog.session_date <= end_date,
        SessionLog.session_status.in_(active_statuses),
        ~SessionLog.session_date.in_(holiday_dates) if holiday_dates else True  # Skip holidays at DB level
    ).group_by(
        SessionLog.session_date,
        SessionLog.time_slot,
        SessionLog.tutor_id
    ).having(
        func.count(SessionLog.id) < 8  # Only non-full slots
    ).all()

    # Build set of valid (non-full) slot keys
    valid_slot_keys = {(sc.session_date, sc.time_slot, sc.tutor_id) for sc in slot_counts}

    # Now fetch only sessions that belong to non-full slots
    # This significantly reduces data transfer when many slots are full
    sessions = []
    if valid_slot_keys:
        # Build filter conditions for valid slots
        from sqlalchemy import tuple_
        slot_filter = tuple_(
            SessionLog.session_date,
            SessionLog.time_slot,
            SessionLog.tutor_id
        ).in_(valid_slot_keys)

        sessions = db.query(SessionLog).options(
            joinedload(SessionLog.student),
            joinedload(SessionLog.tutor)
        ).filter(
            SessionLog.location == location,
            SessionLog.session_date >= start_date,
            SessionLog.session_date <= end_date,
            SessionLog.session_status.in_(active_statuses),
            slot_filter
        ).all()

    # Group sessions by (date, time_slot, tutor_id) - now a much smaller set
    from collections import defaultdict
    slots = defaultdict(list)
    for session in sessions:
        key = (session.session_date, session.time_slot, session.tutor_id)
        slots[key].append(session)

    # One batch resolves the missed session's lesson and all candidates'
    effective_lessons = (
        _resolve_effective_lessons(db, [original_session, *sessions])
        if is_summer_makeup else {}
    )
    missed_lesson = effective_lessons.get(original_session.id)

    # Note: tutor info is already eagerly loaded via joinedload(SessionLog.tutor)

    # Generate scored suggestions
    # Note: Holidays and full slots already filtered at DB level
    suggestions = []
    for (slot_date, time_slot, tutor_id), slot_sessions in slots.items():
        tutor = slot_sessions[0].tutor
        if not tutor:
            continue

        # Skip slots where the student being rescheduled is already enrolled
        if any(s.student_id == original_student.id for s in slot_sessions):
            continue

        # Build active students list
        active_students = [
            {
                "id": s.student.id,
                "school_student_id": s.student.school_student_id,
                "student_name": s.student.student_name,
                "grade": s.student.grade,
                "school": s.student.school,
                "lang_stream": s.student.lang_stream,
                "session_status": s.session_status,
                "lesson_number": effective_lessons.get(s.id),
            }
            for s in slot_sessions if s.student
        ]

        # Get raw compatibility data for frontend-side weighted scoring
        raw_data = _get_makeup_raw_data(
            original_session, original_student, tutor_id, active_students,
            slot_date, start_date  # start_date is today
        )
        if is_summer_makeup:
            raw_data.update(_get_lesson_match_data(
                active_students, original_student.grade, missed_lesson
            ))

        suggestions.append(MakeupSlotSuggestion(
            session_date=slot_date,
            time_slot=time_slot,
            tutor_id=tutor_id,
            tutor_name=tutor.tutor_name,
            location=location,
            current_students=len(active_students),
            available_spots=8 - len(active_students),
            compatibility_score=0,  # Frontend calculates score with user-adjustable weights
            score_breakdown=raw_data,
            students_in_slot=[StudentInSlot(**s) for s in active_students]
        ))

    # Also add empty slots for tutors (slots with no existing sessions but tutor is available)
    # For now, we'll just show slots that have existing sessions - can expand later

    # Sort by date, then time slot (frontend re-sorts by user-adjusted weights)
    suggestions.sort(key=lambda s: (s.session_date, s.time_slot))

    return suggestions


@router.post("/sessions/{session_id}/schedule-makeup", response_model=ScheduleMakeupResponse)
async def schedule_makeup(
    session_id: int,
    request: ScheduleMakeupRequest,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Schedule a make-up session for a pending make-up.

    Creates a new session with status "Make-up Class" and links it to the original.
    Updates the original session status from "X - Pending Make-up" to "X - Make-up Booked".
    Requires authentication.

    Validates:
    - Original session is in "Pending Make-up" status
    - No make-up already scheduled (1:1 relationship)
    - Target date is not a holiday
    - Student doesn't have active session at that slot (unless it's also rescheduled)
    """
    lock_billing_session(db, session_id)

    # Get the original session with row-level lock to prevent race conditions
    # (two concurrent requests could both see rescheduled_to_id=NULL without this)
    original_session = db.query(SessionLog).with_for_update().options(
        *session_with_relations(),
        joinedload(SessionLog.enrollment),  # summer detection in validate_makeup_constraints
    ).filter(SessionLog.id == session_id).first()

    if not original_session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Validate status
    if "Pending Make-up" not in original_session.session_status:
        raise HTTPException(
            status_code=400,
            detail=f"Session must be in 'Pending Make-up' status, got '{original_session.session_status}'"
        )

    # Check 1:1 relationship
    if original_session.rescheduled_to_id:
        raise HTTPException(
            status_code=400,
            detail="Make-up already scheduled for this session"
        )

    # Shared validation: 60-day window, holiday, enrollment deadline, student conflict
    is_super_admin = current_user.role == "Super Admin"
    is_admin = current_user.role in ADMIN_WRITE_ROLES
    validate_makeup_constraints(
        db, original_session.student_id, original_session,
        request.session_date, request.time_slot, request.location,
        is_super_admin=is_super_admin,
        is_admin=is_admin,
        can_override_summer_deadline=is_admin,
    )

    # Verify the tutor exists and works at the branch. Their own branch counts,
    # and so does one they are covering (see utils/employment.works_at).
    #
    # Asked without the date on purpose, even though the date is right there.
    # Which Saturdays somebody covers is guidance for the picker, not a rule to
    # enforce at save time: branches swap days around public holidays, and an
    # admin who has already decided who is teaching should not be stopped by a
    # roster detail. What is worth refusing is a tutor with no connection to the
    # branch at all, which is the mistake this check was written for.
    tutor = db.query(Tutor).filter(Tutor.id == request.tutor_id).first()
    if not tutor:
        raise HTTPException(status_code=404, detail=f"Tutor with ID {request.tutor_id} not found")
    if not works_at(tutor, request.location):
        raise HTTPException(
            status_code=400,
            detail=f"Tutor '{tutor.tutor_name}' is not at location '{request.location}'"
        )

    # Create the make-up session
    makeup_session = SessionLog(
        enrollment_id=original_session.enrollment_id,
        student_id=original_session.student_id,
        tutor_id=request.tutor_id,
        session_date=request.session_date,
        time_slot=request.time_slot,
        location=request.location,
        session_status="Make-up Class",
        financial_status=original_session.financial_status,  # Inherit from original session
        make_up_for_id=original_session.id,
        billing_tuition_amount=original_session.billing_tuition_amount,
        # Summer linkage follows the active session. Preserves the invariant
        # that at most one session_log row points to a given SummerSession,
        # so arrangement views can render the live date/lesson without
        # joining through the stale original.
        summer_session_id=original_session.summer_session_id,
        lesson_number=original_session.lesson_number,
        notes=request.notes,  # Optional reason for scheduling
        last_modified_by=current_user.user_email,
        last_modified_time=hk_now()
    )
    if original_session.summer_session_id is not None:
        original_session.summer_session_id = None
        original_session.lesson_number = None

    # Auto-link to matching exam revision slot if student matches criteria
    student = db.query(Student).filter(Student.id == original_session.student_id).first()
    if student:
        matching_slot = db.query(ExamRevisionSlot).join(
            CalendarEvent, ExamRevisionSlot.calendar_event_id == CalendarEvent.id
        ).filter(
            ExamRevisionSlot.session_date == request.session_date,
            time_slot_matches(ExamRevisionSlot.time_slot, request.time_slot),
            ExamRevisionSlot.location == request.location,
            or_(CalendarEvent.school.is_(None), CalendarEvent.school == student.school),
            or_(CalendarEvent.grade.is_(None), CalendarEvent.grade == student.grade),
            or_(
                CalendarEvent.academic_stream.is_(None),
                student.grade not in ['F4', 'F5', 'F6'],
                CalendarEvent.academic_stream == student.academic_stream
            )
        ).first()

        if matching_slot:
            makeup_session.exam_revision_slot_id = matching_slot.id

    db.add(makeup_session)
    db.flush()  # Get the ID

    # Update original session status and link
    # "Rescheduled - Pending Make-up" -> "Rescheduled - Make-up Booked"
    # "Sick Leave - Pending Make-up" -> "Sick Leave - Make-up Booked"
    # "Weather Cancelled - Pending Make-up" -> "Weather Cancelled - Make-up Booked"
    original_session.session_status = original_session.session_status.replace(
        "Pending Make-up", "Make-up Booked"
    )
    original_session.rescheduled_to_id = makeup_session.id
    original_session.last_modified_by = current_user.user_email
    original_session.last_modified_time = hk_now()

    # A make-up taught before it was booked fills itself in from the tutor's record.
    fill_unlisted_lessons(db, [makeup_session.student_id], current_user.user_email)

    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        err = str(e)
        if 'unique_active_student_slot' in err:
            raise HTTPException(status_code=409, detail="Student already has an active session at this slot")
        if 'unique_active_makeup_source' in err:
            raise HTTPException(status_code=409, detail="A make-up session already exists for this original session")
        raise

    # Refresh and load relationships for response
    db.refresh(makeup_session)
    db.refresh(original_session)

    # Load relationships for the makeup session
    makeup_session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == makeup_session.id).first()

    # Build responses
    makeup_response = _build_session_response(makeup_session, db)
    original_response = _build_session_response(original_session, db)

    # Add linked session info
    original_response.rescheduled_to = _build_linked_session_info(makeup_session, makeup_session.tutor)
    makeup_response.make_up_for = _build_linked_session_info(original_session, original_session.tutor)

    return ScheduleMakeupResponse(
        makeup_session=makeup_response,
        original_session=original_response
    )


@router.delete("/sessions/{makeup_session_id}/cancel-makeup", response_model=SessionResponse)
async def cancel_makeup(
    makeup_session_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Cancel a scheduled make-up session.

    Deletes the make-up session and reverts the original session status
    from "X - Make-up Booked" back to "X - Pending Make-up".
    Requires authentication.

    Can only cancel make-up sessions that haven't been attended yet.
    """
    lock_billing_session(db, makeup_session_id)

    # Get the makeup session
    makeup_session = db.query(SessionLog).filter(SessionLog.id == makeup_session_id).first()

    if not makeup_session:
        raise HTTPException(status_code=404, detail=f"Session with ID {makeup_session_id} not found")

    # Validate this is a make-up session
    if makeup_session.session_status != "Make-up Class":
        raise HTTPException(
            status_code=400,
            detail=f"Can only cancel make-up sessions, got '{makeup_session.session_status}'"
        )

    # Get the original session
    if not makeup_session.make_up_for_id:
        raise HTTPException(
            status_code=400,
            detail="Make-up session has no linked original session"
        )

    original_session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == makeup_session.make_up_for_id).first()

    if not original_session:
        raise HTTPException(
            status_code=404,
            detail=f"Original session with ID {makeup_session.make_up_for_id} not found"
        )

    # Revert original session status
    # "X - Make-up Booked" -> "X - Pending Make-up"
    original_session.session_status = original_session.session_status.replace(
        "Make-up Booked", "Pending Make-up"
    )
    original_session.rescheduled_to_id = None
    original_session.last_modified_by = current_user.user_email
    original_session.last_modified_time = hk_now()

    # Summer linkage follows the active session back to the original when
    # the makeup is cancelled. Without this, ON DELETE SET NULL would
    # silently drop the SummerSession pointer and arrangement views would
    # render a stale or missing card.
    if makeup_session.summer_session_id is not None:
        original_session.summer_session_id = makeup_session.summer_session_id
        original_session.lesson_number = makeup_session.lesson_number

    # Delete the makeup session
    db.delete(makeup_session)

    db.commit()
    db.refresh(original_session)

    return _build_session_response(original_session, db)


_EXERCISE_FIELDS = (
    "pdf_name", "page_start", "page_end", "remarks", "url", "url_title",
    "answer_pdf_name", "answer_page_start", "answer_page_end", "answer_remarks",
)


def _pair_with_existing_exercises(
    db: Session, session_id: int, exercise_type: str, incoming: list
) -> tuple[list, list]:
    """Find the existing row each incoming exercise should update.

    Homework completion records and lesson ink are keyed on an exercise's id,
    so a save has to keep ids stable. Each incoming exercise first claims the
    row with its own id, if that row belongs to this session and type. The Zen
    assign screens send no ids, so an exercise still without a row then takes
    the first unclaimed row with the same file, pages and link. That way an
    unchanged row keeps its id whoever saves it.

    Returns the row for each incoming exercise, or None where it's new, and
    the rows nothing claimed, which the save deletes.
    """
    existing = db.query(SessionExercise).filter(
        SessionExercise.session_id == session_id,
        SessionExercise.exercise_type == exercise_type,
    ).order_by(*SessionExercise.display_order()).all()
    unclaimed = {row.id: row for row in existing}

    # Ids go first, so matching by content can't take a row that a later
    # exercise names by its id. An id sent twice claims its row only once.
    rows = [unclaimed.pop(ex.id, None) if ex.id is not None else None for ex in incoming]

    def content(item):
        return (item.pdf_name, item.page_start, item.page_end, item.url)

    for i, ex in enumerate(incoming):
        if rows[i] is None:
            match = next((row for row in unclaimed.values() if content(row) == content(ex)), None)
            if match is not None:
                rows[i] = unclaimed.pop(match.id)

    return rows, list(unclaimed.values())


@router.put("/sessions/{session_id}/exercises", response_model=SessionResponse)
async def save_session_exercises(
    session_id: int,
    request: ExerciseSaveRequest,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Save exercises (CW or HW) for a session.

    Replaces the exercises of the specified type with the new list, unless
    append=true. Rows are updated in place, so an exercise keeps its id for as
    long as it stays in the list, and each one's place in the list is stored.
    Requires authentication.

    - **session_id**: The session's database ID
    - **exercise_type**: Type of exercises ("CW" or "HW")
    - **exercises**: List of exercises to save
    """
    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    if request.append:
        rows, leftovers = [None] * len(request.exercises), []
    else:
        rows, leftovers = _pair_with_existing_exercises(
            db, session_id, request.exercise_type, request.exercises
        )

    for place, (ex, row) in enumerate(zip(request.exercises, rows)):
        if row is None:
            row = SessionExercise(
                session_id=session_id,
                exercise_type=request.exercise_type,  # Use CW or HW
                created_by=current_user.user_email,
                created_at=hk_now()
            )
            db.add(row)
        for field in _EXERCISE_FIELDS:
            setattr(row, field, getattr(ex, field))
        # Appended rows are left without a place, so they're listed after
        # the rest, the same as rows added from anywhere else.
        if not request.append:
            row.sort_order = place

    for row in leftovers:
        db.delete(row)

    # Update audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    # Build response (refresh loads exercises relationship)
    session_data = _build_session_response(session, db)

    return session_data


@router.post("/sessions/bulk-assign-exercises", response_model=BulkExerciseAssignResponse)
async def bulk_assign_exercises(
    request: BulkExerciseAssignRequest,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Assign an exercise to multiple sessions at once.

    Creates the same exercise (CW or HW) for each specified session.
    Useful for assigning the same courseware to multiple sessions in bulk.
    Requires a staff account with write access. Tutors may assign exercises
    to other tutors' sessions when helping prepare their lessons.

    - **session_ids**: List of session IDs to assign the exercise to
    - **exercise_type**: Type of exercise ("CW" or "HW")
    - **pdf_name**: PDF filename/path
    - **page_start**: Optional start page
    - **page_end**: Optional end page
    - **remarks**: Optional remarks
    """
    # Rate limit bulk operations
    check_user_rate_limit(current_user.id, "bulk_assign_exercises")

    # Verify all sessions exist
    sessions = db.query(SessionLog).filter(
        SessionLog.id.in_(request.session_ids)
    ).all()

    found_ids = {s.id for s in sessions}
    missing_ids = set(request.session_ids) - found_ids
    if missing_ids:
        raise HTTPException(
            status_code=404,
            detail=f"Sessions not found: {sorted(missing_ids)}"
        )

    # Create exercises for each session
    created_count = 0
    for session_id in request.session_ids:
        new_exercise = SessionExercise(
            session_id=session_id,
            exercise_type=request.exercise_type,
            pdf_name=request.pdf_name,
            page_start=request.page_start,
            page_end=request.page_end,
            remarks=request.remarks,
            url=request.url,
            created_by=current_user.user_email,
            created_at=hk_now()
        )
        db.add(new_exercise)
        created_count += 1

    db.commit()

    return BulkExerciseAssignResponse(
        created_count=created_count,
        session_ids=request.session_ids
    )


@router.patch("/sessions/{session_id}/rate", response_model=SessionResponse)
async def rate_session(
    session_id: int,
    request: RateSessionRequest,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Rate a session and add notes.

    Updates the performance_rating (emoji stars) and notes fields.
    Requires authentication. Tutors can only rate their own sessions.

    - **session_id**: The session's database ID
    - **performance_rating**: Rating as emoji stars (e.g., "⭐⭐⭐")
    - **notes**: Optional notes/comments
    """
    session = db.query(SessionLog).options(
        *session_with_relations()
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    _verify_session_ownership(session, current_user, "rate")

    # Update rating and notes
    session.performance_rating = request.performance_rating
    session.notes = request.notes

    # Update audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    db.commit()
    db.refresh(session)

    # Build response
    session_data = _build_session_response(session, db)

    return session_data


@router.patch("/sessions/{session_id}", response_model=SessionResponse)
async def update_session(
    session_id: int,
    request: SessionUpdate,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Update session fields.

    Updates any provided fields (non-None values).
    Tracks previous status if session_status changes.
    Requires authentication. Tutors can only modify their own sessions,
    except lesson-number-only edits, which any tutor may make (they fix
    lesson numbers on colleagues' sessions when helping schedule make-up
    classes — same openness as reschedule/schedule-makeup).

    - **session_id**: The session's database ID
    - **session_date**: New session date
    - **time_slot**: New time slot (e.g., "16:45 - 18:15")
    - **location**: New location
    - **tutor_id**: New tutor ID
    - **session_status**: New status
    - **performance_rating**: Rating as emoji stars
    - **notes**: Session notes/comments
    """
    if any(getattr(request, name) is not None for name in (
        "session_status", "session_date", "time_slot", "location", "tutor_id"
    )):
        lock_billing_session(db, session_id)

    session = db.query(SessionLog).options(
        *session_with_relations(),
        joinedload(SessionLog.enrollment),  # summer detection on date changes
    ).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail=f"Session with ID {session_id} not found")

    # Check ownership. Lesson-number-only edits are exempt so any tutor can
    # fix lesson numbers while arranging make-ups for colleagues' students.
    if not _is_lesson_number_only_update(request):
        _verify_session_ownership(session, current_user)

    # Cancellation changes coverage and still needs the payment workflow.
    cancels_original = not session.make_up_for_id and (
        request.session_status is not None and request.session_status != session.session_status
        and "Cancelled" in (request.session_status, session.session_status)
    )
    if cancels_original and session.enrollment_id:
        assert_legacy_enrollments_mutable(
            db, [session.enrollment_id], structural=True, action="review schedule changes"
        )
    changes_schedule = any(
        getattr(request, field) is not None and getattr(request, field) != getattr(session, field)
        for field in ("session_date", "time_slot", "location", "tutor_id")
    )
    schedule_change = prepare_schedule_change(db, session.enrollment_id) if changes_schedule else None

    # Only a tutor change keeps the existing slot. Moving or reactivating
    # a booking still requires full eligibility.
    makeup_booking = bool(session.make_up_for_id or session.session_status == "Make-up Class"
                          or request.session_status == "Make-up Class")
    changes_booking = (
        (request.session_date is not None and request.session_date != session.session_date)
        or (request.location is not None and request.location != session.location)
        or (request.time_slot is not None and not same_time_slot(request.time_slot, session.time_slot))
    )
    reactivates = request.session_status == "Make-up Class" and request.session_status != session.session_status
    academic_policy = False
    if makeup_booking and (changes_schedule or reactivates):
        academic_policy = assert_makeup_entitlement(
            db, session, request.session_date or session.session_date,
            existing_booking=not changes_booking and not reactivates,
        )

    # Update fields that are provided (not None)
    if request.session_date is not None:
        # Validate enrollment deadline - ONLY when moving TO regular slot
        # Business rule: Only block scheduling to the student's regular slot (assigned_day + assigned_time)
        # past the enrollment end date. Non-regular slots are allowed past deadline.
        # IMPORTANT: Check against student's CURRENT enrollment (latest by first_lesson_date),
        # not the session's enrollment, to handle cross-enrollment makeups correctly.
        # Only Regular enrollments count - ignore One-Time and Trial
        if session.student_id and request.session_date != session.session_date and not academic_policy:
            if _is_summer_session(session):
                # Summer sessions are not bound to the Regular enrollment's
                # deadline (usually already past by July) nor the 60-day makeup
                # window. Their single rule: land on or before 31 August.
                _assert_summer_reschedule_deadline(
                    session, request.session_date,
                    can_override=current_user.role in ADMIN_WRITE_ROLES,
                )
            else:
                current_enrollment = db.query(Enrollment).filter(
                    Enrollment.student_id == session.student_id,
                    Enrollment.enrollment_type == 'Regular',
                    Enrollment.payment_status != "Cancelled"
                ).order_by(Enrollment.first_lesson_date.desc()).first()

                if current_enrollment and current_enrollment.assigned_day and current_enrollment.assigned_time:
                    # Determine the effective time slot (new one if changing, otherwise current)
                    proposed_time = request.time_slot if request.time_slot else session.time_slot
                    proposed_day = request.session_date.strftime('%a')
                    is_regular_slot = (
                        proposed_day == current_enrollment.assigned_day and
                        proposed_time == current_enrollment.assigned_time
                    )

                    if is_regular_slot and current_enrollment.first_lesson_date and current_enrollment.lessons_paid:
                        try:
                            effective_end_result = db.execute(text("""
                                SELECT calculate_effective_end_date(
                                    :first_lesson_date,
                                    :lessons_paid,
                                    COALESCE(:extension_weeks, 0)
                                ) as effective_end_date
                            """), {
                                "first_lesson_date": current_enrollment.first_lesson_date,
                                "lessons_paid": current_enrollment.lessons_paid,
                                "extension_weeks": current_enrollment.deadline_extension_weeks or 0
                            }).fetchone()

                            if effective_end_result and effective_end_result.effective_end_date:
                                effective_end_date = effective_end_result.effective_end_date
                                if request.session_date > effective_end_date:
                                    raise HTTPException(
                                        status_code=400,
                                        detail={
                                            "error": "ENROLLMENT_DEADLINE_EXCEEDED",
                                            "message": f"Cannot move session to regular slot ({current_enrollment.assigned_day} {current_enrollment.assigned_time}) past enrollment end date ({effective_end_date}). Request a deadline extension first.",
                                            "effective_end_date": str(effective_end_date),
                                            "enrollment_id": current_enrollment.id,
                                            "session_id": session_id,
                                            "extension_required": True
                                        }
                                    )
                        except HTTPException:
                            raise  # Re-raise HTTPExceptions
                        except SQLAlchemyError as e:
                            # Log but don't block if SQL function doesn't exist
                            logger.warning(f"Could not check enrollment deadline: {e}")

                # 60-day makeup restriction (Super Admin can override)
                # Only applies to makeup sessions (those with make_up_for_id)
                if session.make_up_for_id:
                    is_super_admin = current_user.role == "Super Admin"
                    if not is_super_admin:
                        root_original = _find_root_original_session(session, db)
                        days_since_original = (request.session_date - root_original.session_date).days

                        if days_since_original > 60:
                            # Check if session has an approved extension (bypasses 60-day rule)
                            has_approved_extension = db.query(ExtensionRequest).filter(
                                ExtensionRequest.session_id == session.id,
                                ExtensionRequest.request_status == 'Approved'
                            ).first() is not None

                            if not has_approved_extension:
                                raise HTTPException(
                                    status_code=400,
                                    detail={
                                        "error": "MAKEUP_60_DAY_EXCEEDED",
                                        "message": f"Makeup must be within 60 days of original session ({root_original.session_date}). This would be {days_since_original} days later.",
                                        "original_session_id": root_original.id,
                                        "original_session_date": str(root_original.session_date),
                                        "days_difference": days_since_original,
                                        "max_allowed_days": 60
                                    }
                                )

        session.session_date = request.session_date

    if request.time_slot is not None:
        session.time_slot = request.time_slot

    if request.location is not None:
        session.location = request.location

    if request.tutor_id is not None:
        session.tutor_id = request.tutor_id

    if request.session_status is not None and request.session_status != session.session_status:
        # Track previous status for undo functionality
        session.previous_session_status = session.session_status
        session.session_status = request.session_status

    if request.performance_rating is not None:
        session.performance_rating = request.performance_rating

    if request.notes is not None:
        session.notes = request.notes

    if request.clear_lesson_number:
        session.lesson_number = None
    elif request.lesson_number is not None:
        # Guard: warn when the student already has another active summer
        # session at this lesson_number. The students table currently
        # deduplicates by lesson_number and silently drops extras (see
        # get_student_lessons), so admins should confirm the double-up is
        # intentional before committing.
        if (
            request.lesson_number != session.lesson_number
            and session.student_id is not None
            and session.summer_session_id is not None
            and not request.force_lesson_duplicate
        ):
            duplicate = (
                db.query(SessionLog)
                .filter(
                    SessionLog.student_id == session.student_id,
                    SessionLog.summer_session_id.isnot(None),
                    SessionLog.lesson_number == request.lesson_number,
                    SessionLog.id != session.id,
                    SessionLog.session_status != "Cancelled",
                )
                .first()
            )
            if duplicate is not None:
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": "DUPLICATE_LESSON_NUMBER",
                        "message": (
                            f"Student already has another active session at "
                            f"Lesson {request.lesson_number} "
                            f"({duplicate.session_date}). Save anyway?"
                        ),
                        "other_session_id": duplicate.id,
                        "other_session_date": str(duplicate.session_date) if duplicate.session_date else None,
                    },
                )
        session.lesson_number = request.lesson_number

    # Set audit columns
    session.last_modified_by = current_user.user_email
    session.last_modified_time = hk_now()

    # Handle revision slot linking when date/time/location changes
    if any([request.session_date, request.time_slot, request.location]):
        # Check if session already linked - verify it still matches
        if session.exam_revision_slot_id:
            current_slot = db.query(ExamRevisionSlot).filter(
                ExamRevisionSlot.id == session.exam_revision_slot_id
            ).first()
            # Auto-unlink if no longer matches
            if current_slot and (
                current_slot.session_date != session.session_date or
                current_slot.time_slot != session.time_slot or
                current_slot.location != session.location
            ):
                session.exam_revision_slot_id = None

        # Try to auto-link if not linked
        if session.exam_revision_slot_id is None and session.student:
            matching_slot = db.query(ExamRevisionSlot).join(
                CalendarEvent, ExamRevisionSlot.calendar_event_id == CalendarEvent.id
            ).filter(
                ExamRevisionSlot.session_date == session.session_date,
                time_slot_matches(ExamRevisionSlot.time_slot, session.time_slot),
                ExamRevisionSlot.location == session.location,
                or_(CalendarEvent.school.is_(None), CalendarEvent.school == session.student.school),
                or_(CalendarEvent.grade.is_(None), CalendarEvent.grade == session.student.grade),
                or_(
                    CalendarEvent.academic_stream.is_(None),
                    session.student.grade not in ['F4', 'F5', 'F6'],
                    CalendarEvent.academic_stream == session.student.academic_stream
                )
            ).first()

            if matching_slot:
                session.exam_revision_slot_id = matching_slot.id

    # A lesson moved onto the day a tutor recorded one fills itself in from that record.
    if request.session_date is not None or request.time_slot is not None:
        fill_unlisted_lessons(db, [session.student_id], current_user.user_email)

    finish_schedule_change(db, schedule_change, current_user)

    db.commit()
    db.refresh(session)

    # Build response
    session_data = _build_session_response(session, db)

    return session_data


@router.get("/sessions/{session_id}/upcoming-tests", response_model=List[UpcomingTestAlert])
def get_upcoming_tests(
    session_id: int,
    db: Session = Depends(get_db)
):
    """
    Get upcoming tests/exams for a student's school and grade within 14 days of the session date.

    - **session_id**: The session's database ID

    Returns:
    - List of upcoming tests within 14 days
    - Each test includes school, grade, event type, date, and days_until countdown
    """
    from services.google_calendar_service import get_upcoming_tests_for_session, sync_calendar_events

    # Auto-sync calendar events (respects 15-min TTL, won't sync if recent)
    try:
        sync_calendar_events(db=db, force_sync=False)
    except (OSError, SQLAlchemyError) as e:
        # Log but don't fail the request if sync fails (network/db errors)
        logger.warning(f"Calendar sync failed (non-fatal): {e}")

    # Get session to extract student info
    session = db.query(SessionLog).filter(SessionLog.id == session_id).first()

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    # Get student to extract school, grade, and academic stream
    student = db.query(Student).filter(Student.id == session.student_id).first()

    if not student or not student.school or not student.grade:
        # Return empty list if student doesn't have required info
        return []

    # Get upcoming tests for this student's school and grade
    upcoming_tests = get_upcoming_tests_for_session(
        db=db,
        school=student.school,
        grade=student.grade,
        academic_stream=student.academic_stream,
        session_date=session.session_date,
        days_ahead=14
    )

    return upcoming_tests


@router.post("/calendar/sync")
async def sync_calendar(
    force: bool = False,
    days_behind: int = Query(0, ge=0, le=730, description="Days in past to sync"),
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """
    Manually sync calendar events from Google Calendar.

    Requires admin access.

    - **force**: If true, force sync even if last sync was recent
    - **days_behind**: Days in the past to sync (default: 0, max: 730)

    Returns:
    - Number of events synced
    """
    from services.google_calendar_service import sync_calendar_events

    try:
        result = sync_calendar_events(db=db, force_sync=force, days_behind=days_behind)
        return {
            "success": True,
            "events_synced": result["synced"],
            "events_deleted": result["deleted"],
            "message": f"Synced {result['synced']} events, deleted {result['deleted']} orphaned events"
        }
    except (OSError, SQLAlchemyError) as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to sync calendar: {str(e)}"
        )


@router.get("/calendar/events", response_model=List[CalendarEventResponse])
def get_calendar_events(
    days_ahead: int = Query(30, ge=1, le=365, description="Number of days ahead to fetch events"),
    include_past: bool = Query(False, description="Include past events"),
    days_behind: int = Query(365, ge=0, le=730, description="Days in past if include_past=True"),
    db: Session = Depends(get_db)
):
    """
    Get calendar events (tests/exams) within the specified date range.

    - **days_ahead**: Number of days ahead to fetch events (default: 30, max: 365)
    - **include_past**: Include past events (default: False)
    - **days_behind**: Days in the past to include if include_past=True (default: 365)

    Returns:
    - List of calendar events sorted by start date
    """
    from services.google_calendar_service import sync_calendar_events
    from models import CalendarEvent

    # Auto-sync calendar events (respects 15-min TTL)
    # When include_past is True, also sync past events
    try:
        sync_calendar_events(db=db, force_sync=False, days_behind=days_behind if include_past else 0)
    except (OSError, SQLAlchemyError) as e:
        # Log but don't fail if sync fails (network/db errors)
        logger.warning(f"Calendar sync failed (non-fatal): {e}")

    # Fetch events within date range
    end_date = hk_now().date() + timedelta(days=days_ahead)

    if include_past:
        start_date = hk_now().date() - timedelta(days=days_behind)
    else:
        start_date = hk_now().date()

    events = db.query(CalendarEvent).filter(
        CalendarEvent.start_date >= start_date,
        CalendarEvent.start_date <= end_date
    ).order_by(CalendarEvent.start_date).all()

    # Add revision slot counts
    for event in events:
        event.revision_slot_count = len(event.revision_slots) if event.revision_slots else 0

    return events


@router.post("/calendar/events", response_model=CalendarEventResponse)
async def create_calendar_event(
    request: CalendarEventCreate,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Create a new calendar event with Google Calendar sync.

    Requires admin role. The event will be:
    1. Created in Google Calendar first
    2. Then saved to local database with the Google event_id

    If Google Calendar sync fails, the event is NOT created.
    """
    from services.google_calendar_service import GoogleCalendarService

    try:
        # Create in Google Calendar first (requires Service Account)
        calendar_service = GoogleCalendarService(use_oauth=True)
        google_event_id = calendar_service.create_event(
            title=request.title,
            start_date=request.start_date,
            end_date=request.end_date,
            description=request.description
        )
    except ValueError as e:
        raise HTTPException(
            status_code=500,
            detail=f"Google Calendar write not configured: {str(e)}"
        )
    except OSError as e:
        logger.error(f"Failed to create event in Google Calendar: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Failed to create event in Google Calendar: {str(e)}"
        )

    # Save to local database with Google event_id
    event = CalendarEvent(
        event_id=google_event_id,
        title=request.title,
        description=request.description,
        start_date=request.start_date,
        end_date=request.end_date or request.start_date,
        school=request.school,
        grade=request.grade,
        academic_stream=request.academic_stream,
        event_type=request.event_type,
        last_synced_at=datetime.now(timezone.utc)
    )
    db.add(event)
    db.commit()
    db.refresh(event)

    event.revision_slot_count = 0
    logger.info(f"Created calendar event {event.id} (Google: {google_event_id}) by {current_user.user_email}")
    return event


@router.patch("/calendar/events/{event_id}", response_model=CalendarEventResponse)
async def update_calendar_event(
    event_id: int,
    request: CalendarEventUpdate,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Update a calendar event with Google Calendar sync.

    Requires admin role. The event will be:
    1. Updated in Google Calendar first
    2. Then updated in local database

    If Google Calendar sync fails, the local update is NOT applied.
    """
    from services.google_calendar_service import GoogleCalendarService

    event = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Calendar event not found")

    # Get update fields
    updates = request.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update")

    try:
        # Update in Google Calendar first
        calendar_service = GoogleCalendarService(use_oauth=True)
        calendar_service.update_event(
            event_id=event.event_id,
            title=updates.get('title'),
            start_date=updates.get('start_date'),
            end_date=updates.get('end_date'),
            description=updates.get('description')
        )
    except ValueError as e:
        raise HTTPException(
            status_code=500,
            detail=f"Google Calendar write not configured: {str(e)}"
        )
    except OSError as e:
        logger.error(f"Failed to update event in Google Calendar: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Failed to update event in Google Calendar: {str(e)}"
        )

    # Update local database
    for field, value in updates.items():
        setattr(event, field, value)
    event.last_synced_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(event)

    event.revision_slot_count = len(event.revision_slots) if event.revision_slots else 0
    logger.info(f"Updated calendar event {event.id} by {current_user.user_email}")
    return event


@router.delete("/calendar/events/{event_id}")
async def delete_calendar_event(
    event_id: int,
    current_user: Tutor = Depends(reject_read_only),
    db: Session = Depends(get_db)
):
    """
    Delete a calendar event with Google Calendar sync.

    Requires admin role. The event will be:
    1. Checked for linked revision slots (deletion blocked if any exist)
    2. Deleted from Google Calendar
    3. Deleted from local database

    Returns error if the event has revision slots - they must be removed first.
    """
    from services.google_calendar_service import GoogleCalendarService

    event = db.query(CalendarEvent).options(
        joinedload(CalendarEvent.revision_slots)
    ).filter(CalendarEvent.id == event_id).first()

    if not event:
        raise HTTPException(status_code=404, detail="Calendar event not found")

    # Block deletion if event has revision slots
    if event.revision_slots and len(event.revision_slots) > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot delete: event has {len(event.revision_slots)} revision slot(s). Remove them first."
        )

    try:
        # Delete from Google Calendar first
        calendar_service = GoogleCalendarService(use_oauth=True)
        calendar_service.delete_event(event.event_id)
    except ValueError as e:
        raise HTTPException(
            status_code=500,
            detail=f"Google Calendar write not configured: {str(e)}"
        )
    except OSError as e:
        # Log warning but continue - event might already be deleted in Google
        logger.warning(f"Failed to delete from Google Calendar (continuing): {e}")

    # Delete from local database
    db.delete(event)
    db.commit()

    logger.info(f"Deleted calendar event {event_id} by {current_user.user_email}")
    return {"message": "Event deleted successfully"}
