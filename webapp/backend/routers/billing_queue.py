"""Scoped renewal worklist, continuation decisions and canonical reminder counts."""
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from auth.dependencies import get_current_user, require_admin_write
from billing.queue import URGENCY_ORDER, build_queue, queue_available, queue_counts
from billing.schemas import ContinuationReview, BillingQueueCountResponse, BillingQueueResponse, BillingQueueUrgencyCounts, QueueStage
from database import get_db
from models import Student, TerminationRecord, Tutor
from utils.time_slots import same_time_slot, time_slot_key
from routers.billing import POLICY, holiday_dates, source_scope, student_number_order, today

router = APIRouter()
MONTH_PATTERN = r'^\d{4}-(0[1-9]|1[0-2])$'


def scoped_rows(request, user, db, collection_month, location, tutor_id):
    viewed = source_scope(request, user, tutor_id)
    if not queue_available():
        raise HTTPException(status_code=503, detail='The renewal queue is not available yet.')
    as_of = today()
    month = collection_month or as_of.strftime('%Y-%m')
    if not (f'{POLICY.academic_start.year}-01' <= month <= f'{POLICY.regular_end.year}-12'):
        raise HTTPException(status_code=422, detail='Choose a collection month in this teaching year.')
    rows = build_queue(db, as_of=as_of, collection_month=month, holidays=holiday_dates(db),
                       tutor_id=viewed, location=location, policy=POLICY)
    rows.sort(key=lambda row: (URGENCY_ORDER[row.urgency], student_number_order(row.student)))
    return as_of, month, rows


def filter_classes(rows, *, weekday=None, time_slot=None, expires_from=None, expires_to=None, location=None):
    if expires_from and expires_to and expires_from > expires_to:
        raise HTTPException(status_code=422, detail='The expiry start date must be on or before the end date.')
    if not any((weekday, time_slot, expires_from, expires_to)):
        return rows
    # Every selected condition belongs to the same class, not two different
    # enrollments of a twice-weekly student. Filter before counts/pagination.
    def matches(enrollment):
        return ((not location or enrollment.location == location)
            and (not weekday or (enrollment.weekday or '')[:3] == weekday)
            and (not time_slot or same_time_slot(enrollment.time_slot, time_slot))
            and (not expires_from or (enrollment.effective_end_date is not None and enrollment.effective_end_date >= expires_from))
            and (not expires_to or (enrollment.effective_end_date is not None and enrollment.effective_end_date <= expires_to)))
    return [row for row in rows if any(matches(enrollment) for enrollment in row.current_enrollments)]


def time_slot_options(rows, location, weekday=None):
    values = {}
    for row in rows:
        for enrollment in row.current_enrollments:
            if (enrollment.time_slot and (not location or enrollment.location == location)
                    and (not weekday or (enrollment.weekday or '')[:3] == weekday)):
                values.setdefault(time_slot_key(enrollment.time_slot), enrollment.time_slot)
    return sorted(values.values())


