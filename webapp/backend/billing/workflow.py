"""Confirm exact reviewed teaching dates and settle their combined payment."""
from datetime import date
import os
from uuid import uuid4

from sqlalchemy.orm import Session

from models import Enrollment, Holiday, SessionLog, Student, StudentCoupon, Tutor
from utils.time_slots import normalise_time_slot, same_time_slot
from .drafts import DraftConflict, DraftNotFound, digest, draft_discarded, review_draft, utc
from .messages import MESSAGE_TEMPLATE_VERSION
from .models import (
    BillingAccount, BillingDraft, BillingDraftRevision, BillingLessonClaim,
    BillingOperation, BillingPayment, BillingPaymentLine, BillingPreference, utc_now,
)
from .schemas import (
    BillingDraftReview, BillingDraftReviewRequest, BillingPaymentDetail,
    BillingPaymentHistory, BillingPaymentLineDetail, BillingPreferences,
)
from .calculator import BillingPolicy

POLICY = BillingPolicy()


def workflow_enabled():
    return os.getenv('BILLING_WORKFLOW_ENABLED', '').strip().lower() in {'1', 'true', 'yes', 'on'}


def workflow_storage_enabled():
    # Keep reads and legacy protections after new writes are disabled.
    return workflow_enabled() or os.getenv('BILLING_WORKFLOW_STORAGE_ENABLED', '').strip().lower() in {'1', 'true', 'yes', 'on'}


def preferences_writes_enabled():
    # Preference collection can open before teaching and payment mutations.
    # Its flag never implies that migration188 storage has been installed.
    return workflow_enabled() or (workflow_storage_enabled() and
        os.getenv('BILLING_PREFERENCES_ENABLED', '').strip().lower() in {'1', 'true', 'yes', 'on'})


def lock_account(db, student_id, policy=POLICY):
    if db.query(Student.id).filter(Student.id == student_id).with_for_update().first() is None:
        raise DraftNotFound('Student not found.')
    account = db.query(BillingAccount).filter(
        BillingAccount.student_id == student_id, BillingAccount.academic_start == policy.academic_start,
    ).populate_existing().with_for_update().first()
    if account is None:
        account = BillingAccount(student_id=student_id, academic_start=policy.academic_start,
                                 policy_version=policy.version, active=False)
        db.add(account)
        db.flush()
    return account


def lock_sources(db, student_id, policy=POLICY):
    db.query(Enrollment.id).filter(Enrollment.student_id == student_id).order_by(Enrollment.id).with_for_update().all()
    db.query(SessionLog.id).filter(SessionLog.student_id == student_id).order_by(SessionLog.id).with_for_update().all()
    db.query(Holiday.id).filter(Holiday.holiday_date >= policy.academic_start,
                                Holiday.holiday_date <= policy.regular_end).order_by(Holiday.id).with_for_update(read=True).all()
    db.query(StudentCoupon.id).filter(StudentCoupon.student_id == student_id).with_for_update().all()


def operation_key(kind, target, data, actor):
    return digest({'kind': kind, 'target': target, 'actor': actor.id, 'data': data.model_dump(mode='json')})


def replay_operation(db, account, data, payload_hash):
    row = db.query(BillingOperation).filter(BillingOperation.account_id == account.id,
                                            BillingOperation.idempotency_key == data.idempotency_key).with_for_update().first()
    if row and row.payload_hash != payload_hash:
        raise DraftConflict('This request key was used for another action. Reload before making changes.')
    return row


def save_operation(db, account, data, payload_hash, kind, actor, result, payment=None):
    row = BillingOperation(account_id=account.id, payment_id=payment.id if payment else None,
                           idempotency_key=data.idempotency_key, payload_hash=payload_hash, kind=kind,
                           actor_id=actor.id, actor_name=(actor.tutor_name or str(actor.id))[:100],
                           result=result.model_dump(mode='json'))
    db.add(row)
    db.flush()
    return row


def preference_detail(student_id, row):
    return BillingPreferences(student_id=student_id, payment_method=row.payment_method if row else None,
                              mandate_ready=bool(row and row.mandate_ready), version=row.version if row else 0,
                              updated_at=utc(row.updated_at) if row else None)


def get_preferences(db, student_id, policy=POLICY):
    row = db.query(BillingPreference).join(BillingAccount, BillingAccount.id == BillingPreference.account_id).filter(
        BillingAccount.student_id == student_id, BillingAccount.academic_start == policy.academic_start,
    ).first()
    return preference_detail(student_id, row)


def save_preferences(db, student_id, data, actor, policy=POLICY):
    account = lock_account(db, student_id, policy)
    payload_hash = operation_key('preferences', student_id, data, actor)
    replay = replay_operation(db, account, data, payload_hash)
    if replay:
        return BillingPreferences.model_validate(replay.result)
    row = db.query(BillingPreference).filter_by(account_id=account.id).with_for_update().first()
    if data.expected_version != (row.version if row else 0):
        raise DraftConflict('Payment settings changed. Reload them before saving.')
    if row is None:
        row = BillingPreference(account_id=account.id, version=0)
        db.add(row)
    row.payment_method = data.payment_method
    row.mandate_ready = data.mandate_ready
    row.version += 1
    row.updated_at = utc_now()
    db.flush()
    result = preference_detail(student_id, row)
    save_operation(db, account, data, payload_hash, 'preferences', actor, result)
    return result


