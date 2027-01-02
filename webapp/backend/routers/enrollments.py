"""
Enrollments API endpoints.
Provides CRUD access to enrollment data with filtering and session generation.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from utils.time_slots import same_time_slot, time_slot_matches
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import and_, or_, func, select
from typing import List, Optional
from datetime import date, datetime, timedelta
from services.unlisted_lessons import fill_unlisted_lessons
from billing.clock import today as billing_today
from constants import hk_now, CONFLICTING_SESSION_STATUSES, CANCELLED_OR_MAKEUP_BOOKED_STATUSES, BASE_FEE_PER_LESSON, REGISTRATION_FEE, MIN_LESSONS_FOR_DISCOUNT, PER_TWO_LESSONS_DISCOUNT_TYPE, ACTIVE_GRACE_PERIOD_DAYS
from collections import defaultdict
from database import get_db
from services.makeup_entitlement import assert_makeup_entitlement, assert_extension_not_required, eligibility_for_sessions
from billing import coupon_accounting, coupon_legacy
from billing.schedules import prepare_schedule_change, finish_schedule_change
from billing.guards import (
    annotate_billing_response, assert_generic_regular_policy, assert_legacy_creation_allowed,
    assert_legacy_enrollments_mutable, assert_legacy_fee_message_allowed,
    billing_metadata, combine_overdue_payments, payment_line, workflow_enabled,
)
from models import Enrollment, Student, Tutor, Discount, Holiday, SessionLog, StudentCoupon, SummerApplication, SummerCourseConfig
from schemas import (
    EnrollmentResponse, RosterEnrollment, EnrollmentUpdate, EnrollmentExtensionUpdate, OverdueEnrollment,
    EnrollmentCreate, SessionPreview, StudentConflict, EnrollmentPreviewResponse,
    RenewalDataResponse, RenewalListItem, RenewalCountsResponse, TrialListItem,
    EnrollmentDetailResponse, PendingMakeupSession, PotentialRenewalLink,
    BatchEnrollmentRequest, BatchOperationResponse,
    EligibilityResult, BatchRenewCheckResponse, BatchRenewRequest, BatchRenewResult, BatchRenewResponse,
    ScheduleChangeRequest, ScheduleChangePreviewResponse, UnchangeableSession, UpdatableSession,
    ApplyScheduleChangeRequest, ScheduleChangeResult,
    DiscountOverrideRequest,
)
from auth.dependencies import require_admin_write, get_current_user
from utils.query_helpers import enrollment_with_relations, enrollment_with_student_tutor
import logging

logger = logging.getLogger(__name__)

router = APIRouter()



# ============================================
# Session Generation Helpers
# ============================================

def get_holidays_in_range(db: Session, start_date: date, end_date: date) -> dict:
    """Load holidays between start and end dates, returning dict of date -> name."""
    holidays = db.query(Holiday).filter(
        Holiday.holiday_date >= start_date,
        Holiday.holiday_date <= end_date
    ).all()
    return {h.holiday_date: h.holiday_name for h in holidays}


def generate_session_dates(
    first_lesson_date: date,
    assigned_day: str,
    lessons_paid: int,
    enrollment_type: str,
    db: Session
) -> tuple[List[SessionPreview], List[dict], date]:
    """
    Generate session dates with holiday awareness.

    Returns:
        - List of SessionPreview objects
        - List of skipped holidays (for warnings)
        - effective_end_date (date of last session)
    """
    sessions = []
    skipped_holidays = []
    current_date = first_lesson_date
    sessions_generated = 0

    # Trial is always a single session. One-Time honours lessons_paid so a
    # one-off can hold several ad-hoc lessons (e.g. a 2-lesson "extra lessons"
    # enrollment); these start on the weekly cadence and are rescheduled to
    # their real dates afterwards.
    max_sessions = 1 if enrollment_type == 'Trial' else lessons_paid

    # Load holidays for date range (first_lesson_date + 104 weeks to be safe)
    end_range = first_lesson_date + timedelta(weeks=104)
    holidays = get_holidays_in_range(db, first_lesson_date, end_range)

    while sessions_generated < max_sessions:
        holiday_name = holidays.get(current_date)

        if holiday_name:
            # Record skipped holiday
            skipped_holidays.append({
                'date': current_date.isoformat(),
                'name': holiday_name
            })
            # Add to sessions list as skipped
            sessions.append(SessionPreview(
                session_date=current_date,
                time_slot="",  # Will be filled by caller
                location="",   # Will be filled by caller
                is_holiday=True,
                holiday_name=holiday_name
            ))
            current_date += timedelta(weeks=1)
            continue

        # Normal session
        sessions.append(SessionPreview(
            session_date=current_date,
            time_slot="",  # Will be filled by caller
            location="",   # Will be filled by caller
            is_holiday=False
        ))
        sessions_generated += 1

        if sessions_generated < max_sessions:
            current_date += timedelta(weeks=1)

    effective_end_date = current_date
    return sessions, skipped_holidays, effective_end_date


def compute_discount_value(discount, lessons_paid: int) -> int:
    """Resolve a discount's dollar value for a given lesson count.

    A 'per_2_lessons' promo scales with the lesson count (discount_value per
    2 lessons, integer-floored) and is exempt from the minimum-lesson floor.
    Every other discount is a flat value that only applies at or above
    MIN_LESSONS_FOR_DISCOUNT. Returns 0 for no/None discount.
    """
    if discount is None:
        return 0
    value = int(discount.discount_value or 0)
    if discount.discount_type == PER_TWO_LESSONS_DISCOUNT_TYPE:
        return (lessons_paid // 2) * value
    if lessons_paid < MIN_LESSONS_FOR_DISCOUNT:
        return 0
    return value


def discount_requires_min_lessons(discount) -> bool:
    """Whether a discount is subject to the MIN_LESSONS_FOR_DISCOUNT floor.

    Per-2-lessons promos scale from the first pair of lessons, so they are not
    rejected on small enrollments; all other discounts are floored.
    """
    return bool(discount) and discount.discount_type != PER_TWO_LESSONS_DISCOUNT_TYPE


def regular_intake_config(enrollment, db: Session):
    """The seasonal-intake config an enrollment was published from, or None.

    Only enrollments created by publishing a regular application carry
    ``regular_application_id``; ones added through the normal enrollment flow
    or as renewals do not. That is the seam that keeps an intake's pricing
    rules from reaching ordinary Regular enrollments once the intake is over.
    """
    if not enrollment.regular_application_id:
        return None
    from models import RegularApplication

    app = (
        db.query(RegularApplication)
        .options(joinedload(RegularApplication.config))
        .filter(RegularApplication.id == enrollment.regular_application_id)
        .first()
    )
    return app.config if app else None


def enrollment_promo(enrollment, db: Session):
    """Seasonal promo snapshotted on a published regular enrollment, or None.

    Publishing stores only the promo's code, so the offer is re-resolved from
    the application's config. That keeps a re-copied fee message naming the
    same offer months later, while a config that has moved on to a different
    promo simply stops matching and the message falls back to plain wording.

    Returns None immediately when no code is stored, so enrollments outside a
    promotion never pay for the lookup.
    """
    code = getattr(enrollment, "promo_code", None)
    if not code:
        return None
    from utils.regular_promo import promo_for_code

    return promo_for_code(regular_intake_config(enrollment, db), code)


def enrollment_registration_fee(enrollment, db: Session) -> int:
    """The one-off materials fee actually charged on this enrollment.

    Sole owner of the rule, so the fee message, the displayed total and the
    revenue snapshot can never disagree about whether it was collected.

    Normally it falls on new, non-Trial, non-Summer enrollments. A seasonal
    intake may decline to collect it from anyone, which is a property of that
    intake's config and so cannot affect an ordinary Regular enrollment: those
    carry no application link and never reach the lookup.
    """
    line = payment_line(db, enrollment)
    if line is not None:
        return line.materials_fee
    is_new = bool(enrollment.is_new_student) and enrollment.enrollment_type not in ('Trial', 'Summer')
    if not is_new:
        return 0
    from utils.regular_promo import intake_charges_registration_fee

    config = regular_intake_config(enrollment, db)
    if config is not None and not intake_charges_registration_fee(config):
        return 0
    return REGISTRATION_FEE


def compute_enrollment_total_fee(enrollment, db: Session) -> Optional[int]:
    """Total tuition shown in the fee message: base − discount + materials fee.

    Mirrors the resolution in ``get_fee_message`` so the displayed amount matches
    the message a parent receives: the enrollment's explicit discount (scaled for
    a per-2-lessons promo and floor-aware), plus the $100 materials fee for new
    students unless a seasonal promo waives it.

    A discount applies ONLY when the enrollment carries an explicit ``discount_id``.
    A student's ``available_coupons`` is just inventory — how many coupons they
    hold — and never reduces a price on its own; a coupon only counts once it has
    been attached to an enrollment as its discount.

    Returns ``None`` for Summer enrollments — they price via their own
    config-driven generator (the generic fee message is blocked for them), so
    the flat ``400 × lessons`` formula would be wrong.
    """
    line = payment_line(db, enrollment)
    if line is not None:
        return line.tuition_amount + line.materials_fee + db.info.get('billing_supplement_totals', {}).get(enrollment.id, 0)
    if enrollment.enrollment_type == 'Summer':
        return None

    lessons = enrollment.lessons_paid or 0
    base_fee = BASE_FEE_PER_LESSON * lessons
    reg_fee = enrollment_registration_fee(enrollment, db)

    # compute_discount_value returns 0 for a None discount, so this also covers
    # enrollments with no discount attached.
    discount_value = compute_discount_value(enrollment.discount, lessons)

    return base_fee - int(discount_value) + reg_fee


def compute_summer_total_fee(enrollment, db: Session, today: Optional[date] = None) -> Optional[int]:
    """Final summer fee for a published Summer enrollment, matching its fee message.

    Loads the source application + config + buddy context and delegates to the
    shared summer logic so the displayed amount honors the active discount tier
    (or an admin override). Returns ``None`` when the enrollment isn't linked to
    a priceable application/config.
    """
    if not enrollment.summer_application_id:
        return None
    from utils.summer_discounts import (
        compute_best_discount,
        effective_final_fee,
        load_group_context,
    )
    app = (
        db.query(SummerApplication)
        .options(joinedload(SummerApplication.config))
        .filter(SummerApplication.id == enrollment.summer_application_id)
        .first()
    )
    if app is None or app.config is None:
        return None
    group_apps, siblings = load_group_context(db, app)
    result = compute_best_discount(
        app, group_apps, siblings, app.config, today=today or billing_today(hk_now().date())
    )
    return effective_final_fee(enrollment, app, app.config, result)


def resolve_enrollment_total_fee(enrollment, db: Session) -> Optional[int]:
    """Total fee shown in the enrollment's fee message, routing Summer vs. regular.

    Summer enrollments price via their own config-driven generator; everything
    else uses the flat ``400 × lessons`` formula.
    """
    if enrollment.enrollment_type == 'Summer':
        return compute_summer_total_fee(enrollment, db)
    return compute_enrollment_total_fee(enrollment, db)


def compute_enrollment_revenue_total(enrollment, db: Session) -> Optional[float]:
    """Tutor-facing revenue total stored on the enrollment for the revenue views.

    Equals the real fee a parent pays (``resolve_enrollment_total_fee``, which
    matches the fee message for every enrollment type) MINUS the one-off
    registration fee, which is not tutor revenue. The revenue views divide this
    by ``lessons_paid`` to get the per-session worth recognised when a session's
    attendance is taken — so Summer tiers/overrides and scaled/sub-floor regular
    discounts are all priced correctly, unlike the old hardcoded ``400 × lessons``
    SQL formula.

    Returns ``None`` when the price can't be resolved (e.g. a Summer enrollment
    not linked to a priceable application) so the view keeps NULL rather than a
    wrong number.

    Callers must persist this on ``enrollment.revenue_total`` at every site that
    changes a price input (lessons_paid, discount, new-student flag, Summer tier
    or override) so the stored snapshot never goes stale.
    """
    # A waived enrollment is a free class (e.g. a goodwill make-up), so its
    # revenue is zero by definition. Snapshotting 0 here — rather than relying
    # on the revenue views' payment-status filter alone — keeps the stored
    # figure truthful through every later recompute. Deliberately NOT pushed
    # down into resolve_enrollment_total_fee: the nominal fee still reports
    # what the class would have cost; only the revenue is zero.
    if enrollment.payment_status == 'Waived':
        return 0.0
    total = resolve_enrollment_total_fee(enrollment, db)
    if total is None:
        return None
    # The materials fee is not tutor revenue, so it comes back out of the total
    # a parent pays. Shared with the fee message via one helper, so a waived
    # fee is never subtracted twice — a promo student's whole payment is
    # tuition, and their revenue is correspondingly higher.
    return float(total - enrollment_registration_fee(enrollment, db))


# When an enrollment's payment status changes, its sessions' financial status
# follows it: Paid and Waived settle every session, and moving back to Pending
# Payment reverses either so the sessions are chased again. Cancelled is
# deliberately absent — cancelling keeps whatever financial history the
# sessions already carry.
PAYMENT_STATUS_SESSION_CASCADE = {
    'Paid': 'Paid',
    'Waived': 'Waived',
    'Pending Payment': 'Unpaid',
}


def check_student_conflicts(
    db: Session,
    student_id: int,
    session_dates: List[date],
    time_slot: str,
    exclude_enrollment_id: Optional[int] = None
) -> List[StudentConflict]:
    """Check if student has existing sessions at given dates/times.

    Only sessions that represent a real booking in the slot count as conflicts
    (see CONFLICTING_SESSION_STATUSES). Make-up origin rows — both
    "Pending Make-up" and "Make-up Booked" variants — plus Cancelled sessions
    leave the original slot free, so they are not treated as duplicates.
    """
    conflicts = []

    query = db.query(SessionLog).options(
        joinedload(SessionLog.tutor)
    ).filter(
        SessionLog.student_id == student_id,
        SessionLog.session_date.in_(session_dates),
        time_slot_matches(SessionLog.time_slot, time_slot),
        SessionLog.session_status.in_(CONFLICTING_SESSION_STATUSES)
    )

    if exclude_enrollment_id:
        query = query.filter(SessionLog.enrollment_id != exclude_enrollment_id)

    for session in query.all():
        conflicts.append(StudentConflict(
            session_date=session.session_date,
            time_slot=session.time_slot,
            existing_tutor_name=session.tutor.tutor_name if session.tutor else "Unknown",
            session_status=session.session_status,
            enrollment_id=session.enrollment_id
        ))

    return conflicts


def _count_lesson_dates(
    enrollment_id: int,
    first_lesson_date: date,
    total_lesson_dates: int,
    holidays: dict,
) -> date:
    """Core loop: count non-holiday weekly dates and return the effective end date.

    Shared by both single-enrollment and bulk calculation paths.
    """
    current_date = first_lesson_date
    lessons_counted = 0
    effective_end = current_date

    # Max iterations guard to prevent infinite loops
    # Set to 3x expected iterations as a safety limit
    max_iterations = total_lesson_dates * 3
    iterations = 0

    while lessons_counted < total_lesson_dates:
        iterations += 1
        if iterations > max_iterations:
            logger.warning(
                f"Effective end date calculation exceeded max iterations ({max_iterations}) "
                f"for enrollment {enrollment_id}. Lessons counted: {lessons_counted}/{total_lesson_dates}"
            )
            break

        if current_date not in holidays:
            lessons_counted += 1
            effective_end = current_date
        current_date += timedelta(weeks=1)

    return effective_end


def bulk_load_summer_end_dates(
    db: Session, enrollments: list[Enrollment]
) -> dict[int, date]:
    """Pre-load `course_end_date` for every Summer enrollment in one query,
    keyed by `summer_application_id`. List endpoints must call this before
    iterating with `calculate_effective_end_date_bulk`, otherwise each Summer
    enrollment falls back to `first_lesson_date` (a degraded value)."""
    summer_app_ids = [
        e.summer_application_id for e in enrollments
        if e.enrollment_type == 'Summer' and e.summer_application_id
    ]
    if not summer_app_ids:
        return {}
    rows = (
        db.query(SummerApplication.id, SummerCourseConfig.course_end_date)
        .join(SummerCourseConfig, SummerCourseConfig.id == SummerApplication.config_id)
        .filter(SummerApplication.id.in_(summer_app_ids))
        .all()
    )
    return {app_id: end_date for app_id, end_date in rows}


def bulk_load_summer_unavailability_notes(
    db: Session, enrollments: list[Enrollment]
) -> dict[int, str]:
    """Pre-load `unavailability_notes` for every Summer enrollment in one query,
    keyed by `summer_application_id`. These are the dates a parent flagged on the
    summer application; surfacing them on the enrollment helps tutors avoid booking
    make-ups on a day the student already said they can't attend."""
    summer_app_ids = [
        e.summer_application_id for e in enrollments
        if e.enrollment_type == 'Summer' and e.summer_application_id
    ]
    if not summer_app_ids:
        return {}
    rows = (
        db.query(SummerApplication.id, SummerApplication.unavailability_notes)
        .filter(
            SummerApplication.id.in_(summer_app_ids),
            SummerApplication.unavailability_notes.isnot(None),
        )
        .all()
    )
    return {app_id: notes for app_id, notes in rows if notes}


def _last_scheduled_session_date(enrollment: Enrollment) -> Optional[date]:
    """Latest live session date for an enrollment, or None if it has none.

    Lets One-Time enrollments report their real last lesson instead of a
    weekly-cadence projection — their ad-hoc lessons are rescheduled off-cadence.
    Skips cancelled sessions and Make-up Booked origins (the booked make-up is a
    separate row counted on its own date), but KEEPS Pending Make-up rows: the
    lesson is still owed until a make-up is booked.
    """
    dates = [
        s.session_date for s in enrollment.sessions
        if s.session_date and s.session_status not in CANCELLED_OR_MAKEUP_BOOKED_STATUSES
    ]
    return max(dates) if dates else None


