"""Calendar count changes preserve receipt facts and every sold entitlement."""
from copy import deepcopy
from datetime import date, timedelta

import pytest
import makeup_models  # Register isolated participation tables before fixture creation.
from fastapi import HTTPException

from billing.models import BillingPayment
from billing.schemas import BillingSupplementPaidRequest
from billing.workflow import payment_detail
from billing.schedule_adjustments import preview, apply, record_supplement
from models import Enrollment, Holiday, SessionLog
from schemas import ScheduleChangeRequest, ApplyScheduleChangeRequest
from tests.test_billing_drafts import env as draft_env
from tests.test_billing_workflow import env, confirmed, pay_payload, next_review


def fixture_payment(env, paid=True, second_slot=False):
    client, db, actor = env
    source = db.get(Enrollment, 11)
    source.assigned_day, source.first_lesson_date = 'Tue', date(2026, 11, 24)
    for index, row in enumerate(db.query(SessionLog).filter_by(enrollment_id=11).order_by(SessionLog.id)):
        row.session_date = source.first_lesson_date + timedelta(weeks=index)
    if second_slot:
        db.add(Enrollment(id=12, student_id=101, tutor_id=1, assigned_day='Wed', assigned_time='16:00 - 17:30',
            location='MSA', lessons_paid=6, first_lesson_date=date(2026, 11, 25), payment_status='Paid',
            payment_date=date(2026, 11, 1), revenue_total=2400, is_new_student=False))
        db.flush()
        for index in range(6):
            db.add(SessionLog(id=120+index, enrollment_id=12, student_id=101, tutor_id=1,
                session_date=date(2026, 11, 25)+timedelta(weeks=index), session_status='Scheduled',
                financial_status='Paid', time_slot='16:00 - 17:30', location='MSA'))
    db.add(Holiday(holiday_date=date(2027, 1, 12), holiday_name='Invented closure'))
    db.commit()
    payload = next_review(client, [11, 12]) if second_slot else None
    if payload:
        payload['scenario'].update(payment_method='autopay', mandate_ready=True)
    _, _, detail = confirmed(client, method='autopay', ready=True, payload=payload)
    assert detail['review']['period']['kind'] == 'regular'
    assert detail['review']['period']['lesson_count'] == (7 if second_slot else 3)
    if paid:
        response = client.post(f"/api/billing/payments/{detail['id']}/paid", json=pay_payload(detail, method='autopay'))
        assert response.status_code == 200, response.text
    return client, db, actor, db.get(BillingPayment, detail['id']), db.get(Enrollment, detail['lines'][0]['enrollment_id'])


def change(db, enrollment, *, day='Fri', effective=date(2027, 1, 1), key='schedule-adjust-1'):
    request = ScheduleChangeRequest(assigned_day=day, assigned_time='16:00 - 17:30',
                                   location='MSA', tutor_id=1, effective_date=effective)
    proposal = preview(db, enrollment, request, as_of=date(2026, 11, 25))
    assert not proposal['issues'], proposal
    payload = ApplyScheduleChangeRequest(**request.model_dump(exclude={'review_period'}), expected_adjustment_hash=proposal['review_hash'],
                                        idempotency_key=key, reason='Permanent weekday change')
    return proposal, payload


def assert_integrity(db, payment):
    detail = payment_detail(db, payment)
    assert detail.review_issues == [], detail.review_issues
    return detail


def test_paid_three_to_five_preserves_receipt_and_collects_only_new_sessions(env):
    client, db, actor, payment, enrollment = fixture_payment(env)
    base = deepcopy(payment.snapshot['review'])
    receipt = (payment.payment_date, payment.received_amount, payment.received_method)
    proposal, payload = change(db, enrollment)
    assert proposal['additional_amount'] == 800 and proposal['new_count'] == 5
    result = apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert enrollment.lessons_paid == 5 and enrollment.payment_status == 'Partially Paid'
    roots = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).all()
    assert sorted(row.financial_status for row in roots) == ['Paid'] * 3 + ['Unpaid'] * 2
    assert payment.snapshot['review'] == base
    assert (payment.payment_date, payment.received_amount, payment.received_method) == receipt
    detail = assert_integrity(db, payment)
    supplement = detail.supplementary_payments[0]
    data = BillingSupplementPaidRequest(expected_version=payment.version, idempotency_key='supplement-1',
        supplement_id=supplement.id, enrollment_id=enrollment.id, amount=800,
        payment_date=date(2026, 11, 25), method='bank_transfer', receipt_reference='SYNTHETIC-EXTRA')
    next_detail = record_supplement(db, payment, data, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert enrollment.payment_status == 'Paid' and next_detail.outstanding_supplement_amount == 0
    assert all(row.financial_status == 'Paid' for row in roots)
    assert payment.snapshot['review'] == base
    assert (payment.payment_date, payment.received_amount, payment.received_method) == receipt
    assert record_supplement(db, payment, data, actor, as_of=date(2026, 11, 25)) == next_detail
    assert apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25)) == result
    assert len(db.query(SessionLog).filter_by(enrollment_id=enrollment.id).all()) == 5


