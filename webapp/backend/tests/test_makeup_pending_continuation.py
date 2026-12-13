"""Carried paid lessons remain bookable during a continuing unpaid enrollment."""
import asyncio
from datetime import date, datetime

import pytest

from billing.models import BillingAccount, BillingPreference
from makeup_models import MakeupParticipation, MakeupParticipationEvent
from models import Enrollment, SessionLog
from routers import sessions
from schemas import ScheduleMakeupRequest
from services import makeup_entitlement as service
from tests.test_makeup_entitlement_verification import (
    NOW, course, eligibility, forbid_external_connections, records,
)


def pending_course(db, status='Pending Payment'):
    enrollment = db.get(Enrollment, 12)
    enrollment.payment_status = status
    enrollment.payment_date = None
    for lesson in db.query(SessionLog).filter(SessionLog.enrollment_id == 12):
        lesson.financial_status = 'Unpaid'
    db.commit()
    return enrollment


@pytest.mark.parametrize('method', ['manual', 'autopay'])
@pytest.mark.parametrize('payment', ['Pending Payment', 'Overdue'])
def test_current_pending_course_allows_paid_carried_lesson_without_settlement(records, method, payment):
    db, _ = records
    pending_course(db, payment)
    account = db.query(BillingAccount).filter_by(student_id=101).one()
    db.add(BillingPreference(account_id=account.id, payment_method=method, mandate_ready=method == 'autopay'))
    db.commit()

    result = eligibility(db, target=date(2027, 6, 30))
    assert result.can_book and result.advance_booking
    assert result.paid_through is None
    assert result.reason_code == 'MAKEUP_ADVANCE_BOOKING'
    assert eligibility(db, session_id=122).can_book
    assert db.get(Enrollment, 12).payment_status == payment
    assert db.get(Enrollment, 12).payment_date is None
    assert db.get(SessionLog, 122).financial_status == 'Unpaid'
    assert db.get(SessionLog, 110).financial_status == 'Paid'
    assert eligibility(db, target=date(2027, 7, 1)).reason_code == 'MAKEUP_YEAR_ENDED'


@pytest.mark.parametrize('method,first', [('autopay', date(2026, 12, 5)), ('manual', date(2026, 12, 6))])
@pytest.mark.parametrize('target', [date(2026, 12, 27), date(2027, 1, 5)])
def test_december_continuation_allows_both_paid_carry_and_unpaid_original(records, method, first, target):
    db, _ = records
    db.get(Enrollment, 12).payment_status = 'Cancelled'
    course(db, 13, first, count=4, payment='Pending Payment')
    account = db.query(BillingAccount).filter_by(student_id=101).one()
    db.add(BillingPreference(account_id=account.id, payment_method=method, mandate_ready=method == 'autopay'))
    db.commit()
    carried = eligibility(db, as_of=date(2026, 12, 7), target=target)
    unpaid = eligibility(db, session_id=131, as_of=date(2026, 12, 7), target=target)
    assert carried.can_book and carried.advance_booking and carried.paid_through is None
    assert unpaid.can_book and unpaid.paid_through is None
    assert db.get(Enrollment, 13).payment_status == 'Pending Payment'


def test_inconsistent_partial_payment_still_requires_review(records):
    db, _ = records
    pending_course(db, 'Partially Paid')
    result = eligibility(db)
    assert not result.can_book and result.reason_code == 'MAKEUP_PAYMENT_REVIEW'


@pytest.mark.parametrize('case', ['expired', 'next_year', 'cancelled', 'no_originals', 'summer', 'other_student'])
def test_unrelated_or_inactive_pending_records_do_not_grant_continuation(records, case):
    db, _ = records
    pending_course(db)
    enrollment = db.get(Enrollment, 12)
    if case == 'expired':
        as_of = date(2027, 4, 5)
    elif case == 'next_year':
        as_of = NOW
        for lesson in db.query(SessionLog).filter_by(enrollment_id=12):
            lesson.session_date = lesson.session_date.replace(year=2028)
    else:
        as_of = NOW
        if case == 'cancelled':
            enrollment.payment_status = 'Cancelled'
        elif case == 'summer':
            enrollment.enrollment_type = 'Summer'
        elif case == 'other_student':
            enrollment.student_id = 102
        elif case == 'no_originals':
            for lesson in db.query(SessionLog).filter_by(enrollment_id=12):
                lesson.session_status = 'Cancelled'
    db.commit()
    result = eligibility(db, as_of=as_of)
    assert not result.can_book
    assert result.reason_code == 'MAKEUP_CURRENT_PAYMENT_REQUIRED'


