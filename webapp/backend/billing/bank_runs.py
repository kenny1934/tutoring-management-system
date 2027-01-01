"""Immutable bank-run history and explicit, atomic result reconciliation."""
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal
import hashlib
import os
from uuid import uuid4

from models import Student, Tutor
from .bank_schedule_changes import schedule_changes
from . import workflow
from .autopay import BAD_EVIDENCE
from .bank_export import bank_amount, preview_export, workbook_bytes
from .bank_export_schemas import BankExportIssue, BankExportPreview
from .bank_results import _row as normalise_result_row, reviewed_report
from .bank_run_models import BankRun, BankRunClaim, BankRunImport, BankResultIdentity, BankRunOperation
from .bank_run_schemas import Reconciliation, ReconciliationRow, RunDetail, RunHistory, RunSummary, RunTask, ResultReview, ResultRow
from .calculator import BillingPolicy
from .drafts import DraftConflict, DraftNotFound, digest, utc
from .models import BillingAccount, BillingOperation, BillingPayment, utc_now
from .schemas import BillingPaidRequest, ReceiptBankFile

POLICY = BillingPolicy()


def _flag(name):
    return os.getenv(name, '').strip().lower() in {'1', 'true', 'yes', 'on'}


def storage_enabled():
    return workflow.workflow_storage_enabled() and (_flag('BILLING_AUTOPAY_RUN_STORAGE_ENABLED') or _flag('BILLING_AUTOPAY_RUN_ENABLED'))


def writes_enabled():
    return storage_enabled() and workflow.workflow_enabled() and _flag('BILLING_AUTOPAY_RUN_ENABLED')


def claimed_payments(db, payment_ids):
    if not storage_enabled() or not payment_ids:
        return {}
    return dict(db.query(BankRunClaim.payment_id, BankRunClaim.run_id).filter(
        BankRunClaim.payment_id.in_(payment_ids)).all())


def _issue(code, message, student_id=None):
    return BankExportIssue(code=code, message=message, student_id=student_id)


def _actor(actor):
    return (actor.tutor_name or str(actor.id))[:100]


def _payload(kind, target, data, actor):
    return digest({'kind': kind, 'target': target, 'actor': actor.id, 'data': data.model_dump(mode='json')})


def _replay(db, actor, key, payload_hash, model):
    row = db.query(BankRunOperation).filter_by(actor_id=actor.id, idempotency_key=key).with_for_update().first()
    if row:
        if row.payload_hash != payload_hash:
            raise DraftConflict('This request key was used for another action. Refresh before continuing.')
        return model.model_validate(row.result)
    return None


def _audit(db, run, actor, kind, result, *, key=None, payload_hash=None):
    now = utc_now()
    if hasattr(result, 'history'):
        result.history.append(RunHistory(kind=kind, actor_name=_actor(actor), created_at=utc(now)))
    db.add(BankRunOperation(run_id=run.id, actor_id=actor.id, actor_name=_actor(actor),
        idempotency_key=key, payload_hash=payload_hash or digest({'kind': kind, 'run': run.id}),
        kind=kind, result=result.model_dump(mode='json') if hasattr(result, 'model_dump') else result, created_at=now))
    db.flush()


def find_run(db, run_id):
    if not storage_enabled():
        raise DraftConflict('Saved Autopay runs are not available yet.')
    run = db.query(BankRun).filter_by(id=str(run_id)).first()
    if run is None:
        raise DraftNotFound('Autopay run not found.')
    return run


def _preview(run):
    try:
        return BankExportPreview.model_validate(run.export_snapshot)
    except BAD_EVIDENCE:
        raise DraftConflict('The saved bank file details need review.') from None


def _lock_students(db, ids):
    ids = sorted(set(ids))
    if ids:
        db.query(Student.id).filter(Student.id.in_(ids)).order_by(Student.id).with_for_update().all()
        db.query(BillingAccount.id).filter(BillingAccount.student_id.in_(ids)).order_by(
            BillingAccount.student_id, BillingAccount.id).with_for_update().all()


def _lock_run(db, run_id):
    # Discover immutable ownership, then restart before taking the same student
    # and account locks used by teaching/payment operations. Never lock the run
    # before its students: a result confirmation also calls the payment service.
    initial = find_run(db, run_id)
    ids = [row.student.id for row in _preview(initial).rows]
    db.rollback()
    _lock_students(db, ids)
    run = db.query(BankRun).filter_by(id=str(run_id)).populate_existing().with_for_update().first()
    if run is None:
        raise DraftNotFound('Autopay run not found.')
    return run


def summary(run):
    preview = _preview(run)
    return RunSummary(id=run.id, replaces_run_id=preview.replaces_run_id, version=run.version, status=run.status,
        collection_month=run.collection_month, branch=run.branch, filename=preview.filename,
        payment_count=preview.payment_count, total_amount=preview.total_amount, content_hash=run.content_hash,
        created_at=utc(run.created_at), created_by_name=run.created_by_name,
        submitted_at=utc(run.submitted_at) if run.submitted_at else None,
        submitted_by_name=run.submitted_by_name, bank_batch_no=run.bank_batch_no,
        discarded_at=utc(run.discarded_at) if run.discarded_at else None,
        discard_reason=run.discard_reason, latest_import_id=run.latest_import_id)


def _file_issues(run):
    preview = _preview(run)
    if (hashlib.sha256(run.workbook).hexdigest() != run.file_sha256
            or digest({'export': run.export_snapshot, 'payments': run.payment_evidence}) != run.export_sha256
            or preview.content_hash != run.content_hash or not preview.can_download
            or preview.branch != run.branch or preview.collection_month != run.collection_month
            or preview.payment_count != len(preview.rows)):
        return [_issue('SAVED_FILE_CHANGED', 'The saved bank file needs review.')]
    return []


class _RunEvidence:
    """Payment evidence shared by one run's reports and reconciliation in a single read."""
    def __init__(self, db, frozen):
        from .autopay import _payment_evidence
        ids = [part.payment_id for row in frozen.rows for part in row.parts()]
        self.payments = {p.id: p for p in db.query(BillingPayment).filter(BillingPayment.id.in_(ids))}
        self.lines, self.claims, self.sessions = _payment_evidence(db, ids)
        self.owners = claimed_payments(db, ids)
        self.accounts = db.query(BillingAccount.id, BillingAccount.student_id, BillingAccount.academic_start,
            BillingAccount.active).filter(BillingAccount.id.in_({p.account_id for p in self.payments.values()})).all()
        self.student_ids = {a.id: a.student_id for a in self.accounts}
        self.operations = recorded_payment_operations(db, [p.id for p in self.payments.values() if p.status == 'Paid'])