def test_unpaid_increase_revises_bill_and_collection_pays_all_five(env):
    client, db, actor, payment, enrollment = fixture_payment(env, paid=False)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    detail = assert_integrity(db, payment)
    assert enrollment.payment_status == 'Pending Payment' and enrollment.lessons_paid == 5
    assert detail.review.period.total_fee == 2000 and not detail.supplementary_payments
    response = client.post(f'/api/billing/payments/{payment.id}/paid', json=pay_payload(detail.model_dump(mode='json'), method='autopay'))
    assert response.status_code == 200, response.text
    assert enrollment.payment_status == 'Paid'
    assert all(row.financial_status == 'Paid' for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id))


def settle_extras(db, actor, payment, enrollment):
    item = payment.snapshot['supplementary_payments'][0]
    data = BillingSupplementPaidRequest(expected_version=payment.version, idempotency_key='settle-extras',
        supplement_id=item['id'], enrollment_id=enrollment.id, amount=item['amount'],
        payment_date=date(2026, 11, 25), method='bank_transfer')
    record_supplement(db, payment, data, actor, as_of=date(2026, 11, 25))
    db.commit()


@pytest.mark.parametrize('paid', [True, False])
def test_five_to_three_keeps_all_five_entitlements_and_original_fee(env, paid):
    _, db, actor, payment, enrollment = fixture_payment(env, paid=paid)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    if paid:
        settle_extras(db, actor, payment, enrollment)
    before = deepcopy(payment.snapshot['review'])
    proposal, payload = change(db, enrollment, day='Tue', key='change-back')
    assert len(proposal['pending_session_ids']) == 2 and proposal['additional_amount'] == 0
    assert proposal['new_count'] == 5
    pending_rows = db.query(SessionLog).filter(SessionLog.id.in_(proposal['pending_session_ids'])).order_by(SessionLog.session_date, SessionLog.id).all()
    assert proposal['pending_sessions'] == [
        {'session_id': row.id, 'date': row.session_date.isoformat(), 'time_slot': row.time_slot}
        for row in pending_rows]
    assert len(proposal['pending_sessions']) == 2
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    roots = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).all()
    assert len(roots) == enrollment.lessons_paid == 5
    assert len([row for row in roots if row.session_status == 'Rescheduled - Pending Make-up']) == 2
    assert payment.snapshot['review']['period'] == before['period']
    if not paid:
        assert '2 sessions remain to be rescheduled' in payment.snapshot['review']['message']['en']
    assert_integrity(db, payment)


@pytest.mark.parametrize('case', ['calendar', 'status', 'date', 'hash'])
def test_stale_proposal_is_rejected_without_partial_writes(env, case):
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    if case == 'calendar':
        db.add(Holiday(holiday_date=date(2027, 1, 8), holiday_name='New closure'))
    elif case == 'status':
        db.query(SessionLog).filter_by(enrollment_id=enrollment.id).first().session_status = 'Attended'
    elif case == 'date':
        payload.effective_date = date(2027, 1, 2)
    else:
        payload.expected_adjustment_hash = '0' * 64
    db.commit()
    count = db.query(SessionLog).count()
    with pytest.raises(HTTPException):
        apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.rollback()
    assert enrollment.payment_status == 'Paid' and enrollment.lessons_paid == 3
    assert db.query(SessionLog).count() == count


def test_supplement_amount_tampering_is_detected(env):
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    snapshot = deepcopy(payment.snapshot)
    snapshot['supplementary_payments'][0]['amount'] = 400
    payment.snapshot = snapshot
    db.commit()
    assert payment_detail(db, payment).review_issues


def test_repeated_decrease_then_increase_reuses_pending_entitlements(env):
    _, db, actor, payment, enrollment = fixture_payment(env)
    for weekday, key in [('Fri', 'first-increase'), ('Tue', 'decrease'), ('Fri', 'increase-again')]:
        proposal, payload = change(db, enrollment, day=weekday, key=key)
        if key == 'increase-again':
            assert proposal['additional_amount'] == 0 and proposal['added_dates'] == []
        apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
        db.commit()
        if key == 'first-increase':
            settle_extras(db, actor, payment, enrollment)
        assert_integrity(db, payment)
    assert enrollment.lessons_paid == 5
    assert len(payment.snapshot['supplementary_payments']) == 1
    assert all(row.session_status == 'Scheduled' for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id))