def allocate_discount(amount, counts):
    """Allocate whole currency units proportionally, breaking ties by slot."""
    total = sum(counts)
    shares = [amount * count // total for count in counts]
    order = sorted(range(len(counts)), key=lambda i: (-(amount * counts[i] % total), i))
    for i in order[:amount - sum(shares)]:
        shares[i] += 1
    return shares


def time_range(value):
    try:
        left, right = value.split('-')
        def minutes(part):
            hour, minute = map(int, part.strip().split(':'))
            if not (0 <= hour <= 23 and 0 <= minute <= 59):
                raise ValueError()
            return hour * 60 + minute
        start, end = minutes(left), minutes(right)
        if start >= end:
            raise ValueError()
        return start, end
    except (ValueError, AttributeError):
        raise ValueError('Use a valid start and end time for each class.') from None


def canonical_time(value):
    start, end = time_range(value)
    return f'{start // 60:02}:{start % 60:02}-{end // 60:02}:{end % 60:02}'


def check_lesson_conflicts(db, student_id, lessons, *, include_claims=True):
    from constants import CONFLICTING_SESSION_STATUSES
    dates = {lesson.date for lesson in lessons}
    existing = db.query(SessionLog).filter(SessionLog.student_id == student_id,
                                          SessionLog.session_date.in_(dates),
                                          SessionLog.session_status.in_(CONFLICTING_SESSION_STATUSES)).all()
    proposed = []
    for lesson in lessons:
        start, end = time_range(lesson.time_slot)
        for row in existing:
            if row.session_date == lesson.date:
                other_start, other_end = time_range(row.time_slot)
                if start < other_end and other_start < end:
                    raise DraftConflict(
                        f'The student already has a lesson at this time on {lesson.date:%Y/%m/%d}: {row.time_slot} @ {row.location}, Enrollment #{row.enrollment_id}.',
                        record_evidence=[{'enrollment_id': row.enrollment_id, 'session_id': row.id, 'date': row.session_date, 'time_slot': row.time_slot, 'location': row.location}])
        for day, other_start, other_end in proposed:
            if day == lesson.date and start < other_end and other_start < end:
                raise DraftConflict(f'The two classes overlap on {day:%Y/%m/%d}: {other_start // 60:02}:{other_start % 60:02}–{other_end // 60:02}:{other_end % 60:02} and {lesson.time_slot}.',
                    record_evidence=[{'date': day, 'time_slot': f'{other_start // 60:02}:{other_start % 60:02} - {other_end // 60:02}:{other_end % 60:02}', 'note': 'Other proposed class'}, {'date': lesson.date, 'time_slot': lesson.time_slot, 'location': lesson.location, 'note': 'Proposed class'}])
        proposed.append((lesson.date, start, end))
    if not include_claims:
        return
    claims = db.query(BillingLessonClaim).filter(BillingLessonClaim.student_id == student_id,
                                                BillingLessonClaim.lesson_date.in_(dates)).all()
    matches = [claim for claim in claims if any((claim.lesson_date, claim.time_slot, claim.location) ==
               (lesson.date, canonical_time(lesson.time_slot), lesson.location.strip()) for lesson in lessons)]
    if matches:
        first = matches[0]
        raise DraftConflict(f'A confirmed payment already covers {first.lesson_date:%Y/%m/%d} at {first.time_slot} @ {first.location}, Enrollment #{first.enrollment_id}.',
            record_evidence=[{'enrollment_id': claim.enrollment_id, 'session_id': claim.session_id, 'date': claim.lesson_date, 'time_slot': claim.time_slot, 'location': claim.location} for claim in matches])


def payment_rows(db, payment):
    return db.query(BillingPaymentLine, Enrollment, Tutor.tutor_name).join(
        Enrollment, Enrollment.id == BillingPaymentLine.enrollment_id,
    ).join(Tutor, Tutor.id == Enrollment.tutor_id).filter(
        BillingPaymentLine.payment_id == payment.id,
    ).order_by(BillingPaymentLine.slot_index).all()


def payment_integrity(db, payment, review, rows, *, preloaded_claims=None, preloaded_sessions=None):
    """Check financial records without repricing an already confirmed period."""
    issues = []
    claims = preloaded_claims if preloaded_claims is not None else db.query(BillingLessonClaim, SessionLog).join(
        SessionLog, SessionLog.id == BillingLessonClaim.session_id,
    ).filter(BillingLessonClaim.payment_id == payment.id).all()
    expected = {(lesson.slot, lesson.date, canonical_time(lesson.time_slot), lesson.location.strip())
                for lesson in review.period.lessons}
    from .schedule_adjustments import extra_lessons, supplements, enrollment_status, supplement_for_root
    extras = extra_lessons(payment)
    unit = review.period.gross_tuition // review.period.lesson_count
    seen_supplements, seen_sessions = set(), set()
    for item in supplements(payment):
        if (item['id'] in seen_supplements or item['status'] not in {'Paid', 'Pending Payment'}
                or item['enrollment_id'] not in {enrollment.id for _, enrollment, _ in rows}
                or not item['lessons'] or item['amount'] != unit * len(item['lessons'])
                or (item['status'] == 'Paid' and (not item.get('payment_date') or item.get('received_amount') != item['amount']))):
            issues.append('A supplementary payment needs review.')
        seen_supplements.add(item['id'])
        for lesson in item['lessons']:
            if lesson['session_id'] in seen_sessions or lesson['slot'] not in {line.slot_index for line, enrollment, _ in rows if enrollment.id == item['enrollment_id']}:
                issues.append('A supplementary session needs review.')
            seen_sessions.add(lesson['session_id'])
    expected |= {(lesson['slot'], date.fromisoformat(lesson['date']), lesson['time_slot'], lesson['location'])
                 for lesson in extras}
    schedules = payment.snapshot.get('teaching_schedules', {})
    adjusted_lessons = schedules.get('lessons', {})
    # Each adjustment replaces one confirmed place, never the number of lessons
    # or their price. Keep the original quote available as historical evidence.
    def schedule_key(value):
        return (value['slot'], date.fromisoformat(value['date']), value['time_slot'], value['location'])
    originals = {schedule_key(value['original']) for value in adjusted_lessons.values()}
    if not originals.issubset(expected) or len(originals) != len(adjusted_lessons):
        issues.append('The recorded schedule changes no longer match this payment.')
    expected = (expected - originals) | {schedule_key(value['current']) for value in adjusted_lessons.values()}
    line_by_enrollment = {line.enrollment_id: line for line, _, _ in rows}
    claim_by_session = {claim.session_id: claim for claim, _ in claims}
    for item in supplements(payment):
        for lesson in item['lessons']:
            claim = claim_by_session.get(lesson['session_id'])
            if claim is None or claim.enrollment_id != item['enrollment_id']:
                issues.append('A supplementary session no longer belongs to its payment.')
    actual = {(line_by_enrollment[claim.enrollment_id].slot_index, claim.lesson_date, claim.time_slot, claim.location)
              for claim, _ in claims if claim.enrollment_id in line_by_enrollment}
    cancelled = payment.status == 'Cancelled'
    if not cancelled and (expected != actual or len(claims) != len(expected)):
        issues.append('The confirmed session links have changed. Review the enrollments.')
    discounts = allocate_discount(sum(d.amount for d in review.period.deductions), review.period.counts_by_slot)
    expected_slots = [i for i, count in enumerate(review.period.counts_by_slot) if count]
    line_evidence = payment.snapshot.get('line_evidence', {})
    if [line.slot_index for line, _, _ in rows] != expected_slots:
        issues.append('The confirmed classes have changed. Review the enrollments.')
    for line, enrollment, _ in rows:
        if line.slot_index not in expected_slots:
            continue
        slot = review.scenario.slots[line.slot_index]
        lesson_dates = [l.date for l in review.period.lessons if l.slot == line.slot_index]
        count = review.period.counts_by_slot[line.slot_index]
        gross = review.period.gross_tuition * count // review.period.lesson_count
        materials = review.period.materials_fee if line.slot_index == expected_slots[0] else 0
        own_supplements = supplements(payment, enrollment.id)
        extra_count = sum(len(item['lessons']) for item in own_supplements)
        extra_tuition = sum(item['amount'] for item in own_supplements)
        evidence = line_evidence.get(str(line.enrollment_id), {})
        timetable = schedules.get('enrollments', {}).get(str(enrollment.id), {
            'assigned_day': slot.weekday, 'assigned_time': slot.time_slot,
            'location': slot.location, 'tutor_id': evidence.get('tutor_id'),
        })
        if (enrollment.student_id != review.student.id or enrollment.enrollment_type != 'Regular'
                or enrollment.lessons_paid != line.lesson_count + extra_count or enrollment.discount_id is not None
                or enrollment.payment_status != enrollment_status(payment, enrollment.id)
                or enrollment.revenue_total != line.tuition_amount + extra_tuition
                or enrollment.assigned_day != timetable['assigned_day'] or not same_time_slot(enrollment.assigned_time, timetable['assigned_time'])
                or enrollment.location != timetable['location']
                or enrollment.first_lesson_date is None
                or enrollment.first_lesson_date.isoformat() != timetable.get('first_lesson_date', min(lesson_dates).isoformat())
                or enrollment.tutor_id != timetable['tutor_id']
                or ('renewed_from_enrollment_id' in evidence and
                    enrollment.renewed_from_enrollment_id != evidence['renewed_from_enrollment_id'])
                or ('is_new_student' in evidence and
                    bool(enrollment.is_new_student) != evidence['is_new_student'])
                or line.lesson_count != count or line.gross_tuition != gross
                or line.discount_amount != discounts[line.slot_index]
                or line.tuition_amount != gross - discounts[line.slot_index]
                or line.materials_fee != materials
                or (payment.status == 'Paid' and enrollment.payment_date != payment.payment_date)):
            issues.append('An enrollment no longer matches this payment. Review it before continuing.')
    for claim, lesson in claims:
        adjustment = adjusted_lessons.get(str(lesson.id))
        # A missed or rescheduled original still belongs to the paid period.
        # Its replacement remains linked through the existing makeup chain.
        if (lesson.enrollment_id != claim.enrollment_id or lesson.student_id != review.student.id
                or lesson.make_up_for_id is not None or lesson.session_status == 'Cancelled'
                or lesson.session_date != claim.lesson_date or canonical_time(lesson.time_slot) != claim.time_slot
                or (lesson.location or '').strip() != claim.location
                or (adjustment is not None and (schedule_key(adjustment['current']) !=
                    (line_by_enrollment[claim.enrollment_id].slot_index, claim.lesson_date, claim.time_slot, claim.location)
                    or lesson.tutor_id != adjustment['current']['tutor_id']))):
            issues.append('A confirmed lesson was removed or reassigned. Review its enrollment.')
    sessions = (preloaded_sessions if preloaded_sessions is not None else
                db.query(SessionLog).filter(SessionLog.enrollment_id.in_(line_by_enrollment)).all() if rows else [])
    if not cancelled and {s.id for s in sessions if s.make_up_for_id is None} != {claim.session_id for claim, _ in claims}:
        issues.append('The enrollment contains a different set of original lessons. Review its sessions.')
    by_id = {row.id: row for row in sessions}
    def expected_financial(row):
        supplement = supplement_for_root(payment, row, by_id)
        return 'Paid' if (supplement['status'] if supplement else payment.status) == 'Paid' else 'Unpaid'
    if any(s.financial_status != expected_financial(s) for s in sessions if s.session_status != 'Cancelled'):
        issues.append('The session payment statuses do not match the combined payment.')
    if payment.snapshot.get('period_schedule_changes'):
        from decimal import Decimal
        amounts = {line.enrollment_id: Decimal(line.tuition_amount) / line.lesson_count for line, _, _ in rows}
        for session in sessions:
            supplement = supplement_for_root(payment, session, by_id)
            amount = (Decimal(supplement['amount']) / len(supplement['lessons'])) if supplement else amounts.get(session.enrollment_id)
            if session.billing_tuition_amount is None or amount is None or abs(Decimal(session.billing_tuition_amount) - amount) > Decimal('0.000001'):
                issues.append('A session no longer matches its agreed tuition allocation.')
                break
    if sum(line.tuition_amount + line.materials_fee for line, _, _ in rows) != review.period.total_fee:
        issues.append('The linked enrollment fees do not match the combined total.')
    return list(dict.fromkeys(issues))


def undo_payment_issue(db, payment, review, batch_issue):
    """Only a standalone manual collection can be corrected here."""
    from .bank_runs import claimed_payments
    if payment.status != 'Paid':
        return 'Only a recorded payment can be undone.'
    if batch_issue:
        return batch_issue
    if payment.receipt_reference:
        return 'This payment has a KMS receipt. Review the receipt before making a correction.'
    if (payment.coupon_value or payment.coupon_status != 'none'
            or any(item.kind != 'trial' for item in review.period.deductions)):
        return 'This payment includes a coupon. Review the coupon records first.'
    if payment.snapshot.get('supplementary_payments'):
        return 'This payment has supplementary charges. Review the linked payments first.'
    if (review.period.collection.method != 'manual' or payment.received_method not in ('cash', 'bank_transfer')
            or claimed_payments(db, [payment.id])):
        return 'Review this payment through bank reconciliation.'
    if not payment.payment_date or not payment.paid_at or payment.received_amount != review.period.total_fee:
        return 'The recorded payment details need review.'
    return None


BANK_FILE_HOLD = 'This payment is included in an Autopay bank file.'


def payment_detail(db, payment, *, include_pending_event=None):
    try:
        review = BillingDraftReview.model_validate(payment.snapshot['review'])
    except (ValueError, TypeError, KeyError):
        raise DraftConflict('The saved payment needs review before it can be opened.') from None
    account = db.query(BillingAccount).filter_by(id=payment.account_id).first()
    if account is None or review.student.id != account.student_id:
        raise DraftConflict('The saved payment needs review before it can be opened.')
    owner = account.student_id
    rows = payment_rows(db, payment)
    if any(enrollment.student_id != owner for _, enrollment, _ in rows):
        raise DraftConflict('The saved payment needs review before it can be opened.')
    try:
        issues = payment_integrity(db, payment, review, rows)
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, ZeroDivisionError):
        raise DraftConflict('The saved payment needs review before it can be opened.') from None
    # Terminal payments retain their saved message for viewing, never for sending.
    saved_message = review.message if payment.status in ('Paid', 'Cancelled') and not issues else None
    message_issues = list(issues)
    if payment.status == 'Paid':
        message_issues.append('This payment has already been recorded.')
    if payment.status == 'Cancelled':
        message_issues.append('These enrollments were cancelled.')
    if review.message.template_version != MESSAGE_TEMPLATE_VERSION:
        message_issues.append('The fee message template has changed. Review the confirmed message before sending.')
    if message_issues:
        review = review.model_copy(update={'message': review.message.model_copy(update={
            'zh': None, 'en': None, 'blocked_reasons': message_issues,
        })})
    events = db.query(BillingOperation).filter(BillingOperation.payment_id == payment.id).order_by(
        BillingOperation.id).all()
    changes = {change['idempotency_key']: change for change in payment.snapshot.get('charge_changes', [])}
    history = []
    for row in events:
        fields = {}
        if row.kind == 'charges' and row.idempotency_key in changes:
            fields = {key: changes[row.idempotency_key][key] for key in ('reason', 'previous_total', 'total')}
        elif row.kind == 'payment_undone':
            # The immutable operation result retains the reason across later collections.
            fields['reason'] = row.result['history'][-1]['reason']
        elif row.kind == 'paid':
            fields = dict(payment_date=row.result.get('payment_date'), received_method=row.result.get('received_method'),
                          total=row.result.get('review', {}).get('period', {}).get('total_fee'))
        history.append(BillingPaymentHistory(kind=row.kind, actor_name=row.actor_name,
                                             created_at=utc(row.created_at), **fields))
    if include_pending_event:
        history.append(BillingPaymentHistory(**include_pending_event))
    from .bank_runs import claimed_payments
    batch_issue = ('Open this earlier-year payment for review.' if account.academic_start != POLICY.academic_start else
                   'This payment account is inactive. Review it first.' if not account.active else
                   BANK_FILE_HOLD if payment.status != 'Paid'
                   and claimed_payments(db, [payment.id]) else None)
    from .schedule_adjustments import current_supplements
    shown_supplements = current_supplements(payment.snapshot)
    if not issues:
        from .messages import prepare_supplement_fee_messages
        for supplement in shown_supplements:
            supplement['message'] = prepare_supplement_fee_messages(review, supplement).model_dump(mode='json')
    return BillingPaymentDetail(
        id=payment.id, student_id=review.student.id, version=payment.version, status=payment.status,
        review=review, saved_message=saved_message,
        supplementary_payments=shown_supplements,
        outstanding_supplement_amount=sum(item['amount'] for item in payment.snapshot.get('supplementary_payments', []) if item['status'] != 'Paid'),
        lines=[BillingPaymentLineDetail(
            enrollment_id=line.enrollment_id, slot_index=line.slot_index, tutor_id=enrollment.tutor_id,
            tutor_name=name, lesson_count=line.lesson_count, gross_tuition=line.gross_tuition,
            discount_amount=line.discount_amount, tuition_amount=line.tuition_amount, materials_fee=line.materials_fee,
        ) for line, enrollment, name in rows], created_at=utc(payment.created_at),
        sent_at=utc(payment.sent_at) if payment.sent_at else None, sent_language=payment.sent_language,
        message_needs_resend=(payment.status == 'Pending Payment' and payment.sent_at is None
                              and any(change.get('sent_at') for change in [*changes.values(), *payment.snapshot.get('period_schedule_changes', [])])),
        paid_at=utc(payment.paid_at) if payment.paid_at else None, payment_date=payment.payment_date,
        received_method=payment.received_method, receipt_reference=payment.receipt_reference, note=payment.note,
        coupon_status=payment.coupon_status, can_copy=not message_issues and not review.message.blocked_reasons,
        review_issues=issues, batch_action_issue=batch_issue, history=history,
        undo_payment_issue=undo_payment_issue(db, payment, review, batch_issue) if payment.status == 'Paid' else None,
    )