def _review_run(db, run, *, as_of, policy):
    imports = db.query(BankRunImport).filter_by(run_id=run.id).order_by(
        BankRunImport.created_at, BankRunImport.id).all() if run.latest_import_id else []
    if not imports:
        return [], None, None
    evidence = _RunEvidence(db, _preview(run))
    reports = [review_result(db, run, item, as_of=as_of, policy=policy, evidence=evidence) for item in imports]
    latest = next((review for review in reports if review.id == run.latest_import_id), None)
    reconciliation = reconcile(db, run, reports, policy=policy, evidence=evidence)
    return reports, latest, reconciliation


def _next_task(run, issues, reports, latest, reconciliation):
    """Navigation hint only. All financial actions still require fresh evidence."""
    if run.status in ('processed', 'discarded'):
        return None
    if issues or (run.latest_import_id and not latest):
        return RunTask(action='review')
    if not reconciliation:
        if run.status == 'prepared':
            return RunTask(action='upload')
        return RunTask(action='import' if run.submitted_at and run.status == 'submitted' else 'review')

    pending = [row for row in reconciliation.rows if not row.verified]
    unpaid = sum(row.group == 'unpaid' for row in pending)
    blocked = next((report for report in reports if report.issues), None)
    if blocked:
        return RunTask(action='report', report_id=blocked.id, unpaid_count=unpaid)
    ready = next((report for report in reports if report.ready_count), None)
    if ready:
        return RunTask(action='record', count=ready.ready_count, report_id=ready.id, unpaid_count=unpaid)
    if reconciliation.retry_file and not reconciliation.retry_submitted:
        return RunTask(action='retry', unpaid_count=unpaid)
    if unpaid:
        return RunTask(action='unpaid', count=unpaid)
    if reconciliation.retry_file:
        # A retry may cover only part of a collection. Keep other work visible.
        if all(row.group in ('retry', 'recorded') for row in pending):
            return RunTask(action='import_retry')
        return RunTask(action='review')
    if reconciliation.can_close and not reconciliation.closed:
        for group in ('check', 'dates', 'cancelled'):
            count = sum(row.group == group and row.needs_verification for row in pending)
            if count:
                return RunTask(action=group, count=count)
        if all(row.payment_status in ('Paid', 'Cancelled') and
               (not row.needs_verification or row.verified) for row in reconciliation.rows):
            return RunTask(action='close')
    return RunTask(action='review')


def unfinished_summary(db, run, *, as_of, policy=POLICY):
    result = summary(run)
    result.task = _next_task(run, _file_issues(run), *_review_run(db, run, as_of=as_of, policy=policy))
    return result


def detail(db, run, *, as_of, policy=POLICY):
    issues = _file_issues(run)
    reports, latest, reconciliation = _review_run(db, run, as_of=as_of, policy=policy)
    task = _next_task(run, issues, reports, latest, reconciliation)
    history = [RunHistory(payment_ids=row.result.get('payment_ids', []), note=row.result.get('note'), kind=row.kind, actor_name=row.actor_name, created_at=utc(row.created_at))
               for row in db.query(BankRunOperation).filter_by(run_id=run.id).order_by(BankRunOperation.id).all()]
    return RunDetail(**summary(run).model_dump(), task=task, export_preview=_preview(run), issues=issues,
        can_submit=writes_enabled() and run.status == 'prepared' and not issues,
        can_discard=writes_enabled() and run.status == 'prepared' and not run.submitted_at,
        can_download=not issues and run.status != 'discarded', can_import_results=writes_enabled() and bool(run.submitted_at)
        and run.status != 'discarded' and not (reconciliation and (reconciliation.closed or
            (reconciliation.retry_file and not reconciliation.retry_submitted))),
        latest_import=latest, reports=reports, reconciliation=reconciliation, history=history)


def create_run(db, data, actor, *, as_of, holidays, policy=POLICY):
    if not writes_enabled():
        raise DraftConflict('Saving Autopay runs is not enabled yet.')
    if data.combine_ids and not data.family_informed:
        raise DraftConflict('Confirm that the family was informed of the combined amount.')
    payload_hash = _payload('prepared', None, data, actor)
    # Callers may have read the holiday calendar while preparing arguments.
    # Begin the financial snapshot only after the ownership locks below.
    db.rollback()
    # Use locking discovery reads before the first consistent financial read.
    # Lock profile-branch students directly. A nonlocking account subquery in
    # this SELECT would establish an older MySQL snapshot before waiting for
    # a student lock. Unknown branches can block either complete preview.
    from sqlalchemy import or_
    ids = [sid for sid, in db.query(Student.id).filter(
        or_(Student.home_location == data.branch, Student.home_location.is_(None),
            Student.home_location.notin_(['MSA', 'MSB']))).order_by(Student.id).with_for_update().all()]
    _lock_students(db, ids)
    replay = _replay(db, actor, data.idempotency_key, payload_hash, RunDetail)
    if replay:
        return replay
    month = date.fromisoformat(data.collection_month + '-01')
    preview = preview_export(db, as_of=as_of, month=month, branch=data.branch, holidays=holidays, policy=policy, selection=data)
    preview.choices = []
    if preview.content_hash != data.expected_content_hash:
        raise DraftConflict('The export changed. Refresh and review it before saving the run.')
    if not preview.can_download:
        raise ValueError('Resolve the bank file checks before saving the run.')
    return _save_prepared(db, preview, actor, as_of=as_of, policy=policy,
                          key=data.idempotency_key, payload_hash=payload_hash)


def _save_prepared(db, preview, actor, *, as_of, policy, key=None, payload_hash=None):
    run = BankRun(id=str(uuid4()), version=1, status='prepared', branch=preview.branch,
        collection_month=preview.collection_month, content_hash=preview.content_hash,
        export_snapshot=preview.model_dump(mode='json'), workbook=workbook_bytes(preview),
        payment_evidence={p.id: {'snapshot_hash': digest(p.snapshot),
                               'collection': p.snapshot['review']['period']['collection']}
                          for p in db.query(BillingPayment).filter(
            BillingPayment.id.in_([p.payment_id for r in preview.rows for p in r.parts()])).all()},
        created_by=actor.id, created_by_name=_actor(actor))
    run.file_sha256 = hashlib.sha256(run.workbook).hexdigest()
    run.export_sha256 = digest({'export': run.export_snapshot, 'payments': run.payment_evidence})
    db.add(run)
    db.flush()
    for row in preview.rows:
        for part in row.parts():
            db.add(BankRunClaim(payment_id=part.payment_id, run_id=run.id))
    db.flush()
    result = detail(db, run, as_of=as_of, policy=policy)
    _audit(db, run, actor, 'prepared', result, key=key, payload_hash=payload_hash)
    return result