def test_original_and_added_revenue_allocations_are_preserved(env):
    from decimal import Decimal
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert all(row.billing_tuition_amount == Decimal('400') for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id))


def test_existing_paid_makeup_rights_and_unpaid_added_rights_survive(env, monkeypatch):
    from services import makeup_entitlement as service
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    roots = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).all()
    facts = service._facts(db, [enrollment.student_id])
    intervals, problems = service._intervals(facts, enrollment.student_id)
    assert not problems
    assert any(item['enrollment_id'] == enrollment.id for item in intervals)
    for row in roots:
        row.session_status = 'Rescheduled - Pending Make-up'
    db.commit()
    monkeypatch.setenv('BILLING_MAKEUP_ENABLED', 'true')
    # Eligibility preserves separate current coverage and source payment facts.
    facts = service._facts(db, [enrollment.student_id])
    for row in roots:
        eligibility = service._eligibility(facts, row, as_of=date(2027, 1, 10), target_date=date(2027, 1, 20))
        assert eligibility.can_book, eligibility


def test_supplementary_balance_remains_in_payment_worklist(env):
    from billing.queue import pending_rows
    from billing.evidence import load_contexts
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    context = load_contexts(db, [enrollment.student_id], set(), as_of=date(2026, 11, 25), basis='include_pending')[enrollment.student_id]
    rows = pending_rows(context, [payment], {payment.id: [enrollment.id]}, {enrollment.id}, {}, date(2026, 11, 25), date(2027, 1, 31))
    assert len(rows) == 1 and rows[0].total_fee == 800 and rows[0].lesson_count == 2
    assert rows[0].payment_id == payment.id
    assert rows[0].payment_method == 'manual'


def test_supplement_route_keeps_authorisation_versions_and_receipt_history(env):
    client, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    item = payment.snapshot['supplementary_payments'][0]
    data = {'expected_version': payment.version, 'idempotency_key': 'http-supplement',
        'supplement_id': item['id'], 'enrollment_id': enrollment.id, 'amount': 800,
        'payment_date': '2026-10-17', 'method': 'cash'}
    url = f'/api/billing/payments/{payment.id}/supplement-paid'
    actor.role = 'Tutor'
    assert client.post(url, json=data).status_code == 403
    actor.role = 'Admin'
    assert client.post(url, json={**data, 'amount': 799}).status_code == 422
    response = client.post(url, json=data)
    assert response.status_code == 200, response.text
    assert response.json()['outstanding_supplement_amount'] == 0
    assert client.post(url, json=data).json() == response.json()
    assert client.post(url, json={**data, 'idempotency_key': 'duplicate-other-key'}).status_code == 409


def test_actual_schedule_editor_preview_apply_and_retry(env, monkeypatch):
    from routers import enrollments as routes
    client, db, actor, payment, enrollment = fixture_payment(env)
    monkeypatch.setattr(routes, 'billing_today', lambda _: date(2026, 11, 25))
    client.app.include_router(routes.router, prefix='/api')
    request = {'assigned_day': 'Fri', 'assigned_time': '16:00 - 17:30', 'location': 'MSA', 'tutor_id': 1, 'review_period': True, 'effective_date': '2027-01-01'}
    response = client.post(f'/api/enrollments/{enrollment.id}/schedule-change-preview', json=request)
    assert response.status_code == 200, response.text
    proposal = response.json()['period_adjustment']
    assert proposal['additional_amount'] == 800 and proposal['new_count'] == 5
    payload = {key: value for key, value in request.items() if key != 'review_period'}
    payload.update(expected_adjustment_hash=proposal['review_hash'], idempotency_key='editor-http-1', reason='Permanent change')
    url = f'/api/enrollments/{enrollment.id}/apply-schedule-change'
    result = client.patch(url, json=payload)
    assert result.status_code == 200, result.text
    assert client.patch(url, json=payload).json() == result.json()
    assert enrollment.lessons_paid == 5 and enrollment.payment_status == 'Partially Paid'
    assert_integrity(db, payment)


@pytest.mark.parametrize('case', ['before_period', 'after_period'])
def test_invalid_effective_dates_cannot_move_the_financial_boundary(env, case):
    _, db, _, _, enrollment = fixture_payment(env)
    effective, as_of = {'before_period': (date(2026, 12, 31), date(2026, 11, 25)),
        'after_period': (date(2027, 2, 1), date(2026, 11, 25)),
        'past': (date(2027, 1, 1), date(2027, 1, 10))}[case]
    request = ScheduleChangeRequest(assigned_day='Fri', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1, effective_date=effective)
    with pytest.raises(HTTPException):
        preview(db, enrollment, request, as_of=as_of)


