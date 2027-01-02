"""
Shared response builder functions.

Centralizes the common patterns for building API response objects
from SQLAlchemy models with loaded relationships.
"""
from typing import Optional
from datetime import date
from sqlalchemy.orm import Session
from models import SessionLog, Tutor, SummerSession, SummerCourseSlot, SummerLesson
from schemas import SessionResponse, SessionExerciseResponse, LinkedSessionInfo


def _find_root_original_session_date(session: SessionLog, db: Session):
    """
    Trace back through make_up_for_id chain to find the root original session's date.

    Returns None if not a makeup session or if chain traversal fails.
    """
    if not session.make_up_for_id:
        return None

    visited = set()
    current = session

    while current.make_up_for_id and current.id not in visited:
        visited.add(current.id)
        parent = db.query(SessionLog).filter(
            SessionLog.id == current.make_up_for_id
        ).first()
        if not parent:
            break
        current = parent

    return current.session_date


def batch_find_root_original_session_dates(
    sessions: list,
    db: Session,
) -> dict[int, date]:
    """
    Batch-resolve root original session dates for a list of sessions.

    Returns a dict mapping session_id -> root_original_date for sessions
    that are makeups. Non-makeup sessions are excluded from the result.
    """
    makeup_sessions = [s for s in sessions if s.make_up_for_id]
    if not makeup_sessions:
        return {}

    # Build a map of all sessions we already have
    known_sessions = {s.id: s for s in sessions}

    # Collect parent IDs we need to trace
    ids_to_fetch = {s.make_up_for_id for s in makeup_sessions}

    # Iteratively load parent sessions until all chains are resolved
    while ids_to_fetch - set(known_sessions.keys()):
        missing_ids = list(ids_to_fetch - set(known_sessions.keys()))
        parents = db.query(SessionLog).filter(
            SessionLog.id.in_(missing_ids)
        ).all()
        if not parents:
            break
        for p in parents:
            known_sessions[p.id] = p
            if p.make_up_for_id:
                ids_to_fetch.add(p.make_up_for_id)

    # Trace each makeup session to its root
    result = {}
    for s in makeup_sessions:
        visited = set()
        current = s
        while current.make_up_for_id and current.id not in visited:
            visited.add(current.id)
            parent = known_sessions.get(current.make_up_for_id)
            if not parent:
                break
            current = parent
        result[s.id] = current.session_date

    return result


def batch_load_summer_slots(sessions: list, db: Session) -> dict:
    """
    Resolve summer class identity for a batch of session_log rows.

    Per-row preference order:
    1. Hosting match — a materialised SummerLesson whose (lesson_date,
       slot.time_slot, slot.tutor_id) equals the row's (session_date,
       time_slot, tutor_id). This is the class physically taught in that
       cell, so make-ups hosted in another class resolve to the hosting
       class, and make-up origins (whose summer linkage moved to the
       successor row) still resolve via their cell. The tutor-conflict
       guard keeps one slot per tutor/date/time, so the match is unique.
    2. Home slot — summer_sessions.slot_id via the row's summer_session_id,
       for rows at a time with no summer class (standalone make-ups).

    Candidates are rows with summer_session_id plus rows on Summer
    enrollments (origins have no linkage left after the handoff).

    Returns {session_log.id: (SummerCourseSlot, is_host)}; rows that
    resolve to nothing are simply absent. is_host is True for hosting
    matches and False for home-slot fallbacks — a fallback means no class
    of the row's tutor is hosted in its cell, so the slot describes where
    the student belongs, not what is being taught there. Clients cluster
    such stray rows under a generic header instead of the home class.
    """
    # The list endpoint eager-loads enrollment, so this costs no extra
    # queries there; single-session callers lazy-load at most one row.
    candidates = [
        s for s in sessions
        if s.summer_session_id
        or (s.enrollment_id and s.enrollment and s.enrollment.enrollment_type == 'Summer')
    ]
    if not candidates:
        return {}
    linked = [s for s in candidates if s.summer_session_id]

    dates = {s.session_date for s in candidates if s.session_date}
    host_by_cell = {}
    if dates:
        rows = (
            db.query(SummerLesson.lesson_date, SummerCourseSlot)
            .join(SummerCourseSlot, SummerLesson.slot_id == SummerCourseSlot.id)
            .filter(SummerLesson.lesson_date.in_(dates))
            .all()
        )
        for lesson_date, slot in rows:
            host_by_cell[(lesson_date, slot.time_slot, slot.tutor_id)] = slot

    summer_ids = {s.summer_session_id for s in linked}
    home_by_ss_id = {}
    if summer_ids:
        rows = (
            db.query(SummerSession.id, SummerCourseSlot)
            .join(SummerCourseSlot, SummerSession.slot_id == SummerCourseSlot.id)
            .filter(SummerSession.id.in_(summer_ids))
            .all()
        )
        home_by_ss_id = {ss_id: slot for ss_id, slot in rows}

    result = {}
    for s in candidates:
        slot = host_by_cell.get((s.session_date, s.time_slot, s.tutor_id))
        if slot is not None:
            result[s.id] = (slot, True)
        elif s.summer_session_id:
            home = home_by_ss_id.get(s.summer_session_id)
            if home is not None:
                result[s.id] = (home, False)
    return result