@router.get('/billing/queue/counts', response_model=BillingQueueCountResponse)
def get_queue_counts(
    request: Request,
    collection_month: str | None = Query(default=None, pattern=MONTH_PATTERN),
    location: str | None = Query(default=None, max_length=100),
    tutor_id: int | None = Query(default=None, gt=0),
    weekday: Literal['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] | None = None,
    time_slot: str | None = Query(default=None, min_length=1, max_length=100),
    expires_from: date | None = None,
    expires_to: date | None = None,
    user: Tutor = Depends(get_current_user), db: Session = Depends(get_db),
):
    as_of, month, rows = scoped_rows(request, user, db, collection_month, location, tutor_id)
    rows = filter_classes(rows, weekday=weekday, time_slot=time_slot, expires_from=expires_from,
                          expires_to=expires_to, location=location)
    return BillingQueueCountResponse(as_of=as_of, collection_month=month, **queue_counts(rows).model_dump())


@router.get('/billing/queue', response_model=BillingQueueResponse)
def get_queue(
    request: Request,
    collection_month: str | None = Query(default=None, pattern=MONTH_PATTERN),
    stage: QueueStage | None = None,
    needs_checking: bool | None = None,
    search: str | None = Query(default=None, max_length=200),
    sort: Literal['expiry', 'student_id'] = 'expiry',
    weekday: Literal['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] | None = None,
    time_slot: str | None = Query(default=None, min_length=1, max_length=100),
    expires_from: date | None = None,
    expires_to: date | None = None,
    row_key: str | None = Query(default=None, min_length=1, max_length=200),
    location: str | None = Query(default=None, max_length=100),
    tutor_id: int | None = Query(default=None, gt=0),
    offset: int = Query(default=0, ge=0), limit: int = Query(default=50, ge=1, le=200),
    user: Tutor = Depends(get_current_user), db: Session = Depends(get_db),
):
    as_of, month, rows = scoped_rows(request, user, db, collection_month, location, tutor_id)
    slots = time_slot_options(rows, location, weekday)
    rows = filter_classes(rows, weekday=weekday, time_slot=time_slot, expires_from=expires_from,
                          expires_to=expires_to, location=location)
    counts = queue_counts(rows)
    if stage == 'attention':
        # Older deep links can still find warnings after the stage tabs change.
        rows = [r for r in rows if r.needs_checking and r.stage != 'no_payment']
    else:
        rows = [r for r in rows if (r.stage == stage if stage else r.stage != 'no_payment')]
    if needs_checking is not None:
        rows = [r for r in rows if r.needs_checking == needs_checking]
    if search and search.strip():
        term = search.strip().casefold()
        rows = [r for r in rows if term in r.student.student_name.casefold()
                or term in (r.student.school_student_id or '').casefold()]
    if stage in {"prepare", "continuation"} and sort == 'expiry':
        # Keep the urgency sections, then show the first class that expires.
        rows.sort(key=lambda row: (URGENCY_ORDER[row.urgency],
            min((enrollment.effective_end_date for enrollment in row.current_enrollments
                 if enrollment.effective_end_date is not None), default=date.max),
            student_number_order(row.student)))
    urgency_counts = BillingQueueUrgencyCounts()
    for row in rows:
        setattr(urgency_counts, row.urgency, getattr(urgency_counts, row.urgency) + 1)
    navigation = [{'key': row.key, 'student_id': row.student.id} for row in rows]
    # A scoped key lookup lets explicit next-student navigation survive a
    # preceding row leaving the stage after creation or message-sent actions.
    page_rows = [row for row in rows if row.key == row_key] if row_key else rows[offset:offset + limit]
    return BillingQueueResponse(time_slots=slots, navigation=navigation, as_of=as_of, collection_month=month, counts=counts, urgency_counts=urgency_counts,
                                total=len(rows), offset=offset, limit=limit, rows=page_rows)


@router.post('/billing/queue/{student_id}/terminate')
def terminate_renewal(student_id: int, expected: ContinuationReview,
                      user: Tutor = Depends(require_admin_write), db: Session = Depends(get_db)):
    """Set the report flag without replacing a tutor's reason or touching bookings."""
    from services.renewal_participation import continuations
    if not queue_available():
        raise HTTPException(503, 'The renewal queue is not available yet.')
    if not db.query(Student.id).filter_by(id=student_id).with_for_update().first():
        raise HTTPException(404, 'Student not found.')
    as_of = today()
    decision = continuations(db, [student_id], as_of).get(student_id)
    if (not decision or decision.expiry > as_of - timedelta(days=30)
            or (decision.enrollment_id, decision.expiry, decision.year, decision.quarter, decision.conflict)
            != (expected.enrollment_id, expected.expiry, expected.year, expected.quarter, expected.conflict)):
        raise HTTPException(409, 'The enrollment or bookings changed. Refresh renewals and review again.')
    record = db.query(TerminationRecord).filter_by(student_id=student_id, year=decision.year,
                                                  quarter=decision.quarter).with_for_update().first()
    if record is None:
        record = TerminationRecord(student_id=student_id, year=decision.year, quarter=decision.quarter)
        db.add(record)
    if record.count_as_terminated and not decision.counted:
        raise HTTPException(409, 'An earlier report decision exists. Review the termination report.')
    if not record.count_as_terminated:
        record.tutor_id = decision.tutor_id
        record.updated_by = user.user_email
        record.count_as_terminated = True
        db.commit()
    return {'count_as_terminated': True}