@pytest.mark.parametrize('status', ['Paused', 'Left'])
@pytest.mark.parametrize('effective', [NOW, date(2027, 4, 1)])
def test_pending_continuation_retains_current_and_target_participation_guards(records, status, effective):
    db, _ = records
    pending_course(db)
    header = MakeupParticipation(student_id=101, academic_start=service.POLICY.academic_start, version=1)
    db.add(header)
    db.flush()
    db.add(MakeupParticipationEvent(id='synthetic-participation', participation_id=header.id, version=1, status=status,
        effective_on=effective, reason='Synthetic participation decision', actor_id=1,
        actor_name='Synthetic admin', snapshot={}, result={}, idempotency_key='synthetic-participation',
        payload_hash='synthetic', review_hash='synthetic'))
    db.commit()
    result = eligibility(db)
    assert not result.can_book and result.reason_code == 'MAKEUP_PARTICIPATION_REQUIRED'


def test_pending_continuation_keeps_paid_source_integrity_check(records):
    db, _ = records
    pending_course(db)
    db.get(Enrollment, 11).lessons_paid += 1
    db.commit()
    result = eligibility(db)
    assert not result.can_book and result.reason_code == 'MAKEUP_PAYMENT_REVIEW'


def test_pending_continuation_retains_duplicate_booking_guard(records):
    db, _ = records
    pending_course(db)
    db.add(SessionLog(id=900, enrollment_id=11, student_id=101, tutor_id=2,
        session_date=date(2027, 4, 10), time_slot='10:00 - 11:30', location='MSA',
        session_status='Make-up Class', financial_status='Paid', make_up_for_id=110))
    db.commit()
    result = eligibility(db)
    assert not result.can_book and result.reason_code == 'MAKEUP_ALREADY_BOOKED'


@pytest.mark.parametrize('method', ['manual', 'autopay'])
def test_direct_booking_of_paid_carried_lesson_preserves_pending_debt(records, monkeypatch, method):
    db, actor = records
    pending_course(db)
    account = db.query(BillingAccount).filter_by(student_id=101).one()
    db.add(BillingPreference(account_id=account.id, payment_method=method, mandate_ready=method == 'autopay'))
    db.commit()
    monkeypatch.setattr(sessions, 'hk_now', lambda: datetime(2027, 3, 20, 12))
    before = db.get(Enrollment, 11).revenue_total
    result = asyncio.run(sessions.schedule_makeup(110, ScheduleMakeupRequest(
        session_date=date(2027, 6, 30), time_slot='10:00 - 11:30', location='MSA', tutor_id=2), actor, db))
    assert result.makeup_session.enrollment_id == 11
    assert result.makeup_session.make_up_for_id == 110
    assert result.makeup_session.financial_status == 'Paid'
    assert db.get(Enrollment, 11).revenue_total == before
    assert db.get(Enrollment, 12).payment_status == 'Pending Payment'
    assert db.get(Enrollment, 12).payment_date is None
    assert db.get(SessionLog, 122).financial_status == 'Unpaid'


@pytest.mark.parametrize('target', [None, date(2026, 12, 22), date(2027, 1, 9)])
def test_carried_lesson_survives_gap_before_renewal_and_early_payment(records, target):
    db, _ = records
    db.get(Enrollment, 12).payment_status = 'Cancelled'
    course(db, 13, date(2026, 12, 6), count=3, payment='Cancelled', status='Cancelled')
    renewal = course(db, 14, date(2027, 1, 3), count=4, payment='Pending Payment')
    renewal.payment_date = None
    db.commit()
    for status in ('Pending Payment', 'Paid'):
        result = eligibility(db, as_of=date(2026, 12, 13), target=target)
        assert result.can_book and result.paid_through is None
        assert result.advance_booking == (target is not None)
        assert renewal.payment_status == status
        if status == 'Pending Payment':
            renewal.payment_status = 'Paid'
            renewal.payment_date = date(2026, 12, 12)
            for row in db.query(SessionLog).filter_by(enrollment_id=14):
                row.financial_status = 'Paid'
            db.commit()