def calculate_effective_end_date(enrollment: Enrollment, db: Session) -> Optional[date]:
    """Calculate effective end date with holiday awareness.

    Counts actual lesson dates (skipping holidays) until we reach
    lessons_paid valid lesson dates, then adds extension weeks (also holiday-aware).

    The last lesson is on the Nth non-holiday date where N = lessons_paid.
    Extension weeks provide additional deadline buffer beyond the last lesson.

    Summer enrollments override this with the course config's end date.
    One-Time enrollments report their last actual scheduled session.
    """
    line = payment_line(db, enrollment)
    if line is not None:
        return getattr(enrollment, '_billing_end_date', None) or enrollment.first_lesson_date
    if enrollment.enrollment_type == 'Summer':
        if not enrollment.summer_application_id:
            return enrollment.first_lesson_date
        end_date = (
            db.query(SummerCourseConfig.course_end_date)
            .join(SummerApplication, SummerApplication.config_id == SummerCourseConfig.id)
            .filter(SummerApplication.id == enrollment.summer_application_id)
            .scalar()
        )
        return end_date or enrollment.first_lesson_date

    # One-Time enrollments hold off-cadence ad-hoc lessons (rescheduled to their
    # real dates), so the weekly-cadence projection is meaningless — report the
    # last actual scheduled lesson. Display only: renewal/active/deadline logic
    # all exclude One-Time. Falls through to the cadence calc when none exist yet.
    if enrollment.enrollment_type == 'One-Time':
        last_session = _last_scheduled_session_date(enrollment)
        if last_session:
            return last_session

    if not enrollment.first_lesson_date:
        return None

    weeks_paid = enrollment.lessons_paid or 0
    extension_weeks = enrollment.deadline_extension_weeks or 0
    total_lesson_dates = weeks_paid + extension_weeks

    if total_lesson_dates <= 0:
        return enrollment.first_lesson_date

    # Calculate date range needed (2x total weeks for long enrollments, minimum 30 weeks)
    # Increased from 1.5x to 2x to handle extended holiday clusters
    weeks_buffer = max(30, int(total_lesson_dates * 2))
    end_range = enrollment.first_lesson_date + timedelta(weeks=weeks_buffer)
    holidays = get_holidays_in_range(db, enrollment.first_lesson_date, end_range)

    return _count_lesson_dates(enrollment.id, enrollment.first_lesson_date, total_lesson_dates, holidays)


def calculate_effective_end_date_bulk(
    enrollment: Enrollment,
    holidays: dict,
    summer_end_dates: Optional[dict[int, date]] = None,
) -> Optional[date]:
    """Holiday-aware calculation with pre-loaded holidays dict.

    Use this for bulk operations to avoid repeated DB queries.
    Caller should load holidays once with get_holidays_in_range(); for
    batches that may include Summer enrollments, also pre-load summer end
    dates via bulk_load_summer_end_dates() and pass the result.
    """
    if getattr(enrollment, 'billing_payment_id', None) and workflow_enabled():
        return getattr(enrollment, '_billing_end_date', None) or enrollment.first_lesson_date
    if enrollment.enrollment_type == 'Summer':
        if summer_end_dates is not None and enrollment.summer_application_id:
            return summer_end_dates.get(enrollment.summer_application_id) or enrollment.first_lesson_date
        return enrollment.first_lesson_date

    # One-Time enrollments report their last actual scheduled lesson rather than
    # a weekly-cadence projection (see calculate_effective_end_date). Display
    # only — One-Time is excluded from renewal/active/deadline logic.
    if enrollment.enrollment_type == 'One-Time':
        last_session = _last_scheduled_session_date(enrollment)
        if last_session:
            return last_session

    if not enrollment.first_lesson_date:
        return None

    weeks_paid = enrollment.lessons_paid or 0
    extension_weeks = enrollment.deadline_extension_weeks or 0
    total_lesson_dates = weeks_paid + extension_weeks

    if total_lesson_dates <= 0:
        return enrollment.first_lesson_date

    return _count_lesson_dates(enrollment.id, enrollment.first_lesson_date, total_lesson_dates, holidays)


# ============================================
# Enrollment Creation Endpoints
# ============================================

@router.post("/enrollments/preview", response_model=EnrollmentPreviewResponse)
async def preview_enrollment(
    enrollment_data: EnrollmentCreate,
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Preview sessions before creating an enrollment (no DB writes).

    Returns the list of sessions that would be generated, including:
    - Session dates with holiday skipping
    - Conflicts with student's existing sessions
    - Warnings about holidays
    """
    # Validate student exists
    student = db.query(Student).filter(Student.id == enrollment_data.student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student with ID {enrollment_data.student_id} not found")

    assert_generic_regular_policy(
        enrollment_data.student_id, enrollment_data.first_lesson_date, enrollment_data.enrollment_type
    )

    # Validate tutor exists
    tutor = db.query(Tutor).filter(Tutor.id == enrollment_data.tutor_id).first()
    if not tutor:
        raise HTTPException(status_code=404, detail=f"Tutor with ID {enrollment_data.tutor_id} not found")

    # Generate session dates
    sessions, skipped_holidays, effective_end_date = generate_session_dates(
        first_lesson_date=enrollment_data.first_lesson_date,
        assigned_day=enrollment_data.assigned_day,
        lessons_paid=enrollment_data.lessons_paid,
        enrollment_type=enrollment_data.enrollment_type,
        db=db
    )

    # Fill in time_slot and location for all sessions
    for session in sessions:
        session.time_slot = enrollment_data.assigned_time
        session.location = enrollment_data.location

    # Get non-holiday session dates for conflict checking
    non_holiday_dates = [s.session_date for s in sessions if not s.is_holiday]

    # Check for student conflicts
    conflicts = check_student_conflicts(
        db=db,
        student_id=enrollment_data.student_id,
        session_dates=non_holiday_dates,
        time_slot=enrollment_data.assigned_time
    )

    # Mark sessions with conflicts
    conflict_dates = {c.session_date for c in conflicts}
    for session in sessions:
        if session.session_date in conflict_dates:
            conflict = next(c for c in conflicts if c.session_date == session.session_date)
            session.conflict = f"Existing session with {conflict.existing_tutor_name} ({conflict.session_status})"

    # Build warnings
    warnings = []
    if skipped_holidays:
        for holiday in skipped_holidays:
            warnings.append(f"Holiday '{holiday['name']}' on {holiday['date']} - session pushed to next week")

    if conflicts:
        warnings.append(f"{len(conflicts)} conflict(s) found - student has existing sessions at these times")

    # Find potential previous enrollments to link as renewal (only if not already set)
    potential_renewals = []
    if not enrollment_data.renewed_from_enrollment_id:
        # Look for most recent enrollments for this student (simplified - no schedule matching)
        existing_enrollments = (
            db.query(Enrollment)
            .options(joinedload(Enrollment.tutor))
            .filter(
                Enrollment.student_id == enrollment_data.student_id,
                Enrollment.payment_status != "Cancelled"
            )
            .order_by(Enrollment.first_lesson_date.desc())
            .limit(5)
            .all()
        )

        for enr in existing_enrollments:
            eff_end = calculate_effective_end_date(enr, db)
            if eff_end:
                potential_renewals.append(PotentialRenewalLink(
                    id=enr.id,
                    effective_end_date=eff_end,
                    lessons_paid=enr.lessons_paid or 0,
                    tutor_name=enr.tutor.tutor_name if enr.tutor else ""
                ))

    return EnrollmentPreviewResponse(
        enrollment_data=enrollment_data,
        sessions=sessions,
        effective_end_date=effective_end_date,
        conflicts=conflicts,
        warnings=warnings,
        skipped_holidays=skipped_holidays,
        potential_renewals=potential_renewals
    )


@router.post("/enrollments", response_model=EnrollmentResponse)
async def create_enrollment(
    enrollment_data: EnrollmentCreate,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """
    Create a new enrollment and generate sessions. Admin only.

    Sessions are generated with holiday awareness:
    - Holidays are skipped, extending the enrollment span
    - Trial/One-Time enrollments generate exactly 1 session
    """
    assert_legacy_creation_allowed(
        db, enrollment_data.student_id, enrollment_data.first_lesson_date, enrollment_data.enrollment_type
    )

    # Validate student exists
    student = db.query(Student).filter(Student.id == enrollment_data.student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student with ID {enrollment_data.student_id} not found")

    assert_generic_regular_policy(
        enrollment_data.student_id, enrollment_data.first_lesson_date, enrollment_data.enrollment_type
    )

    # Validate tutor exists
    tutor = db.query(Tutor).filter(Tutor.id == enrollment_data.tutor_id).first()
    if not tutor:
        raise HTTPException(status_code=404, detail=f"Tutor with ID {enrollment_data.tutor_id} not found")

    # Validate discount if provided
    discount = None
    if enrollment_data.discount_id:
        discount = db.query(Discount).filter(Discount.id == enrollment_data.discount_id).first()
        if not discount:
            raise HTTPException(status_code=404, detail=f"Discount with ID {enrollment_data.discount_id} not found")
        if discount_requires_min_lessons(discount) and enrollment_data.lessons_paid < MIN_LESSONS_FOR_DISCOUNT:
            raise HTTPException(
                status_code=400,
                detail=f"Discounts are not available for enrollments of fewer than {MIN_LESSONS_FOR_DISCOUNT} lessons.",
            )

    # Validate renewed_from enrollment if provided
    if enrollment_data.renewed_from_enrollment_id:
        renewed_from = db.query(Enrollment).filter(
            Enrollment.id == enrollment_data.renewed_from_enrollment_id
        ).first()
        if not renewed_from:
            raise HTTPException(
                status_code=404,
                detail=f"Renewal source enrollment ID {enrollment_data.renewed_from_enrollment_id} not found"
            )

        if renewed_from.student_id != enrollment_data.student_id:
            raise HTTPException(status_code=400, detail="The renewal enrollment belongs to another student.")
        assert_legacy_enrollments_mutable(
            db, [renewed_from.id], structural=True, action="prepare the next enrollment"
        )

    # Generate session dates for conflict checking
    sessions, skipped_holidays, effective_end_date = generate_session_dates(
        first_lesson_date=enrollment_data.first_lesson_date,
        assigned_day=enrollment_data.assigned_day,
        lessons_paid=enrollment_data.lessons_paid,
        enrollment_type=enrollment_data.enrollment_type,
        db=db
    )

    # Check for conflicts (don't create if conflicts exist)
    non_holiday_dates = [s.session_date for s in sessions if not s.is_holiday]
    assert_legacy_creation_allowed(
        db, enrollment_data.student_id, enrollment_data.first_lesson_date, enrollment_data.enrollment_type,
        lesson_dates=non_holiday_dates,
    )
    conflicts = check_student_conflicts(
        db=db,
        student_id=enrollment_data.student_id,
        session_dates=non_holiday_dates,
        time_slot=enrollment_data.assigned_time
    )

    if conflicts:
        conflict_details = [
            f"{c.session_date} with {c.existing_tutor_name}"
            for c in conflicts
        ]
        raise HTTPException(
            status_code=409,
            detail=f"Cannot create enrollment: student has conflicting sessions at: {', '.join(conflict_details)}"
        )

    # Determine is_new_student: use explicit value if provided, otherwise auto-detect
    if enrollment_data.is_new_student is not None:
        is_new_student = enrollment_data.is_new_student
    else:
        # Cancelled attempts do not count as prior non-Trial enrollments.
        prior_non_trial = db.query(Enrollment).filter(
            Enrollment.student_id == enrollment_data.student_id,
            Enrollment.enrollment_type != 'Trial',
            or_(Enrollment.payment_status.is_(None), Enrollment.payment_status != 'Cancelled'),
        ).first()
        is_new_student = prior_non_trial is None

    if discount and discount.discount_value and int(discount.discount_value) in (200, 300):
        coupon_legacy.lock_student_ids(db, [enrollment_data.student_id])
    # Create the enrollment
    enrollment = Enrollment(
        student_id=enrollment_data.student_id,
        tutor_id=enrollment_data.tutor_id,
        assigned_day=enrollment_data.assigned_day,
        assigned_time=enrollment_data.assigned_time,
        location=enrollment_data.location,
        first_lesson_date=enrollment_data.first_lesson_date,
        lessons_paid=enrollment_data.lessons_paid,
        enrollment_type=enrollment_data.enrollment_type,
        payment_status='Pending Payment',
        discount_id=enrollment_data.discount_id,
        renewed_from_enrollment_id=enrollment_data.renewed_from_enrollment_id,
        is_new_student=is_new_student,
        last_modified_time=hk_now(),
        last_modified_by=admin.user_email
    )
    db.add(enrollment)
    db.flush()  # Get enrollment ID
    coupon_legacy.reserve(db, enrollment, admin, as_of=billing_today(hk_now().date()))

    # Snapshot per-session revenue for the revenue views (excludes reg fee).
    enrollment.revenue_total = compute_enrollment_revenue_total(enrollment, db)

    # Create sessions
    sessions_created = 0
    for session_preview in sessions:
        if session_preview.is_holiday:
            continue  # Skip holidays

        session = SessionLog(
            enrollment_id=enrollment.id,
            student_id=enrollment_data.student_id,
            tutor_id=enrollment_data.tutor_id,
            session_date=session_preview.session_date,
            time_slot=enrollment_data.assigned_time,
            location=enrollment_data.location,
            session_status='Scheduled',
            financial_status='Unpaid',
            last_modified_by=admin.user_email
        )
        db.add(session)
        sessions_created += 1

    # Lessons the tutor taught before this enrolment existed fill themselves in.
    fill_unlisted_lessons(db, [enrollment_data.student_id], admin.user_email)

    db.commit()

    # Re-query with joins to return full response
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment.id).first()

    # Build response
    enrollment_response = EnrollmentResponse.model_validate(enrollment)
    enrollment_response.student_name = student.student_name
    enrollment_response.tutor_name = tutor.tutor_name
    enrollment_response.discount_name = discount.discount_name if discount else None
    enrollment_response.grade = student.grade
    enrollment_response.school = student.school
    enrollment_response.school_student_id = student.school_student_id
    enrollment_response.lang_stream = student.lang_stream
    enrollment_response.effective_end_date = effective_end_date

    return enrollment_response


@router.get("/enrollments/{enrollment_id}/renewal-data", response_model=RenewalDataResponse)
def get_renewal_data(
    enrollment_id: int,
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get pre-filled data for renewing an enrollment.

    Calculates the suggested first_lesson_date as the next occurrence
    of assigned_day after the current enrollment's effective_end_date.
    """
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    # Calculate effective end date
    effective_end = calculate_effective_end_date(enrollment, db)
    if not effective_end:
        raise HTTPException(
            status_code=400,
            detail="Cannot calculate renewal date: enrollment has no first_lesson_date"
        )

    # Calculate suggested first lesson date (next occurrence of assigned_day after effective_end)
    # Support both full and abbreviated day names for legacy data compatibility
    day_name_to_weekday = {
        'Monday': 0, 'Mon': 0,
        'Tuesday': 1, 'Tue': 1,
        'Wednesday': 2, 'Wed': 2,
        'Thursday': 3, 'Thu': 3,
        'Friday': 4, 'Fri': 4,
        'Saturday': 5, 'Sat': 5,
        'Sunday': 6, 'Sun': 6
    }

    assigned_weekday = day_name_to_weekday.get(enrollment.assigned_day)
    if assigned_weekday is None:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid assigned_day: {enrollment.assigned_day}"
        )

    # Find next occurrence of the assigned day after effective_end
    suggested_date = effective_end + timedelta(days=1)  # Start from day after end
    while suggested_date.weekday() != assigned_weekday:
        suggested_date += timedelta(days=1)

    return RenewalDataResponse(
        **billing_metadata(db, [enrollment])[enrollment.id],
        student_id=enrollment.student_id,
        student_name=enrollment.student.student_name if enrollment.student else "",
        school_student_id=enrollment.student.school_student_id if enrollment.student else None,
        grade=enrollment.student.grade if enrollment.student else None,
        tutor_id=enrollment.tutor_id,
        tutor_name=enrollment.tutor.tutor_name if enrollment.tutor else "",
        assigned_day=enrollment.assigned_day,
        assigned_time=enrollment.assigned_time,
        location=enrollment.location,
        suggested_first_lesson_date=suggested_date,
        previous_lessons_paid=enrollment.lessons_paid or 0,
        enrollment_type=enrollment.enrollment_type,
        renewed_from_enrollment_id=enrollment.id,
        previous_effective_end_date=effective_end,
        discount_id=enrollment.discount_id,
        discount_name=enrollment.discount.discount_name if enrollment.discount else None
    )