def finish_payment_operation(db, account, payment, data, payload_hash, kind, actor):
    event = {'kind': kind, 'actor_name': (actor.tutor_name or str(actor.id))[:100], 'created_at': utc_now()}
    if kind == 'payment_undone':
        event['reason'] = data.reason.strip()
    elif kind == 'paid':
        event.update(payment_date=payment.payment_date, received_method=payment.received_method, total=payment.received_amount)
    elif kind == 'charges':
        change = payment.snapshot['charge_changes'][-1]
        event.update({key: change[key] for key in ('reason', 'previous_total', 'total')})
    result = payment_detail(db, payment, include_pending_event=event)
    save_operation(db, account, data, payload_hash, kind, actor, result, payment)
    return result


def confirm_draft(db, student_id, draft_id, data, actor, *, as_of, policy=POLICY):
    account = lock_account(db, student_id, policy)
    payload_hash = operation_key('confirm', draft_id, data, actor)
    replay = replay_operation(db, account, data, payload_hash)
    if replay:
        return BillingPaymentDetail.model_validate(replay.result)
    draft = db.query(BillingDraft).filter_by(id=draft_id, account_id=account.id).with_for_update().first()
    if draft is None:
        raise DraftNotFound('Draft not found.')
    if db.query(BillingPayment.id).filter_by(draft_id=draft_id).with_for_update().first():
        raise DraftConflict('This draft already has confirmed enrollments. Open its payment.')
    if draft.current_revision != data.expected_revision:
        raise DraftConflict('A newer draft revision exists. Review it before creating enrollments.')
    row = db.query(BillingDraftRevision).filter_by(draft_id=draft.id, revision=draft.current_revision).with_for_update().one()
    if draft_discarded(row):
        raise DraftConflict('This draft was discarded. Prepare a new draft to continue.')
    preference = db.query(BillingPreference).filter_by(account_id=account.id).with_for_update().first()
    if preference is None or preference.version != data.expected_preference_version or preference.payment_method is None:
        raise DraftConflict('Save the parent’s current payment preference before confirming enrollments.')
    lock_sources(db, student_id, policy)
    request = BillingDraftReviewRequest.model_validate(row.snapshot['request'])
    locked_renewal_tutors = None
    if request.intake:
        db.query(Tutor.id).filter(Tutor.id.in_([s.tutor_id for s in request.intake.slots])).order_by(
            Tutor.id).with_for_update(read=True).all()
    elif request.renewal and request.renewal.tutor_ids is not None:
        # Locking reads see current tutor metadata even if an earlier MySQL
        # consistent read established an older transaction snapshot.
        locked_renewal_tutors = db.query(Tutor.id, Tutor.tutor_name, Tutor.departure_effective_on).filter(
            Tutor.id.in_(request.renewal.tutor_ids)).order_by(Tutor.id).with_for_update(read=True).all()
        if {tutor.id for tutor in locked_renewal_tutors} != set(request.renewal.tutor_ids):
            raise DraftConflict('A chosen tutor is no longer available. Review this renewal again.')
    # Source fingerprints include the review day. Stable evidence and the
    # complete review hash decide whether a saved draft can be confirmed later.
    review = review_draft(db, student_id, request, as_of=as_of, admin=True, check_fingerprint=False, policy=policy,
                          locked_renewal_tutors=locked_renewal_tutors)
    if review.review_hash != data.expected_review_hash or row.review_hash != data.expected_review_hash:
        raise DraftConflict('The draft calculation or student records changed. Review and save a new revision.')
    if review.message.blocked_reasons:
        raise ValueError('Resolve the review checks before creating enrollments: ' + ' '.join(review.message.blocked_reasons))
    if review.scenario.payment_method != preference.payment_method:
        raise DraftConflict('This draft differs from the saved payment preference. Review it with the agreed method.')
    if review.period.collection.method == 'autopay' and not preference.mandate_ready:
        raise DraftConflict('Record bank authorisation as ready before confirming an autopay payment.')
    if review.period.total_fee is None or review.period.total_fee <= 0:
        raise ValueError('Confirm a positive total fee before creating enrollments.')
    if review.period.first_lesson_date < as_of and 'UNPAID_PAST_DATES' not in request.confirmed_checks:
        raise ValueError('Confirm the past session dates before creating this enrollment.')
    check_lesson_conflicts(db, student_id, review.period.lessons)
    intake_context = None
    if request.intake:
        from .intake import intake_source
        intake_context, _ = intake_source(
            db, student_id, as_of=as_of, trial_enrollment_id=request.intake.trial_enrollment_id,
            trial_session_id=request.intake.trial_session_id, policy=policy,
        )
    else:
        sources = db.query(Enrollment).filter(Enrollment.student_id == student_id, Enrollment.id.in_(request.selected_enrollment_ids)).all()
        by_slot = {(e.assigned_day[:3], e.assigned_time.strip(), e.location.strip()): e for e in sources}
        by_source_id = {source.id: source for source in sources}
    counts = review.period.counts_by_slot
    discount = sum(d.amount for d in review.period.deductions)
    shares = allocate_discount(discount, counts)
    coupon = next((d for d in review.period.deductions if d.kind != 'trial'), None)
    from . import coupon_accounting
    if coupon and not coupon_accounting.storage_enabled():
        reserved = db.query(BillingPayment.id).join(BillingAccount, BillingAccount.id == BillingPayment.account_id).filter(
            BillingAccount.student_id == student_id,
            BillingPayment.coupon_status.in_(['reserved', 'awaiting_receipt']),
        ).count()
        if reserved >= (request.scenario.coupon.available_count or 0):
            raise DraftConflict('The available coupon is already reserved for another payment. Check its KMS receipt first.')
    payment = BillingPayment(
        id=str(uuid4()), account_id=account.id, draft_id=draft.id, draft_revision=row.revision,
        version=1, status='Pending Payment', snapshot=row.snapshot, created_by=actor.id,
        coupon_value=coupon.amount if coupon else 0, coupon_status='reserved' if coupon else 'none',
    )
    db.add(payment)
    db.flush()
    if coupon:
        coupon_accounting.reserve_payment(db, student_id, payment, request.scenario.coupon, as_of=as_of)
    first_line = True
    line_evidence = {}
    for index, slot in enumerate(review.scenario.slots):
        lessons = [lesson for lesson in review.period.lessons if lesson.slot == index]
        if not lessons:
            continue
        if request.intake:
            intake_slot = request.intake.slots[index]
            tutor_id = intake_slot.tutor_id
            previous_id = request.intake.trial_enrollment_id or intake_slot.renewed_from_enrollment_id
            is_new_student = bool(first_line and intake_context.is_new_student)
        else:
            source = by_source_id[request.renewal.source_enrollment_ids[index]] if request.renewal else by_slot[(slot.weekday, slot.time_slot.strip(), slot.location.strip())]
            tutor_id = request.renewal.tutor_ids[index] if request.renewal and request.renewal.tutor_ids is not None else source.tutor_id
            previous_id, is_new_student = source.id, False
        tuition = len(lessons) * policy.unit_fee - shares[index]
        materials = review.period.materials_fee if first_line else 0
        first_line = False
        enrollment = Enrollment(
            student_id=student_id, tutor_id=tutor_id, assigned_day=slot.weekday,
            assigned_time=normalise_time_slot(slot.time_slot), location=slot.location, first_lesson_date=min(l.date for l in lessons),
            lessons_paid=len(lessons), enrollment_type='Regular', payment_status='Pending Payment',
            payment_deadline=review.period.collection.debit_to or review.period.collection.due_before_lesson,
            discount_id=None, is_new_student=is_new_student, fee_message_sent=False, revenue_total=tuition,
            renewed_from_enrollment_id=previous_id, last_modified_by=actor.user_email,
        )
        db.add(enrollment)
        db.flush()
        line_evidence[str(enrollment.id)] = {'tutor_id': tutor_id,
            'renewed_from_enrollment_id': previous_id, 'is_new_student': is_new_student}
        db.add(BillingPaymentLine(payment_id=payment.id, enrollment_id=enrollment.id, slot_index=index,
                                  lesson_count=len(lessons), gross_tuition=len(lessons) * policy.unit_fee,
                                  discount_amount=shares[index], tuition_amount=tuition, materials_fee=materials))
        for lesson in lessons:
            session = SessionLog(enrollment_id=enrollment.id, student_id=student_id, tutor_id=tutor_id,
                                 session_date=lesson.date, time_slot=normalise_time_slot(lesson.time_slot), location=lesson.location,
                                 session_status='Scheduled', financial_status='Unpaid', last_modified_by=actor.user_email)
            db.add(session)
            db.flush()
            db.add(BillingLessonClaim(student_id=student_id, payment_id=payment.id,
                                      enrollment_id=enrollment.id, session_id=session.id, lesson_date=lesson.date,
                                      time_slot=canonical_time(lesson.time_slot), location=lesson.location.strip()))
    payment.snapshot = {**row.snapshot, 'line_evidence': line_evidence}
    account.active = True
    db.flush()
    db.info.pop('billing_legacy_lines', None)
    db.info.pop('billing_legacy_metadata', None)
    from services.unlisted_lessons import fill_unlisted_lessons
    fill_unlisted_lessons(db, [student_id], actor.user_email)
    return finish_payment_operation(db, account, payment, data, payload_hash, 'confirmed', actor)