def test_effective_date_preserves_earlier_originals(env):
    _, db, actor, payment, enrollment = fixture_payment(env)
    original = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).order_by(SessionLog.session_date).first()
    before = (original.id, original.session_date, original.time_slot, original.financial_status)
    _, payload = change(db, enrollment, effective=date(2027, 1, 10))
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert (original.id, original.session_date, original.time_slot, original.financial_status) == before
    assert_integrity(db, payment)


def test_existing_future_makeup_arrangements_are_held_for_review(env):
    _, db, actor, payment, enrollment = fixture_payment(env)
    row = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).first()
    row.session_status = 'Rescheduled - Pending Make-up'
    db.commit()
    request = ScheduleChangeRequest(assigned_day='Fri', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1, effective_date=date(2027, 1, 1))
    assert preview(db, enrollment, request, as_of=date(2026, 11, 25))['issues']


def test_successful_autopay_run_does_not_prevent_later_supplement(env, monkeypatch):
    from billing import bank_runs
    _, db, actor, payment, enrollment = fixture_payment(env)
    monkeypatch.setattr(bank_runs, 'claimed_payments', lambda *_: {payment.id: 'retained-paid-run'})
    proposal, _ = change(db, enrollment)
    assert proposal['additional_amount'] == 800
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert payment_detail(db, payment).batch_action_issue is None


def test_unpaid_prepared_autopay_amount_is_held_for_review(env, monkeypatch):
    from billing import bank_runs
    _, db, actor, payment, enrollment = fixture_payment(env, paid=False)
    monkeypatch.setattr(bank_runs, 'claimed_payments', lambda *_: {payment.id: 'prepared-bank-run'})
    request = ScheduleChangeRequest(assigned_day='Fri', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1, effective_date=date(2027, 1, 1))
    assert any('Autopay run' in issue for issue in preview(db, enrollment, request, as_of=date(2026, 11, 25))['issues'])


def test_revised_unpaid_fee_message_lists_actual_new_dates(env):
    _, db, actor, payment, enrollment = fixture_payment(env, paid=False)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    message = assert_integrity(db, payment).review.message
    assert not message.blocked_reasons
    assert all(f'2027/01/{day:02}' in message.en for day in (1, 8, 15, 22, 29))
    assert '2027/01/05' not in message.en
    assert 'Every Tuesday' not in message.en


def test_supplement_message_has_only_additional_tuition_and_bilingual_instructions(env):
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    message = assert_integrity(db, payment).supplementary_payments[0].message
    assert not message.blocked_reasons
    assert '$800' in message.en and '$800' in message.zh
    assert '$1,200' not in message.en
    assert 'Bank transfer' in message.en
    assert '2027/01/22' in message.en and '2027/01/29' in message.zh


@pytest.mark.parametrize('paid', [True, False])
def test_grouped_payment_keeps_other_class_counts_and_settlement(env, paid):
    from billing.workflow import payment_rows
    _, db, actor, payment, enrollment = fixture_payment(env, paid=paid, second_slot=True)
    other = next(row for _, row, _ in payment_rows(db, payment) if row.id != enrollment.id)
    before = (other.lessons_paid, other.payment_status, other.revenue_total)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert (other.lessons_paid, other.payment_status, other.revenue_total) == before
    assert enrollment.lessons_paid == 5
    assert enrollment.payment_status == ('Partially Paid' if paid else 'Pending Payment')
    assert_integrity(db, payment)


def test_older_editor_cannot_skip_the_monthly_count_review(env, monkeypatch):
    import asyncio
    from routers import enrollments as routes
    _, db, actor, payment, enrollment = fixture_payment(env)
    monkeypatch.setattr(routes, 'billing_today', lambda _: date(2026, 11, 25))
    before = deepcopy(payment.snapshot)
    with pytest.raises(HTTPException) as caught:
        asyncio.run(routes.apply_schedule_change(enrollment.id, ApplyScheduleChangeRequest(
            assigned_day='Fri', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1,
            apply_to_sessions=True), db, actor))
    assert caught.value.status_code == 409
    db.rollback()
    assert enrollment.assigned_day == 'Tue' and enrollment.lessons_paid == 3
    assert payment.snapshot == before


def test_decrease_cannot_create_entitlements_outside_existing_makeup_deadline(env, monkeypatch):
    from types import SimpleNamespace
    from billing import schedule_adjustments
    _, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    settle_extras(db, actor, payment, enrollment)
    monkeypatch.setattr(schedule_adjustments, 'BillingPolicy', lambda: SimpleNamespace(makeup_end=date(2027, 1, 20)))
    request = ScheduleChangeRequest(assigned_day='Tue', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1, effective_date=date(2027, 1, 1))
    proposal = preview(db, enrollment, request, as_of=date(2026, 11, 25))
    assert any('deadline' in issue for issue in proposal['issues'])
    assert all(row.session_status == 'Scheduled' for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id))