@router.get("/enrollments/renewals", response_model=List[RenewalListItem])
def get_enrollments_needing_renewal(
    location: Optional[str] = Query(None, description="Filter by location"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID"),
    include_expired: bool = Query(True, description="Include already expired enrollments"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get enrollments that need renewal (expiring soon or already expired).

    Includes:
    - Expiring soon: effective_end_date within next 14 days
    - Expired: effective_end_date has passed but no renewal created

    Only returns Regular enrollments that are not cancelled.
    """
    today = billing_today(hk_now().date())
    two_weeks_ahead = today + timedelta(days=14)

    # Query active Regular enrollments
    query = (
        db.query(Enrollment)
        .options(
            *enrollment_with_student_tutor()
        )
        .filter(
            Enrollment.payment_status != "Cancelled",
            Enrollment.enrollment_type == "Regular",
            Enrollment.student_id.isnot(None),
            Enrollment.tutor_id.isnot(None),
            Enrollment.first_lesson_date.isnot(None)
        )
    )

    if location:
        query = query.filter(Enrollment.location == location)

    if tutor_id:
        query = query.filter(Enrollment.tutor_id == tutor_id)

    enrollments = query.all()
    billing_metadata(db, enrollments)

    # Load holidays once for bulk calculation (2 years should cover all enrollments)
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))

    # First pass: calculate effective_end_date and filter candidates
    candidates = []
    for enrollment in enrollments:
        effective_end = calculate_effective_end_date_bulk(enrollment, holidays)
        if not effective_end:
            continue

        days_until_expiry = (effective_end - today).days

        # Include if expiring within 2 weeks or already expired
        if days_until_expiry <= 14:
            # Skip expired if not including them
            if days_until_expiry < 0 and not include_expired:
                continue
            candidates.append((enrollment, effective_end, days_until_expiry))

    if not candidates:
        return []

    # Get all candidate IDs for batch queries
    candidate_ids = [e.id for e, _, _ in candidates]

    # Batch query 1: Get renewal enrollment details (for status tracking)
    renewal_enrollments_query = db.query(
        Enrollment.renewed_from_enrollment_id,
        Enrollment.id,
        Enrollment.fee_message_sent,
        Enrollment.payment_status,
        Enrollment.first_lesson_date,
        Enrollment.lessons_paid
    ).filter(
        Enrollment.renewed_from_enrollment_id.in_(candidate_ids),
        Enrollment.payment_status != "Cancelled"
    ).all()

    # Build map: original_enrollment_id -> renewal info
    renewal_info_map = {}
    for original_id, renewal_id, fee_sent, pay_status, first_lesson, lessons in renewal_enrollments_query:
        # Determine renewal status
        if pay_status == "Paid":
            status = "paid"
        elif fee_sent:
            status = "message_sent"
        else:
            status = "pending_message"
        renewal_info_map[original_id] = {
            "id": renewal_id,
            "status": status,
            "first_lesson_date": first_lesson,
            "lessons_paid": lessons,
            "payment_status": pay_status
        }

    renewed_ids = set(renewal_info_map.keys())

    # Batch query 2: Get all session counts grouped by enrollment (instead of N queries)
    session_counts_query = db.query(
        SessionLog.enrollment_id,
        func.count(SessionLog.id)
    ).filter(
        SessionLog.enrollment_id.in_(candidate_ids),
        SessionLog.session_date >= today,
        SessionLog.session_status == 'Scheduled'
    ).group_by(SessionLog.enrollment_id).all()
    session_counts_map = dict(session_counts_query)

    # Batch query 3: Find enrollments with same schedule (for legacy enrollments without FK)
    # Note: We don't filter by date here - the per-enrollment query will check first_lesson_date > effective_end
    newer_enrollment_subquery = (
        db.query(
            Enrollment.student_id,
            Enrollment.assigned_day,
            Enrollment.assigned_time,
            Enrollment.location
        )
        .filter(
            Enrollment.payment_status != "Cancelled"
        )
        .distinct()
        .all()
    )
    # Create a set for O(1) lookup
    newer_schedule_set = {(r.student_id, r.assigned_day, r.assigned_time, r.location) for r in newer_enrollment_subquery}

    # Build result using batch data
    result = []
    for enrollment, effective_end, days_until_expiry in candidates:
        # Check for legacy renewals (no FK link) by schedule match
        if enrollment.id not in renewal_info_map:
            schedule_key = (enrollment.student_id, enrollment.assigned_day, enrollment.assigned_time, enrollment.location)
            if schedule_key in newer_schedule_set:
                # Query the newer enrollment to get its status
                newer_enrollment = db.query(
                    Enrollment.id,
                    Enrollment.fee_message_sent,
                    Enrollment.payment_status,
                    Enrollment.first_lesson_date,
                    Enrollment.lessons_paid
                ).filter(
                    Enrollment.student_id == enrollment.student_id,
                    Enrollment.assigned_day == enrollment.assigned_day,
                    Enrollment.assigned_time == enrollment.assigned_time,
                    Enrollment.location == enrollment.location,
                    Enrollment.first_lesson_date > effective_end,
                    Enrollment.payment_status != "Cancelled",
                    Enrollment.id != enrollment.id
                ).first()

                if newer_enrollment:
                    # Add to renewal_info_map for status tracking
                    if newer_enrollment.payment_status == "Paid":
                        status = "paid"
                    elif newer_enrollment.fee_message_sent:
                        status = "message_sent"
                    else:
                        status = "pending_message"
                    renewal_info_map[enrollment.id] = {
                        "id": newer_enrollment.id,
                        "status": status,
                        "first_lesson_date": newer_enrollment.first_lesson_date,
                        "lessons_paid": newer_enrollment.lessons_paid,
                        "payment_status": newer_enrollment.payment_status
                    }

        # Get session count from batch data
        sessions_remaining = session_counts_map.get(enrollment.id, 0)

        # Get renewal status from batch data
        renewal_info = renewal_info_map.get(enrollment.id)

        # Skip paid renewals - they're complete and don't need attention
        if renewal_info and renewal_info["status"] == "paid":
            continue

        renewal_status = renewal_info["status"] if renewal_info else "not_renewed"
        renewal_enrollment_id = renewal_info["id"] if renewal_info else None

        result.append(RenewalListItem(
            id=enrollment.id,
            student_id=enrollment.student_id,
            student_name=enrollment.student.student_name if enrollment.student else "",
            school_student_id=enrollment.student.school_student_id if enrollment.student else None,
            grade=enrollment.student.grade if enrollment.student else None,
            lang_stream=enrollment.student.lang_stream if enrollment.student else None,
            school=enrollment.student.school if enrollment.student else None,
            tutor_id=enrollment.tutor_id,
            tutor_name=enrollment.tutor.tutor_name if enrollment.tutor else "",
            assigned_day=enrollment.assigned_day,
            assigned_time=enrollment.assigned_time,
            location=enrollment.location,
            first_lesson_date=enrollment.first_lesson_date,
            lessons_paid=enrollment.lessons_paid or 0,
            effective_end_date=effective_end,
            days_until_expiry=days_until_expiry,
            sessions_remaining=sessions_remaining,
            payment_status=enrollment.payment_status,
            renewal_status=renewal_status,
            renewal_enrollment_id=renewal_enrollment_id,
            renewal_first_lesson_date=renewal_info["first_lesson_date"] if renewal_info else None,
            renewal_lessons_paid=renewal_info["lessons_paid"] if renewal_info else None,
            renewal_payment_status=renewal_info["payment_status"] if renewal_info else None
        ))

    # Sort by days_until_expiry (most urgent first - negative values first for expired)
    result.sort(key=lambda x: x.days_until_expiry)

    return annotate_billing_response(db, result)


@router.get("/enrollments/renewal-counts", response_model=RenewalCountsResponse)
def get_renewal_counts(
    location: Optional[str] = Query(None, description="Filter by location"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get counts of enrollments needing renewal for notification badge.

    Returns counts for:
    - expiring_soon: Expiring within 14 days
    - expired: Already expired but not renewed
    - total: Sum of both
    """
    today = billing_today(hk_now().date())
    two_weeks_ahead = today + timedelta(days=14)

    # Query active Regular enrollments
    query = (
        db.query(Enrollment)
        .filter(
            Enrollment.payment_status != "Cancelled",
            Enrollment.enrollment_type == "Regular",
            Enrollment.student_id.isnot(None),
            Enrollment.tutor_id.isnot(None),
            Enrollment.first_lesson_date.isnot(None)
        )
    )

    if location:
        query = query.filter(Enrollment.location == location)

    enrollments = query.all()
    billing_metadata(db, enrollments)

    # Load holidays once for bulk calculation
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))

    expiring_soon = 0
    expired = 0

    # Pre-compute effective end dates and filter to relevant enrollments
    enrollment_ids = [e.id for e in enrollments]
    candidates = []
    effective_ends = {}
    for enrollment in enrollments:
        effective_end = calculate_effective_end_date_bulk(enrollment, holidays)
        if not effective_end:
            continue
        days_until_expiry = (effective_end - today).days
        if days_until_expiry > 14 or days_until_expiry < -30:
            continue
        candidates.append(enrollment)
        effective_ends[enrollment.id] = effective_end

    if not candidates:
        return RenewalCountsResponse(expiring_soon=0, expired=0, total=0)

    # Batch: find all enrollments that are renewals of our candidates
    candidate_ids = [e.id for e in candidates]
    renewed_ids = {
        row[0] for row in db.query(Enrollment.renewed_from_enrollment_id).filter(
            Enrollment.renewed_from_enrollment_id.in_(candidate_ids),
            Enrollment.payment_status != "Cancelled"
        ).all()
    }

    # Batch: find all enrollments with same schedule for legacy renewal check
    # Include first_lesson_date so we can check it starts AFTER the candidate ends
    legacy_rows = db.query(
        Enrollment.student_id, Enrollment.assigned_day,
        Enrollment.assigned_time, Enrollment.location,
        Enrollment.first_lesson_date,
        Enrollment.id,
    ).filter(
        Enrollment.student_id.in_([e.student_id for e in candidates]),
        Enrollment.payment_status != "Cancelled",
    ).all()
    # Group by schedule key for per-candidate lookup
    legacy_by_schedule = defaultdict(list)
    for r in legacy_rows:
        key = (r[0], r[1], r[2], r[3])
        legacy_by_schedule[key].append((r[4], r[5]))  # (first_lesson_date, enrollment_id)

    for enrollment in candidates:
        # Skip if already renewed (FK link exists)
        if enrollment.id in renewed_ids:
            continue

        # Skip if a newer enrollment with same schedule starts after this one ends
        effective_end = effective_ends[enrollment.id]
        schedule_key = (enrollment.student_id, enrollment.assigned_day,
                        enrollment.assigned_time, enrollment.location)
        if any(fld and fld > effective_end and eid != enrollment.id
               for fld, eid in legacy_by_schedule.get(schedule_key, [])):
            continue

        days_until_expiry = (effective_end - today).days
        if days_until_expiry < 0:
            expired += 1
        else:
            expiring_soon += 1

    return RenewalCountsResponse(
        expiring_soon=expiring_soon,
        expired=expired,
        total=expiring_soon + expired
    )


@router.get("/enrollments", response_model=List[EnrollmentResponse])
def get_enrollments(
    student_id: Optional[int] = Query(None, description="Filter by student ID"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID"),
    location: Optional[str] = Query(None, description="Filter by location"),
    payment_status: Optional[str] = Query(None, description="Filter by payment status"),
    enrollment_type: Optional[str] = Query(None, description="Filter by enrollment type (Regular, Trial, One-Time)"),
    from_date: Optional[date] = Query(None, description="Filter by first_lesson_date >= this date"),
    to_date: Optional[date] = Query(None, description="Filter by first_lesson_date <= this date"),
    limit: int = Query(100, ge=1, le=500, description="Maximum number of results"),
    offset: int = Query(0, ge=0, description="Number of results to skip"),
    db: Session = Depends(get_db)
):
    """
    Get list of enrollments with optional filters.

    - **student_id**: Filter by specific student
    - **tutor_id**: Filter by specific tutor
    - **location**: Filter by location
    - **payment_status**: Filter by payment status (Paid, Pending Payment, Cancelled)
    - **enrollment_type**: Filter by enrollment type (Regular, Trial, One-Time)
    - **from_date**: Filter enrollments starting from this date
    - **to_date**: Filter enrollments up to this date
    - **limit**: Maximum number of results (default 100, max 500)
    - **offset**: Pagination offset (default 0)
    """
    query = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(
        # Exclude orphaned enrollments with NULL foreign keys
        Enrollment.student_id.isnot(None),
        Enrollment.tutor_id.isnot(None)
    )

    # Apply filters
    if student_id:
        query = query.filter(Enrollment.student_id == student_id)

    if tutor_id:
        query = query.filter(Enrollment.tutor_id == tutor_id)

    if location:
        query = query.filter(Enrollment.location == location)

    if payment_status:
        query = query.filter(Enrollment.payment_status == payment_status)

    if enrollment_type:
        query = query.filter(Enrollment.enrollment_type == enrollment_type)

    if from_date:
        query = query.filter(Enrollment.first_lesson_date >= from_date)

    if to_date:
        query = query.filter(Enrollment.first_lesson_date <= to_date)

    # Order by most recent first, with secondary sort by id for stable pagination
    query = query.order_by(Enrollment.first_lesson_date.desc(), Enrollment.id.desc())

    # Apply pagination
    enrollments = query.offset(offset).limit(limit).all()
    billing_metadata(db, enrollments)

    # Load holidays once for bulk calculation
    today = billing_today(hk_now().date())
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))
    summer_end_dates = bulk_load_summer_end_dates(db, enrollments)
    summer_unavailability = bulk_load_summer_unavailability_notes(db, enrollments)

    # Build response with related data
    result = []
    for enrollment in enrollments:
        enrollment_data = EnrollmentResponse.model_validate(enrollment)
        enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
        enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
        enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
        enrollment_data.grade = enrollment.student.grade if enrollment.student else None
        enrollment_data.school = enrollment.student.school if enrollment.student else None
        enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
        enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
        enrollment_data.effective_end_date = calculate_effective_end_date_bulk(enrollment, holidays, summer_end_dates)
        enrollment_data.summer_unavailability_notes = summer_unavailability.get(enrollment.summer_application_id)
        # Rows reach the enrollment detail popover, whose new-student badge
        # only claims the materials fee when it was actually charged. Costs a
        # lookup only for new students published from an application.
        enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)
        result.append(enrollment_data)

    return annotate_billing_response(db, result)


def get_active_enrollment_objects(db: Session, location: Optional[str] = None):
    """
    Single source of truth for "active enrollments" — returns the latest
    Regular enrollment per student that's still within its effective end
    date (with grace period). Used by the /enrollments/active endpoint and
    the /students tutor_id filter so click-throughs from the dashboard land
    on the same student set the chart was showing.

    Returns:
        (latest_enrollments, holidays, summer_end_dates) — the holiday and
        summer-end-date maps are returned so callers that need to recompute
        per-enrollment effective_end_date for response shaping can reuse the
        bulk-loaded data instead of re-querying.
    """
    today = billing_today(hk_now().date())

    # Pre-filter at SQL level: exclude enrollments that are definitely expired
    # Most enrollments have lessons_paid <= 52 weeks + 8 week extension max
    # This filters out ~60-80% of historical data before Python processing
    max_possible_weeks = 60  # Conservative upper bound
    cutoff_date = today - timedelta(weeks=max_possible_weeks)

    query = (
        db.query(Enrollment)
        .options(
            *enrollment_with_relations()
        )
        .filter(
            Enrollment.payment_status != "Cancelled",
            Enrollment.enrollment_type == "Regular",
            Enrollment.student_id.isnot(None),
            Enrollment.tutor_id.isnot(None),
            # Pre-filter: only enrollments that could possibly still be active
            or_(
                Enrollment.first_lesson_date == None,  # Not started yet
                Enrollment.first_lesson_date >= cutoff_date  # Started within max window
            )
        )
    )

    # Apply location filter if provided
    if location:
        query = query.filter(Enrollment.location == location)

    # Fetch pre-filtered enrollments
    all_enrollments = query.all()
    billing_metadata(db, all_enrollments)

    # Load holidays once for bulk calculation
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))
    summer_end_dates = bulk_load_summer_end_dates(db, all_enrollments)

    # Group by student_id and keep only the latest enrollment per student
    student_enrollments = defaultdict(list)
    for enrollment in all_enrollments:
        student_enrollments[enrollment.student_id].append(enrollment)

    # Keep only the most recent enrollment per student that is still active
    latest_enrollments = []
    for student_id, enrollments_list in student_enrollments.items():
        # Sort by first_lesson_date descending and take the first one
        latest = max(enrollments_list, key=lambda e: e.first_lesson_date or date.min)

        # Calculate effective_end_date (holiday-aware)
        if latest.first_lesson_date:
            effective_end_date = calculate_effective_end_date_bulk(latest, holidays, summer_end_dates)

            # Only include if still active (with grace period)
            if effective_end_date and effective_end_date >= today - timedelta(days=ACTIVE_GRACE_PERIOD_DAYS):
                latest_enrollments.append(latest)
        else:
            # No first_lesson_date - include it (enrollment hasn't started yet)
            latest_enrollments.append(latest)

    return latest_enrollments, holidays, summer_end_dates


@router.get("/enrollments/active", response_model=List[EnrollmentResponse])
def get_active_enrollments(
    location: Optional[str] = Query(None, description="Filter by location"),
    db: Session = Depends(get_db)
):
    """
    Get active enrollments - latest enrollment per student that is still active.

    Logic: For each student, returns only their most recent enrollment based on first_lesson_date,
    excluding cancelled enrollments and those with effective_end_date < today.

    effective_end_date = first_lesson_date + (lessons_paid + deadline_extension_weeks) weeks

    - **location**: Filter by location (optional, omit for all locations)
    """
    latest_enrollments, holidays, summer_end_dates = get_active_enrollment_objects(db, location=location)

    # Sort by student name for easier viewing
    latest_enrollments = sorted(latest_enrollments, key=lambda e: e.student.student_name if e.student else "")

    # Build response with related data
    result = []
    for enrollment in latest_enrollments:
        enrollment_data = EnrollmentResponse.model_validate(enrollment)
        enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
        enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
        enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
        enrollment_data.grade = enrollment.student.grade if enrollment.student else None
        enrollment_data.school = enrollment.student.school if enrollment.student else None
        enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
        enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
        enrollment_data.effective_end_date = calculate_effective_end_date_bulk(enrollment, holidays, summer_end_dates)
        # Same badge rule as the main list: only claim the materials fee when
        # it was actually charged.
        enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)
        result.append(enrollment_data)

    return annotate_billing_response(db, result)