def mutate_payment(db, student_id, payment_id, data, actor, *, kind, as_of, policy=POLICY, manual_only=False, guard_collection=False, bank_override=False, receipt_run=None):
    if kind in {'receipt', 'sent', 'payment_undone'} or manual_only or guard_collection:
        # Use the owning account for an existing payment. Receipt follow-up
        # survives rollover; guarded batch actions explain earlier-year holds.
        db.query(Student.id).filter_by(id=student_id).with_for_update().first()
        account = db.query(BillingAccount).join(BillingPayment,
            BillingPayment.account_id == BillingAccount.id).filter(
            BillingPayment.id == payment_id, BillingAccount.student_id == student_id,
        ).populate_existing().with_for_update().first()
        if account is None:
            raise DraftNotFound('Payment not found.')
    else:
        account = lock_account(db, student_id, policy)
    payload_hash = operation_key('manual_paid' if manual_only else kind, payment_id, data, actor)
    replay = replay_operation(db, account, data, payload_hash)
    if replay:
        # A retry must not show an obsolete paid or unpaid result after a correction.
        if kind == 'payment_undone' and db.query(BillingPayment.version).filter_by(
                id=payment_id).with_for_update().scalar() != replay.result['version']:
            raise DraftConflict('This payment has since changed. Reload before continuing.')
        if kind == 'paid' and db.query(BillingOperation.id).filter(
            BillingOperation.payment_id == payment_id, BillingOperation.id > replay.id,
            BillingOperation.kind == 'payment_undone',
        ).with_for_update().first():
            raise DraftConflict('This payment has since changed. Reload before continuing.')
        return BillingPaymentDetail.model_validate(replay.result)
    payment = db.query(BillingPayment).filter_by(id=payment_id, account_id=account.id).populate_existing().with_for_update().first()
    if payment is None:
        raise DraftNotFound('Payment not found.')
    if payment.version != data.expected_version:
        raise DraftConflict('This payment has changed. Reload it before continuing.')
    lock_sources(db, student_id, policy)
    detail = payment_detail(db, payment)
    if detail.review_issues:
        raise DraftConflict(' '.join(detail.review_issues))
    if receipt_run is not None:
        # Only the admin direct receipt route supplies a locked file. This sits
        # after the replay check so a lost response never replaces a file twice.
        from .bank_runs import apply_direct_receipt
        apply_direct_receipt(db, receipt_run, payment, detail, data, actor, as_of=as_of, policy=policy)
    elif (manual_only or guard_collection or kind in {'sent', 'charges'}) and detail.batch_action_issue:
        raise DraftConflict(detail.batch_action_issue)
    if manual_only and (detail.review.period.collection.method != 'manual'
                        or data.method not in {'cash', 'bank_transfer'}):
        raise ValueError('Record this collection through the Autopay list.')
    rows = payment_rows(db, payment)
    if kind == 'sent':
        if not detail.can_copy:
            raise DraftConflict('This fee message is not ready to send. Review the payment first.')
        from .clock import event_time
        payment.sent_at, payment.sent_language = event_time(), data.language
        for _, enrollment, _ in rows:
            enrollment.fee_message_sent = True
    elif kind == 'charges':
        revise_payment_charges(db, payment, data, actor, detail, rows, as_of=as_of)
    elif kind == 'paid':
        if payment.status != 'Pending Payment':
            raise DraftConflict('Only an unpaid payment can be recorded. Reload this payment.')
        if data.amount != detail.review.period.total_fee:
            raise ValueError('Enter the full confirmed fee. Partial payments need a separate review.')
        if data.payment_date > as_of:
            raise ValueError('The payment date cannot be in the future.')
        actual_autopay = detail.review.period.collection.method == 'autopay'
        if not bank_override and (data.method == 'autopay') != actual_autopay:
            raise ValueError('Use the collection method confirmed for this payment.')
        payment.status, payment.paid_at = 'Paid', utc_now()
        payment.payment_date, payment.received_amount, payment.received_method = data.payment_date, data.amount, data.method
        payment.receipt_reference = (data.receipt_reference or '').strip() or None
        payment.note = (data.note or '').strip() or None
        if payment.coupon_value:
            payment.coupon_status = 'recorded_in_kms' if payment.receipt_reference else 'awaiting_receipt'
        for _, enrollment, _ in rows:
            enrollment.payment_status, enrollment.payment_date = 'Paid', data.payment_date
            enrollment.last_modified_by = actor.user_email
        ids = [line.enrollment_id for line, _, _ in rows]
        for session in db.query(SessionLog).filter(SessionLog.enrollment_id.in_(ids)).all():
            if session.financial_status == 'Unpaid':
                session.financial_status = 'Paid'
                session.last_modified_by = actor.user_email
    elif kind == 'payment_undone':
        if payment.status != 'Paid' or detail.undo_payment_issue:
            raise DraftConflict(detail.undo_payment_issue or 'Only a recorded payment can be undone.')
        # Keep the confirmed fee, message, lesson claims and attendance intact.
        payment.status = 'Pending Payment'
        payment.paid_at = payment.payment_date = None
        payment.received_amount = payment.received_method = None
        payment.note = None
        for _, enrollment, _ in rows:
            enrollment.payment_status, enrollment.payment_date = 'Pending Payment', None
            enrollment.last_modified_by = actor.user_email
        ids = [line.enrollment_id for line, _, _ in rows]
        for session in db.query(SessionLog).filter(SessionLog.enrollment_id.in_(ids)).all():
            if session.financial_status == 'Paid':
                session.financial_status = 'Unpaid'
                session.last_modified_by = actor.user_email
    elif kind == 'receipt':
        if payment.status != 'Paid':
            raise ValueError('Record the payment before recording its KMS receipt.')
        if not data.receipt_reference.strip():
            raise ValueError('Enter the KMS receipt reference.')
        if (payment.receipt_reference or '').strip():
            raise DraftConflict('A KMS receipt is already recorded for this payment.')
        payment.receipt_reference = data.receipt_reference.strip()
        if payment.coupon_value:
            payment.coupon_status = 'recorded_in_kms'
    elif kind == 'cancelled':
        if payment.status != 'Pending Payment':
            raise DraftConflict('Only an unpaid payment can be cancelled.')
        if not data.reason.strip():
            raise ValueError('Explain why these enrollments are being cancelled.')
        ids = [line.enrollment_id for line, _, _ in rows]
        sessions = db.query(SessionLog).filter(SessionLog.enrollment_id.in_(ids)).all()
        if any(s.session_status != 'Scheduled' or s.make_up_for_id is not None for s in sessions):
            raise DraftConflict('These enrollments contain attendance or makeup records. Review them before making changes.')
        for _, enrollment, _ in rows:
            enrollment.payment_status = 'Cancelled'
            enrollment.last_modified_by = actor.user_email
        for session in sessions:
            session.previous_session_status = session.session_status
            session.session_status = 'Cancelled'
            session.last_modified_by = actor.user_email
        # The immutable payment snapshot and cancelled sessions retain the
        # original dates. Release only these active claims for a replacement.
        db.query(BillingLessonClaim).filter(BillingLessonClaim.payment_id == payment.id).delete(synchronize_session=False)
        payment.status, payment.coupon_status = 'Cancelled', 'none'
        payment.note = data.reason.strip()
    else:
        raise ValueError('Unknown payment action.')
    from . import coupon_accounting
    if coupon_accounting.storage_enabled():
        reference = (getattr(data, 'receipt_reference', None) or '').strip()
        if kind in {'paid', 'receipt'} and reference:
            from .kms_stock import receipt
            branch = detail.review.student.home_location
            refs = db.query(BillingPayment.receipt_reference).join(BillingAccount,
                BillingAccount.id == BillingPayment.account_id).filter(
                BillingAccount.student_id == student_id, BillingPayment.id != payment.id,
                BillingPayment.receipt_reference.isnot(None)).all()
            duplicate = any(receipt(ref, branch) == receipt(reference, branch) for ref, in refs)
            if duplicate and getattr(data, 'acknowledge_duplicate_receipt', None) is not True:
                raise DraftConflict('This student already has this receipt number. Check KMS and acknowledge the duplicate before continuing.')
        coupon_accounting.payment_changed(db, student_id, payment, data, kind=kind, as_of=as_of)
    payment.version += 1
    db.flush()
    db.info.pop('billing_legacy_lines', None)
    db.info.pop('billing_legacy_metadata', None)
    return finish_payment_operation(db, account, payment, data, payload_hash, kind, actor)


