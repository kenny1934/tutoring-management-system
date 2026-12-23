"""Read a quarterly decision against the student's latest regular enrollment.

No participation events are synthesized. Only the admin participation flow
can release a booked make-up or change historical eligibility.
"""
from dataclasses import dataclass
from datetime import date

from billing.calculator import BillingPolicy
from billing.models import BillingPaymentLine
from billing.workflow import workflow_storage_enabled
from models import Enrollment, Holiday, SessionLog, SummerCourseConfig, TerminationRecord
from quarters import attribute_quarter, build_quarter_window


@dataclass(frozen=True)
class Continuation:
    enrollment_id: int
    tutor_id: int | None
    expiry: date
    quarter: int
    year: int
    counted: bool
    conflict: str | None
    period_start: date
    period_end: date

    @property
    def terminated(self):
        return self.counted and not self.conflict


def continuations(db, ids, as_of, *, confirmed_only=False, policy=BillingPolicy()):
    """Resolve in batches across all branches, even for a tutor-scoped queue."""
    from routers.enrollments import calculate_effective_end_date_bulk
    from services.makeup_entitlement import storage_enabled
    from makeup_models import MakeupParticipation, MakeupParticipationEvent

    ids = set(ids)
    if not ids:
        return {}
    records = {(r.student_id, r.quarter, r.year): r for r in db.query(TerminationRecord).filter(
        TerminationRecord.student_id.in_(ids), TerminationRecord.count_as_terminated.is_(True),
        TerminationRecord.year >= policy.academic_start.year - 1, TerminationRecord.year <= as_of.year,
    )}
    if confirmed_only:
        ids = {sid for sid, _, _ in records}
        if not ids:
            return {}

    # A return beyond a report's comeback cutoff must still win here.
    courses = db.query(Enrollment.id, Enrollment.student_id, Enrollment.tutor_id,
        Enrollment.first_lesson_date, Enrollment.lessons_paid, Enrollment.deadline_extension_weeks,
        Enrollment.enrollment_type, Enrollment.payment_status).filter(
        Enrollment.student_id.in_(ids), Enrollment.enrollment_type == 'Regular',
        Enrollment.payment_status != 'Cancelled',
        Enrollment.first_lesson_date.isnot(None),
    ).order_by(Enrollment.first_lesson_date, Enrollment.id).all()
    latest = {c.student_id: c for c in courses}
    eligible = {sid for sid, c in latest.items() if c.first_lesson_date < as_of
                and c.payment_status in ('Paid', 'Pending Payment')}
    if not eligible:
        return {}
    # Compare the latest start with the last expiry across simultaneous classes.
    courses = [c for c in courses if c.student_id in eligible]
    linked = set()
    if workflow_storage_enabled():
        linked = {e for e, in db.query(BillingPaymentLine.enrollment_id).filter(
            BillingPaymentLine.enrollment_id.in_([c.id for c in courses]))}
    roots = {}
    future = set()
    bookings = set()
    for sid, eid, parent, status, day in db.query(SessionLog.student_id, SessionLog.enrollment_id,
            SessionLog.make_up_for_id, SessionLog.session_status, SessionLog.session_date).join(
            Enrollment, Enrollment.id == SessionLog.enrollment_id).filter(
            SessionLog.student_id.in_(eligible), Enrollment.enrollment_type == 'Regular',
            Enrollment.payment_status != 'Cancelled',
            (SessionLog.session_date >= as_of) | SessionLog.enrollment_id.in_(linked)):
        if not parent and eid in linked:
            roots[eid] = max(day, roots.get(eid, day))
        if day >= as_of and status != 'Cancelled':
            if parent and status == 'Make-up Class':
                bookings.add(sid)
            elif not parent and status == 'Scheduled':
                future.add(sid)
    holidays = {day: True for day, in db.query(Holiday.holiday_date).filter(
        Holiday.holiday_date >= min(c.first_lesson_date for c in courses))}
    pauses = {y: (start, end) for y, start, end in db.query(SummerCourseConfig.year,
        SummerCourseConfig.course_start_date, SummerCourseConfig.course_end_date) if start and end}
    changes = {}
    if storage_enabled():
        events = (db.query(MakeupParticipation.student_id, MakeupParticipationEvent.status,
                          MakeupParticipationEvent.effective_on)
            .join(MakeupParticipationEvent, MakeupParticipationEvent.participation_id == MakeupParticipation.id)
            .filter(MakeupParticipation.student_id.in_(eligible),
                    MakeupParticipation.academic_start == policy.academic_start)
            .order_by(MakeupParticipationEvent.effective_on, MakeupParticipationEvent.version))
        for sid, state, effective in events:
            changes[sid] = (state, effective)
    ends = {c.id: roots.get(c.id, c.first_lesson_date) if c.id in linked else
            calculate_effective_end_date_bulk(c, holidays) for c in courses}
    for c in courses:
        if ends[c.id] > ends[latest[c.student_id].id]:
            eligible.discard(c.student_id)
    result = {}
    for sid in eligible - future:
        course = latest[sid]
        end = ends[course.id]
        if not policy.academic_start <= end < as_of:
            continue
        quarter, year = attribute_quarter(end, pauses.get(end.year))
        window = build_quarter_window(year, quarter, pauses.get(year))
        if not window.judged_from <= end <= window.churn_cutoff:
            continue
        record = records.get((sid, quarter, year))
        # A second pack ending in the same quarter cannot inherit a decision
        # that predates its first lesson.
        counted = bool(record and (not record.updated_at or record.updated_at.date() >= course.first_lesson_date))
        state, effective = changes.get(sid, (None, date.min))
        conflict = None
        if sid in bookings:
            conflict = 'booking'
        elif effective > as_of or state == 'Paused' or (state == 'Active' and effective >= end):
            conflict = 'participation'
        result[sid] = Continuation(course.id, course.tutor_id, end, quarter, year, counted, conflict,
                                   window.judged_from, window.churn_cutoff)
    return result


def participation_report(db, student_id, decision, tutor_id):
    """Show the exact report that supplied the status, within the viewer's scope."""
    from constants import hk_now
    from makeup_schemas import ParticipationReport
    from quarters import get_quarter_for_date

    if tutor_id is not None and tutor_id != decision.tutor_id:
        return None
    record = db.query(TerminationRecord).filter_by(student_id=student_id, quarter=decision.quarter,
        year=decision.year, count_as_terminated=True).one_or_none()
    if not record:
        return None
    # The report picker only offers completed quarters.
    quarter, year = get_quarter_for_date(hk_now().date())
    return ParticipationReport(
        year=decision.year, quarter=decision.quarter,
        period_start=decision.period_start, period_end=decision.period_end,
        enrollment_end=decision.expiry, updated_on=record.updated_at.date() if record.updated_at else None,
        category=record.reason_category, reason=record.reason,
        can_open=(decision.year, decision.quarter) < (year, quarter),
    )