def _without_payment(source, payment_id, *, retry=False):
    """Keep the reviewed selection and other fees, including parts of a combined debit."""
    updated = source.model_copy(deep=True)
    rows = []
    for row in updated.rows:
        parts = [a for a in row.allocations if a.payment_id != payment_id]
        if len(parts) != len(row.allocations):
            if not parts:
                continue
            row.payment_id, row.payment_version = parts[-1].payment_id, parts[-1].payment_version
            row.amount = format(sum(Decimal(a.amount) for a in parts), '.2f')
            row.allocations = [] if len(parts) == 1 and parts[0].method == 'autopay' else parts
        elif row.payment_id == payment_id:
            continue
        rows.append(row)
    if not rows:
        return None
    updated.rows = rows
    updated.payment_count = len(rows)
    updated.total_amount = format(sum(Decimal(r.amount) for r in rows), '.2f')
    updated.content_hash = digest({'previous': source.content_hash, 'removed': payment_id,
                                   'rows': [r.model_dump(mode='json') for r in rows]})
    prefix = 'autopay-retry' if retry else 'autopay-updated'
    updated.filename = f'{prefix}-{source.branch}-{source.collection_month}-{updated.content_hash[:12]}.xlsx'
    return updated


def _receipt_file(db, run, payment, info, *, as_of, policy):
    # Only relax the file hold. Account, amount, schedule and ownership checks still apply.
    if (not writes_enabled() or info.batch_action_issue != workflow.BANK_FILE_HOLD
            or info.review_issues or payment.status != 'Pending Payment'
            or info.review.period.collection.method != 'autopay' or _file_issues(run)
            or claimed_payments(db, [payment.id]).get(payment.id) != run.id):
        return None, None
    frozen = _preview(run)
    entry = next((r for r in frozen.rows if any(p.payment_id == payment.id for p in r.parts())), None)
    if not entry or entry.student.id != info.student_id:
        return None, None
    part = next(p for p in entry.parts() if p.payment_id == payment.id)
    if (part.payment_version != payment.version or Decimal(part.amount) != info.review.period.total_fee
            or run.payment_evidence.get(payment.id, {}).get('snapshot_hash') != digest(payment.snapshot)):
        return None, None
    stage, file = 'submitted', None
    if run.status == 'prepared' and not run.submitted_at:
        stage, file = 'prepared', frozen
    elif not run.submitted_at or run.status in {'processed', 'discarded'}:
        return None, None
    elif run.latest_import_id:
        reports, _, summary = _review_run(db, run, as_of=as_of, policy=policy)
        if (not summary or summary.closed or any(report.issues for report in reports)
                or any(row.contract_no == entry.contract_no and row.outcome == 'collected'
                       for report in reports for row in report.rows)):
            return None, None
        if summary.retry_file and any(r.payment_id == entry.payment_id for r in summary.retry_file.rows):
            if not summary.retry_submitted:
                stage, file = 'retry', summary.retry_file
        elif any(r.payment_id == entry.payment_id and r.status == 'Rejected' for r in summary.rows):
            stage = 'rejected'
    return ReceiptBankFile(run_id=run.id, version=run.version, stage=stage,
                           removes_file=bool(file and len(file.rows) == 1 and len(entry.parts()) == 1)), file


def receipt_detail(db, payment, *, as_of, policy):
    info = workflow.payment_detail(db, payment)
    if info.batch_action_issue == workflow.BANK_FILE_HOLD and writes_enabled():
        owner = claimed_payments(db, [payment.id]).get(payment.id)
        if owner:
            info.receipt_bank_file, _ = _receipt_file(db, find_run(db, owner), payment, info,
                                                     as_of=as_of, policy=policy)
    return info


def record_direct_receipt(db, student_id, payment_id, data, actor, *, as_of, policy):
    # Acquire all owners in the same order as submit, import and retry. A replay
    # may refer to a retired file, so use the reviewed id and recheck ownership after replay.
    run = _lock_run(db, data.bank_file.run_id) if data.bank_file else None
    return workflow.mutate_payment(db, student_id, payment_id, data, actor, kind='paid',
        as_of=as_of, policy=policy, guard_collection=True, bank_override=True, receipt_run=run)


def apply_direct_receipt(db, run, payment, info, data, actor, *, as_of, policy):
    context, file = _receipt_file(db, run, payment, info, as_of=as_of, policy=policy)
    if not context or context != data.bank_file:
        raise DraftConflict('The bank file changed. Reopen the payment before recording it.')
    evidence = {'payment_ids': [payment.id], 'method': data.method, 'version': payment.version + 1}
    run.version += 1
    if context.stage == 'prepared':
        replacement = _without_payment(file, payment.id)
        ids = [part.payment_id for row in file.rows for part in row.parts()]
        if claimed_payments(db, ids) != dict.fromkeys(ids, run.id):
            raise DraftConflict('Review the bank file before recording payment.')
        run.status, run.discarded_at = 'discarded', utc_now()
        run.discard_reason = 'Direct payment recorded. Do not upload this file.'
        db.query(BankRunClaim).filter_by(run_id=run.id).delete(synchronize_session=False)
        if replacement:
            # Never silently include changed payments in a replacement workbook.
            saved = {p.payment_id: p for r in replacement.rows for p in r.parts()}
            others = db.query(BillingPayment).filter(BillingPayment.id.in_(saved)).all()
            if len(others) != len(saved) or any(
                    p.status != 'Pending Payment' or p.version != saved[p.id].payment_version
                    or digest(p.snapshot) != run.payment_evidence.get(p.id, {}).get('snapshot_hash')
                    for p in others):
                raise DraftConflict('Other payments changed. Review the bank file before recording payment.')
            replacement.replaces_run_id = run.id
            new = _save_prepared(db, replacement, actor, as_of=as_of, policy=policy)
            evidence['replacement_id'] = new.id
        _audit(db, run, actor, 'discarded', evidence)
    elif context.stage == 'retry':
        replacement = _without_payment(file, payment.id, retry=True)
        if replacement:
            _audit(db, run, actor, 'prepare_retry', {
                'file': replacement.model_dump(mode='json'),
                'payment_ids': [row.payment_id for row in replacement.rows],
                'known': [i for i, in db.query(BankRunImport.id).filter_by(run_id=run.id)]})
        else:
            _audit(db, run, actor, 'discard_retry', evidence)
    _audit(db, run, actor, 'record_manual', evidence)


