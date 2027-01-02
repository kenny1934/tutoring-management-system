"""Resolve display deadlines without changing the underlying payment workflow."""
from collections import defaultdict
from datetime import date

from sqlalchemy.orm import joinedload

from billing.clock import today as billing_today
from models import SummerApplication, SummerBuddyMember
from utils.summer_discounts import _non_rejected_siblings, compute_best_discount, compute_payment_deadline


def collection_due_date(collection):
    key = "debit_to" if collection.get("method") == "autopay" else "due_before_lesson"
    value = collection.get(key)
    return date.fromisoformat(value) if value else None


def _summer_deadlines(db, rows):
    """Use the same current discount tier as the overdue report, including buddy groups."""
    ids = {row.summer_application_id for row in rows}
    if not ids:
        return {}
    apps = {app.id: app for app in db.query(SummerApplication).options(
        joinedload(SummerApplication.config)
    ).filter(SummerApplication.id.in_(ids)).all()}
    groups = {app.buddy_group_id for app in apps.values() if app.buddy_group_id is not None}
    members, siblings = defaultdict(list), defaultdict(list)
    if groups:
        for app in db.query(SummerApplication).filter(SummerApplication.buddy_group_id.in_(groups)):
            members[app.buddy_group_id].append(app)
        candidates = db.query(SummerBuddyMember).filter(
            SummerBuddyMember.buddy_group_id.in_(groups), SummerBuddyMember.is_sibling.is_(True)
        ).all()
        for sibling in _non_rejected_siblings(candidates):
            siblings[sibling.buddy_group_id].append(sibling)
    today = billing_today()
    deadlines = {}
    for row in rows:
        app = apps.get(row.summer_application_id)
        if app and app.config:
            tier = compute_best_discount(app, members.get(app.buddy_group_id, [app]),
                                         siblings[app.buddy_group_id], app.config, today=today)
            deadlines[row.id] = compute_payment_deadline(tier, row.first_lesson_date)
    return deadlines


def payment_due_dates(db, enrollments):
    """Batch pending fees. Enrollment lists already loaded snapshots in billing_metadata."""
    from billing.guards import workflow_enabled

    pending = {row.id: row for row in enrollments if row and row.payment_status in ('Pending Payment', 'Unpaid')}
    if not pending:
        return {}
    monthly = db.info.setdefault('collection_due_dates', {})
    missing = {key for key, row in pending.items() if row.enrollment_type == 'Regular'} - monthly.keys()
    if missing and workflow_enabled():
        from billing.models import BillingPayment, BillingPaymentLine
        monthly.update(dict.fromkeys(missing))
        for key, snapshot in db.query(BillingPaymentLine.enrollment_id, BillingPayment.snapshot).join(
            BillingPayment, BillingPayment.id == BillingPaymentLine.payment_id
        ).filter(BillingPaymentLine.enrollment_id.in_(missing)):
            monthly[key] = collection_due_date((snapshot or {}).get('review', {}).get('period', {}).get('collection', {}))
    live = _summer_deadlines(db, [row for row in pending.values() if row.enrollment_type == 'Summer'
                                 and row.summer_application_id and not row.discount_override_code])
    result = {}
    for key, row in pending.items():
        due = monthly.get(key) or row.first_lesson_date
        if row.enrollment_type == 'Summer':
            deadline = live.get(key, row.payment_deadline)
            if deadline and (not due or deadline < due):
                due = deadline
        result[key] = due
    return result