@router.get("/enrollments/overdue", response_model=List[OverdueEnrollment])
def get_overdue_enrollments(
    location: Optional[str] = Query(None, description="Filter by location"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID"),
    db: Session = Depends(get_db)
):
    """
    Get overdue and upcoming enrollments with pending payment.

    Urgency is driven by the effective deadline:
    - For Summer enrollments published with a locked discount tier that has
      a `before_date`, the deadline is that tier deadline (whichever is
      earlier: discount deadline vs. first_lesson_date).
    - For Regular enrollments (or Summer without a tier deadline), the
      deadline is `first_lesson_date`.

    Includes enrollments where the effective deadline is within 7 days or
    already past. Rows with an admin override stay visible (payment is still
    pending), but their tier stays locked at the override value.
    """
    today = billing_today(hk_now().date())
    week_from_now = today + timedelta(days=7)

    # Surface a row if EITHER its tier deadline OR its first_lesson_date is
    # within the window. At row level we pick whichever is earlier as the
    # "effective deadline" driving urgency. Using OR rather than COALESCE
    # also keeps the list correct when the two get out of sync (e.g. a
    # first_lesson_date gets backdated after publish).
    deadline_filter = or_(
        Enrollment.payment_deadline <= week_from_now,
        Enrollment.first_lesson_date <= week_from_now,
    )
    if workflow_enabled():
        from billing.models import BillingPaymentLine
        grouped_ids = select(BillingPaymentLine.enrollment_id)
        deadline_filter = or_(
            Enrollment.payment_status == "Partially Paid",
            and_(Enrollment.id.in_(grouped_ids),
                 func.coalesce(Enrollment.payment_deadline, Enrollment.first_lesson_date) <= week_from_now),
            and_(Enrollment.id.notin_(grouped_ids), deadline_filter),
        )

    query = (
        db.query(Enrollment)
        .options(
            # discount is loaded too so the per-row fee can be computed without
            # an N+1 lazy-load on each regular enrollment's discount.
            *enrollment_with_relations()
        )
        .filter(
            Enrollment.payment_status.in_(["Pending Payment", "Partially Paid"]),
            Enrollment.first_lesson_date.isnot(None),
            deadline_filter,
            Enrollment.student_id.isnot(None)
        )
    )

    if location:
        query = query.filter(Enrollment.location == location)
    if tutor_id:
        query = query.filter(Enrollment.tutor_id == tutor_id)

    overdue_enrollments = query.all()
    billing_metadata(db, overdue_enrollments)

    # Live-recompute the tier for Summer rows without an override. The stored
    # snapshot is updated at publish + on paid_at/payment_date edits, but can
    # still go stale if a deadline passes while the row sits untouched. Doing
    # it on read keeps the overdue list correct without a cron. Override rows
    # keep their pinned tier; non-Summer rows pass through unchanged.
    # We visit every Summer row (override included) here so each gets a fee
    # matching its fee message — the override only affects the tier amount.
    from utils.summer_discounts import (
        compute_best_discount,
        compute_payment_deadline,
        effective_final_fee,
        load_group_context,
    )
    live_tier: dict[int, tuple[str, int]] = {}
    live_deadline: dict[int, Optional[date]] = {}
    summer_fee: dict[int, int] = {}
    summer_rows = [
        e for e in overdue_enrollments
        if e.enrollment_type == "Summer"
        and e.summer_application_id
    ]
    if summer_rows:
        app_ids = {e.summer_application_id for e in summer_rows}
        apps_by_id = {
            a.id: a for a in (
                db.query(SummerApplication)
                .options(joinedload(SummerApplication.config))
                .filter(SummerApplication.id.in_(app_ids))
                .all()
            )
        }
        for e in summer_rows:
            app = apps_by_id.get(e.summer_application_id)
            if app is None or app.config is None:
                continue
            group_apps, siblings = load_group_context(db, app)
            result_tier = compute_best_discount(app, group_apps, siblings, app.config, today=today)
            # Only auto-tier rows get a live tier; pinned overrides keep theirs.
            # The deadline follows the live tier too — the stored snapshot may
            # still point at a tier deadline that has already lapsed.
            if not e.discount_override_code:
                live_tier[e.id] = (result_tier.code, result_tier.amount)
                live_deadline[e.id] = compute_payment_deadline(result_tier, e.first_lesson_date)
            summer_fee[e.id] = effective_final_fee(e, app, app.config, result_tier)

    result = []
    for enrollment in overdue_enrollments:
        # Prefer the live tier's deadline over the stored snapshot; overrides
        # and rows without a config keep the snapshot.
        payment_deadline = live_deadline.get(enrollment.id, enrollment.payment_deadline)

        # Use the earlier of the two dates — whichever triggered the row
        # should drive urgency. A Summer tier deadline strictly before the
        # lesson date wins; otherwise first_lesson_date does. Equal dates
        # count as first_lesson so the UI doesn't show the same date twice.
        if (
            payment_deadline is not None
            and payment_deadline < enrollment.first_lesson_date
        ):
            effective = payment_deadline
            deadline_source = "payment_deadline"
        else:
            effective = enrollment.first_lesson_date
            deadline_source = "first_lesson"
        days_overdue = (today - effective).days

        # Apply live-computed tier when available; snapshot otherwise.
        tier_code = enrollment.locked_discount_code
        tier_amount = enrollment.locked_discount_amount
        if enrollment.id in live_tier:
            tier_code, tier_amount = live_tier[enrollment.id]

        # Fee shown in the enrollment's fee message: Summer uses its
        # config-driven amount, everything else the flat per-lesson formula.
        if enrollment.enrollment_type == "Summer":
            total_fee = summer_fee.get(enrollment.id)
        else:
            total_fee = compute_enrollment_total_fee(enrollment, db)

        result.append(OverdueEnrollment(
            payment_status=enrollment.payment_status,
            id=enrollment.id,
            student_id=enrollment.student_id,
            student_name=enrollment.student.student_name if enrollment.student else "",
            school_student_id=enrollment.student.school_student_id if enrollment.student else None,
            grade=enrollment.student.grade if enrollment.student else None,
            tutor_id=enrollment.tutor_id,
            tutor_name=enrollment.tutor.tutor_name if enrollment.tutor else None,
            assigned_day=enrollment.assigned_day,
            assigned_time=enrollment.assigned_time,
            location=enrollment.location,
            first_lesson_date=enrollment.first_lesson_date,
            lessons_paid=enrollment.lessons_paid or 0,
            days_overdue=days_overdue,
            enrollment_type=enrollment.enrollment_type,
            payment_deadline=payment_deadline,
            deadline_source=deadline_source,
            locked_discount_code=tier_code,
            locked_discount_amount=tier_amount,
            discount_override_code=enrollment.discount_override_code,
            discount_override_reason=enrollment.discount_override_reason,
            total_fee=total_fee,
            registration_fee=enrollment_registration_fee(enrollment, db),
        ))

    result.sort(key=lambda x: x.days_overdue, reverse=True)

    return combine_overdue_payments(db, annotate_billing_response(db, result), today)


@router.get("/enrollments/class-roster", response_model=List[RosterEnrollment])
def get_class_roster(
    tutor_id: Optional[int] = Query(None, gt=0),
    location: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: Tutor = Depends(get_current_user),
):
    """Return each current or upcoming regular class, including parallel classes.

    Dashboard charts and waitlist filters still use the latest enrollment per
    student. The teaching schedule ends on the last covered day, without the
    retention grace period.
    """
    today = billing_today(hk_now().date())
    query = db.query(Enrollment).filter(
        Enrollment.payment_status != "Cancelled",
        Enrollment.enrollment_type == "Regular",
        Enrollment.student_id.isnot(None),
        Enrollment.tutor_id.isnot(None),
    )
    if tutor_id is not None:
        query = query.filter(Enrollment.tutor_id == tutor_id)
    if location:
        query = query.filter(Enrollment.location == location)

    # Only load relationship and billing details for classes that could still
    # be on the timetable. A long-running contract can predate the usual window.
    rows = query.filter(or_(
        Enrollment.first_lesson_date.is_(None),
        Enrollment.first_lesson_date >= today - timedelta(weeks=60),
        func.coalesce(Enrollment.lessons_paid, 0) + func.coalesce(Enrollment.deadline_extension_weeks, 0) > 52,
        Enrollment.id.in_(select(SessionLog.enrollment_id).where(
            SessionLog.session_date >= today, SessionLog.make_up_for_id.is_(None),
        )),
    )).options(*enrollment_with_relations()).order_by(Enrollment.first_lesson_date, Enrollment.id).all()
    if not rows:
        return []
    billing_metadata(db, rows)
    holidays = {day: True for day, in db.query(Holiday.holiday_date)}
    result = []
    for row in rows:
        end = calculate_effective_end_date_bulk(row, holidays)
        if end and end < today:
            continue
        item = RosterEnrollment.model_validate(row)
        item.upcoming = not row.first_lesson_date or row.first_lesson_date > today
        item.effective_end_date = end
        item.student_name = row.student.student_name
        item.school_student_id = row.student.school_student_id
        item.grade = row.student.grade
        item.lang_stream = row.student.lang_stream
        item.school = row.student.school
        item.home_location = row.student.home_location
        item.tutor_name = row.tutor.tutor_name
        item.discount_name = row.discount.discount_name if row.discount else None
        item.registration_fee = enrollment_registration_fee(row, db)
        result.append(item)
    return annotate_billing_response(db, result)


@router.get("/enrollments/my-students", response_model=List[EnrollmentResponse])
def get_my_students(
    tutor_id: int = Query(..., description="Filter by tutor ID (required)"),
    location: Optional[str] = Query(None, description="Filter by location"),
    db: Session = Depends(get_db)
):
    """
    Get "My Students" - active enrollments for a specific tutor.

    Returns the latest active enrollment per student for the given tutor.
    Filters applied:
    - tutor_id = specified tutor (required)
    - payment_status != "Cancelled"
    - Only latest enrollment per student (by first_lesson_date)
    - effective_end_date >= today (enrollment still active)

    effective_end_date = first_lesson_date + (lessons_paid + deadline_extension_weeks) weeks
    """
    today = billing_today(hk_now().date())

    # Pre-filter at SQL level: exclude enrollments that are definitely expired
    max_possible_weeks = 60  # Conservative upper bound
    cutoff_date = today - timedelta(weeks=max_possible_weeks)

    # Query enrollments for this tutor
    query = (
        db.query(Enrollment)
        .options(
            *enrollment_with_relations()
        )
        .filter(
            Enrollment.tutor_id == tutor_id,
            Enrollment.payment_status != "Cancelled",
            Enrollment.enrollment_type == "Regular",
            Enrollment.student_id.isnot(None),
            # Pre-filter: only enrollments that could possibly still be active
            or_(
                Enrollment.first_lesson_date == None,
                Enrollment.first_lesson_date >= cutoff_date
            )
        )
    )

    # Apply location filter if provided
    if location:
        query = query.filter(Enrollment.location == location)

    all_enrollments = query.all()
    billing_metadata(db, all_enrollments)

    # Load holidays once for bulk calculation
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))
    summer_end_dates = bulk_load_summer_end_dates(db, all_enrollments)

    # Group by student_id and keep only the latest enrollment per student
    student_enrollments = defaultdict(list)
    for enrollment in all_enrollments:
        student_enrollments[enrollment.student_id].append(enrollment)

    # Keep only the most recent enrollment per student that is still active
    active_enrollments = []
    for student_id, enrollments_list in student_enrollments.items():
        # Sort by first_lesson_date descending and take the first one
        latest = max(enrollments_list, key=lambda e: e.first_lesson_date or date.min)

        # Calculate effective_end_date (holiday-aware)
        if latest.first_lesson_date:
            effective_end_date = calculate_effective_end_date_bulk(latest, holidays, summer_end_dates)

            # Only include if still active (with grace period)
            if effective_end_date and effective_end_date >= today - timedelta(days=ACTIVE_GRACE_PERIOD_DAYS):
                active_enrollments.append(latest)
        else:
            # No first_lesson_date - include it (enrollment hasn't started yet)
            active_enrollments.append(latest)

    # Sort by student name for easier viewing
    active_enrollments = sorted(
        active_enrollments,
        key=lambda e: e.student.student_name if e.student else ""
    )

    # Build response with related data
    result = []
    for enrollment in active_enrollments:
        enrollment_data = EnrollmentResponse.model_validate(enrollment)
        enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
        enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
        enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
        enrollment_data.grade = enrollment.student.grade if enrollment.student else None
        enrollment_data.school = enrollment.student.school if enrollment.student else None
        enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
        enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
        enrollment_data.effective_end_date = calculate_effective_end_date_bulk(enrollment, holidays, summer_end_dates)
        # Same badge rule as the main list: only claim the materials fee when
        # it was actually charged.
        enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)
        result.append(enrollment_data)

    return annotate_billing_response(db, result)


# ============================================
# Trials Endpoints
# ============================================