def change_run(db, run_id, data, actor, *, kind, as_of, policy=POLICY):
    if not writes_enabled():
        raise DraftConflict('Changing Autopay runs is not enabled yet.')
    run = _lock_run(db, run_id)
    payload_hash = _payload(kind, run.id, data, actor)
    replay = _replay(db, actor, data.idempotency_key, payload_hash, RunDetail)
    if replay:
        return replay
    if run.version != data.expected_version:
        raise DraftConflict('This run changed. Refresh before continuing.')
    if kind == 'submitted':
        if run.status != 'prepared' or run.submitted_at:
            raise DraftConflict('Only a prepared file can be recorded as uploaded.')
        # Submission records an upload that already happened. Reconcile
        # current payment changes against the bank report when it arrives.
        if _file_issues(run):
            raise DraftConflict('Review the saved file before recording bank upload.')
        run.submitted_at, run.submitted_by_name = utc_now(), _actor(actor)
        run.bank_batch_no, run.status = data.bank_batch_no, 'submitted'
    elif kind == 'discarded':
        if run.status != 'prepared' or run.submitted_at:
            raise DraftConflict('Only an unsubmitted prepared run can be discarded.')
        run.status, run.discarded_at, run.discard_reason = 'discarded', utc_now(), data.reason
        db.query(BankRunClaim).filter_by(run_id=run.id).delete(synchronize_session=False)
    else:
        raise ValueError('Unknown run action.')
    run.version += 1
    db.flush()
    result = detail(db, run, as_of=as_of, policy=policy)
    _audit(db, run, actor, kind, result, key=data.idempotency_key, payload_hash=payload_hash)
    return result


def _result_import(db, run, import_id):
    result = db.query(BankRunImport).filter_by(id=str(import_id), run_id=run.id).first()
    if result is None:
        raise DraftNotFound('Bank result review not found.')
    return result


def _paid_key(import_id, payment_id):
    return digest({'bank_import': import_id, 'payment': payment_id})


def recorded_payment_operations(db, payment_ids):
    operations = defaultdict(list)
    if payment_ids:
        for operation in db.query(BillingOperation).filter(
                BillingOperation.payment_id.in_(payment_ids), BillingOperation.kind == 'paid'):
            operations[operation.payment_id].append(operation)
    return operations


def matches_recorded_collection(payment, saved, debit_date, imported, operations):
    if (payment.status != 'Paid' or payment.received_method != 'autopay'
            or payment.payment_date != debit_date
            or payment.received_amount != Decimal(saved.amount)):
        return False
    key = _paid_key(imported.id, payment.id)
    applications = imported.applied or {}
    if not isinstance(applications, dict):
        return False
    operations = [op for op in operations if op.account_id == payment.account_id]
    if payment.id in applications:
        applied = applications[payment.id]
        return (isinstance(applied, dict) and applied.get('operation_key') == key
                and applied.get('payment_date') == debit_date.isoformat() and applied.get('amount') == saved.amount
                and isinstance(applied.get('version'), int)
                and saved.payment_version < applied['version'] <= payment.version
                and any(op.idempotency_key == key for op in operations))
    if any(op.idempotency_key == key for op in operations):
        return False  # An import's own audit evidence cannot fall back to an independent match.
    return any(
        isinstance(op.result, dict) and op.result.get('id') == payment.id
        and op.result.get('status') == 'Paid' and op.result.get('received_method') == 'autopay'
        and op.result.get('payment_date') == debit_date.isoformat()
        and isinstance(op.result.get('version'), int)
        and saved.payment_version < op.result['version'] <= payment.version
        for op in operations
    )


def _subset(report, frozen):
    expected = {r.contract_no: r.amount for r in frozen.rows}
    return bool(report.get('rows')) and all(raw['contract_no'] in expected and
        expected[raw['contract_no']] == raw['amount'] for raw in report['rows'])


