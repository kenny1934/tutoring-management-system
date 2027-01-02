"""Batch reads for the student list and its current tutor filter."""
from datetime import date

from sqlalchemy.orm import joinedload, load_only, selectinload

from billing.guards import billing_metadata
from services.payment_dates import payment_due_dates
from models import Enrollment, Holiday, SessionLog, Tutor
from routers.enrollments import bulk_load_summer_end_dates, calculate_effective_end_date_bulk
from schemas import CurrentClass, StudentOverview
from services.makeup_entitlement import participation_states_for_students
from services.renewal_participation import continuations


def participation_for_list(db, ids, today):
    if not ids:
        return {}
    states = participation_states_for_students(db, ids, as_of=today)
    decisions = continuations(db, ids, today, confirmed_only=True)
    for sid in ids:
        state = states.get(sid, 'Active')
        decision = decisions.get(sid)
        if state == 'Left' or (state == 'Active' and decision and decision.terminated):
            state = 'Terminated'
        states[sid] = state
    return states


def student_overviews(db, ids, today: date, tutor_id=None):
    """A tutor restriction narrows candidates only. Display all classes on the page."""
    results = {sid: StudentOverview() for sid in ids}
    if not results:
        return results
    query = db.query(Enrollment).filter(
        Enrollment.student_id.in_(ids), Enrollment.payment_status != 'Cancelled',
        Enrollment.first_lesson_date.isnot(None),
    )
    if tutor_id is not None:
        query = query.filter(Enrollment.tutor_id == tutor_id, Enrollment.first_lesson_date <= today)
    rows = query.options(
        load_only(Enrollment.student_id, Enrollment.tutor_id, Enrollment.first_lesson_date,
                  Enrollment.payment_status, Enrollment.enrollment_type, Enrollment.lessons_paid,
                  Enrollment.deadline_extension_weeks, Enrollment.summer_application_id,
                  Enrollment.assigned_day, Enrollment.assigned_time, Enrollment.payment_deadline,
                  Enrollment.discount_override_code),
        joinedload(Enrollment.tutor).load_only(Tutor.tutor_name),
    ).order_by(Enrollment.first_lesson_date, Enrollment.id).all()
    started = []
    for row in rows:
        if row.first_lesson_date <= today:
            started.append(row)
        elif not results[row.student_id].next_start:
            results[row.student_id].next_start = row.first_lesson_date
    if not started:
        return results
    # The expiry helper reads actual bookings for one-time classes.
    one_time = [row.id for row in started if row.enrollment_type == 'One-Time']
    if one_time:
        db.query(Enrollment).filter(Enrollment.id.in_(one_time)).options(
            load_only(Enrollment.id),
            selectinload(Enrollment.sessions).load_only(SessionLog.session_date, SessionLog.session_status)
        ).all()
    billing_metadata(db, started)
    due = payment_due_dates(db, started)
    summer = bulk_load_summer_end_dates(db, started)
    holidays = {day: True for day, in db.query(Holiday.holiday_date)}
    for row in started:
        summary = results[row.student_id]
        end = calculate_effective_end_date_bulk(row, holidays, summer)
        if end and end >= today:
            summary.classes.append(CurrentClass(
                payment_due_date=due.get(row.id),
                id=row.id, tutor_name=row.tutor.tutor_name if row.tutor else None,
                enrollment_type=row.enrollment_type, payment_status=row.payment_status,
                assigned_day=row.assigned_day, assigned_time=row.assigned_time, end=end,
            ))
    return results