def revise_payment_charges(db, payment, data, actor, detail, rows, *, as_of):
    """Revise unpaid charges while retaining the confirmed teaching dates."""
    from .messages import prepare_fee_messages
    from .settings import get_settings
    from . import coupon_accounting
    from constants import hk_now

    if payment.status != 'Pending Payment':
        raise DraftConflict('Only unpaid enrollment charges can be edited.')
    saved = BillingDraftReview.model_validate(payment.snapshot['review'])
    period = saved.period.model_copy(deep=True)
    scenario = saved.scenario.model_copy(deep=True)
    # Keep an existing agreed amount even if the standard has since changed.
    # Adding a charge uses the current shared standard, never a client amount.
    materials = (period.materials_fee or get_settings(db, lock=True).materials_fee) if data.charge_materials else 0
    if materials and (scenario.mode not in {'new_student', 'returning_student'} or period.number != 1):
        raise ValueError('Materials can only be charged on a joining or returning enrollment.')
    deductions = period.deductions if data.keep_deduction else []
    discount = sum(d.amount for d in deductions)
    total = period.gross_tuition - discount + materials
    if total != data.expected_total:
        raise DraftConflict('The charge amount changed. Reload and review the new total before saving.')
    if total <= 0:
        raise ValueError('The enrollment must have a positive payable total.')
    if materials == period.materials_fee and deductions == period.deductions:
        raise ValueError('Change the materials fee or deduction before saving.')
    if not data.keep_deduction:
        if payment.coupon_value:
            coupon_accounting.payment_changed(db, detail.student_id, payment, data, kind='cancelled', as_of=as_of)
            payment.coupon_value, payment.coupon_status = 0, 'none'
        scenario.coupon, scenario.trial_deduction = None, False
    scenario.materials_fee = materials
    period.materials_fee, period.deductions = materials, deductions
    period.tuition_after_deductions, period.total_fee = period.gross_tuition - discount, total
    unit_fee, remainder = divmod(period.gross_tuition, period.lesson_count)
    if remainder:
        raise DraftConflict('Review the per-session tuition before changing these charges.')
    message = prepare_fee_messages(saved.student, scenario, period, unit_fee,
                                   blocked_reasons=saved.message.blocked_reasons)
    if payment.snapshot.get('period_schedule_changes'):
        from .messages import prepare_adjusted_fee_messages
        message = prepare_adjusted_fee_messages(db, payment, saved.model_copy(update={'scenario': scenario, 'period': period}))
    if message.blocked_reasons:
        raise DraftConflict(' '.join(message.blocked_reasons))
    updated = saved.model_copy(update={'scenario': scenario, 'period': period, 'message': message})
    updated.review_hash = digest(updated.model_dump(mode='json', exclude={'review_hash', 'source_fingerprint', 'issues'}))
    request = {**payment.snapshot['request'], 'scenario': scenario.model_dump(mode='json')}
    change = {'idempotency_key': data.idempotency_key, 'reason': data.reason,
              'previous_total': saved.period.total_fee, 'total': total,
              'before_review': payment.snapshot['review'], 'before_request': payment.snapshot['request'],
              'sent_at': payment.sent_at.isoformat() if payment.sent_at else None,
              'sent_language': payment.sent_language}
    payment.snapshot = {**payment.snapshot, 'review': updated.model_dump(mode='json'), 'request': request,
                        'charge_changes': [*payment.snapshot.get('charge_changes', []), change]}
    shares = allocate_discount(discount, period.counts_by_slot)
    for index, (line, enrollment, _) in enumerate(rows):
        line.discount_amount = shares[line.slot_index]
        line.tuition_amount = line.gross_tuition - line.discount_amount
        line.materials_fee = materials if index == 0 else 0
        enrollment.revenue_total = line.tuition_amount
        if payment.snapshot.get('period_schedule_changes'):
            from decimal import Decimal
            for session in db.query(SessionLog).filter_by(enrollment_id=enrollment.id).all():
                session.billing_tuition_amount = Decimal(line.tuition_amount) / line.lesson_count
        enrollment.fee_message_sent = False
        enrollment.last_modified_by = actor.user_email
        enrollment.last_modified_time = hk_now()
    payment.sent_at, payment.sent_language = None, None