def review_result(db, run, imported, *, as_of, policy=POLICY, evidence=None):
    if not storage_enabled():
        raise DraftConflict('Saved Autopay runs are not available yet.')
    from .autopay import _shape
    from .schemas import BillingDraftReview
    report = reviewed_report(imported.report)
    frozen = _preview(run)
    issues = [BankExportIssue.model_validate(i) for i in report.get('issues', [])]
    issues.extend(_file_issues(run))
    if not run.submitted_at or run.status == 'discarded':
        issues.append(_issue('RUN_NOT_SUBMITTED', 'Record the bank upload before reviewing its results.'))
    try:
        debit_date = date.fromisoformat(report['debit_date'])
    except (ValueError, TypeError, KeyError):
        debit_date = None
        issues.append(_issue('DEBIT_DATE', 'Check the bank debit date.'))
    if debit_date:
        if debit_date > as_of:
            issues.append(_issue('FUTURE_DEBIT_DATE', 'The bank debit date cannot be in the future.'))
        # The saved run identifies the collection. A delayed bank debit may
        # fall outside the suggested dates or in the following month.
    if report.get('currency') != 'MOP':
        issues.append(_issue('CURRENCY', 'This bank file requires MOP results.'))
    others = db.query(BankRunImport).filter(BankRunImport.run_id == run.id, BankRunImport.id != imported.id).all()
    # A second submission can have its own batch number. An explicitly supplied
    # first batch still needs to be present before accepting further batches.
    anchors = [other for other in others if not other.report.get('issues')
               and other.report.get('bank_batch_no') == run.bank_batch_no
               and other.report.get('account_fingerprint') == report.get('account_fingerprint')
               and _subset(other.report, frozen)]
    reserved = {r.import_id for r in db.query(BankResultIdentity).filter_by(run_id=run.id)}
    if any(other.id in reserved and other.report.get('account_fingerprint') != report.get('account_fingerprint')
           for other in others):
        issues.append(_issue('BANK_ACCOUNT', 'The receiving account differs from the earlier submission.'))
    if run.bank_batch_no and report.get('bank_batch_no') != run.bank_batch_no and not anchors:
        issues.append(_issue('BANK_BATCH', 'The bank batch number differs from the recorded upload.'))
    duplicates = {raw['contract_no'] for other in others if other.bank_identity_hash != imported.bank_identity_hash
                  and not other.report.get('issues') and _subset(other.report, frozen)
                  for raw in other.report['rows'] if raw['outcome'] == 'collected'}
    identity = db.query(BankResultIdentity).filter_by(bank_identity_hash=imported.bank_identity_hash).first()
    if any(other.bank_identity_hash == imported.bank_identity_hash and other.report_hash != imported.report_hash
           and not other.report.get('issues') and _subset(other.report, frozen) for other in others):
        issues.append(_issue('BATCH_CONFLICT', 'Two different reports refer to the same bank batch.'))
    if identity and identity.run_id != run.id:
        issues.append(_issue('BANK_REPORT_REUSE', 'This bank batch already belongs to another run.'))
    elif identity and identity.report_hash != imported.report_hash:
        issues.append(_issue('BANK_REPORT_CONFLICT', 'This bank batch has different previously saved results.'))
    saved_by_contract = {row.contract_no: row for row in frozen.rows}
    actual_rows = report.get('rows', [])
    contracts = [row.get('contract_no', '') for row in actual_rows]
    if len(set(contracts)) != len(contracts):
        issues.append(_issue('DUPLICATE_CONTRACT', 'The bank report repeats a contract number.'))
    if not contracts or not set(contracts).issubset(saved_by_contract):
        issues.append(_issue('CONTRACT_SET', 'The report contains a contract outside this saved run.'))
    if (report.get('payment_count') != len(contracts)
            or sum(Decimal(r['amount']) for r in actual_rows) != Decimal(report['total_amount'])):
        issues.append(_issue('RUN_TOTAL', 'The bank count or total differs from the saved file.'))
    for raw in actual_rows:
        saved = saved_by_contract.get(raw.get('contract_no'))
        if saved and raw.get('amount') != saved.amount:
            issues.append(_issue('ROW_AMOUNT', 'A bank amount differs from the saved file.', saved.student.id))
    evidence = evidence or _RunEvidence(db, frozen)
    payments, accounts, owners = evidence.payments, evidence.student_ids, evidence.owners
    lines, claims, sessions = evidence.lines, evidence.claims, evidence.sessions
    rows = []
    def check_part(saved, raw, expected_method):
        payment = payments.get(saved.payment_id) if saved else None
        outcome = raw.get('outcome', 'unknown')
        row = ResultRow(contract_no=raw.get('contract_no', ''), amount=raw.get('amount', ''),
            raw_status=raw.get('raw_status', ''), reject_code=raw.get('reject_code', ''),
            outcome=outcome, reason=raw.get('reason', ''), record_status='review',
            student=saved.student if saved else None, payment_id=saved.payment_id if saved else None,
            payment_version=payment.version if payment else None)
        if not saved:
            row.reason = 'Contract not found in this saved file'
        elif raw.get('amount') != saved.amount:
            row.reason = 'Amount differs from the saved file'
        elif (payment is None or accounts.get(payment.account_id) != saved.student.id
              or owners.get(saved.payment_id) != run.id):
            row.reason = 'The saved payment is missing or belongs to another student'
        else:
            try:
                review = BillingDraftReview.model_validate(payment.snapshot['review'])
                valid = (_shape(review, saved.student.id, policy)
                         and digest(payment.snapshot) == (run.payment_evidence or {}).get(payment.id, {}).get('snapshot_hash')
                         and review.period.collection.method == expected_method
                         and format(bank_amount(review.period.total_fee), '.2f') == saved.amount
                         and not workflow.payment_integrity(db, payment, review, lines[payment.id],
                             preloaded_claims=claims[payment.id], preloaded_sessions=sessions[payment.id]))
            except BAD_EVIDENCE:
                valid = False
            if (valid and not issues and outcome == 'collected'
                    and matches_recorded_collection(payment, saved, debit_date, imported, evidence.operations[payment.id])):
                row.record_status = 'recorded'
                row.reason = ('Payment already recorded from this bank result' if payment.id in (imported.applied or {})
                              else 'Bank result matches an existing Autopay payment')
            elif payment.status == 'Paid' and outcome == 'collected':
                row.reason = 'Payment is already marked paid. Check it against the bank result'
            elif not valid or payment.version != saved.payment_version or payment.status != 'Pending Payment':
                row.reason = 'The payment changed. Review it before recording the bank result'
            elif Decimal(saved.amount) != Decimal(saved.amount).to_integral_value():
                row.reason = 'This fee amount needs manual review'
            elif outcome == 'collected':
                row.record_status = 'ready'
                row.reason = 'Collected by the bank'
            elif outcome == 'rejected':
                row.record_status = 'unpaid'
            else:
                row.record_status = 'review'
        return row

    for raw in actual_rows:
        saved = saved_by_contract.get(raw['contract_no'])
        if not saved or not saved.allocations or raw['amount'] != saved.amount:
            row = check_part(saved, raw, 'autopay')
        else:
            checks = [check_part(part, {**raw, 'amount': part.amount}, allocation.method)
                      for part, allocation in zip(saved.parts(), saved.allocations)]
            row = checks[-1].model_copy(update={'amount': saved.amount, 'allocations': saved.allocations})
            if (len({part.record_status for part in checks}) != 1
                    or sum(Decimal(a.amount) for a in saved.allocations) != Decimal(saved.amount)):
                row.record_status, row.reason = 'review', 'Check every payment in this combined deduction.'
        if raw['contract_no'] in duplicates and raw['outcome'] == 'collected':
            row.record_status, row.reason = 'review', 'Possible double charge. Two reports show a successful debit.'
        rows.append(row)
    # Deterministic ordering and hashes make the displayed review the exact
    # optimistic confirmation boundary, including changed source evidence.
    rows.sort(key=lambda row: row.contract_no)
    issues.sort(key=lambda issue: (issue.code, issue.student_id or 0, issue.message))
    ready = [row for row in rows if row.record_status == 'ready']
    recorded = [row for row in rows if row.record_status == 'recorded']
    ready_amount = format(sum((Decimal(row.amount) for row in ready), Decimal('0.00')), '.2f')
    recorded_amount = format(sum((Decimal(row.amount) for row in recorded), Decimal('0.00')), '.2f')
    values = dict(id=imported.id, run_id=run.id, run_version=run.version,
        source_format=report.get('source_format', ''), bank_batch_no=report.get('bank_batch_no', ''),
        debit_date=debit_date, currency=report.get('currency', ''), report_hash=imported.report_hash,
        payment_count=report.get('payment_count', 0), total_amount=report.get('total_amount'),
        success_count=report.get('success_count', 0), successful_amount=report.get('successful_amount'),
        failed_count=report.get('failed_count', 0), failed_amount=report.get('failed_amount'),
        ready_count=len(ready), ready_amount=ready_amount, recorded_count=len(recorded), recorded_amount=recorded_amount,
        review_count=sum(r.record_status == 'review' for r in rows), rows=rows, issues=issues,
        can_confirm=writes_enabled() and bool(ready) and not issues)
    values['review_hash'] = digest({**values, 'rows': [r.model_dump(mode='json') for r in rows],
                                   'issues': [i.model_dump(mode='json') for i in issues]})
    return ResultReview(**values)