@pytest.mark.parametrize('source_start,expected_count,effective', [
    (date(2026, 10, 23), 5, date(2026, 12, 1)),
    (date(2026, 10, 30), 8, None),
])
def test_december_transition_uses_calendar_start_without_reselling_previous_coverage(env, source_start, expected_count, effective):
    client, db, actor = env
    source = db.get(Enrollment, 11)
    source.first_lesson_date = source_start
    for index, row in enumerate(db.query(SessionLog).filter_by(enrollment_id=11).order_by(SessionLog.id)):
        row.session_date = source_start + timedelta(weeks=index)
    db.commit()
    _, _, detail = confirmed(client, method='autopay', ready=True)
    enrollment = db.get(Enrollment, detail['lines'][0]['enrollment_id'])
    method = 'autopay' if detail['review']['period']['collection']['method'] == 'autopay' else 'cash'
    response = client.post(f"/api/billing/payments/{detail['id']}/paid", json=pay_payload(detail, method=method))
    assert response.status_code == 200, response.text
    payment = db.get(BillingPayment, detail['id'])
    original_quote = deepcopy(payment.snapshot['review'])
    received = payment.received_amount
    request = ScheduleChangeRequest(assigned_day='Thu', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1,
        review_period=True, effective_date=effective)
    proposal = preview(db, enrollment, request, as_of=date(2026, 11, 25))
    assert not proposal['issues']
    assert proposal['new_count'] == expected_count
    dates = [move['date'] for move in proposal['moves']] + proposal['added_dates']
    assert ('2026-12-03' in dates) is (source_start == date(2026, 10, 23))
    assert all(date.fromisoformat(day) > source_start + timedelta(weeks=5) for day in dates)
    payload = ApplyScheduleChangeRequest(assigned_day=request.assigned_day, assigned_time=request.assigned_time,
        location=request.location, tutor_id=request.tutor_id, effective_date=date.fromisoformat(proposal['effective_date']),
        expected_adjustment_hash=proposal['review_hash'], idempotency_key='december-paid-change', reason='Permanent weekday change')
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25));db.commit()
    assert enrollment.lessons_paid == expected_count and enrollment.payment_status == 'Partially Paid'
    assert payment.snapshot['review'] == original_quote and payment.received_amount == received
    assert_integrity(db, payment)


@pytest.mark.parametrize('mode', ['new_student', 'returning_student'])
def test_first_joining_payment_keeps_its_actual_start(env, mode):
    from billing.schedule_adjustments import period_start
    from billing.schemas import BillingDraftReview
    _, db, _, payment, _ = fixture_payment(env)
    review = BillingDraftReview.model_validate(payment.snapshot['review'])
    review.scenario.mode = mode
    assert period_start(review, 0) == review.period.coverage_from == date(2027, 1, 5)


def test_december_manual_bill_uses_actual_new_first_lesson_deadline(env):
    client, db, actor = env
    source = db.get(Enrollment, 11)
    source.first_lesson_date = date(2026, 10, 23)
    for index, row in enumerate(db.query(SessionLog).filter_by(enrollment_id=11).order_by(SessionLog.id)):
        row.session_date = source.first_lesson_date + timedelta(weeks=index)
    db.commit()
    _, _, detail = confirmed(client)
    payment = db.get(BillingPayment, detail['id'])
    enrollment = db.get(Enrollment, detail['lines'][0]['enrollment_id'])
    assert detail['review']['period']['lesson_count'] == 3
    request = ScheduleChangeRequest(assigned_day='Thu', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1, effective_date=date(2026, 12, 1))
    proposal = preview(db, enrollment, request, as_of=date(2026, 11, 25))
    payload = ApplyScheduleChangeRequest(**request.model_dump(exclude={'review_period'}), expected_adjustment_hash=proposal['review_hash'], idempotency_key='december-manual-change', reason='Permanent weekday change')
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25));db.commit()
    revised = assert_integrity(db, payment)
    assert revised.review.period.total_fee == 2000
    assert revised.review.period.collection.due_before_lesson == date(2026, 12, 3)
    assert enrollment.payment_deadline == date(2026, 12, 3)
    assert '2026/12/03' in revised.review.message.en