@router.get("/enrollments/trials", response_model=List[TrialListItem])
def get_trials(
    location: Optional[str] = Query(None, description="Filter by location"),
    tutor_id: Optional[int] = Query(None, description="Filter by tutor ID (for tutor-specific view)"),
    student_id: Optional[int] = Query(None, ge=1, description="Filter by student ID"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get all trial enrollments with derived status for Kanban dashboard.

    Trial status is derived from:
    - scheduled: session_status='Trial Class' and date >= today
    - attended: session marked as attended (enrollment_type='Trial')
    - no_show: session marked as no show (enrollment_type='Trial')
    - converted: student has subsequent enrollment after trial
    - pending: attended but no subsequent enrollment yet
    """
    today = billing_today(hk_now().date())

    # Query trial enrollments with their sessions
    query = (
        db.query(Enrollment, SessionLog)
        .join(SessionLog, SessionLog.enrollment_id == Enrollment.id)
        .options(
            *enrollment_with_student_tutor()
        )
        .filter(
            Enrollment.enrollment_type == 'Trial',
            Enrollment.payment_status != 'Cancelled'
        )
    )

    if student_id is not None:
        query = query.filter(Enrollment.student_id == student_id)

    if location:
        query = query.filter(Enrollment.location == location)

    if tutor_id:
        query = query.filter(Enrollment.tutor_id == tutor_id)

    results = query.all()

    if not results:
        return []

    # Get all student IDs for batch checking subsequent enrollments
    student_ids = set(e.student_id for e, _ in results)
    enrollment_ids = set(e.id for e, _ in results)

    # Batch query: Find subsequent enrollments for each student (after their trial)
    subsequent_enrollments = (
        db.query(
            Enrollment.student_id,
            Enrollment.id,
            Enrollment.first_lesson_date,
            Enrollment.renewed_from_enrollment_id,
            Enrollment.payment_status
        )
        .filter(
            Enrollment.student_id.in_(student_ids),
            Enrollment.enrollment_type == 'Regular',
            Enrollment.payment_status != 'Cancelled'
        )
        .all()
    )

    # Build map: trial_enrollment_id -> (subsequent_id, subsequent_payment_status)
    # Check both renewed_from_enrollment_id link and date-based
    subsequent_map = {}
    for student_id, subsequent_id, first_lesson, renewed_from, sub_payment_status in subsequent_enrollments:
        # If directly linked via renewed_from_enrollment_id
        if renewed_from in enrollment_ids:
            subsequent_map[renewed_from] = (subsequent_id, sub_payment_status)

    # Also check by date: find any regular enrollment after the trial for the same student
    trial_dates = {e.id: (e.student_id, e.first_lesson_date) for e, _ in results}
    for student_id, subsequent_id, first_lesson, _, sub_payment_status in subsequent_enrollments:
        if first_lesson:
            for trial_id, (trial_student_id, trial_date) in trial_dates.items():
                if (trial_student_id == student_id and
                    trial_date and first_lesson > trial_date and
                    trial_id not in subsequent_map):
                    subsequent_map[trial_id] = (subsequent_id, sub_payment_status)

    # Build result items - deduplicate by enrollment (keep most relevant session)
    # Group sessions by enrollment_id (an enrollment may have multiple sessions if rescheduled)
    enrollment_sessions: dict[int, list[tuple[Enrollment, SessionLog]]] = {}
    for enrollment, session in results:
        if enrollment.id not in enrollment_sessions:
            enrollment_sessions[enrollment.id] = []
        enrollment_sessions[enrollment.id].append((enrollment, session))

    trial_items = []
    for enrollment_id, sessions in enrollment_sessions.items():
        # Pick the most relevant session:
        # 1. Attended session (if any) - shows trial outcome
        # 2. Scheduled session closest to today (if pending)
        # 3. Most recent session (fallback)
        attended = [s for _, s in sessions if s.session_status in ('Attended', 'Attended (Make-up)')]
        scheduled = [s for _, s in sessions if s.session_status == 'Trial Class']

        if attended:
            session = attended[0]
        elif scheduled:
            session = min(scheduled, key=lambda s: abs((s.session_date - today).days))
        else:
            session = max([s for _, s in sessions], key=lambda s: s.session_date)

        enrollment = sessions[0][0]  # Same enrollment object for all sessions

        # Derive trial status
        session_status = session.session_status
        subsequent_info = subsequent_map.get(enrollment.id)
        subsequent_id = subsequent_info[0] if subsequent_info else None
        subsequent_payment_status = subsequent_info[1] if subsequent_info else None

        if subsequent_id:
            trial_status = 'converted'
        elif session_status == 'Trial Class':
            trial_status = 'scheduled'
        elif session_status in ('Attended', 'Attended (Make-up)'):
            trial_status = 'pending'  # Attended but not yet converted
        elif session_status == 'No Show':
            trial_status = 'no_show'
        else:
            # Other statuses (Rescheduled, Sick Leave, etc.) - treat as scheduled
            trial_status = 'scheduled'

        trial_items.append(TrialListItem(
            enrollment_id=enrollment.id,
            student_id=enrollment.student_id,
            student_name=enrollment.student.student_name if enrollment.student else "",
            school_student_id=enrollment.student.school_student_id if enrollment.student else None,
            grade=enrollment.student.grade if enrollment.student else None,
            lang_stream=enrollment.student.lang_stream if enrollment.student else None,
            school=enrollment.student.school if enrollment.student else None,
            tutor_id=enrollment.tutor_id,
            tutor_name=enrollment.tutor.tutor_name if enrollment.tutor else "",
            session_id=session.id,
            session_date=session.session_date,
            time_slot=session.time_slot or enrollment.assigned_time,
            location=enrollment.location,
            session_status=session_status,
            payment_status=enrollment.payment_status,
            trial_status=trial_status,
            subsequent_enrollment_id=subsequent_id,
            subsequent_payment_status=subsequent_payment_status,
            created_at=datetime.combine(session.session_date, datetime.min.time())
        ))

    # Sort by session date (most recent first for attended, soonest first for scheduled)
    trial_items.sort(key=lambda x: (
        0 if x.trial_status == 'scheduled' else 1,  # Scheduled first
        x.session_date if x.trial_status == 'scheduled' else -x.session_date.toordinal()
    ))

    return trial_items


@router.get("/enrollments/{enrollment_id}", response_model=EnrollmentResponse)
def get_enrollment_detail(
    enrollment_id: int,
    db: Session = Depends(get_db)
):
    """
    Get detailed information for a specific enrollment.

    - **enrollment_id**: The enrollment's database ID
    """
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    enrollment_data = EnrollmentResponse.model_validate(enrollment)
    enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
    enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
    enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
    enrollment_data.grade = enrollment.student.grade if enrollment.student else None
    enrollment_data.school = enrollment.student.school if enrollment.student else None
    enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
    enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
    enrollment_data.effective_end_date = calculate_effective_end_date(enrollment, db)
    enrollment_data.summer_unavailability_notes = bulk_load_summer_unavailability_notes(
        db, [enrollment]
    ).get(enrollment.summer_application_id)
    enrollment_data.total_fee = resolve_enrollment_total_fee(enrollment, db)
    enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)

    return annotate_billing_response(db, [enrollment_data])[0]


@router.get("/enrollments/{enrollment_id}/detail", response_model=EnrollmentDetailResponse)
def get_enrollment_detail_for_modal(
    enrollment_id: int,
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get detailed enrollment information for the review modal before renewal.

    Returns comprehensive info including:
    - Basic enrollment info (student, tutor, schedule)
    - Date calculations (first lesson, effective end, days until expiry)
    - Session statistics (finished vs total)
    - Pending makeups with extension request status
    - Contact info (phone)
    """
    from models import ExtensionRequest

    enrollment = db.query(Enrollment).options(
        *enrollment_with_student_tutor()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    # Calculate effective end date
    effective_end = calculate_effective_end_date(enrollment, db)
    today = billing_today(hk_now().date())
    days_until_expiry = (effective_end - today).days if effective_end else 0

    # Optimized: Use aggregation query for session counts instead of fetching all
    # Exclude: Cancelled, *Make-up Booked (has substitute Make-up Class)
    finished_statuses = ['Attended', 'Attended (Make-up)', 'Attended (Trial)', 'No Show']
    excluded_statuses = ['Cancelled', 'Rescheduled - Make-up Booked', 'Sick Leave - Make-up Booked',
                         'Weather Cancelled - Make-up Booked']

    # Single aggregation query for both counts
    from sqlalchemy import case
    session_stats = db.query(
        func.count(SessionLog.id).label('total'),
        func.sum(case((SessionLog.session_status.in_(finished_statuses), 1), else_=0)).label('finished')
    ).filter(
        SessionLog.enrollment_id == enrollment_id,
        SessionLog.session_status.notin_(excluded_statuses)
    ).first()

    sessions_total = session_stats.total or 0
    sessions_finished = session_stats.finished or 0

    # Get pending makeups (only fetch pending, not all sessions)
    pending_makeup_statuses = [
        'Rescheduled - Pending Make-up',
        'Sick Leave - Pending Make-up',
        'Weather Cancelled - Pending Make-up'
    ]
    pending_sessions = db.query(SessionLog).options(
        joinedload(SessionLog.tutor)
    ).filter(
        SessionLog.enrollment_id == enrollment_id,
        SessionLog.session_status.in_(pending_makeup_statuses)
    ).all()

    # Get extension requests for these sessions
    pending_session_ids = [s.id for s in pending_sessions]
    extension_requests = {}
    if pending_session_ids:
        ext_reqs = db.query(ExtensionRequest).filter(
            ExtensionRequest.session_id.in_(pending_session_ids)
        ).all()
        extension_requests = {er.session_id: er for er in ext_reqs}

    makeup_eligibilities = eligibility_for_sessions(db, pending_session_ids)
    pending_makeups = [
        PendingMakeupSession(
            makeup_eligibility=makeup_eligibilities.get(session.id),
            id=session.id,
            session_date=session.session_date,
            time_slot=session.time_slot,
            session_status=session.session_status,
            tutor_name=session.tutor.tutor_name if session.tutor else None,
            has_extension_request=session.id in extension_requests,
            extension_request_status=extension_requests[session.id].request_status if session.id in extension_requests else None,
            lesson_number=session.lesson_number,
        )
        for session in pending_sessions
    ]

    from services.payment_dates import payment_due_dates
    return EnrollmentDetailResponse(
        **billing_metadata(db, [enrollment])[enrollment.id],
        payment_due_date=payment_due_dates(db, [enrollment]).get(enrollment.id),
        id=enrollment.id,
        student_id=enrollment.student_id,
        student_name=enrollment.student.student_name if enrollment.student else "",
        school_student_id=enrollment.student.school_student_id if enrollment.student else None,
        grade=enrollment.student.grade if enrollment.student else None,
        lang_stream=enrollment.student.lang_stream if enrollment.student else None,
        school=enrollment.student.school if enrollment.student else None,
        home_location=enrollment.student.home_location if enrollment.student else None,
        tutor_id=enrollment.tutor_id,
        tutor_name=enrollment.tutor.tutor_name if enrollment.tutor else "",
        assigned_day=enrollment.assigned_day or "",
        assigned_time=enrollment.assigned_time or "",
        location=enrollment.location or "",
        first_lesson_date=enrollment.first_lesson_date,
        effective_end_date=effective_end,
        days_until_expiry=days_until_expiry,
        lessons_paid=enrollment.lessons_paid or 0,
        sessions_finished=sessions_finished,
        sessions_total=sessions_total,
        pending_makeups=pending_makeups,
        payment_status=enrollment.payment_status or "",
        phone=enrollment.student.phone if enrollment.student else None,
        contacts=enrollment.student.contacts if enrollment.student else None,
        fee_message_sent=enrollment.fee_message_sent or False,
        is_new_student=enrollment.is_new_student or False,
        registration_fee=enrollment_registration_fee(enrollment, db)
    )


@router.get("/enrollments/{enrollment_id}/fee-message")
def get_fee_message(
    enrollment_id: int,
    lang: str = Query("zh", description="Language: 'zh' for Chinese, 'en' for English"),
    lessons_paid: int = Query(6, description="Number of lessons for renewal (default 6)"),
    is_new_student: Optional[bool] = Query(None, description="Override new student flag (None = use enrollment value)"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Generate a fee message for an enrollment renewal.

    Uses the existing enrollment's schedule to calculate renewal session dates
    and generate a formatted fee message ready to copy.
    """
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    assert_legacy_fee_message_allowed(db, enrollment)

    # Summer enrollments use a separate fee message generator in the summer
    # detail modal — block this generic one to prevent accidental misuse.
    if enrollment.enrollment_type == 'Summer':
        raise HTTPException(
            status_code=400,
            detail="Summer enrollments use the summer-specific fee message in the application detail modal.",
        )

    # Calculate effective end date of current enrollment
    effective_end = calculate_effective_end_date(enrollment, db)

    # Use enrollment's first_lesson_date if set, otherwise calculate from effective_end
    if enrollment.first_lesson_date:
        first_lesson_date = enrollment.first_lesson_date
    else:
        # Calculate first lesson date for renewal (next occurrence of assigned_day after effective_end)
        day_map = {'Mon': 0, 'Tue': 1, 'Wed': 2, 'Thu': 3, 'Fri': 4, 'Sat': 5, 'Sun': 6}
        assigned_day_num = day_map.get(enrollment.assigned_day[:3], 0)  # Handle "Monday" or "Mon"
        current_day_num = effective_end.weekday() if effective_end else billing_today(hk_now().date()).weekday()
        days_until_target = (assigned_day_num - current_day_num) % 7
        if days_until_target == 0:
            days_until_target = 7  # Move to next week if same day
        first_lesson_date = (effective_end if effective_end else billing_today(hk_now().date())) + timedelta(days=days_until_target)

    # One-Time enrollments are off-cadence: their lessons are individual ad-hoc
    # sessions (often on different days/times), so list the real scheduled
    # sessions rather than projecting a weekly cadence. This keeps the fee
    # message correct after the sessions are rescheduled to their actual dates.
    is_adhoc = enrollment.enrollment_type == 'One-Time'
    session_times = None
    if is_adhoc:
        # Drop cancelled rows and Make-up Booked origins (the booked make-up is
        # listed separately on its own date); keep Pending Make-up rows, which
        # are still owed lessons and remain billable until a make-up is booked.
        adhoc_sessions = sorted(
            [s for s in enrollment.sessions if s.session_status not in CANCELLED_OR_MAKEUP_BOOKED_STATUSES],
            key=lambda s: (s.session_date, s.time_slot or ''),
        )
        session_dates = [s.session_date for s in adhoc_sessions]
        session_times = [s.time_slot or enrollment.assigned_time or '' for s in adhoc_sessions]
        # Bill for the lessons actually scheduled (fall back to the stored count).
        lessons_paid = len(session_dates) or enrollment.lessons_paid or lessons_paid
    else:
        # Generate renewal session dates from the weekly cadence.
        sessions, _, _ = generate_session_dates(
            first_lesson_date=first_lesson_date,
            assigned_day=enrollment.assigned_day or "Mon",
            lessons_paid=lessons_paid,
            enrollment_type="Regular",
            db=db
        )
        session_dates = [s.session_date for s in sessions if not s.is_holiday]

    # Resolve the discount from the enrollment's explicit discount only (admin's
    # choice — may scale for a per-2-lessons promo and is floor-aware). A
    # student's available_coupons is just inventory: a coupon reduces the price
    # only once it has been attached to the enrollment as its discount, so there
    # is no availability-based fallback here.
    discount_value = compute_discount_value(enrollment.discount, lessons_paid)

    # Whether this message charges the materials fee. An explicit override wins;
    # otherwise the shared rule decides, which also covers a seasonal intake
    # that collects it from nobody. Trial enrollments never carry it.
    from utils.regular_promo import intake_registration_fee, promo_message_fields

    if is_new_student is not None:
        effective_is_new_student = is_new_student
    else:
        effective_is_new_student = enrollment_registration_fee(enrollment, db) > 0
    if enrollment.enrollment_type == 'Trial':
        effective_is_new_student = False

    # A seasonal offer the enrollment was published under is quoted by name, so
    # re-copying this message reproduces what the parent was originally sent.
    # Dropped when the caller overrides the new-student flag: the offer's value
    # is stated against the standard price, so quoting it beside a hand-set
    # price would misstate the saving.
    promo_fields = None
    if is_new_student is None:
        promo = enrollment_promo(enrollment, db)
        promo_fields = promo_message_fields(
            promo, intake_registration_fee(regular_intake_config(enrollment, db))
        )

    # Format the fee message
    message = format_fee_message(
        lang=lang,
        school_student_id=enrollment.student.school_student_id if enrollment.student else "",
        student_name=enrollment.student.student_name if enrollment.student else "",
        assigned_day=enrollment.assigned_day or "",
        assigned_time=enrollment.assigned_time or "",
        location=enrollment.location or "",
        lessons_paid=lessons_paid,
        session_dates=session_dates,
        discount_value=discount_value,
        is_new_student=effective_is_new_student,
        is_adhoc=is_adhoc,
        session_times=session_times,
        promo=promo_fields,
    )

    return {"message": message, "lessons_paid": lessons_paid, "first_lesson_date": str(first_lesson_date)}


def format_fee_message(
    lang: str,
    school_student_id: str,
    student_name: str,
    assigned_day: str,
    assigned_time: str,
    location: str,
    lessons_paid: int,
    session_dates: list,
    discount_value: int = 0,
    is_new_student: bool = False,
    is_adhoc: bool = False,
    session_times: Optional[list] = None,
    promo: Optional[dict] = None,
) -> str:
    """Format a fee message in Chinese or English.

    When ``is_adhoc`` is set (One-Time enrollments), each lesson is listed with
    its own date and time and the recurring "every weekday" schedule line is
    dropped, since the lessons are individual off-cadence sessions.

    ``promo`` names a seasonal offer the student qualifies for, as
    ``{name_zh, name_en, total_value, waived_fee}`` (see
    ``utils.regular_promo.promo_message_fields``). It replaces the itemised
    discount wording with the offer's own name and headline value.

    ``waived_fee`` is wording, not arithmetic: it is added to the quoted
    original price so a parent can see the materials fee among what the offer
    spared them. What is actually charged is the caller's decision, expressed
    through ``is_new_student`` as it always has been, which keeps this function
    a pure formatter with no view on who owes what.
    """
    day_map_zh = {'Mon': '一', 'Tue': '二', 'Wed': '三', 'Thu': '四', 'Fri': '五', 'Sat': '六', 'Sun': '日',
                  'Monday': '一', 'Tuesday': '二', 'Wednesday': '三', 'Thursday': '四',
                  'Friday': '五', 'Saturday': '六', 'Sunday': '日'}
    day_map_en = {'Mon': 'Monday', 'Tue': 'Tuesday', 'Wed': 'Wednesday', 'Thu': 'Thursday',
                  'Fri': 'Friday', 'Sat': 'Saturday', 'Sun': 'Sunday',
                  'Monday': 'Monday', 'Tuesday': 'Tuesday', 'Wednesday': 'Wednesday',
                  'Thursday': 'Thursday', 'Friday': 'Friday', 'Saturday': 'Saturday', 'Sunday': 'Sunday'}
    location_map_zh = {'MSA': '華士古分校', 'MSB': '二龍喉分校'}
    location_map_en = {'MSA': 'Vasco Center', 'MSB': 'Flora Garden Center'}
    bank_map = {'MSA': '185000380468369', 'MSB': '185000010473304'}

    base_fee = BASE_FEE_PER_LESSON * lessons_paid
    reg_fee = REGISTRATION_FEE if is_new_student else 0
    # Quoted in the offer's original-price clause only. Never charged here.
    waived_fee = int((promo or {}).get("waived_fee") or 0)
    discount_value = int(discount_value)  # Ensure no decimals
    total_fee = base_fee - discount_value + reg_fee
    if is_adhoc and session_times:
        lesson_dates_str = '\n                  '.join(
            f"{d.strftime('%Y/%m/%d')} {t}".strip()
            for d, t in zip(session_dates, session_times)
        )
    else:
        lesson_dates_str = '\n                  '.join([d.strftime('%Y/%m/%d') for d in session_dates])

    if lang == 'zh':
        # Ad-hoc one-off lessons vary in day/time, so list date+time per lesson
        # and omit the recurring "every weekday" schedule line.
        if is_adhoc:
            schedule_section = f"""上課日期及時間：
                  {lesson_dates_str}
                  (共{lessons_paid}堂)"""
        else:
            schedule_section = f"""上課時間：逢星期{day_map_zh.get(assigned_day, assigned_day)} {assigned_time} (90分鐘)
上課日期：
                  {lesson_dates_str}
                  (共{lessons_paid}堂)"""
        # Build fee description parts. A promo speaks for itself: it is quoted
        # by name with its headline value, so the itemised discount wording is
        # replaced rather than added to.
        fee_parts = []
        if promo:
            original = f'${base_fee:,}'
            if waived_fee > 0:
                original += f'+${waived_fee}教材費'
            fee_parts.append(f'已享 {promo["name_zh"]} ${promo["total_value"]}，原價為{original}')
        elif discount_value > 0 and reg_fee > 0:
            fee_parts.append(f'已折扣${discount_value}學費禮劵，含${reg_fee}教材費，原價為${base_fee}+${reg_fee}教材費')
        elif discount_value > 0:
            fee_parts.append(f'已折扣${discount_value}學費禮劵，原價為${base_fee}')
        elif reg_fee > 0:
            fee_parts.append(f'含${reg_fee}教材費')

        discount_text = f' ({", ".join(fee_parts)})' if fee_parts else ''

        return f"""家長您好，以下是 MathConcept中學教室 常規課程 之【繳費提示訊息】：

學生編號：{school_student_id}
學生姓名：{student_name}
{schedule_section}

費用： ${total_fee:,}{discount_text}

請於每期第一堂或之前繳交學費。逾期繳費者，本中心將收取$200手續費，並保留權利拒絕學生上課。

家長可選擇以下繳費方式：
1. 交付現金 或
2. 把學費存入以下戶口，請於備註註明學生姓名及其編號，並發收條至中心微信群。
銀行：中國銀行
名稱：弘教數學教育中心
號碼：{bank_map.get(location, '')}

MathConcept 中學教室 ({location_map_zh.get(location, location)})"""

    else:  # English
        # Ad-hoc one-off lessons vary in day/time, so list date+time per lesson
        # and omit the recurring "every weekday" schedule line.
        if is_adhoc:
            schedule_section = f"""Lesson Dates & Times:
                  {lesson_dates_str}
                  ({lessons_paid} lessons total)"""
        else:
            schedule_section = f"""Schedule: Every {day_map_en.get(assigned_day, assigned_day)} {assigned_time} (90 minutes)
Lesson Dates:
                  {lesson_dates_str}
                  ({lessons_paid} lessons total)"""
        # Build fee description parts. A promo speaks for itself: it is quoted
        # by name with its headline value, so the itemised discount wording is
        # replaced rather than added to.
        fee_parts = []
        if promo:
            original = f'${base_fee:,}'
            if waived_fee > 0:
                original += f' + ${waived_fee} materials fee'
            fee_parts.append(
                f'{promo["name_en"]} ${promo["total_value"]} applied, original price {original}'
            )
        elif discount_value > 0 and reg_fee > 0:
            fee_parts.append(f'Discounted ${discount_value}, includes ${reg_fee} materials fee, original price ${base_fee} + ${reg_fee} materials fee')
        elif discount_value > 0:
            fee_parts.append(f'Discounted ${discount_value}, original price ${base_fee}')
        elif reg_fee > 0:
            fee_parts.append(f'includes ${reg_fee} materials fee')

        discount_text = f' ({", ".join(fee_parts)})' if fee_parts else ''

        return f"""Dear Parent,

This is a payment reminder for MathConcept Secondary Academy regular course:

Student ID: {school_student_id}
Student Name: {student_name}
{schedule_section}

Fee: ${total_fee:,}{discount_text}

Please settle tuition on or before the first lesson of each term. A $200 handling fee will be charged for late payment, and we reserve the right to refuse class attendance.

Parents may choose one of the following payment methods:
1. Cash payment, or
2. Bank transfer to the following account. Please include the student name and ID in the remarks, and send the receipt to our center's WeChat group.
Bank: Bank of China
Account Name: 弘教數學教育中心
Account Number: {bank_map.get(location, '')}

MathConcept Secondary Academy ({location_map_en.get(location, location)})"""


@router.patch("/enrollments/{enrollment_id}", response_model=EnrollmentResponse)
async def update_enrollment(
    enrollment_id: int,
    enrollment_update: EnrollmentUpdate,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """Update an enrollment's information. Admin only."""
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    update_data = enrollment_update.model_dump(exclude_unset=True)
    if update_data.get("assigned_time") == "Various" and enrollment.assigned_time != "Various":
        raise HTTPException(status_code=422, detail="Enter a valid start and end time.")
    coupon_legacy.guard_edit(db, enrollment, update_data, actor=admin)
    assert_legacy_enrollments_mutable(
        db, [enrollment_id],
        structural=bool(set(update_data) & {
            "tutor_id", "assigned_day", "assigned_time", "location", "lessons_paid",
            "first_lesson_date", "enrollment_type",
        }),
    )
    if workflow_enabled() and (enrollment_update.enrollment_type or enrollment.enrollment_type) == "Regular" and (
        set(update_data) & {"first_lesson_date", "enrollment_type", "lessons_paid", "assigned_day"}
    ):
        start = update_data.get("first_lesson_date", enrollment.first_lesson_date)
        lessons = update_data.get("lessons_paid", enrollment.lessons_paid) or 0
        if start:
            projected, _, _ = generate_session_dates(
                start, update_data.get("assigned_day", enrollment.assigned_day), lessons, "Regular", db
            )
            assert_legacy_creation_allowed(
                db, enrollment.student_id, start, "Regular",
                lesson_dates=[lesson.session_date for lesson in projected if not lesson.is_holiday],
            )
    # Transient confirm flag — never a column, so pop before the setattr loop.
    acknowledge_discount_loss = bool(update_data.pop("acknowledge_discount_loss", False))

    # Discounts require a minimum lesson count. Evaluate the resulting state so
    # this catches both adding a discount and shrinking lessons below the floor.
    # Summer enrollments use a separate tier-discount system and are exempt.
    # Only re-check the floor when the update could move the enrollment across
    # it (changing the discount or the lesson count). Summer enrollments use a
    # separate tier-discount system and are exempt.
    if enrollment.enrollment_type != 'Summer' and (
        'discount_id' in update_data or 'lessons_paid' in update_data
    ):
        effective_discount_id = update_data.get('discount_id', enrollment.discount_id)
        effective_lessons = update_data.get('lessons_paid', enrollment.lessons_paid)
        if effective_discount_id and effective_lessons is not None:
            # Reuse the eager-loaded discount when the id is unchanged; only
            # query when the caller assigns a different discount.
            if effective_discount_id == enrollment.discount_id:
                effective_discount = enrollment.discount
            else:
                effective_discount = db.query(Discount).filter(Discount.id == effective_discount_id).first()
            # Per-2-lessons promos are exempt from the floor (they scale with
            # the lesson count); all other discounts require the minimum.
            if (
                discount_requires_min_lessons(effective_discount)
                and effective_lessons < MIN_LESSONS_FOR_DISCOUNT
            ):
                raise HTTPException(
                    status_code=400,
                    detail=f"Discounts are not available for enrollments of fewer than {MIN_LESSONS_FOR_DISCOUNT} lessons.",
                )

    # Payment-status transition, captured before the setattr loop mutates the
    # enrollment. The Paid flag stays named because it also gates the payment
    # date default and the coupon decrement below.
    new_payment_status = update_data.get('payment_status')
    payment_status_changed = (
        'payment_status' in update_data
        and new_payment_status != enrollment.payment_status
    )
    updating_to_paid = payment_status_changed and new_payment_status == 'Paid'

    prev_payment_date = enrollment.payment_date

    # Early-bird guard (before mutating): recording a Summer payment on/after a
    # tier deadline would strip a discount the family could keep by being
    # recorded as paid on time. Work out the date this request would land on
    # (an explicit payment_date wins; otherwise marking paid defaults to today),
    # and block if that date drops a tier. Admin resends with the real date, or
    # with acknowledge_discount_loss=true.
    if (
        enrollment.enrollment_type == "Summer"
        and enrollment.summer_application_id is not None
        and not acknowledge_discount_loss
    ):
        if "payment_date" in update_data:
            candidate_date = update_data["payment_date"]
        elif updating_to_paid:
            candidate_date = billing_today(hk_now().date())
        else:
            candidate_date = prev_payment_date
        if candidate_date is not None and candidate_date != prev_payment_date:
            app = (
                db.query(SummerApplication)
                .filter(SummerApplication.id == enrollment.summer_application_id)
                .first()
            )
            if app is not None:
                from utils.summer_discounts import early_bird_loss_on_paid_date
                loss = early_bird_loss_on_paid_date(
                    db, app, candidate_date,
                    override_code=enrollment.discount_override_code,
                )
                if loss is not None:
                    raise HTTPException(status_code=409, detail=loss)

    for field, value in update_data.items():
        setattr(enrollment, field, value)
    if "discount_id" in update_data:
        db.flush()
        db.expire(enrollment, ["discount"])
        if enrollment.payment_status != "Paid":
            coupon_legacy.reserve(db, enrollment, admin, as_of=billing_today(hk_now().date()))
    if new_payment_status == "Cancelled":
        coupon_legacy.cancel(db, enrollment)

    # If marking enrollment as paid, default the payment date to today — unless
    # the request supplied one explicitly (e.g. backdating to the real receipt
    # date to keep an early-bird tier), which the setattr loop already applied.
    if updating_to_paid:
        if "payment_date" not in update_data:
            enrollment.payment_date = billing_today(hk_now().date())

        # Decrement student's available coupons if enrollment used a coupon discount ($200 or $300)
        if (enrollment.discount and
            enrollment.discount.discount_value and
            int(enrollment.discount.discount_value) in (200, 300)):
            if not coupon_legacy.paid(db, enrollment, admin, as_of=billing_today(hk_now().date())):
                student_coupon = db.query(StudentCoupon).filter(
                    StudentCoupon.student_id == enrollment.student_id
                ).first()
                if student_coupon and student_coupon.available_coupons and student_coupon.available_coupons > 0:
                    student_coupon.available_coupons -= 1

    # One cascade for every payment transition — the policy lives in
    # PAYMENT_STATUS_SESSION_CASCADE next to the pricing helpers.
    if payment_status_changed and new_payment_status in PAYMENT_STATUS_SESSION_CASCADE:
        db.query(SessionLog).filter(
            SessionLog.enrollment_id == enrollment_id
        ).update(
            {'financial_status': PAYMENT_STATUS_SESSION_CASCADE[new_payment_status]},
            synchronize_session=False,
        )

    # For Summer enrollments, keep the linked application's paid_at in sync
    # when payment_date changes on this side. paid_at is the canonical input
    # to the tier deadline check, so we resnap the locked tier afterwards.
    if (
        enrollment.enrollment_type == "Summer"
        and enrollment.summer_application_id is not None
        and enrollment.payment_date != prev_payment_date
    ):
        from utils.summer_discounts import resnap_enrollment_tier
        app = (
            db.query(SummerApplication)
            .filter(SummerApplication.id == enrollment.summer_application_id)
            .first()
        )
        if app is not None:
            app.paid_at = (
                datetime.combine(enrollment.payment_date, datetime.min.time())
                if enrollment.payment_date
                else None
            )
            resnap_enrollment_tier(db, app, today=billing_today(hk_now().date()))

    # Re-snapshot per-session revenue after any price-input change (lessons,
    # discount, new-student flag, or the Summer tier resnap above). When the
    # discount changed, flush + expire so the relationship reloads the new one.
    if 'discount_id' in update_data:
        db.flush()
        db.expire(enrollment, ['discount'])
    enrollment.revenue_total = compute_enrollment_revenue_total(enrollment, db)

    enrollment.last_modified_time = hk_now()
    enrollment.last_modified_by = admin.user_email

    db.commit()
    # Re-query with joins to ensure relationships are loaded
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    # Manually set relationship fields (same as GET endpoint)
    enrollment_data = EnrollmentResponse.model_validate(enrollment)
    enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
    enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
    enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
    enrollment_data.grade = enrollment.student.grade if enrollment.student else None
    enrollment_data.school = enrollment.student.school if enrollment.student else None
    enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
    enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
    enrollment_data.effective_end_date = calculate_effective_end_date(enrollment, db)
    enrollment_data.summer_unavailability_notes = bulk_load_summer_unavailability_notes(
        db, [enrollment]
    ).get(enrollment.summer_application_id)
    enrollment_data.total_fee = resolve_enrollment_total_fee(enrollment, db)
    enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)

    return annotate_billing_response(db, [enrollment_data])[0]


@router.patch("/enrollments/{enrollment_id}/extension", response_model=EnrollmentResponse)
async def update_enrollment_extension(
    enrollment_id: int,
    extension_update: EnrollmentExtensionUpdate,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """
    Update enrollment deadline extension. Admin only.

    This endpoint allows admins to directly set the deadline extension weeks
    with an audit trail. The extension_notes field is appended with each change.
    """
    from datetime import datetime

    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    if enrollment.enrollment_type == 'Regular':
        assert_extension_not_required(db, enrollment.student_id, enrollment.first_lesson_date)

    # Build audit entry
    now = hk_now()
    timestamp = now.strftime("%Y-%m-%d %H:%M")
    old_weeks = enrollment.deadline_extension_weeks or 0
    new_weeks = extension_update.deadline_extension_weeks

    audit_entry = f"[{timestamp}] {admin.user_email}: Set to {new_weeks} weeks (was {old_weeks})\nReason: {extension_update.reason}"

    # Append to existing notes or create new (append to match AppSheet behavior)
    if enrollment.extension_notes:
        enrollment.extension_notes = f"{enrollment.extension_notes}\n---\n{audit_entry}"
    else:
        enrollment.extension_notes = audit_entry

    # Update extension fields
    enrollment.deadline_extension_weeks = new_weeks
    enrollment.last_extension_date = now.date()
    enrollment.extension_granted_by = admin.user_email
    enrollment.last_modified_time = now
    enrollment.last_modified_by = admin.user_email

    db.commit()

    # Re-query with joins to ensure relationships are loaded
    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    # Build response
    enrollment_data = EnrollmentResponse.model_validate(enrollment)
    enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
    enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
    enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
    enrollment_data.grade = enrollment.student.grade if enrollment.student else None
    enrollment_data.school = enrollment.student.school if enrollment.student else None
    enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
    enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
    enrollment_data.effective_end_date = calculate_effective_end_date(enrollment, db)
    enrollment_data.summer_unavailability_notes = bulk_load_summer_unavailability_notes(
        db, [enrollment]
    ).get(enrollment.summer_application_id)
    enrollment_data.total_fee = resolve_enrollment_total_fee(enrollment, db)
    enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)

    return annotate_billing_response(db, [enrollment_data])[0]


# ============================================
# Discount Tier Override (Summer)
# ============================================

@router.patch("/enrollments/{enrollment_id}/discount-override", response_model=EnrollmentResponse)
async def set_discount_override(
    enrollment_id: int,
    payload: DiscountOverrideRequest,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db),
):
    """Force a specific discount tier on a Summer enrollment (admin override).

    The override short-circuits the nightly auto-downgrade, which is needed
    when a parent actually paid before the deadline but the admin only
    recorded it afterwards. Every override captures who/when/why for audit.
    """
    assert_legacy_enrollments_mutable(
        db, [enrollment_id], structural=False, action="change this payment"
    )

    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    if enrollment.enrollment_type != "Summer":
        raise HTTPException(
            status_code=400,
            detail="Discount tier overrides are only supported for Summer enrollments",
        )

    from utils.summer_discounts import set_override_fields

    now = hk_now()
    set_override_fields(enrollment, payload.code, payload.reason, admin.user_email, now)
    enrollment.last_modified_time = now
    enrollment.last_modified_by = admin.user_email

    # Mirror onto the linked application so the override survives an unpublish
    # (which deletes the enrollment) and shows in pre-publish application views —
    # the two override stores stay in sync regardless of where it was set.
    if enrollment.summer_application_id:
        app = db.query(SummerApplication).filter(
            SummerApplication.id == enrollment.summer_application_id
        ).first()
        if app:
            set_override_fields(app, payload.code, payload.reason, admin.user_email, now)

    # Re-snapshot per-session revenue with the override now applied.
    enrollment.revenue_total = compute_enrollment_revenue_total(enrollment, db)

    db.commit()

    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    enrollment_data = EnrollmentResponse.model_validate(enrollment)
    enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
    enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
    enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
    enrollment_data.grade = enrollment.student.grade if enrollment.student else None
    enrollment_data.school = enrollment.student.school if enrollment.student else None
    enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
    enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
    enrollment_data.effective_end_date = calculate_effective_end_date(enrollment, db)
    enrollment_data.summer_unavailability_notes = bulk_load_summer_unavailability_notes(
        db, [enrollment]
    ).get(enrollment.summer_application_id)
    enrollment_data.total_fee = resolve_enrollment_total_fee(enrollment, db)
    enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)

    return annotate_billing_response(db, [enrollment_data])[0]


@router.delete("/enrollments/{enrollment_id}/discount-override", response_model=EnrollmentResponse)
async def clear_discount_override(
    enrollment_id: int,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db),
):
    """Clear a previous tier override, returning the enrollment to auto-computed tier."""
    assert_legacy_enrollments_mutable(
        db, [enrollment_id], structural=False, action="change this payment"
    )

    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    from utils.summer_discounts import clear_override_fields

    now = hk_now()
    clear_override_fields(enrollment)
    enrollment.last_modified_time = now
    enrollment.last_modified_by = admin.user_email

    # Keep the linked application's mirror in sync (see set_discount_override).
    if enrollment.summer_application_id:
        app = db.query(SummerApplication).filter(
            SummerApplication.id == enrollment.summer_application_id
        ).first()
        if app:
            clear_override_fields(app)

    # Re-snapshot per-session revenue now the tier reverts to auto-computed.
    enrollment.revenue_total = compute_enrollment_revenue_total(enrollment, db)

    db.commit()

    enrollment = db.query(Enrollment).options(
        *enrollment_with_relations()
    ).filter(Enrollment.id == enrollment_id).first()

    enrollment_data = EnrollmentResponse.model_validate(enrollment)
    enrollment_data.student_name = enrollment.student.student_name if enrollment.student else None
    enrollment_data.tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
    enrollment_data.discount_name = enrollment.discount.discount_name if enrollment.discount else None
    enrollment_data.grade = enrollment.student.grade if enrollment.student else None
    enrollment_data.school = enrollment.student.school if enrollment.student else None
    enrollment_data.school_student_id = enrollment.student.school_student_id if enrollment.student else None
    enrollment_data.lang_stream = enrollment.student.lang_stream if enrollment.student else None
    enrollment_data.effective_end_date = calculate_effective_end_date(enrollment, db)
    enrollment_data.summer_unavailability_notes = bulk_load_summer_unavailability_notes(
        db, [enrollment]
    ).get(enrollment.summer_application_id)
    enrollment_data.total_fee = resolve_enrollment_total_fee(enrollment, db)
    enrollment_data.registration_fee = enrollment_registration_fee(enrollment, db)

    return annotate_billing_response(db, [enrollment_data])[0]


# ============================================
# Schedule Change Operations
# ============================================

# Statuses that cannot be changed (past or completed sessions)
UNCHANGEABLE_STATUSES = [
    'Attended',
    'Attended (Make-up)',
    'No Show',
    'Rescheduled - Pending Make-up',
    'Sick Leave - Pending Make-up',
    'Weather Cancelled - Pending Make-up',
    'Cancelled'
]


def get_day_of_week_number(day_name: str) -> int:
    """Convert day name to weekday number (0=Monday, 6=Sunday)"""
    days = {
        # Full names
        'Monday': 0, 'Tuesday': 1, 'Wednesday': 2, 'Thursday': 3,
        'Friday': 4, 'Saturday': 5, 'Sunday': 6,
        # Short names (used by the frontend)
        'Mon': 0, 'Tue': 1, 'Wed': 2, 'Thu': 3,
        'Fri': 4, 'Sat': 5, 'Sun': 6
    }
    return days.get(day_name, 0)


def calculate_new_session_date(old_date: date, old_day: str, new_day: str, effective_date: Optional[date] = None) -> date:
    """Calculate new session date when changing assigned day.

    Finds the next occurrence of new_day that is in the same week or the following week.
    """
    old_weekday = get_day_of_week_number(old_day)
    new_weekday = get_day_of_week_number(new_day)

    # Calculate the difference in days
    day_diff = new_weekday - old_weekday

    if effective_date is not None:
        same_week = old_date + timedelta(days=new_weekday - old_date.weekday())
        return same_week if same_week >= effective_date else same_week + timedelta(weeks=1)

    # If new day is before old day in the week, move to next week
    if day_diff < 0:
        day_diff += 7

    return old_date + timedelta(days=day_diff)


@router.post("/enrollments/{enrollment_id}/schedule-change-preview", response_model=ScheduleChangePreviewResponse)
async def preview_schedule_change(
    enrollment_id: int,
    new_schedule: ScheduleChangeRequest,
    db: Session = Depends(get_db),
    current_user: dict = Depends(require_admin_write)
):
    """Preview the impact of an admin schedule change."""
    return _preview_schedule_change(enrollment_id, new_schedule, db)


def _preview_schedule_change(enrollment_id, new_schedule, db):
    """Share the same read-only date plan with the save path."""
    # Get enrollment with relationships
    enrollment = db.query(Enrollment).options(
        *enrollment_with_student_tutor()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    # Schedule changes assume a single weekly cadence; Summer enrollments
    # have per-session dates from placements, so this flow doesn't apply.
    if enrollment.enrollment_type == 'Summer':
        raise HTTPException(
            status_code=400,
            detail="Schedule changes are not supported for Summer enrollments. "
                   "Edit placements in the Summer Arrangement page instead.",
        )

    # Get new tutor info
    new_tutor = db.query(Tutor).filter(Tutor.id == new_schedule.tutor_id).first()
    if not new_tutor:
        raise HTTPException(status_code=404, detail=f"Tutor with ID {new_schedule.tutor_id} not found")

    # Build current schedule info
    current_schedule = {
        "assigned_day": enrollment.assigned_day,
        "assigned_time": enrollment.assigned_time,
        "location": enrollment.location,
        "tutor_id": enrollment.tutor_id,
        "tutor_name": enrollment.tutor.tutor_name if enrollment.tutor else "Unknown"
    }

    new_schedule_info = {
        "assigned_day": new_schedule.assigned_day,
        "assigned_time": new_schedule.assigned_time,
        "location": new_schedule.location,
        "tutor_id": new_schedule.tutor_id,
        "tutor_name": new_tutor.tutor_name
    }

    # Get all sessions for this enrollment
    sessions = db.query(SessionLog).options(
        joinedload(SessionLog.tutor)
    ).filter(
        SessionLog.enrollment_id == enrollment_id
    ).order_by(SessionLog.session_date).all()

    unchangeable_sessions = []
    updatable_sessions = []
    warnings = []
    today = billing_today(hk_now().date())

    weekday_changed = (enrollment.assigned_day or '')[:3] != new_schedule.assigned_day[:3]
    effective = new_schedule.effective_date or today
    roots = [row.session_date for row in sessions if not row.make_up_for_id]
    coverage_from = enrollment.first_lesson_date or min(roots, default=today)
    coverage_through = max(roots, default=coverage_from)
    first_roots = [row for row in sessions if not row.make_up_for_id and row.session_date == coverage_from]
    can_move_first = first_roots and all(row.session_status == 'Scheduled' and not row.rescheduled_to_id
        and not any(other.make_up_for_id == row.id for other in sessions) for row in first_roots)
    effective_min = None if weekday_changed and can_move_first else coverage_from

    # Include backdated targets when checking holidays.
    end_range = max(today, coverage_through) + timedelta(weeks=52)
    holidays = get_holidays_in_range(db, min(today, effective), end_range)

    # Track used dates to avoid collisions when multiple sessions shift
    used_dates = set()

    for session in sessions:
        tutor_name = session.tutor.tutor_name if session.tutor else "Unknown"

        # Check if session can be changed
        is_past = session.session_date < effective
        is_unchangeable_status = session.session_status in UNCHANGEABLE_STATUSES

        if is_past or is_unchangeable_status:
            reason = ("Before effective date" if new_schedule.effective_date else "Past date") if is_past else f"Status: {session.session_status}"
            unchangeable_sessions.append(UnchangeableSession(
                session_id=session.id,
                session_date=session.session_date,
                time_slot=session.time_slot,
                tutor_name=tutor_name,
                session_status=session.session_status,
                reason=reason
            ))
        else:
            # A tutor, time or location change preserves individual dates,
            # including approved holidays and lessons moved off their usual day.
            new_date = calculate_new_session_date(
                session.session_date,
                enrollment.assigned_day,
                new_schedule.assigned_day,
                effective_date=new_schedule.effective_date,
            ) if weekday_changed else session.session_date

            # Check for holiday
            original_new_date = new_date
            is_holiday = weekday_changed and new_date in holidays
            holiday_name = holidays.get(new_date)
            shifted_date = None
            collision_shift = False

            if is_holiday:
                # Auto-shift to next week
                shifted_date = new_date + timedelta(weeks=1)
                # Check if shifted date is also a holiday or already used
                while shifted_date in holidays or shifted_date in used_dates:
                    shifted_date += timedelta(weeks=1)
                warnings.append(f"Session on {new_date} falls on {holiday_name}, shifted to {shifted_date}")

            # Determine final date
            final_date = shifted_date if is_holiday else new_date

            # Check for collision with already-used dates (even if not a holiday)
            if weekday_changed and final_date in used_dates:
                collision_shift = True
                original_final = final_date
                while final_date in used_dates or final_date in holidays:
                    final_date += timedelta(weeks=1)
                if is_holiday:
                    shifted_date = final_date
                else:
                    shifted_date = final_date
                    is_holiday = True  # Mark as shifted for display
                    holiday_name = "collision with previous session"
                warnings.append(f"Session shifted from {original_final} to {final_date} to avoid collision")

            # Track this date as used
            used_dates.add(final_date)

            updatable_sessions.append(UpdatableSession(
                session_id=session.id,
                current_date=session.session_date,
                current_time_slot=session.time_slot,
                current_tutor_name=tutor_name,
                new_date=original_new_date,  # Original calculated date (for strikethrough display)
                new_time_slot=new_schedule.assigned_time,
                new_tutor_name=new_tutor.tutor_name,
                is_holiday=is_holiday,
                holiday_name=holiday_name,
                shifted_date=final_date if (is_holiday or collision_shift) else None  # Actual final date after shifting
            ))

    # Check for conflicts with new schedule
    conflicts = []
    if updatable_sessions:
        new_dates = [s.new_date for s in updatable_sessions]
        conflicts = check_student_conflicts(
            db,
            enrollment.student_id,
            new_dates,
            new_schedule.assigned_time,
            exclude_enrollment_id=enrollment_id
        )

    period_adjustment = None
    if weekday_changed and (new_schedule.effective_date or new_schedule.review_period):
        from billing.schedule_adjustments import preview as preview_period_adjustment
        period_adjustment = preview_period_adjustment(db, enrollment, new_schedule, as_of=today)
        if period_adjustment:
            # The period proposal owns its dates; legacy one-for-one shifts
            # must not introduce unrelated conflicts or holiday extensions.
            conflicts = []
            updatable_sessions = []
            warnings = period_adjustment['issues']
    if period_adjustment is None and new_schedule.effective_date and (effective > coverage_through or (effective_min is not None and effective < effective_min)):
        raise HTTPException(422, 'Choose an effective date within the enrollment period.')
    backdate_issues = []
    if period_adjustment is None:
        from services.schedule_backdating import validate_backdated_targets
        by_id = {row.id: row for row in sessions}
        _, backdate_issues = validate_backdated_targets(db, enrollment,
            [(by_id[row.session_id], row.shifted_date or row.new_date, row.new_time_slot) for row in updatable_sessions],
            effective, today, effective_min, coverage_through)
        warnings.extend(backdate_issues)
    if not weekday_changed and len(used_dates) < len(updatable_sessions):
        warnings.append('Two sessions share a date. Choose separate times before applying this change.')
    can_apply = not conflicts and not backdate_issues and not (period_adjustment and period_adjustment['issues'])

    if conflicts:
        warnings.append(f"{len(conflicts)} conflict(s) detected with new schedule")

    return ScheduleChangePreviewResponse(
        enrollment_id=enrollment_id,
        current_schedule=current_schedule,
        new_schedule=new_schedule_info,
        unchangeable_sessions=unchangeable_sessions,
        updatable_sessions=updatable_sessions,
        conflicts=conflicts,
        warnings=warnings,
        period_adjustment=period_adjustment,
        as_of=today, effective_date=effective, effective_date_min=effective_min,
        coverage_from=coverage_from, coverage_through=coverage_through,
        can_apply=can_apply
    )


@router.patch("/enrollments/{enrollment_id}/apply-schedule-change", response_model=ScheduleChangeResult)
async def apply_schedule_change(
    enrollment_id: int,
    changes: ApplyScheduleChangeRequest,
    db: Session = Depends(get_db),
    current_user: dict = Depends(require_admin_write)
):
    """
    Apply a schedule change to an enrollment and optionally update future sessions.
    Admin only.
    """
    if changes.expected_adjustment_hash:
        if not changes.idempotency_key or not changes.effective_date:
            raise HTTPException(422, 'Review the period dates before applying this change.')
        from billing.schedule_adjustments import apply as apply_period_adjustment
        try:
            result = apply_period_adjustment(db, enrollment_id, changes, current_user,
                                            as_of=billing_today(hk_now().date()))
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise
    if changes.apply_to_sessions:
        from billing.schedule_adjustments import preview as preview_period_adjustment
        existing = db.get(Enrollment, enrollment_id)
        if existing is not None and (existing.assigned_day or '')[:3] != changes.assigned_day[:3]:
            proposed = ScheduleChangeRequest(assigned_day=changes.assigned_day, assigned_time=changes.assigned_time,
                location=changes.location, tutor_id=changes.tutor_id, effective_date=changes.effective_date, review_period=True)
            if preview_period_adjustment(db, existing, proposed, as_of=billing_today(hk_now().date())) is not None:
                raise HTTPException(409, 'Review the billing-period dates and fee before applying this weekday change.')
    schedule_change = prepare_schedule_change(db, enrollment_id)

    # Get enrollment
    enrollment = db.query(Enrollment).options(
        *enrollment_with_student_tutor()
    ).filter(Enrollment.id == enrollment_id).first()

    if not enrollment:
        raise HTTPException(status_code=404, detail=f"Enrollment with ID {enrollment_id} not found")

    # Mirror the preview-time block: Summer enrollments don't follow a single
    # weekly schedule, so this batch update would corrupt their session_log.
    if enrollment.enrollment_type == 'Summer':
        raise HTTPException(
            status_code=400,
            detail="Schedule changes are not supported for Summer enrollments. "
                   "Edit placements in the Summer Arrangement page instead.",
        )

    # Verify new tutor exists
    new_tutor = db.query(Tutor).filter(Tutor.id == changes.tutor_id).first()
    if not new_tutor:
        raise HTTPException(status_code=404, detail=f"Tutor with ID {changes.tutor_id} not found")

    legacy_targets = []
    backdated = False
    if changes.apply_to_sessions:
        # Use the same source locks and preview as the editor, then validate
        # manual overrides before any rows are changed.
        all_student_sessions = db.query(SessionLog).filter_by(student_id=enrollment.student_id).order_by(
            SessionLog.id).populate_existing().with_for_update().all()
        fresh = _preview_schedule_change(enrollment_id, ScheduleChangeRequest(
            assigned_day=changes.assigned_day, assigned_time=changes.assigned_time,
            location=changes.location, tutor_id=changes.tutor_id,
            effective_date=changes.effective_date,
            review_period=(enrollment.assigned_day or '')[:3] != changes.assigned_day[:3]), db)
        if fresh.period_adjustment is not None:
            raise HTTPException(409, 'Review the billing-period dates and fee before applying this weekday change.')
        by_id = {row.id: row for row in all_student_sessions if row.enrollment_id == enrollment_id}
        eligible = {row.session_id for row in fresh.updatable_sessions}
        override_ids = set(changes.date_overrides or {}) | set(changes.time_overrides or {})
        if not override_ids <= eligible:
            raise HTTPException(409, 'Some sessions can no longer be changed. Reload the preview.')
        for row in fresh.updatable_sessions:
            try:
                day = date.fromisoformat(changes.date_overrides[row.session_id]) if changes.date_overrides and row.session_id in changes.date_overrides else row.shifted_date or row.new_date
            except ValueError:
                raise HTTPException(422, 'Choose a valid session date.') from None
            time = (changes.time_overrides or {}).get(row.session_id, changes.assigned_time)
            legacy_targets.append((by_id[row.session_id], day, time))
        from services.schedule_backdating import validate_backdated_targets
        backdated, issues = validate_backdated_targets(db, enrollment, legacy_targets,
            changes.effective_date or fresh.as_of, fresh.as_of, fresh.effective_date_min, fresh.coverage_through)
        if issues:
            raise HTTPException(409, ' '.join(issues))
        if not backdated and (enrollment.assigned_day or '')[:3] == changes.assigned_day[:3]:
            # Check final overrides before writing two sessions into the same slot.
            from billing.workflow import time_range
            by_date = {}
            for _, day, time in legacy_targets:
                start, end = time_range(time)
                if any(start < stop and begin < end for begin, stop in by_date.get(day, [])):
                    raise HTTPException(409, 'The changed sessions overlap. Choose different times.')
                by_date.setdefault(day, []).append((start, end))
        if backdated:
            if not changes.acknowledge_past_dates:
                raise HTTPException(422, 'Confirm the past dates before applying this schedule change.')
            if not changes.reason or not changes.reason.strip():
                raise HTTPException(422, 'Explain why the enrollment schedule is changing.')

    # Update enrollment record
    enrollment.assigned_day = changes.assigned_day
    enrollment.assigned_time = changes.assigned_time
    enrollment.location = changes.location
    enrollment.tutor_id = changes.tutor_id
    enrollment.last_modified_time = hk_now()
    enrollment.last_modified_by = current_user.user_email

    sessions_updated = 0

    for session, new_date, new_time in legacy_targets:
        if session.make_up_for_id or session.session_status == 'Make-up Class':
            same_slot = (new_date == session.session_date and changes.location == session.location
                         and same_time_slot(new_time, session.time_slot))
            assert_makeup_entitlement(db, session, new_date, existing_booking=same_slot)
        session.session_date = new_date
        session.time_slot = new_time
        session.location = changes.location
        session.tutor_id = changes.tutor_id
        session.last_modified_time = hk_now()
        session.last_modified_by = current_user.user_email
        sessions_updated += 1
    if legacy_targets:
        enrollment.first_lesson_date = min(enrollment.first_lesson_date or fresh.coverage_from, *(day for _, day, _ in legacy_targets))
    if backdated:
        note = f"Backdated schedule change from {changes.effective_date or min(day for _, day, _ in legacy_targets)}: {changes.reason.strip()}"
        enrollment.remark = '\n'.join(filter(None, [(enrollment.remark or '').rstrip(), note]))

    # A lesson moved onto the day a tutor recorded one fills itself in from that record.
    if sessions_updated and not backdated:
        fill_unlisted_lessons(db, [enrollment.student_id], current_user.user_email)

    finish_schedule_change(db, schedule_change, current_user)

    db.commit()

    # Recalculate effective end date
    new_effective_end = calculate_effective_end_date(enrollment, db)

    message = f"Schedule updated"
    if sessions_updated > 0:
        message += f", {sessions_updated} session(s) updated"
    else:
        message += " (no sessions changed)"

    return ScheduleChangeResult(
        enrollment_id=enrollment_id,
        sessions_updated=sessions_updated,
        new_effective_end_date=new_effective_end,
        message=message
    )


# ============================================
# Cancel Enrollment
# ============================================

@router.patch("/enrollments/{enrollment_id}/cancel")
async def cancel_enrollment(
    enrollment_id: int,
    db: Session = Depends(get_db),
    current_user: dict = Depends(require_admin_write)
):
    """
    Cancel an enrollment and all its sessions.

    Only allowed if no sessions have been attended (to preserve payment obligation).
    Sets payment_status to 'Cancelled' and cancels all remaining sessions.
    """
    assert_legacy_enrollments_mutable(
        db, [enrollment_id], structural=False, action="cancel this payment"
    )

    enrollment = db.query(Enrollment).filter(Enrollment.id == enrollment_id).first()
    if not enrollment:
        raise HTTPException(status_code=404, detail="Enrollment not found")

    # Summer enrollments must be unpublished via the summer flow so the
    # bridge state stays consistent (otherwise summer_application_id would
    # still point at a cancelled row, blocking re-publish).
    if enrollment.enrollment_type == 'Summer':
        raise HTTPException(
            status_code=400,
            detail="Use Unpublish on the Summer application instead of cancelling. "
                   "This keeps the summer/native bridge in sync.",
        )

    # Check for attended sessions - cannot cancel if any exist
    ATTENDED_STATUSES = ['Attended', 'Attended (Make-up)']
    attended_count = db.query(SessionLog).filter(
        SessionLog.enrollment_id == enrollment_id,
        SessionLog.session_status.in_(ATTENDED_STATUSES)
    ).count()

    if attended_count > 0:
        raise HTTPException(
            status_code=400,
            detail="Cannot cancel enrollment with attended sessions"
        )

    coupon_legacy.guard_edit(db, enrollment, {"payment_status": "Cancelled"})
    coupon_legacy.cancel(db, enrollment)
    # Update payment_status to Cancelled
    enrollment.payment_status = "Cancelled"
    enrollment.last_modified_time = hk_now()
    enrollment.last_modified_by = current_user.user_email

    # Cancel all remaining sessions
    cancelled_count = db.query(SessionLog).filter(
        SessionLog.enrollment_id == enrollment_id,
        SessionLog.session_status != 'Cancelled'
    ).update({'session_status': 'Cancelled'}, synchronize_session=False)

    db.commit()
    db.refresh(enrollment)

    return {"enrollment": enrollment, "sessions_cancelled": cancelled_count}


# ============================================
# Batch Operations
# ============================================

@router.post("/enrollments/batch-mark-paid", response_model=BatchOperationResponse)
async def batch_mark_paid(
    request: BatchEnrollmentRequest,
    db: Session = Depends(get_db),
    current_user: Tutor = Depends(require_admin_write)
):
    """
    Mark multiple enrollments as paid (payment date = today).

    Also updates associated sessions' financial_status to 'Paid' and, for Summer
    rows, syncs the application's paid_at and re-snaps the locked discount tier
    (matching the single-enrolment path). Summer rows whose early-bird tier would
    be stripped by paying today are skipped and returned in `early_bird_blocked`,
    unless the caller sets acknowledge_discount_loss. Admin only.
    """
    assert_legacy_enrollments_mutable(
        db, request.enrollment_ids, structural=False, action="record this payment"
    )

    # Batch load all enrollments with discounts + students in one query
    enrollments = db.query(Enrollment).options(
        joinedload(Enrollment.discount),
        joinedload(Enrollment.student),
    ).filter(
        Enrollment.id.in_(request.enrollment_ids),
        Enrollment.payment_status != 'Paid',
    ).all()

    if not enrollments:
        return BatchOperationResponse(updated=[], count=0)

    now = hk_now()
    today = billing_today(hk_now().date())

    # Load linked Summer applications (with config) to guard + resnap their tier.
    from utils.summer_discounts import early_bird_loss_on_paid_date, resnap_enrollment_tier
    summer_app_ids = {
        e.summer_application_id for e in enrollments
        if e.enrollment_type == "Summer" and e.summer_application_id is not None
    }
    apps_by_id = {}
    if summer_app_ids:
        apps_by_id = {
            a.id: a for a in (
                db.query(SummerApplication)
                .options(joinedload(SummerApplication.config))
                .filter(SummerApplication.id.in_(summer_app_ids))
                .all()
            )
        }

    # Partition into payable vs early-bird-blocked. A Summer row is blocked when
    # marking it paid today would drop its tier and the caller hasn't confirmed.
    blocked = []
    payable = []
    for e in enrollments:
        app = apps_by_id.get(e.summer_application_id) if e.enrollment_type == "Summer" else None
        if app is not None and not request.acknowledge_discount_loss:
            loss = early_bird_loss_on_paid_date(
                db, app, today, override_code=e.discount_override_code,
            )
            if loss is not None:
                blocked.append({
                    "enrollment_id": e.id,
                    "student_name": e.student.student_name if e.student else "",
                    "detail": loss,
                })
                continue
        payable.append((e, app))

    coupon_legacy.lock_students(db, [e for e, _ in payable])
    eids = [e.id for e, _ in payable]
    if eids:
        db.query(SessionLog).filter(
            SessionLog.enrollment_id.in_(eids)
        ).update({'financial_status': 'Paid'}, synchronize_session=False)

    # Batch load coupons for students that used coupon discounts
    coupon_student_ids = [
        e.student_id for e, _ in payable
        if (e.discount and e.discount.discount_value and
            int(e.discount.discount_value) in (200, 300))
    ]
    coupon_map = {}
    if coupon_student_ids and not coupon_accounting.storage_enabled():
        coupons = db.query(StudentCoupon).filter(
            StudentCoupon.student_id.in_(coupon_student_ids)
        ).all()
        coupon_map = {c.student_id: c for c in coupons}

    updated = []
    for enrollment, app in payable:
        enrollment.payment_status = 'Paid'
        enrollment.payment_date = today
        enrollment.last_modified_time = now
        enrollment.last_modified_by = current_user.user_email
        # Decrement student's available coupons if enrollment used a coupon discount
        if (enrollment.discount and enrollment.discount.discount_value
            and int(enrollment.discount.discount_value) in (200, 300)):
            if not coupon_legacy.paid(db, enrollment, current_user, as_of=today):
                coupon = coupon_map.get(enrollment.student_id)
                if coupon and coupon.available_coupons and coupon.available_coupons > 0:
                    coupon.available_coupons -= 1
        # Summer: sync paid_at to the payment date and resnap the locked tier.
        if app is not None:
            app.paid_at = datetime.combine(today, datetime.min.time())
            resnap_enrollment_tier(db, app, today=today)
        updated.append(enrollment.id)

    db.commit()
    return BatchOperationResponse(
        updated=updated, count=len(updated), early_bird_blocked=blocked,
    )


@router.post("/enrollments/batch-mark-sent", response_model=BatchOperationResponse)
async def batch_mark_sent(
    request: BatchEnrollmentRequest,
    db: Session = Depends(get_db),
    current_user: Tutor = Depends(require_admin_write)
):
    """
    Mark fee message as sent for multiple enrollments.
    Admin only.
    """
    assert_legacy_enrollments_mutable(
        db, request.enrollment_ids, structural=False, action="mark the fee message sent"
    )

    enrollments = db.query(Enrollment).filter(
        Enrollment.id.in_(request.enrollment_ids),
        Enrollment.fee_message_sent != True,
    ).all()

    now = hk_now()
    updated = []
    for enrollment in enrollments:
        enrollment.fee_message_sent = True
        enrollment.last_modified_time = now
        enrollment.last_modified_by = current_user.user_email
        updated.append(enrollment.id)

    db.commit()
    return BatchOperationResponse(updated=updated, count=len(updated))


def _batch_renewal_billing_reason(student_id, first_lesson_date):
    """Keep batch eligibility and writes on the single-create cutover policy."""
    try:
        assert_generic_regular_policy(student_id, first_lesson_date, "Regular")
    except HTTPException as error:
        if (error.status_code == 409 and isinstance(error.detail, dict)
                and error.detail.get("code") == "BILLING_WORKFLOW_REQUIRED"):
            return "Use Enrollment renewals to prepare the next enrollment."
        raise
    return None


@router.post("/enrollments/batch-renew-check", response_model=BatchRenewCheckResponse)
async def batch_renew_check(
    request: BatchEnrollmentRequest,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """
    Check eligibility for batch renewal of multiple enrollments.

    Returns lists of eligible and ineligible enrollments with reasons:
    - pending_makeups: Has pending makeup sessions
    - conflicts: Generated sessions would conflict with existing sessions
    - extension_pending: Has pending extension request

    Admin only.
    """
    from models import ExtensionRequest

    source_rows = db.query(Enrollment).filter(Enrollment.id.in_(request.enrollment_ids)).all()
    managed = billing_metadata(db, source_rows)

    eligible = []
    ineligible = []

    # Day name to weekday mapping
    day_name_to_weekday = {
        'Monday': 0, 'Mon': 0,
        'Tuesday': 1, 'Tue': 1,
        'Wednesday': 2, 'Wed': 2,
        'Thursday': 3, 'Thu': 3,
        'Friday': 4, 'Fri': 4,
        'Saturday': 5, 'Sat': 5,
        'Sunday': 6, 'Sun': 6
    }

    # Pending makeup statuses
    pending_makeup_statuses = [
        'Rescheduled - Pending Make-up',
        'Sick Leave - Pending Make-up',
        'Weather Cancelled - Pending Make-up'
    ]

    # Load holidays once for bulk calculation
    today = billing_today(hk_now().date())
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))

    for eid in request.enrollment_ids:
        enrollment = db.query(Enrollment).options(
            *enrollment_with_student_tutor()
        ).filter(Enrollment.id == eid).first()

        if not enrollment:
            continue

        # Extract student info for display
        student = enrollment.student
        student_name = student.student_name if student else "Unknown"
        student_info = {
            "student_id": student.id if student else None,
            "school_student_id": student.school_student_id if student else None,
            "grade": student.grade if student else None,
            "lang_stream": student.lang_stream if student else None,
            "school": student.school if student else None,
        }

        # Summer enrollments are one-off and cannot be renewed (mark hard-ineligible).
        if enrollment.enrollment_type == 'Summer':
            ineligible.append(EligibilityResult(
                enrollment_id=eid,
                eligible=False,
                reason="summer_not_renewable",
                student_name=student_name,
                details="Summer enrollments are one-off and cannot be renewed.",
                overridable=False,
                **student_info,
                assigned_day=enrollment.assigned_day,
                assigned_time=enrollment.assigned_time,
                suggested_first_lesson_date=None,
            ))
            continue

        # Calculate schedule info upfront (for all results including ineligible)
        effective_end = calculate_effective_end_date_bulk(enrollment, holidays)
        suggested_date = None
        if effective_end:
            assigned_weekday = day_name_to_weekday.get(enrollment.assigned_day)
            if assigned_weekday is not None:
                suggested_date = effective_end + timedelta(days=1)
                while suggested_date.weekday() != assigned_weekday:
                    suggested_date += timedelta(days=1)

        schedule_info = {
            "assigned_day": enrollment.assigned_day,
            "assigned_time": enrollment.assigned_time,
            "suggested_first_lesson_date": suggested_date,
        }

        metadata = managed.get(eid, {})
        billing_reason = _batch_renewal_billing_reason(enrollment.student_id, suggested_date)
        if metadata.get("billing_managed") or billing_reason:
            ineligible.append(EligibilityResult(
                enrollment_id=eid, eligible=False, reason="billing_workflow",
                student_name=student_name,
                details=billing_reason or "Open this student's Billing page to prepare the next enrollment.",
                overridable=False, **student_info, **schedule_info, **metadata,
            ))
            continue

        # Check 1: Pending makeups (overridable)
        pending_sessions = db.query(SessionLog).filter(
            SessionLog.enrollment_id == eid,
            SessionLog.session_status.in_(pending_makeup_statuses)
        ).all()

        if pending_sessions:
            ineligible.append(EligibilityResult(
                enrollment_id=eid,
                eligible=False,
                reason="pending_makeups",
                student_name=student_name,
                details=(
                    "1 make-up still to be booked" if len(pending_sessions) == 1
                    else f"{len(pending_sessions)} make-ups still to be booked"
                ),
                overridable=True,
                **student_info,
                **schedule_info
            ))
            continue

        # Check 2: Pending extension requests (overridable)
        session_ids = db.query(SessionLog.id).filter(
            SessionLog.enrollment_id == eid
        ).all()
        session_id_list = [s.id for s in session_ids]

        if session_id_list:
            pending_extensions = db.query(ExtensionRequest).filter(
                ExtensionRequest.session_id.in_(session_id_list),
                ExtensionRequest.request_status == 'pending'
            ).count()

            if pending_extensions > 0:
                ineligible.append(EligibilityResult(
                    enrollment_id=eid,
                    eligible=False,
                    reason="extension_pending",
                    student_name=student_name,
                    details=(
                        "1 extension request waiting for a decision" if pending_extensions == 1
                        else f"{pending_extensions} extension requests waiting for a decision"
                    ),
                    overridable=True,
                    **student_info,
                    **schedule_info
                ))
                continue

        # Check 3: Invalid data (not overridable)
        if not effective_end:
            ineligible.append(EligibilityResult(
                enrollment_id=eid,
                eligible=False,
                reason="invalid_data",
                student_name=student_name,
                details="Cannot calculate renewal date",
                overridable=False,
                **student_info,
                **schedule_info
            ))
            continue

        if day_name_to_weekday.get(enrollment.assigned_day) is None:
            ineligible.append(EligibilityResult(
                enrollment_id=eid,
                eligible=False,
                reason="invalid_data",
                student_name=student_name,
                details=f"Invalid assigned day: {enrollment.assigned_day}",
                overridable=False,
                **student_info,
                **schedule_info
            ))
            continue

        # Check 4: Conflicts on generated dates (not overridable)
        sessions, _, _ = generate_session_dates(
            first_lesson_date=suggested_date,
            assigned_day=enrollment.assigned_day,
            lessons_paid=6,
            enrollment_type='Regular',
            db=db
        )

        non_holiday_dates = [s.session_date for s in sessions if not s.is_holiday]
        conflicts = check_student_conflicts(
            db=db,
            student_id=enrollment.student_id,
            session_dates=non_holiday_dates,
            time_slot=enrollment.assigned_time
        )

        if conflicts:
            conflict_dates = [str(c.session_date) for c in conflicts[:3]]
            details = f"Conflicts on: {', '.join(conflict_dates)}"
            if len(conflicts) > 3:
                details += f" (+{len(conflicts) - 3} more)"
            ineligible.append(EligibilityResult(
                enrollment_id=eid,
                eligible=False,
                reason="conflicts",
                student_name=student_name,
                details=details,
                overridable=False,
                **student_info,
                **schedule_info
            ))
            continue

        # All checks passed
        eligible.append(EligibilityResult(
            enrollment_id=eid,
            eligible=True,
            reason=None,
            student_name=student_name,
            details=None,
            overridable=False,
            **student_info,
            **schedule_info
        ))

    return BatchRenewCheckResponse(eligible=eligible, ineligible=ineligible)


@router.post("/enrollments/batch-renew", response_model=BatchRenewResponse)
async def batch_renew(
    request: BatchRenewRequest,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """
    Create renewal enrollments for multiple enrollments at once.

    Uses the same schedule (day, time, location) and tutor from original enrollment.
    Generates sessions with conflict checking.

    Admin only.
    """
    assert_legacy_enrollments_mutable(
        db, request.enrollment_ids, structural=True, action="prepare the next enrollment"
    )

    # Day name to weekday mapping
    day_name_to_weekday = {
        'Monday': 0, 'Mon': 0,
        'Tuesday': 1, 'Tue': 1,
        'Wednesday': 2, 'Wed': 2,
        'Thursday': 3, 'Thu': 3,
        'Friday': 4, 'Fri': 4,
        'Saturday': 5, 'Sat': 5,
        'Sunday': 6, 'Sun': 6
    }

    results = []
    created_count = 0
    renewed_student_ids = []
    failed_count = 0

    source_students = db.query(Enrollment.student_id).filter(Enrollment.id.in_(request.enrollment_ids)).all()
    coupon_legacy.lock_student_ids(db, [row.student_id for row in source_students])
    # Resolve each student's current entitlement once for the batch. The old
    # term's discount may have spent their last coupon or been a one-off offer.
    coupons = db.query(StudentCoupon).join(
        Enrollment, Enrollment.student_id == StudentCoupon.student_id
    ).filter(Enrollment.id.in_(request.enrollment_ids)).all()
    coupon_by_student = {coupon.student_id: coupon for coupon in coupons}
    discounts = db.query(Discount).filter(
        Discount.is_active.is_(True),
        Discount.discount_type == 'Fixed Amount',
        Discount.discount_value.in_((200, 300, 500)),
    ).order_by(Discount.id).all()
    discount_by_value = {}
    for discount in discounts:
        discount_by_value.setdefault(discount.discount_value, discount.id)

    # Load holidays once for bulk calculation
    today = billing_today(hk_now().date())
    holidays = get_holidays_in_range(db, today - timedelta(weeks=52), today + timedelta(weeks=104))

    for eid in request.enrollment_ids:
        # Get original enrollment
        enrollment = db.query(Enrollment).options(
            *enrollment_with_student_tutor()
        ).filter(Enrollment.id == eid).first()

        if not enrollment:
            results.append(BatchRenewResult(
                original_enrollment_id=eid,
                new_enrollment_id=None,
                success=False,
                error="Enrollment not found"
            ))
            failed_count += 1
            continue

        # Summer enrollments are one-off and cannot be renewed.
        if enrollment.enrollment_type == 'Summer':
            results.append(BatchRenewResult(
                original_enrollment_id=eid,
                new_enrollment_id=None,
                success=False,
                error="Summer enrollments cannot be renewed."
            ))
            failed_count += 1
            continue

        # Calculate renewal first lesson date
        effective_end = calculate_effective_end_date_bulk(enrollment, holidays)
        if not effective_end:
            results.append(BatchRenewResult(
                original_enrollment_id=eid,
                new_enrollment_id=None,
                success=False,
                error="Cannot calculate renewal date"
            ))
            failed_count += 1
            continue

        assigned_weekday = day_name_to_weekday.get(enrollment.assigned_day)
        if assigned_weekday is None:
            results.append(BatchRenewResult(
                original_enrollment_id=eid,
                new_enrollment_id=None,
                success=False,
                error=f"Invalid assigned day: {enrollment.assigned_day}"
            ))
            failed_count += 1
            continue

        # Find next occurrence of the assigned day after effective_end
        first_lesson_date = effective_end + timedelta(days=1)
        while first_lesson_date.weekday() != assigned_weekday:
            first_lesson_date += timedelta(days=1)

        # A stale client can submit without the eligibility check. Reject the
        # affected item before creating teaching records or reserving coupons.
        billing_reason = _batch_renewal_billing_reason(enrollment.student_id, first_lesson_date)
        if billing_reason:
            results.append(BatchRenewResult(
                original_enrollment_id=eid, new_enrollment_id=None,
                success=False, error=billing_reason,
            ))
            failed_count += 1
            continue

        assert_legacy_creation_allowed(db, enrollment.student_id, first_lesson_date)

        # Generate session dates
        sessions, _, _ = generate_session_dates(
            first_lesson_date=first_lesson_date,
            assigned_day=enrollment.assigned_day,
            lessons_paid=request.lessons_paid,
            enrollment_type='Regular',
            db=db
        )

        # Check for conflicts
        non_holiday_dates = [s.session_date for s in sessions if not s.is_holiday]
        assert_legacy_creation_allowed(
            db, enrollment.student_id, first_lesson_date, "Regular",
            lesson_dates=non_holiday_dates,
        )
        conflicts = check_student_conflicts(
            db=db,
            student_id=enrollment.student_id,
            session_dates=non_holiday_dates,
            time_slot=enrollment.assigned_time
        )

        if conflicts:
            results.append(BatchRenewResult(
                original_enrollment_id=eid,
                new_enrollment_id=None,
                success=False,
                error=f"Conflicts detected on {len(conflicts)} date(s)"
            ))
            failed_count += 1
            continue

        # Match individual renewal: staff referral takes priority, otherwise
        # apply an available coupon. Inventory is consumed only at mark-paid.
        discount_id = None
        if request.lessons_paid >= MIN_LESSONS_FOR_DISCOUNT:
            if enrollment.student and enrollment.student.is_staff_referral:
                discount_id = discount_by_value.get(500)
            coupon = coupon_by_student.get(enrollment.student_id)
            if discount_id is None:
                if coupon_accounting.storage_enabled():
                    value = coupon_legacy.automatic_value(db, enrollment.student_id, as_of=billing_today(hk_now().date()))
                    discount_id = discount_by_value.get(value)
                elif coupon and (coupon.available_coupons or 0) > 0:
                    discount_id = discount_by_value.get(coupon.coupon_value)

        # Create the new enrollment
        new_enrollment = Enrollment(
            student_id=enrollment.student_id,
            tutor_id=enrollment.tutor_id,
            assigned_day=enrollment.assigned_day,
            assigned_time=enrollment.assigned_time,
            location=enrollment.location,
            first_lesson_date=first_lesson_date,
            lessons_paid=request.lessons_paid,
            enrollment_type='Regular',
            payment_status='Pending Payment',
            discount_id=discount_id,
            renewed_from_enrollment_id=eid,
            last_modified_time=hk_now(),
            last_modified_by=admin.user_email
        )
        db.add(new_enrollment)
        db.flush()  # Get enrollment ID
        coupon_legacy.reserve(db, new_enrollment, admin, as_of=billing_today(hk_now().date()))

        # Snapshot per-session revenue for the revenue views (excludes reg fee).
        new_enrollment.revenue_total = compute_enrollment_revenue_total(new_enrollment, db)

        # Create sessions
        for session_preview in sessions:
            if session_preview.is_holiday:
                continue

            session = SessionLog(
                enrollment_id=new_enrollment.id,
                student_id=enrollment.student_id,
                tutor_id=enrollment.tutor_id,
                session_date=session_preview.session_date,
                time_slot=enrollment.assigned_time,
                location=enrollment.location,
                session_status='Scheduled',
                financial_status='Unpaid',
                last_modified_by=admin.user_email
            )
            db.add(session)

        results.append(BatchRenewResult(
            original_enrollment_id=eid,
            new_enrollment_id=new_enrollment.id,
            success=True,
            error=None
        ))
        created_count += 1
        renewed_student_ids.append(enrollment.student_id)

    # Lessons the tutors taught before these renewals existed fill themselves in.
    fill_unlisted_lessons(db, renewed_student_ids, admin.user_email)

    db.commit()

    return BatchRenewResponse(
        results=results,
        created_count=created_count,
        failed_count=failed_count
    )