def upload_results(db, run_id, report, expected_version, actor, *, as_of, policy=POLICY):
    if not writes_enabled():
        raise DraftConflict('Importing bank results is not enabled yet.')
    run = _lock_run(db, run_id)
    if not run.submitted_at or run.status == 'discarded':
        raise DraftConflict('Record the actual bank upload before importing results.')
    if db.query(BankRunOperation.id).filter_by(run_id=run.id, kind='closed').first():
        raise DraftConflict('This collection was closed.')
    last_retry = db.query(BankRunOperation.kind).filter(BankRunOperation.run_id == run.id,
        BankRunOperation.kind.in_(['prepare_retry', 'submit_retry', 'discard_retry'])
        ).order_by(BankRunOperation.id.desc()).first()
    if last_retry and last_retry.kind == 'prepare_retry':
        raise DraftConflict('Confirm upload or discard the prepared retry before importing results.')
    same = db.query(BankRunImport).filter_by(run_id=run.id, report_hash=report['report_hash']).first()
    if same:
        return review_result(db, run, same, as_of=as_of, policy=policy)
    if run.version != expected_version:
        raise DraftConflict('This run changed. Refresh before uploading results.')
    imported = BankRunImport(id=str(uuid4()), run_id=run.id, bank_identity_hash=report['bank_identity_hash'],
        report_hash=report['report_hash'], report=report, applied={}, created_by_name=_actor(actor))
    db.add(imported)
    db.flush()
    checked = review_result(db, run, imported, as_of=as_of, policy=policy)
    # A report with wrong contracts, dates or totals must not reserve its bank
    # identity against the correct run. Valid held statuses can still be saved.
    identity = db.query(BankResultIdentity).filter_by(bank_identity_hash=imported.bank_identity_hash).with_for_update().first()
    if not checked.issues and identity is None:
        db.add(BankResultIdentity(bank_identity_hash=imported.bank_identity_hash,
            run_id=run.id, import_id=imported.id, report_hash=imported.report_hash))
    run.latest_import_id = imported.id
    run.version += 1
    if not checked.issues and not run.bank_batch_no:
        run.bank_batch_no = checked.bank_batch_no
    if checked.payment_count != _preview(run).payment_count or checked.issues or any(row.record_status in {'review', 'unpaid'} for row in checked.rows):
        run.status = 'needs_attention'
    elif checked.rows and all(row.record_status == 'recorded' for row in checked.rows):
        run.bank_batch_no = run.bank_batch_no or checked.bank_batch_no
        run.status = 'processed'
    db.flush()
    result = review_result(db, run, imported, as_of=as_of, policy=policy)
    _audit(db, run, actor, 'results_uploaded', result)
    return result


def confirm_results(db, run_id, import_id, data, actor, *, as_of, policy=POLICY):
    if not writes_enabled():
        raise DraftConflict('Recording bank results is not enabled yet.')
    run = _lock_run(db, run_id)
    payload_hash = _payload('results_recorded', str(import_id), data, actor)
    replay = _replay(db, actor, data.idempotency_key, payload_hash, ResultReview)
    if replay:
        return replay
    imported = _result_import(db, run, import_id)
    review = review_result(db, run, imported, as_of=as_of, policy=policy)
    if review.review_hash != data.expected_review_hash:
        raise DraftConflict('The bank result review changed. Refresh and review it before confirming.')
    if db.query(BankRunOperation.id).filter_by(run_id=run.id, kind='closed').first():
        raise DraftConflict('This collection was closed.')
    if not review.can_confirm:
        raise DraftConflict('Resolve the bank result checks before recording payments.')
    identity = db.query(BankResultIdentity).filter_by(bank_identity_hash=imported.bank_identity_hash).with_for_update().first()
    if identity is not None and (identity.run_id != run.id or identity.report_hash != imported.report_hash):
        raise DraftConflict('This bank batch has already been saved with different results or another run.')
    if identity is None:
        db.add(BankResultIdentity(bank_identity_hash=imported.bank_identity_hash, run_id=run.id,
                                 import_id=imported.id, report_hash=imported.report_hash))
        db.flush()
    applications = dict(imported.applied or {})
    for row in sorted((r for r in review.rows if r.record_status == 'ready'), key=lambda r: (r.student.id, r.payment_id)):
        for part in row.allocations or [row]:
            data_paid = BillingPaidRequest(expected_version=part.payment_version,
                idempotency_key=_paid_key(imported.id, part.payment_id), payment_date=review.debit_date,
                amount=int(Decimal(part.amount)), method='autopay')
            paid = workflow.mutate_payment(db, row.student.id, part.payment_id, data_paid, actor,
                kind='paid', as_of=as_of, policy=policy, bank_override=bool(row.allocations))
            applications[part.payment_id] = {'version': paid.version, 'payment_date': review.debit_date.isoformat(),
                                            'amount': part.amount, 'operation_key': data_paid.idempotency_key}
    imported.applied = applications
    run.bank_batch_no = run.bank_batch_no or review.bank_batch_no
    run.version += 1
    db.flush()
    result = review_result(db, run, imported, as_of=as_of, policy=policy)
    run.status = ('processed' if result.payment_count == _preview(run).payment_count and not result.issues and all(row.record_status == 'recorded' for row in result.rows)
                  else 'needs_attention')
    db.flush()
    result = review_result(db, run, imported, as_of=as_of, policy=policy)
    _audit(db, run, actor, 'results_recorded', result, key=data.idempotency_key, payload_hash=payload_hash)
    return result