@pytest.mark.parametrize('days_until_due, visible', [(8, False), (7, True), (0, True), (-1, True)])
def test_supplement_overdue_deadline_uses_added_lesson_not_original_bill(env, monkeypatch, days_until_due, visible):
    from routers import enrollments
    _, db, actor, payment, enrollment = fixture_payment(env)
    proposal, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    due = date.fromisoformat(proposal['added_dates'][0])
    today = due - timedelta(days=days_until_due)
    monkeypatch.setattr(enrollments, 'billing_today', lambda fallback: today)
    # The original bill's deadline is independent of the added lessons.
    original_deadline = enrollment.payment_deadline
    enrollment.payment_deadline = due + timedelta(days=30)
    db.commit()
    rows = [row for row in enrollments.get_overdue_enrollments(None, None, db) if row.id == enrollment.id]
    assert bool(rows) is visible
    if visible:
        assert rows[0].payment_status == 'Partially Paid'
        assert rows[0].billing_supplement_amount == 800
        assert rows[0].billing_payment_total_fee == 800
        assert rows[0].billing_payment_lesson_count == 2
        assert rows[0].billing_payment_due_date == due
        assert rows[0].days_overdue == -days_until_due
    enrollment.payment_deadline = original_deadline
    db.commit()
    item = payment.snapshot['supplementary_payments'][0]
    record_supplement(db, payment, BillingSupplementPaidRequest(expected_version=payment.version,
        idempotency_key='overdue-supplement', supplement_id=item['id'], enrollment_id=enrollment.id,
        amount=800, payment_date=today, method='bank_transfer'), actor, as_of=today)
    db.commit()
    assert enrollment.payment_status == 'Paid'
    assert not [row for row in enrollments.get_overdue_enrollments(None, None, db) if row.id == enrollment.id]


def test_admin_backdates_monthly_change_only_after_confirmation(env):
    _, db, actor, payment, enrollment = fixture_payment(env)
    earlier = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).order_by(SessionLog.session_date).first()
    earlier.session_status = 'Attended'
    db.commit()
    before = deepcopy(payment.snapshot['review'])
    request = ScheduleChangeRequest(assigned_day='Wed', assigned_time='16:00 - 17:30',
        location='MSA', tutor_id=1, effective_date=date(2027, 1, 6))
    proposal = preview(db, enrollment, request, as_of=date(2027, 1, 7))
    assert proposal['requires_past_confirmation'] is True
    assert proposal['past_dates'] == ['2027-01-06']
    assert not proposal['issues']
    payload = ApplyScheduleChangeRequest(**request.model_dump(exclude={'review_period'}),
        expected_adjustment_hash=proposal['review_hash'], idempotency_key='backdated-monthly', reason='The new timetable began yesterday.')
    with pytest.raises(HTTPException, match='Confirm the past dates'):
        apply(db, enrollment.id, payload, actor, as_of=date(2027, 1, 7))
    assert not db.query(SessionLog).filter_by(enrollment_id=enrollment.id, session_date=date(2027, 1, 6)).count()
    payload.acknowledge_past_dates = True
    apply(db, enrollment.id, payload, actor, as_of=date(2027, 1, 7))
    db.commit()
    moved = db.query(SessionLog).filter_by(enrollment_id=enrollment.id, session_date=date(2027, 1, 6)).one()
    assert moved.session_status == 'Scheduled'
    assert earlier.session_date == date(2027, 1, 5) and earlier.session_status == 'Attended'
    assert payment.snapshot['review'] == before
    assert payment.snapshot['period_schedule_changes'][-1]['acknowledged_past_dates'] is True
    assert_integrity(db, payment)


def test_backdated_monthly_change_still_rejects_overlapping_attendance(env):
    _, db, _, _, enrollment = fixture_payment(env)
    db.add(SessionLog(student_id=enrollment.student_id, tutor_id=1, session_date=date(2027, 1, 6),
        time_slot='16:15 - 17:45', location='MSB', session_status='Attended', financial_status='Paid'))
    db.commit()
    request = ScheduleChangeRequest(assigned_day='Wed', assigned_time='16:00 - 17:30',
        location='MSA', tutor_id=1, effective_date=date(2027, 1, 6))
    proposal = preview(db, enrollment, request, as_of=date(2027, 1, 7))
    assert any('already has a lesson' in issue for issue in proposal['issues'])


def test_backdated_monthly_editor_http_checks_confirmation_and_exact_retries(env, monkeypatch):
    from routers import enrollments
    client, db, _, payment, enrollment = fixture_payment(env)
    client.app.include_router(enrollments.router, prefix='/api')
    monkeypatch.setattr(enrollments, 'billing_today', lambda fallback: date(2027, 1, 7))
    data = dict(assigned_day='Wed', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1,
        effective_date='2027-01-06', review_period=True)
    response = client.post(f'/api/enrollments/{enrollment.id}/schedule-change-preview', json=data)
    assert response.status_code == 200, response.text
    proposal = response.json()['period_adjustment']
    assert proposal['requires_past_confirmation'] and proposal['past_dates'] == ['2027-01-06']
    data.pop('review_period')
    data.update(expected_adjustment_hash=proposal['review_hash'], idempotency_key='backdate-http', reason='The timetable began yesterday.')
    url = f'/api/enrollments/{enrollment.id}/apply-schedule-change'
    assert client.patch(url, json=data).status_code == 422
    data['acknowledge_past_dates'] = True
    result = client.patch(url, json=data)
    assert result.status_code == 200, result.text
    assert client.patch(url, json=data).json() == result.json()
    assert db.query(SessionLog).filter_by(enrollment_id=enrollment.id, session_date=date(2027, 1, 6)).count() == 1
    assert_integrity(db, payment)