def borrowed_lesson_number(session: SessionLog, successor: Optional[SessionLog]) -> Optional[int]:
    """
    Summer make-up origins hand lesson_number to the successor row when a
    make-up is booked. Return the successor's number for display when the
    origin's own is NULL; the DB value stays NULL so the one-live-row
    invariant and the duplicate-lesson guard are untouched.
    """
    if session.lesson_number is not None or successor is None:
        return None
    if successor.summer_session_id is None:
        return None
    return successor.lesson_number


def build_session_response(session: SessionLog, db: Optional[Session] = None, root_dates: Optional[dict] = None, summer_slots: Optional[dict] = None, linked_sessions: Optional[dict] = None, makeup_eligibilities: Optional[dict] = None, due_dates: Optional[dict] = None) -> SessionResponse:
    """
    Build a SessionResponse from a SessionLog with student/tutor/exercise data.

    Centralizes the common pattern of populating student fields, tutor name,
    and exercises from the loaded session relationships.

    Args:
        session: SessionLog with student, tutor, and exercises relationships loaded

    Returns:
        SessionResponse with all fields populated
    """
    data = SessionResponse.model_validate(session)
    if makeup_eligibilities is not None:
        data.makeup_eligibility = makeup_eligibilities.get(session.id)
    elif db is not None:
        from services.makeup_entitlement import eligibility_for_sessions
        data.makeup_eligibility = eligibility_for_sessions(db, [session.id]).get(session.id)
    data.student_name = session.student.student_name if session.student else None
    data.tutor_name = session.tutor.tutor_name if session.tutor else None
    data.tutor_nickname = session.tutor.nickname if session.tutor else None
    data.school_student_id = session.student.school_student_id if session.student else None
    data.grade = session.student.grade if session.student else None
    data.lang_stream = session.student.lang_stream if session.student else None
    data.school = session.student.school if session.student else None
    data.exercises = [
        SessionExerciseResponse.model_validate(ex)
        for ex in session.exercises
    ] if session.exercises else []
    # Extension request info (if exists)
    if session.extension_request:
        data.extension_request_id = session.extension_request.id
        data.extension_request_status = session.extension_request.request_status
    # Compute root original session date for makeup sessions (for 60-day rule)
    if session.make_up_for_id:
        if root_dates is not None:
            data.root_original_session_date = root_dates.get(session.id)
        elif db:
            data.root_original_session_date = _find_root_original_session_date(session, db)
    # Enrollment payment status (if enrollment is loaded)
    if hasattr(session, 'enrollment') and session.enrollment:
        data.enrollment_payment_status = session.enrollment.payment_status
        if due_dates is None and db is not None:
            from services.payment_dates import payment_due_dates
            due_dates = payment_due_dates(db, [session.enrollment])
        data.enrollment_payment_due_date = (due_dates or {}).get(session.enrollment_id)
    # Summer class identity (slot of the class hosting this row's cell)
    slot_entry = None
    if summer_slots is not None:
        slot_entry = summer_slots.get(session.id)
    elif db:
        slot_entry = batch_load_summer_slots([session], db).get(session.id)
    if slot_entry:
        slot, is_host = slot_entry
        data.summer_slot_id = slot.id
        data.summer_class_grade = slot.grade
        data.summer_course_type = slot.course_type
        data.summer_slot_label = slot.slot_label
        data.summer_stray = not is_host
    # Borrow the successor's lesson number for make-up origins so every
    # endpoint's response keeps the badge consistent with the list view.
    if data.lesson_number is None and session.rescheduled_to_id:
        if linked_sessions is not None:
            successor = linked_sessions.get(session.rescheduled_to_id)
        elif db is not None:
            successor = db.query(SessionLog).filter(
                SessionLog.id == session.rescheduled_to_id
            ).first()
        else:
            successor = None
        data.moved_lesson_number = borrowed_lesson_number(session, successor)
    return data


def build_linked_session_info(session: SessionLog, tutor: Tutor = None) -> LinkedSessionInfo:
    """
    Build a LinkedSessionInfo object from a session.

    Used for representing linked sessions (rescheduled_to, make_up_for) in responses.

    Args:
        session: SessionLog to build info from
        tutor: Optional Tutor object (if already loaded separately)

    Returns:
        LinkedSessionInfo with basic session details
    """
    return LinkedSessionInfo(
        id=session.id,
        session_date=session.session_date,
        time_slot=session.time_slot,
        tutor_name=tutor.tutor_name if tutor else None,
        tutor_nickname=tutor.nickname if tutor else None,
        session_status=session.session_status
    )