def reconcile(db, run, reports, *, policy=POLICY, evidence=None):
    """Count each contract once, even when a rejection is followed by a retry."""
    from .schemas import BillingDraftReview
    frozen = _preview(run)
    evidence = evidence or _RunEvidence(db, frozen)
    payments, student_ids, owners = evidence.payments, evidence.student_ids, evidence.owners
    lines, claims, sessions = evidence.lines, evidence.claims, evidence.sessions
    active_accounts = {a.id for a in evidence.accounts if a.active and a.academic_start == policy.academic_start}
    outcomes = defaultdict(list)
    dates = defaultdict(list)
    reports_clear = bool(reports) and not any(report.issues for report in reports)
    for report in reports:
        if not report.issues:
            for row in report.rows:
                outcomes[row.contract_no].append(row)
                if row.outcome == 'collected':
                    dates[row.contract_no].append(report.debit_date)
    last = db.query(BankRunOperation).filter(BankRunOperation.run_id == run.id,
        BankRunOperation.kind.in_(['prepare_retry', 'submit_retry', 'discard_retry', 'closed'])
        ).order_by(BankRunOperation.id.desc()).first()
    closed = bool(last and last.kind == 'closed')
    retry = None
    submitted = False
    if last and last.kind in ('prepare_retry', 'submit_retry'):
        retry = BankExportPreview.model_validate(last.result['file'])
        submitted = last.kind == 'submit_retry'
        if submitted:
            # A previous rejection cannot be reused to authorise a second retry.
            returned = {r.payment_id for report in reports if not report.issues
                        and report.id not in last.result['known'] for r in report.rows}
            if all(row.payment_id in returned for row in retry.rows):
                retry = None
                submitted = False
    pending = {row.payment_id for row in retry.rows} if retry else set()
    applied = [value or {} for value, in db.query(BankRunImport.applied).filter_by(run_id=run.id)]
    # A later report or a changed receipt requires another review.
    verified = {}
    for operation in db.query(BankRunOperation).filter_by(run_id=run.id, kind='verify').order_by(BankRunOperation.id):
        if operation.result.get('known') == [report.id for report in reports]:
            verified.update(operation.result.get('checks', {}))
    rows = []
    can_close = not retry and not closed and not any(report.issues for report in reports)
    for saved in frozen.rows:
        matches = outcomes[saved.contract_no]
        successes = [r for r in matches if r.outcome == 'collected']
        statuses = {payments[p.payment_id].status if p.payment_id in payments else 'Missing' for p in saved.parts()}
        payment_status = next(iter(statuses)) if len(statuses) == 1 else 'Mixed'
        settled = payment_status in ('Paid', 'Cancelled')
        retryable = False
        if len(successes) > 1:
            status = 'Possible double charge'
            can_close = False
        elif successes:
            status = {'recorded': 'Recorded', 'ready': 'Ready to record'}.get(
                successes[0].record_status, 'Check payment against bank')
            if status != 'Recorded':
                # Independently entered receipts may carry the posting date.
                # Acknowledgement preserves both dates and never settles a bill.
                if payment_status != 'Paid' or any(payments[part.payment_id].received_method != 'autopay'
                        or part.payment_id in item for part in saved.parts() for item in applied):
                    can_close = False
        elif saved.payment_id in pending:
            status = 'Awaiting retry results' if submitted else 'Retry file prepared'
        elif not matches:
            status = 'Missing from reports'
        elif any(row.outcome != 'rejected' for row in matches):
            status = 'Check bank outcome'
        else:
            status = 'Rejected'
            retryable = (not settled and not retry and not closed and reports_clear
                         and all(row.record_status == 'unpaid' for row in matches))
        if not settled:
            can_close = False
        receipts = []
        payment_notes = {}
        enrollment_ids = []
        differences = []
        changed = False
        for part in saved.parts():
            payment = payments.get(part.payment_id)
            if (not payment or student_ids.get(payment.account_id) != saved.student.id
                    or owners.get(part.payment_id) != run.id):
                can_close = False
                continue
            if payment.status == 'Paid':
                if payment.note and payment.note.strip():
                    payment_notes[part.payment_id] = payment.note
                receipts.append(f"{payment.received_method} · {payment.payment_date} · {payment.received_amount}")
                try:
                    review = BillingDraftReview.model_validate(payment.snapshot['review'])
                    if (not payment.payment_date or payment.received_amount != Decimal(part.amount)
                            or review.student.id != saved.student.id or review.period.total_fee != Decimal(part.amount)
                            or workflow.payment_integrity(db, payment, review, lines[payment.id],
                                preloaded_claims=claims[payment.id], preloaded_sessions=sessions[payment.id])):
                        can_close = False
                        status = 'Check amount or enrolment'
                    elif digest(payment.snapshot) != run.payment_evidence.get(payment.id, {}).get('snapshot_hash'):
                        changed = True
                        linked = [line.enrollment_id for line, enrollment, _ in lines[payment.id]
                                  if enrollment.student_id == saved.student.id]
                        enrollment_ids.extend(linked)
                        try:
                            changes = schedule_changes(payment.snapshot, run.payment_evidence.get(payment.id, {}).get('snapshot_hash'),
                                                       linked, sessions[payment.id], saved.student.id)
                        except BAD_EVIDENCE:
                            changes = None
                        if changes is None or differences is None:
                            differences = None
                        else:
                            differences.extend(changes)
                except BAD_EVIDENCE:
                    can_close = False
                    status = 'Check payment details'
        main = payments.get(saved.payment_id)
        group = 'check'
        if status == 'Recorded':
            group = 'recorded'
        elif status == 'Ready to record':
            group = 'ready'
        elif payment_status == 'Cancelled' and not successes:
            group = 'cancelled'
        elif payment_status == 'Pending Payment' and (
                status == 'Rejected' or (status == 'Missing from reports' and reports_clear)):
            # A missing contract is unpaid, but only a rejection can authorise a retry.
            group = 'unpaid'
        elif saved.payment_id in pending and not successes:
            group = 'retry'
        elif (status == 'Check payment against bank' and payment_status == 'Paid'
              and main and main.received_method == 'autopay' and main.payment_date
              and len(successes) == 1 and main.payment_date != dates[saved.contract_no][0]
              and not saved.allocations and not any(main.id in item for item in applied)):
            group = 'dates'
        row = ReconciliationRow(payment_id=saved.payment_id, payment_status=payment_status,
            enrollment_ids=enrollment_ids, schedule_changes=differences if changed else None,
            status=status, group=group, changed=changed, method=main.received_method if main else None,
            payment_date=main.payment_date if main else None, retryable=retryable,
            receipts=receipts, payment_notes=payment_notes, debit_dates=dates[saved.contract_no],
            needs_verification=settled and status != 'Recorded')
        # "unpaid" evidence already checks the owner, claim, version, snapshot,
        # amount and enrollment integrity. Recheck the raw status as well.
        if (retryable and group == 'unpaid' and not saved.allocations and main
                and main.account_id in active_accounts and not changed
                and matches and all(normalise_result_row(
                    r.contract_no, r.amount, r.raw_status, r.reject_code)['outcome'] == 'rejected' for r in matches)):
            row.manual_payment_version = main.version
            row.coupon_value = main.coupon_value or 0
        row.verified = closed or verified.get(saved.payment_id) == _check_key(row, payments)
        rows.append(row)
    tutor_changes = [change for row in rows for change in row.schedule_changes or [] if change.field == 'Tutor']
    if tutor_changes:
        ids = {int(value) for change in tutor_changes for value in (change.before, change.current) if value.isdecimal()}
        names = {str(key): name for key, name in db.query(Tutor.id, Tutor.tutor_name).filter(Tutor.id.in_(ids))}
        for change in tutor_changes:
            change.before = names.get(change.before) or f'Tutor #{change.before}'
            change.current = names.get(change.current) or f'Tutor #{change.current}'
    return Reconciliation(rows=rows, can_close=can_close, closed=closed, retry_file=retry,
        retry_submitted=submitted, note=last.result.get('note') if closed else None,
        summary_hash=digest({'reviews': [r.review_hash for r in reports],
                             'rows': [r.model_dump(mode='json') for r in rows],
                             'payments': sorted((p.id, p.version, p.status) for p in payments.values())}))


def _check_key(row, payments):
    payment = payments.get(row.payment_id)
    evidence = row.model_dump(mode='json', exclude={'verified', 'enrollment_ids', 'schedule_changes'})
    if not row.payment_notes:
        evidence.pop('payment_notes')  # Preserve checks from before notes were displayed.
    return digest({'row': evidence,
                   'version': payment.version if payment else None})