def test_expired_period_still_allows_time_only_enrollment_edit_without_moving_history(env, monkeypatch):
    import asyncio
    from routers import enrollments
    _, db, actor, payment, enrollment = fixture_payment(env)
    monkeypatch.setattr(enrollments, 'billing_today', lambda fallback: date(2027, 2, 1))
    before = [(row.id, row.session_date, row.time_slot) for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id).order_by(SessionLog.id)]
    result = asyncio.run(enrollments.apply_schedule_change(enrollment.id, ApplyScheduleChangeRequest(
        assigned_day=enrollment.assigned_day, assigned_time='18:00 - 19:30', location='MSA', tutor_id=1), db, actor))
    assert result.sessions_updated == 0
    assert enrollment.assigned_time == '18:00 - 19:30'
    assert [(row.id, row.session_date, row.time_slot) for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id).order_by(SessionLog.id)] == before
    assert_integrity(db, payment)


def test_undo_payment_keeps_supplementary_charges_intact(env):
    client, db, actor, payment, enrollment = fixture_payment(env)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    before = payment.version
    response = client.post(f'/api/billing/payments/{payment.id}/undo-payment', json={
        'expected_version': before, 'idempotency_key': 'undo-with-supplement', 'reason': 'Wrong payment'})
    assert response.status_code == 409 and 'supplementary' in response.text
    assert payment.version == before and payment.status == 'Paid'
    assert enrollment.payment_status == 'Partially Paid'


def test_shrink_only_unpaid_extras_then_restore_original_balance(env):
    from billing.queue import pending_rows
    from billing.evidence import load_contexts
    _, db, actor, payment, enrollment = fixture_payment(env)
    today = date(2026, 11, 25)
    original = deepcopy(payment.snapshot['review'])
    deadline = enrollment.payment_deadline
    receipt = payment.received_amount, payment.payment_date
    paid_ids = {row.id for row in db.query(SessionLog).filter_by(enrollment_id=enrollment.id)}
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=today)
    db.commit()
    for day, count, balance in [('Wed', 4, 400), ('Tue', 3, 0)]:
        proposal, payload = change(db, enrollment, day=day, key='reduce-' + day)
        assert proposal['pending_session_ids'] == []
        assert proposal['new_count'] == count
        assert proposal['outstanding_before'] == balance + 400
        assert proposal['outstanding_after'] == balance
        assert proposal['removed_amount'] == 400
        assert len(proposal['removed_sessions']) == 1
        result = apply(db, enrollment.id, payload, actor, as_of=today)
        db.commit()
        assert apply(db, enrollment.id, payload, actor, as_of=today) == result
        detail = assert_integrity(db, payment)
        assert detail.outstanding_supplement_amount == balance
        assert enrollment.lessons_paid == count and enrollment.revenue_total == count * 400
        assert enrollment.payment_status == ('Partially Paid' if balance else 'Paid')
        assert enrollment.payment_deadline == (date(2027, 1, 27) if balance else deadline)
        assert payment.snapshot['review'] == original
        assert (payment.received_amount, payment.payment_date) == receipt
        assert payment.snapshot['period_schedule_changes'][-1]['reduced_supplements'][0]['amount'] == balance + 400
        roots = db.query(SessionLog).filter_by(enrollment_id=enrollment.id).all()
        assert len(roots) == count
        assert {row.id for row in roots if row.financial_status == 'Paid'} == paid_ids
        context = load_contexts(db, [enrollment.student_id], set(), as_of=today, basis='include_pending')[enrollment.student_id]
        rows = pending_rows(context, [payment], {payment.id: [enrollment.id]}, {enrollment.id}, {}, today, date(2027, 1, 31))
        if balance:
            assert rows[0].total_fee == balance and rows[0].first_lesson_date == date(2027, 1, 27)
        else:
            assert not rows and not detail.supplementary_payments


@pytest.mark.parametrize('activity', ['paid', 'notes', 'attended', 'classwork'])
def test_new_activity_blocks_stale_removal(env, activity):
    _, db, actor, payment, enrollment = fixture_payment(env)
    today = date(2026, 11, 25)
    _, payload = change(db, enrollment)
    apply(db, enrollment.id, payload, actor, as_of=today)
    db.commit()
    proposal, payload = change(db, enrollment, day='Tue', key='reduce-all')
    assert len(proposal['removed_sessions']) == 2
    lesson = db.get(SessionLog, proposal['removed_sessions'][0]['session_id'])
    if activity == 'paid':
        settle_extras(db, actor, payment, enrollment)
    elif activity == 'classwork':
        from models import SessionExercise
        db.add(SessionExercise(session_id=lesson.id, exercise_type='Classwork', created_by='test'))
    elif activity == 'notes':
        lesson.notes = 'Preserve this note'
    else:
        lesson.session_status = 'Attended'
    db.commit()
    with pytest.raises(HTTPException) as caught:
        apply(db, enrollment.id, payload, actor, as_of=today)
    assert caught.value.status_code == 409
    db.rollback()
    assert enrollment.lessons_paid == 5
    assert_integrity(db, payment)


@pytest.mark.parametrize('closure', [False, True])
def test_december_six_wednesdays_to_five_or_four_tuesdays(env, closure, monkeypatch):
    from routers import enrollments
    client, db, actor = env
    source = db.get(Enrollment, 11)
    source.first_lesson_date = date(2026, 10, 16)
    for index, row in enumerate(db.query(SessionLog).filter_by(enrollment_id=11).order_by(SessionLog.id)):
        row.session_date = source.first_lesson_date + timedelta(weeks=index)
    if closure:
        db.add(Holiday(holiday_date=date(2026, 12, 29), holiday_name='Synthetic closure'))
    db.commit()
    _, _, detail = confirmed(client)
    response = client.post(f"/api/billing/payments/{detail['id']}/paid", json=pay_payload(detail))
    assert response.status_code == 200, response.text
    payment = db.get(BillingPayment, detail['id'])
    enrollment = db.get(Enrollment, detail['lines'][0]['enrollment_id'])
    assert enrollment.lessons_paid == 4
    effective = date(2026, 11, 25)
    _, payload = change(db, enrollment, day='Wed', effective=effective)
    apply(db, enrollment.id, payload, actor, as_of=effective)
    db.commit()
    assert enrollment.lessons_paid == 6
    later, _ = change(db, enrollment, day='Tue', effective=date(2026, 12, 12))
    assert later['new_count'] == (5 if closure else 6)
    client.app.include_router(enrollments.router, prefix='/api')
    monkeypatch.setattr(enrollments, 'billing_today', lambda _: date(2026, 12, 13))
    url = f'/api/enrollments/{enrollment.id}'
    data = dict(assigned_day='Tue', assigned_time='16:00 - 17:30', location='MSA', tutor_id=1,
                effective_date=effective.isoformat(), review_period=True)
    response = client.post(f'{url}/schedule-change-preview', json=data)
    assert response.status_code == 200 and response.json()['can_apply'], response.text
    proposal = response.json()['period_adjustment']
    assert proposal['requires_past_confirmation']
    assert proposal['moves'][0]['from_date'] == '2026-11-25'
    assert [move['date'] for move in proposal['moves']] == [
        f'2026-12-{day:02}' for day in range(1, 29 if closure else 30, 7)]
    assert proposal['outstanding_before'] == 800
    assert proposal['outstanding_after'] == (0 if closure else 400)
    data.pop('review_period')
    data.update(expected_adjustment_hash=proposal['review_hash'], idempotency_key='december-tuesday',
                reason='Correct weekday', acknowledge_past_dates=True)
    result = client.patch(f'{url}/apply-schedule-change', json=data)
    assert result.status_code == 200, result.text
    db.refresh(enrollment)
    assert enrollment.lessons_paid == (4 if closure else 5)
    assert payment.received_amount == 1600
    assert_integrity(db, payment)


def test_collect_reduced_supplement_and_preserve_paid_surplus(env, monkeypatch):
    from routers import enrollments
    _, db, actor, payment, enrollment = fixture_payment(env)
    for day in ['Fri', 'Wed']:
        _, payload = change(db, enrollment, day=day, key='switch-to-' + day)
        apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
        db.commit()
    monkeypatch.setattr(enrollments, 'billing_today', lambda _: date(2027, 1, 25))
    row = next(item for item in enrollments.get_overdue_enrollments(None, None, db) if item.id == enrollment.id)
    assert row.billing_payment_due_date == date(2027, 1, 27)
    assert row.billing_supplement_amount == 400
    settle_extras(db, actor, payment, enrollment)
    proposal, payload = change(db, enrollment, day='Tue', key='shrink-after-collection')
    assert proposal['removed_sessions'] == [] and len(proposal['pending_sessions']) == 1
    apply(db, enrollment.id, payload, actor, as_of=date(2026, 11, 25))
    db.commit()
    assert enrollment.lessons_paid == 4 and enrollment.payment_status == 'Paid'
    assert_integrity(db, payment)