def follow_up(db, run_id, data, actor, *, as_of, holidays, policy=POLICY):
    if not writes_enabled():
        raise DraftConflict('Changing bank runs is not enabled.')
    run = _lock_run(db, run_id)
    payload = _payload(data.action, run.id, data, actor)
    prior = db.query(BankRunOperation).filter_by(actor_id=actor.id, idempotency_key=data.idempotency_key).first()
    if prior:
        if prior.payload_hash != payload:
            raise DraftConflict('This action key was already used.')
        return detail(db, run, as_of=as_of, policy=policy)
    current = detail(db, run, as_of=as_of, policy=policy)
    summary = current.reconciliation
    if (not summary or summary.closed or current.issues or run.version != data.expected_version
            or summary.summary_hash != data.expected_summary or not run.submitted_at):
        raise DraftConflict('Refresh the collection and review the current payments.')
    evidence = {'note': data.reason.strip(), 'known': [report.id for report in current.reports]}
    action = data.action
    if action != 'record_manual' and data.payment is not None:
        raise DraftConflict('Choose one payment action.')
    if action == 'record_manual':
        if not data.payment or len(data.payment_ids) != 1 or data.payment.idempotency_key != data.idempotency_key:
            raise DraftConflict('Review one rejected payment at a time.')
        payment_id = data.payment_ids[0]
        row = next((r for r in summary.rows if r.payment_id == payment_id), None)
        entry = next((r for r in current.export_preview.rows if r.payment_id == payment_id), None)
        if (not row or not entry or row.manual_payment_version != data.payment.expected_version
                or Decimal(entry.amount) != data.payment.amount or run.status == 'discarded'):
            raise DraftConflict('Refresh the bank results before recording this payment.')
        # The run and its student accounts are locked. Retain the bank claim
        # and the original report so later imports can surface a second debit.
        paid = workflow.mutate_payment(db, entry.student.id, payment_id, data.payment, actor,
            kind='paid', as_of=as_of, policy=policy, bank_override=True)
        evidence.update(payment_ids=[payment_id], method=paid.received_method, version=paid.version)
        run.status = 'needs_attention'
    elif action == 'verify':
        ids = set(data.payment_ids)
        chosen = [row for row in summary.rows if row.payment_id in ids]
        if (not summary.can_close or not chosen or len(ids) != len(chosen)
                or any(row.verified or not row.needs_verification for row in chosen)):
            raise DraftConflict('Review the current payments before verifying them.')
        if len(chosen) > 1 and (any(row.group != 'dates' or row.changed for row in chosen)
                or len({(tuple(r.debit_dates), r.payment_date) for r in chosen}) != 1):
            raise DraftConflict('Only matching date differences can be verified together.')
        if not data.reason.strip():
            raise DraftConflict('Explain what you verified.')
        payments = {p.id: p for p in db.query(BillingPayment).filter(BillingPayment.id.in_(ids))}
        evidence['payment_ids'] = sorted(ids)
        evidence['checks'] = {r.payment_id: _check_key(r, payments) for r in chosen}
        evidence['reviewed_rows'] = [r.model_dump(mode='json', exclude={'payment_notes'}) for r in chosen]
    elif action == 'close':
        exceptions = {r.payment_id for r in summary.rows if r.needs_verification}
        if (not summary.can_close or not data.reason.strip() or set(data.payment_ids) != exceptions
                or any(r.needs_verification and not r.verified for r in summary.rows)):
            raise DraftConflict('Check each payment and enter a note before closing.')
        evidence['payment_ids'] = sorted(exceptions)
        evidence['versions'] = dict(db.query(BillingPayment.id, BillingPayment.version).filter(
            BillingPayment.id.in_(exceptions)).all())
        evidence['reviewed_rows'] = [row.model_dump(mode='json', exclude={'payment_notes'}) for row in summary.rows]
        # Reserve historical batches that pre-date support for split reports.
        for report in current.reports:
            item = _result_import(db, run, report.id)
            if not db.get(BankResultIdentity, item.bank_identity_hash):
                db.add(BankResultIdentity(bank_identity_hash=item.bank_identity_hash, run_id=run.id,
                                          import_id=item.id, report_hash=item.report_hash))
        run.status, action = 'processed', 'closed'
    elif action == 'prepare_retry':
        ids = set(data.payment_ids)
        if not ids or not ids <= {row.payment_id for row in summary.rows if row.retryable}:
            raise DraftConflict('Only verified failed deductions can be retried.')
        retry = current.export_preview.model_copy(deep=True)
        retry.rows = [row for row in retry.rows if row.payment_id in ids]
        validate_retry(db, current, retry, as_of=as_of, holidays=holidays, policy=policy)
        retry.payment_count = len(retry.rows)
        retry.total_amount = format(sum(Decimal(row.amount) for row in retry.rows), '.2f')
        retry.content_hash = digest({'run': run.id, 'version': run.version, 'ids': sorted(ids)})
        retry.filename = f'autopay-retry-{run.branch}-{run.collection_month}-{retry.content_hash[:12]}.xlsx'
        evidence['file'] = retry.model_dump(mode='json')
        evidence['payment_ids'] = sorted(ids)
        run.status = 'needs_attention'
    else:
        if not summary.retry_file or summary.retry_submitted:
            raise DraftConflict('There is no prepared retry to update.')
        evidence['file'] = summary.retry_file.model_dump(mode='json')
        evidence['payment_ids'] = [row.payment_id for row in summary.retry_file.rows]
    run.version += 1
    _audit(db, run, actor, action, evidence, key=data.idempotency_key, payload_hash=payload)
    return detail(db, run, as_of=as_of, policy=policy)


def validate_retry(db, current, retry, *, as_of, holidays, policy=POLICY):
    """Revalidate at download too. A verified rejection can go stale after preparation."""
    saved = {r.payment_id: r for r in current.export_preview.rows}
    if any(report.issues for report in current.reports):
        raise DraftConflict('Resolve the bank report checks before retrying.')
    for row in retry.rows:
        history = [r for report in current.reports for r in report.rows if r.payment_id == row.payment_id]
        if (row != saved.get(row.payment_id) or not history
                or any(r.record_status != 'unpaid' or r.outcome != 'rejected' for r in history)):
            raise DraftConflict('The collection changed. Check the bank results before retrying.')
    from .autopay import build_autopay_run
    from .bank_export import contract_number
    raw = build_autopay_run(db, as_of=as_of, month=date.fromisoformat(current.collection_month + '-01'),
                             holidays=holidays, policy=policy)
    live = {r.payment_id: r for r in raw}
    for row in retry.rows:
        now = live.get(row.payment_id)
        if (not now or contract_number(now.student) != row.contract_no or not now.mandate_ready
                or now.recorded_payment_method != 'autopay'
                or (now.stage != 'ready' and not (row.allocations and
                    {r.code for r in now.reasons} == {'OUTSTANDING_PAYMENT'}))):
            raise DraftConflict('Review current bank authorisation and enrolment before retrying.')
