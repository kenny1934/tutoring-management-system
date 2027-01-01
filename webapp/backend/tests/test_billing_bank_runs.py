"""Persistent bank runs against invented financial records in isolated SQLite."""
from copy import deepcopy
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import event
from sqlalchemy.engine import Engine

from billing import bank_runs
from billing.bank_results import REJECTIONS
from billing.bank_run_models import BankRun, BankRunClaim, BankRunImport, BankRunOperation, BankResultIdentity
from billing.models import BillingOperation, BillingPayment, BillingPaymentLine, BillingPreference
from models import Enrollment, SessionLog, Student
from tests.test_billing_drafts import env as draft_env
from tests.test_billing_workflow import env as workflow_env
from tests.test_billing_autopay import env as autopay_env, clone_payment_for_student
from tests.test_billing_bank_export import env as export_env, preview
from tests.test_billing_bank_results_verification import html_report, txt_report


@pytest.fixture(autouse=True)
def forbid_external_connections():
    def reject(dialect, *_args):
        assert dialect.name == 'sqlite', 'Bank run tests refuse external database connections.'
    event.listen(Engine, 'do_connect', reject)
    yield
    event.remove(Engine, 'do_connect', reject)


@pytest.fixture
def env(export_env, monkeypatch):
    from routers import billing_bank_runs
    monkeypatch.setenv('BILLING_AUTOPAY_RUN_ENABLED', 'true')
    monkeypatch.setenv('BILLING_AUTOPAY_RUN_STORAGE_ENABLED', 'true')
    monkeypatch.setattr(billing_bank_runs, 'today', lambda: date(2026, 11, 17))
    client, db, user, payment = export_env
    client.app.include_router(billing_bank_runs.router, prefix='/api')
    return client, db, user, payment


def prepared(client, *, key='prepare-native'):
    review = preview(client)
    data = {'collection_month': '2026-11', 'branch': 'MSA',
            'expected_content_hash': review['content_hash'], 'idempotency_key': key}
    response = client.post('/api/billing/autopay/runs', json=data)
    assert response.status_code == 200, response.text
    return response.json(), data


def submitted(client, run, *, key='submitted-native', batch=None):
    body = {'expected_version': run['version'], 'idempotency_key': key, 'bank_batch_no': batch}
    response = client.post(f"/api/billing/autopay/runs/{run['id']}/submitted", json=body)
    assert response.status_code == 200, response.text
    return response.json(), body


def report_for(run, *, outcomes=None, language='en', **changes):
    rows = [(r['contract_no'], r['amount'], '交易成功' if language == 'zh' else 'Successed', '')
            for r in run['export_preview']['rows']]
    if outcomes:
        rows = [(c, a, *outcomes.get(c, (s, code))) for c, a, s, code in rows]
    successful = sum((Decimal(a) for _, a, s, code in rows if s in {'Successed', '交易成功'} and not code), Decimal(0))
    failed = sum((Decimal(a) for _, a, s, code in rows if code), Decimal(0))
    count_success = sum(s in {'Successed', '交易成功'} and not code for _, _, s, code in rows)
    total = sum((Decimal(a) for _, a, _, _ in rows), Decimal(0))
    args = dict(total=format(total, '.2f'), successful=format(successful, '.2f'), failed=format(failed, '.2f'),
                success_count=count_success, failed_count=len(rows) - count_success, count=len(rows), language=language)
    args.update(changes)
    return html_report(rows, **args)


def uploaded(client, run, content):
    response = client.post(f"/api/billing/autopay/runs/{run['id']}/results",
        data={'expected_version': str(run['version'])}, files={'file': ('bank-results.xls', content, 'application/octet-stream')})
    assert response.status_code == 200, response.text
    return response.json()


def confirm(client, review, *, key='confirm-native'):
    body = {'expected_review_hash': review['review_hash'], 'idempotency_key': key}
    response = client.post(f"/api/billing/autopay/runs/{review['run_id']}/results/{review['id']}/confirm", json=body)
    return response, body


def test_preparation_claims_and_frozen_file_have_no_payment_effect(env):
    client, db, _, payment = env
    run, data = prepared(client)
    assert run['status'] == 'prepared' and run['can_submit'] and run['can_discard']
    assert not run['can_import_results'] and run['can_download']
    assert run['history'][0]['kind'] == 'prepared'
    saved = db.get(BankRun, run['id'])
    file = client.get(f"/api/billing/autopay/runs/{run['id']}/file")
    assert file.status_code == 200 and file.content == saved.workbook
    assert file.headers['x-csm-export-total'] == run['total_amount']
    assert db.query(BankRunClaim).one().payment_id == payment.id
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
    fresh = preview(client)
    assert fresh['payment_count'] == 0 and fresh['excluded_claimed_count'] == 1
    assert not fresh['can_download']
    assert client.post('/api/billing/autopay/runs', json=data).json() == run
    assert db.query(BankRun).count() == 1 and db.query(BankRunOperation).count() == 1
    assert client.post('/api/billing/autopay/export', json={
        'collection_month': '2026-11', 'branch': 'MSA', 'expected_content_hash': fresh['content_hash']}).status_code == 409


def test_discard_releases_only_unsubmitted_claim_and_invalidates_download(env):
    client, db, _, payment = env
    run, _ = prepared(client)
    body = {'expected_version': run['version'], 'idempotency_key': 'discard-one', 'reason': 'Wrong branch review.'}
    response = client.post(f"/api/billing/autopay/runs/{run['id']}/discard", json=body)
    assert response.status_code == 200, response.text
    discarded = response.json()
    assert discarded['status'] == 'discarded' and not discarded['can_download']
    assert not discarded['can_submit'] and db.query(BankRunClaim).count() == 0
    assert preview(client)['can_download'] and db.get(BillingPayment, payment.id).status == 'Pending Payment'
    assert client.get(f"/api/billing/autopay/runs/{run['id']}/file").status_code == 409
    assert client.post(f"/api/billing/autopay/runs/{run['id']}/discard", json=body).json() == discarded


def unfinished_task(client, run):
    rows = client.get('/api/billing/autopay/runs?unfinished=true').json()['runs']
    row = next(r for r in rows if r['id'] == run['id'])
    assert 'reports' not in row and 'reconciliation' not in row
    task = client.get('/api/billing/autopay/runs/' + run['id']).json()['task']
    assert row['task'] == task
    return task


def test_unfinished_run_list_excludes_discarded_runs(env):
    client, _, _, _ = env
    discarded, _ = prepared(client)
    response = client.post(f"/api/billing/autopay/runs/{discarded['id']}/discard", json={
        'expected_version': discarded['version'], 'idempotency_key': 'discard-list', 'reason': 'Test replacement.'})
    assert response.status_code == 200
    active, _ = prepared(client, key='replacement-list')
    all_runs = client.get('/api/billing/autopay/runs').json()['runs']
    assert {run['id'] for run in all_runs} == {discarded['id'], active['id']}
    unfinished = client.get('/api/billing/autopay/runs?unfinished=true').json()['runs']
    assert unfinished[0]['task']['action'] == 'upload'
    assert [run['id'] for run in unfinished] == [active['id']]


def test_submitted_is_factual_and_never_paid_or_discardable(env):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, body = submitted(client, run, batch='000004321')
    assert run['status'] == 'submitted' and run['submitted_at'] and run['can_import_results']
    assert not run['can_submit'] and not run['can_discard']
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
    assert client.post(f"/api/billing/autopay/runs/{run['id']}/submitted", json=body).json() == run
    assert client.post(f"/api/billing/autopay/runs/{run['id']}/discard", json={
        'expected_version': run['version'], 'idempotency_key': 'bad-discard', 'reason': 'Not allowed.'}).status_code == 409


def test_actual_collected_results_apply_once_and_keep_kms_followup(env, monkeypatch):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 23))
    review = uploaded(client, run, report_for(run))
    assert review['ready_count'] == 1 and review['can_confirm'] and review['recorded_count'] == 0
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
    response, body = confirm(client, review)
    assert response.status_code == 200, response.text
    recorded = response.json()
    assert recorded['recorded_count'] == 1 and recorded['ready_count'] == 0 and not recorded['can_confirm']
    paid = db.get(BillingPayment, payment.id)
    assert paid.status == 'Paid' and paid.received_method == 'autopay' and paid.payment_date == date(2026, 11, 21)
    assert not paid.receipt_reference
    for line in db.query(BillingPaymentLine).filter_by(payment_id=payment.id):
        assert db.get(Enrollment, line.enrollment_id).payment_status == 'Paid'
        assert all(s.financial_status == 'Paid' for s in db.query(SessionLog).filter_by(enrollment_id=line.enrollment_id))
    url = f"/api/billing/autopay/runs/{run['id']}/results/{review['id']}/confirm"
    assert client.post(url, json=body).json() == recorded
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 1
    current = client.get(f"/api/billing/autopay/runs/{run['id']}").json()
    assert current['status'] == 'processed' and current['latest_import']['recorded_count'] == 1
    translated = uploaded(client, current, report_for(run, language='zh'))
    assert translated['id'] == review['id'] and translated['recorded_count'] == 1
    assert db.query(BankRunImport).count() == 1 and db.query(BankResultIdentity).count() == 1


def test_stale_prepared_payment_does_not_block_upload_or_other_payments(env, monkeypatch):
    client, db, _, payment = env
    unchanged = clone_payment_for_student(db, payment, 201)
    run, _ = prepared(client)
    assert run['payment_count'] == 2
    payment.status = 'Cancelled'
    payment.version += 1
    db.commit()
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 23))
    review = uploaded(client, run, report_for(run))
    assert review['can_confirm'] and review['ready_count'] == review['review_count'] == 1
    response, _ = confirm(client, review)
    assert response.status_code == 200, response.text
    assert payment.status == 'Cancelled' and unchanged.status == 'Paid'
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 1


@pytest.mark.parametrize('change', ['cancelled', 'changed', 'paid_elsewhere'])
def test_changed_or_other_paid_source_is_held(env, monkeypatch, change):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 23))
    review = uploaded(client, run, report_for(run))
    if change == 'cancelled': payment.status = 'Cancelled'
    if change == 'changed': payment.version += 1
    if change == 'paid_elsewhere': payment.status, payment.received_method = 'Paid', 'cash'
    db.commit()
    response, _ = confirm(client, review)
    assert response.status_code == 409
    fresh = client.get(f"/api/billing/autopay/runs/{run['id']}/results/{review['id']}").json()
    assert not fresh['can_confirm'] and fresh['rows'][0]['record_status'] == 'review'
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 0


def test_rejected_result_keeps_claimed_debt_without_automatic_actions(env, monkeypatch):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 23))
    row = run['export_preview']['rows'][0]
    review = uploaded(client, run, report_for(run, outcomes={row['contract_no']: ('Rejected', 'AT0311')}))
    assert not review['can_confirm'] and review['rows'][0]['record_status'] == 'unpaid'
    assert review['rows'][0]['reject_code'] == 'AT0311'
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
    assert db.query(BankRunClaim).count() == 1 and db.query(BillingPreference).one().mandate_ready
    assert client.get(f"/api/billing/autopay/runs/{run['id']}").json()['status'] == 'needs_attention'


@pytest.mark.parametrize('change', ['future', 'invalid_date', 'wrong_batch', 'wrong_total'])
def test_global_report_conflicts_block_all_financial_changes(env, monkeypatch, change):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, _ = submitted(client, run, batch='000004321')
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 23))
    args = {}
    if change == 'future': args['date'] = '2026/11/24'
    if change == 'invalid_date': args['date'] = 'not a date'
    if change == 'wrong_batch': args['batch'] = '000099999'
    if change == 'wrong_total': args['total'] = '1.00'
    if change == 'invalid_date':
        response = client.post(f"/api/billing/autopay/runs/{run['id']}/results",
            data={'expected_version': str(run['version'])},
            files={'file': ('bank-results.xls', report_for(run, **args), 'application/octet-stream')})
        assert response.status_code == 422
        assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
        assert db.query(BillingOperation).filter_by(kind='paid').count() == 0
        return
    review = uploaded(client, run, report_for(run, **args))
    assert review['issues'] and not review['can_confirm']
    task = unfinished_task(client, run)
    assert task['action'] == 'report' and task['report_id'] == review['id']
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 0


@pytest.mark.parametrize('field', ['total_amount', 'contract_no', 'workbook'])
def test_saved_metadata_and_workbook_integrity_are_bound(env, field):
    client, db, _, _ = env
    run, _ = prepared(client)
    stored = db.get(BankRun, run['id'])
    if field == 'workbook': stored.workbook = b'not the saved workbook'
    else:
        snapshot = deepcopy(stored.export_snapshot)
        if field == 'total_amount': snapshot['total_amount'] = '1.00'
        else: snapshot['rows'][0]['contract_no'] = 'MSA0999'
        stored.export_snapshot = snapshot
    db.commit()
    detail = client.get(f"/api/billing/autopay/runs/{run['id']}").json()
    assert not detail['can_download'] and not detail['can_submit']
    assert client.get(f"/api/billing/autopay/runs/{run['id']}/file").status_code == 409


def test_storage_gates_never_query_190_when_off_and_reads_survive_write_disable(env, monkeypatch):
    client, db, _, _ = env
    run, _ = prepared(client)
    monkeypatch.setenv('BILLING_AUTOPAY_RUN_ENABLED', 'false')
    monkeypatch.setenv('BILLING_WORKFLOW_ENABLED', 'false')
    monkeypatch.setenv('BILLING_WORKFLOW_STORAGE_ENABLED', 'true')
    assert client.get('/api/billing/autopay/runs').json()['storage_available']
    detail = client.get(f"/api/billing/autopay/runs/{run['id']}").json()
    assert not detail['can_submit'] and detail['can_download']
    assert client.get(f"/api/billing/autopay/runs/{run['id']}/file").status_code == 200
    monkeypatch.setenv('BILLING_AUTOPAY_RUN_STORAGE_ENABLED', 'false')
    def no_new_schema(_conn, _cursor, sql, *_args):
        assert 'billing_bank_' not in sql.lower(), sql
    event.listen(db.bind, 'before_cursor_execute', no_new_schema)
    try:
        assert client.get('/api/billing/autopay/runs').json() == {'storage_available': False, 'writes_available': False, 'runs': []}
        assert client.get(f"/api/billing/autopay/runs/{run['id']}").status_code == 503
        assert client.get(f"/api/billing/autopay/runs/{run['id']}/file").status_code == 503
        assert preview(client)['can_download']
    finally:
        event.remove(db.bind, 'before_cursor_execute', no_new_schema)


@pytest.mark.parametrize('role,header', [('Tutor', None), ('Supervisor', None), ('Guest', None),
    ('Super Admin', 'Tutor'), ('Super Admin', 'Supervisor')])
def test_effective_role_restricts_run_reads_and_writes(env, role, header):
    client, _, user, _ = env
    run, _ = prepared(client)
    user.role = role
    headers = {'X-Effective-Role': header} if header else {}
    for path in ['/api/billing/autopay/runs', f"/api/billing/autopay/runs/{run['id']}", f"/api/billing/autopay/runs/{run['id']}/file"]:
        assert client.get(path, headers=headers).status_code == 403
    assert client.post('/api/billing/autopay/runs', headers=headers, json={
        'collection_month': '2026-11', 'branch': 'MSA', 'expected_content_hash': 'a' * 64,
        'idempotency_key': 'forbidden'}).status_code == 403


@pytest.mark.parametrize('first_uploaded', [False, True])
def test_later_students_get_separate_file_without_repeating_first_batch(env, monkeypatch, first_uploaded):
    client, db, _, original = env
    first, _ = prepared(client)
    first_bytes = client.get(f"/api/billing/autopay/runs/{first['id']}/file").content
    if first_uploaded:
        first, _ = submitted(client, first, key='upload-first', batch='000004321')
    later = clone_payment_for_student(db, original, 201)
    later.sent_at = None
    db.commit()
    for router in ['billing_autopay', 'billing_bank_runs']:
        monkeypatch.setattr(f'routers.{router}.today', lambda: date(2026, 11, 26))
    review = preview(client)
    assert review['can_download'] and review['excluded_claimed_count'] == 1
    assert [r['payment_id'] for r in review['rows']] == [later.id]
    second, _ = prepared(client, key='prepare-later')
    assert first['id'] != second['id'] and second['can_submit']
    assert [r['payment_id'] for r in second['export_preview']['rows']] == [later.id]
    assert second['filename'] != first['filename']
    assert client.get(f"/api/billing/autopay/runs/{first['id']}/file").content == first_bytes
    second, _ = submitted(client, second, key='upload-later', batch='000004322')
    assert second['status'] == 'submitted'
    assert db.query(BankRunClaim).count() == 2
    assert preview(client)['payment_count'] == 0
    assert preview(client)['excluded_claimed_count'] == 2
    assert original.status == later.status == 'Pending Payment'
    if not first_uploaded:
        assert client.get(f"/api/billing/autopay/runs/{first['id']}").json()['can_submit']
        first, _ = submitted(client, first, key='upload-first-late', batch='000004321')
    # Each result import settles only the students in its own saved file.
    second_report = report_for(second, date='2026/11/26', batch='000004322')
    wrong_run = uploaded(client, first, second_report)
    assert wrong_run['issues'] and not wrong_run['can_confirm']
    second_review = uploaded(client, second, second_report)
    response, _ = confirm(client, second_review, key='record-later')
    assert response.status_code == 200, response.text
    assert later.status == 'Paid' and original.status == 'Pending Payment'
    first = client.get(f"/api/billing/autopay/runs/{first['id']}").json()
    first_review = uploaded(client, first, report_for(first, date='2026/11/26', batch='000004321'))
    response, _ = confirm(client, first_review, key='record-first')
    assert response.status_code == 200, response.text
    assert original.status == later.status == 'Paid'
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 2


@pytest.mark.parametrize('debit_date', [date(2026, 11, 19), date(2026, 11, 26), date(2026, 12, 3)])
def test_delayed_collection_records_actual_bank_date_and_follow_up(env, monkeypatch, debit_date):
    from tests.test_billing_autopay import run as public_run
    client, db, _, payment = env
    saved, _ = prepared(client)
    payment.sent_at = datetime(2026, 11, 26, 4)
    db.commit()
    for router in ['billing_autopay', 'billing_bank_runs']:
        monkeypatch.setattr(f'routers.{router}.today', lambda: date(2026, 12, 4))
    assert client.get(f"/api/billing/autopay/runs/{saved['id']}").json()['can_submit']
    saved, _ = submitted(client, saved)
    review = uploaded(client, saved, report_for(saved, date=debit_date.strftime('%Y/%m/%d')))
    assert review['can_confirm'] and not review['issues']
    assert public_run(client)['rows'][0]['bank_run']['follow_up'] == 'record_payment'
    response, body = confirm(client, review)
    assert response.status_code == 200, response.text
    assert payment.status == 'Paid' and payment.payment_date == debit_date
    assert public_run(client)['rows'][0]['bank_run']['follow_up'] == 'recorded'
    retry = client.post(f"/api/billing/autopay/runs/{saved['id']}/results/{review['id']}/confirm", json=body)
    assert retry.json() == response.json()
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 1


def follow(client, run, action, ids=None, note=''):
    return client.post(f"/api/billing/autopay/runs/{run['id']}/follow-up", json={
        'expected_version': run['version'], 'expected_summary': run['reconciliation']['summary_hash'],
        'idempotency_key': f"{action}-{run['version']}", 'action': action,
        'payment_ids': ids or [], 'reason': note})


def test_selective_export_and_manual_transfer_preserve_mandate(env):
    client, db, _, payment = env
    later = clone_payment_for_student(db, payment, 201)
    review = preview(client, exclude_ids=[payment.id])
    assert [row['payment_id'] for row in review['rows']] == [later.id]
    data = dict(collection_month='2026-11', branch='MSA', exclude_ids=[payment.id],
                expected_content_hash=review['content_hash'], idempotency_key='save-selected')
    assert client.post('/api/billing/autopay/runs', json=data).status_code == 200
    body = dict(expected_version=payment.version, amount=payment.snapshot['review']['period']['total_fee'],
                method='bank_transfer', payment_date='2026-11-16', idempotency_key='manual-transfer')
    denied = client.post(f'/api/billing/autopay/manual/201/{later.id}', json={**body,
        'expected_version': later.version, 'idempotency_key': 'claimed-transfer'})
    assert denied.status_code == 409
    result = client.post(f'/api/billing/autopay/manual/101/{payment.id}', json=body)
    assert result.status_code == 200, result.text
    assert payment.status == 'Paid' and payment.received_method == 'bank_transfer'
    preference = db.query(BillingPreference).filter_by(account_id=payment.account_id).one()
    assert preference.mandate_ready and preference.payment_method == 'autopay'


@pytest.mark.parametrize('method', ['cash', 'bank_transfer'])
def test_manual_receipt_without_current_mandate_does_not_change_plan(env, method):
    client, db, _, payment = env
    preference = db.query(BillingPreference).filter_by(account_id=payment.account_id).one()
    preference.mandate_ready = False
    db.commit()
    body = dict(expected_version=payment.version, amount=payment.snapshot['review']['period']['total_fee'],
                method=method, payment_date='2026-11-16', idempotency_key='manual-receipt',
                note='Received at desk', receipt_reference='TEST-001')
    url = f'/api/billing/autopay/manual/101/{payment.id}'
    response = client.post(url, json=body)
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail['status'] == 'Paid' and detail['received_method'] == method
    assert detail['note'] == body['note'] and detail['receipt_reference'] == body['receipt_reference']
    assert detail['review']['period']['collection']['method'] == 'autopay'
    assert client.post(url, json=body).json() == detail
    db.refresh(preference)
    assert not preference.mandate_ready and preference.payment_method == 'autopay'


def test_reconcile_partial_reports_retry_and_close(env, monkeypatch):
    client, db, _, payment = env
    other = clone_payment_for_student(db, payment, 201)
    missing = clone_payment_for_student(db, payment, 202)
    run, _ = prepared(client)
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    url = f"/api/billing/autopay/runs/{run['id']}"
    first = deepcopy(run)
    first['export_preview']['rows'] = [row for row in run['export_preview']['rows'] if row['payment_id'] != missing.id]
    rejected = next(r for r in first['export_preview']['rows'] if r['payment_id'] == other.id)
    report = uploaded(client, run, report_for(first, outcomes={rejected['contract_no']: ('Rejected', 'AT0311')}))
    assert report['can_confirm'] and report['ready_count'] == 1
    assert unfinished_task(client, run) == {
        'action': 'record', 'count': 1, 'report_id': report['id'], 'unpaid_count': 2}
    assert confirm(client, report)[0].status_code == 200
    current = client.get(url).json()
    assert current['status'] == 'needs_attention'
    task = unfinished_task(client, run)
    assert (task['action'], task['count']) == ('unpaid', 2)
    absent = next(row for row in current['reconciliation']['rows'] if row['payment_id'] == missing.id)
    assert absent['group'] == 'unpaid' and absent['status'] == 'Missing from reports'
    assert not absent['retryable'] and not absent.get('manual_payment_version')
    body = manual_request(current)
    body['payment_ids'] = [missing.id]
    body['payment']['expected_version'] = missing.version
    assert client.post(url + '/follow-up', json=body).status_code == 409
    assert follow(client, current, 'prepare_retry', [missing.id]).status_code == 409
    result = follow(client, current, 'prepare_retry', [other.id])
    assert result.status_code == 200, result.text
    current = result.json()
    assert unfinished_task(client, run)['action'] == 'retry'
    retry_url = url + '/retry-file?version=' + str(current['version'])
    preference = db.query(BillingPreference).filter_by(account_id=other.account_id).one()
    preference.mandate_ready = False
    db.commit()
    assert client.get(retry_url).status_code == 409
    preference.mandate_ready = True
    db.commit()
    assert client.get(retry_url).content.startswith(b'PK')
    current = follow(client, current, 'submit_retry').json()
    task = unfinished_task(client, run)
    assert (task['action'], task['count']) == ('unpaid', 1)  # another contract is missing
    assert client.get(retry_url).status_code == 409
    second = deepcopy(run)
    second['export_preview']['rows'] = [row for row in run['export_preview']['rows'] if row['payment_id'] != payment.id]
    report = uploaded(client, current, report_for(second, batch='000001234', date='2026/11/24'))
    assert report['can_confirm'] and report['ready_count'] == 2
    assert confirm(client, report, key='confirm-second')[0].status_code == 200
    current = client.get(url).json()
    assert len(current['reports']) == 2 and current['reconciliation']['can_close']
    assert all(row['status'] == 'Recorded' for row in current['reconciliation']['rows'])
    assert follow(client, current, 'close', note='Checked two batches.').json()['reconciliation']['closed']
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 3


def test_two_successful_batches_hold_both_reports(env, monkeypatch):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    uploaded(client, run, report_for(run))
    url = f"/api/billing/autopay/runs/{run['id']}"
    uploaded(client, client.get(url).json(), report_for(run, batch='000001234'))
    current = client.get(url).json()
    assert all(not report['can_confirm'] for report in current['reports'])
    assert current['reconciliation']['rows'][0]['status'] == 'Possible double charge'
    assert payment.status == 'Pending Payment'


def test_posting_date_mismatch_requires_explicit_review_and_preserves_receipt(env, monkeypatch):
    client, db, _, payment = env
    run, _ = prepared(client)
    run, _ = submitted(client, run)
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    monkeypatch.setattr('routers.billing_workflow.today', lambda: date(2026, 11, 30))
    receipt = client.post(f"/api/billing/payments/{payment.id}/paid", json={
        'expected_version': payment.version, 'idempotency_key': 'independent-receipt',
        'payment_date': '2026-11-24', 'amount': payment.snapshot['review']['period']['total_fee'],
        'method': 'autopay', 'note': '手動轉帳'})
    assert receipt.status_code == 200, receipt.text
    uploaded(client, run, report_for(run))
    url = f"/api/billing/autopay/runs/{run['id']}"
    current = client.get(url).json()
    summary = current['reconciliation']
    assert summary['rows'][0]['payment_notes'] == {payment.id: '手動轉帳'}
    assert summary['can_close'] and summary['rows'][0]['needs_verification'], summary
    assert follow(client, current, 'close', note='Checked posting date.').status_code == 409
    assert summary['rows'][0]['group'] == 'dates'
    assert unfinished_task(client, run)['action'] == 'dates'
    assert follow(client, current, 'close', [payment.id], 'Needs checking').status_code == 409
    current = follow(client, current, 'verify', [payment.id], 'Verified posting date with receipt.').json()
    assert current['reconciliation']['rows'][0]['verified']
    assert unfinished_task(client, run)['action'] == 'close'
    result = follow(client, current, 'close', [payment.id], 'Verified posting date with receipt.')
    assert result.status_code == 200, result.text
    assert result.json()['reconciliation']['closed']
    assert payment.payment_date == date(2026, 11, 24)
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 1


@pytest.mark.parametrize('case', ['matching', 'different_date', 'changed'])
def test_verify_date_group_preserves_receipts_and_excludes_other_checks(env, monkeypatch, case):
    client, db, _, first = env
    second = clone_payment_for_student(db, first, 201)
    run, _ = submitted(client, prepared(client)[0])
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    monkeypatch.setattr('routers.billing_workflow.today', lambda: date(2026, 11, 30))
    for payment in (first, second):
        response = client.post(f"/api/billing/payments/{payment.id}/paid", json={
            'expected_version': payment.version, 'idempotency_key': 'receipt-' + payment.id,
            'payment_date': '2026-11-25' if case == 'different_date' and payment == second else '2026-11-24',
            'amount': payment.snapshot['review']['period']['total_fee'], 'method': 'autopay'})
        assert response.status_code == 200, response.text
    if case == 'changed':
        second.snapshot = {**second.snapshot, 'change': 'synthetic'}
        db.commit()
    uploaded(client, run, report_for(run))
    url = f"/api/billing/autopay/runs/{run['id']}"
    current = client.get(url).json()
    response = follow(client, current, 'verify', [first.id, second.id], 'Checked posting dates.')
    if case != 'matching':
        assert response.status_code == 409
        assert not db.query(BankRunOperation).filter_by(kind='verify').count()
        return
    assert response.status_code == 200, response.text
    assert all(r['verified'] for r in client.get(url).json()['reconciliation']['rows'])
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 2
    second.version += 1
    db.commit()
    verified = {r['payment_id'] for r in client.get(url).json()['reconciliation']['rows'] if r['verified']}
    assert verified == {first.id}


def test_changed_lesson_shows_tutors_and_linked_enrollment(env, monkeypatch):
    from billing.schedules import prepare_schedule_change, finish_schedule_change
    from models import Tutor

    client, db, actor, payment = env
    run, _ = submitted(client, prepared(client)[0])
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    monkeypatch.setattr('routers.billing_workflow.today', lambda: date(2026, 11, 30))
    receipt = client.post(f"/api/billing/payments/{payment.id}/paid", json={
        'expected_version': payment.version, 'idempotency_key': 'staff-receipt',
        'payment_date': '2026-11-24', 'amount': payment.snapshot['review']['period']['total_fee'],
        'method': 'autopay'})
    assert receipt.status_code == 200
    enrollment = db.query(BillingPaymentLine).filter_by(payment_id=payment.id).first().enrollment_id
    db.add(Tutor(id=923, user_email='cover@example.test', tutor_name='Cover tutor', role='Tutor'))
    db.commit()
    root = db.query(SessionLog).filter_by(enrollment_id=enrollment).first()
    makeup = SessionLog(student_id=root.student_id, enrollment_id=enrollment, tutor_id=root.tutor_id,
                        session_date=root.session_date + timedelta(days=1), time_slot=root.time_slot,
                        location=root.location, session_status='Attended (Make-up)', make_up_for_id=root.id,
                        financial_status='Paid')
    db.add(makeup)
    db.commit()
    state = prepare_schedule_change(db, enrollment)
    lesson = next(row for row in state['lessons'] if row.id == root.id)
    original = db.get(Tutor, lesson.tutor_id).tutor_name
    lesson.tutor_id = makeup.tutor_id = 923
    finish_schedule_change(db, state, actor)
    db.commit()
    uploaded(client, run, report_for(run))
    row = client.get(f"/api/billing/autopay/runs/{run['id']}").json()['reconciliation']['rows'][0]
    assert row['changed'] and enrollment in row['enrollment_ids']
    assert row['schedule_changes'] == [
        {'enrollment_id': enrollment, 'lesson_date': str(item.session_date), 'makeup': item is makeup,
         'field': 'Tutor', 'before': original, 'current': 'Cover tutor'} for item in (lesson, makeup)]
    from billing.bank_schedule_changes import schedule_changes
    expected = db.get(BankRun, run['id']).payment_evidence[payment.id]['snapshot_hash']
    assert schedule_changes(payment.snapshot, expected, [enrollment], [lesson], root.student_id) is None
    assert schedule_changes(payment.snapshot, expected, [enrollment], [lesson, makeup], -1) is None


def rejected_collection(client, monkeypatch, code='AT0311', status='Rejected'):
    run, _ = submitted(client, prepared(client)[0])
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    contract = run['export_preview']['rows'][0]['contract_no']
    uploaded(client, run, report_for(run, outcomes={contract: (status, code)}))
    return client.get(f"/api/billing/autopay/runs/{run['id']}").json()


def manual_request(run, key='record-transfer'):
    entry = run['export_preview']['rows'][0]
    return dict(action='record_manual', expected_version=run['version'], idempotency_key=key,
                expected_summary=run['reconciliation']['summary_hash'], payment_ids=[entry['payment_id']],
                payment=dict(expected_version=entry['payment_version'], amount=int(Decimal(entry['amount'])),
                             method='bank_transfer', payment_date='2026-11-26', confirmed_received=True,
                             idempotency_key=key, note='Checked at reception', receipt_reference='TEST-123'))


@pytest.mark.parametrize('method', ['cash', 'bank_transfer'])
@pytest.mark.parametrize('code', sorted(REJECTIONS))
def test_rejection_manual_payment_retains_claim_and_verifies_once(env, monkeypatch, method, code):
    client, db, _, payment = env
    run = rejected_collection(client, monkeypatch, code)
    url = f"/api/billing/autopay/runs/{run['id']}/follow-up"
    body = manual_request(run)
    body['payment']['method'] = method
    assert run['reconciliation']['rows'][0]['manual_payment_version'] == payment.version
    response = client.post(url, json=body)
    assert response.status_code == 200, response.text
    result = response.json()
    assert client.post(url, json=body).json() == result
    assert result['history'][-1]['kind'] == 'record_manual'
    row = result['reconciliation']['rows'][0]
    assert row['payment_status'] == 'Paid' and row['method'] == method and row['needs_verification']
    assert not row['retryable'] and not row.get('manual_payment_version')
    assert row['payment_notes'][payment.id] == 'Checked at reception'
    assert result['reports'][0]['rows'][0]['outcome'] == 'rejected'
    assert db.query(BankRunClaim).one().payment_id == payment.id
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 1
    assert db.get(BillingPayment, payment.id).receipt_reference == 'TEST-123'
    pref = db.query(BillingPreference).one()
    assert pref.payment_method == 'autopay' and pref.mandate_ready
    assert follow(client, run, 'prepare_retry', [payment.id]).status_code == 409
    assert follow(client, result, 'prepare_retry', [payment.id]).status_code == 409
    assert client.post(url, json=manual_request(result, 'again')).status_code == 409
    body['payment']['note'] = 'Different content'
    assert client.post(url, json=body).status_code == 409
    verified = follow(client, result, 'verify', [payment.id], 'Checked receipt').json()
    assert follow(client, verified, 'close', [payment.id], 'Reviewed').json()['reconciliation']['closed']


@pytest.mark.parametrize('stage', ['prepared', 'uploaded'])
def test_rejection_manual_payment_blocked_during_retry(env, monkeypatch, stage):
    client, db, _, payment = env
    run = rejected_collection(client, monkeypatch)
    current = follow(client, run, 'prepare_retry', [payment.id]).json()
    if stage == 'uploaded':
        current = follow(client, current, 'submit_retry').json()
    assert unfinished_task(client, run)['action'] == ('import_retry' if stage == 'uploaded' else 'retry')
    assert not current['reconciliation']['rows'][0].get('manual_payment_version')
    for snapshot in (run, current):
        response = client.post(f"/api/billing/autopay/runs/{run['id']}/follow-up", json=manual_request(snapshot))
        assert response.status_code == 409
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'


@pytest.mark.parametrize('case', ['confirmation', 'method', 'amount', 'date', 'version', 'inactive',
                                  'identity', 'stale', 'unknown', 'conflict', 'changed', 'missing_claim'])
def test_manual_collection_requires_current_single_verified_rejection(env, monkeypatch, case):
    client, db, _, payment = env
    run = rejected_collection(client, monkeypatch, 'UNRECOGNIZED' if case == 'unknown' else 'AT0063',
                              'Successed' if case == 'conflict' else 'Pending' if case == 'unknown' else 'Rejected')
    if case in ('unknown', 'conflict'):
        assert not run['reconciliation']['rows'][0].get('manual_payment_version')
    body = manual_request(run)
    if case == 'confirmation':
        body['payment']['confirmed_received'] = False
    elif case == 'method':
        body['payment']['method'] = 'autopay'
    elif case == 'amount':
        body['payment']['amount'] -= 1
    elif case == 'date':
        body['payment']['payment_date'] = '2026-12-31'
    elif case == 'version':
        body['payment']['expected_version'] += 1
    elif case == 'inactive':
        from billing.models import BillingAccount
        db.get(BillingAccount, payment.account_id).active = False
    elif case == 'identity':
        body['payment_ids'] = ['different-payment']
    elif case == 'stale':
        body['expected_summary'] = 'stale'
    elif case == 'changed':
        payment.version += 1
    elif case == 'missing_claim':
        db.query(BankRunClaim).delete()
    db.commit()
    response = client.post(f"/api/billing/autopay/runs/{run['id']}/follow-up", json=body)
    assert response.status_code in (409, 422), response.text
    assert db.get(BillingPayment, payment.id).status == 'Pending Payment'
    assert db.query(BankRunOperation).filter_by(kind='record_manual').count() == 0


def test_late_debit_after_transfer_requires_review_without_second_payment(env, monkeypatch):
    client, db, _, payment = env
    run = rejected_collection(client, monkeypatch)
    url = f"/api/billing/autopay/runs/{run['id']}"
    paid = client.post(url + '/follow-up', json=manual_request(run)).json()
    report = uploaded(client, paid, report_for(paid, batch='000001234', date='2026/11/27'))
    assert report['rows'][0]['record_status'] == 'review' and not report['can_confirm']
    assert confirm(client, report)[0].status_code == 409
    latest = client.get(url).json()
    assert not latest['reconciliation']['can_close']
    assert not latest['reconciliation']['rows'][0]['retryable']
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 1
    assert db.get(BillingPayment, payment.id).received_method == 'bank_transfer'


@pytest.mark.parametrize('action', ['record_manual', 'prepare_retry'])
def test_previously_unrecognised_failure_allows_either_existing_action(env, monkeypatch, action):
    client, db, _, payment = env
    run = rejected_collection(client, monkeypatch, 'NEWCODE', '交易失敗')
    imported = db.query(BankRunImport).one()
    saved = deepcopy(imported.report)
    saved['rows'][0].update(outcome='unknown', reason='Check the bank result')
    imported.report = saved
    db.commit()
    url = f"/api/billing/autopay/runs/{run['id']}"
    current = client.get(url).json()
    row = current['reconciliation']['rows'][0]
    assert row['retryable'] and row['manual_payment_version'] == payment.version
    assert current['task']['action'] == 'unpaid'
    contract = current['export_preview']['rows'][0]['contract_no']
    repeated = uploaded(client, current, report_for(current, outcomes={contract: ('交易失敗', 'NEWCODE')}))
    assert repeated['id'] == imported.id and repeated['rows'][0]['outcome'] == 'rejected'
    assert db.query(BankRunImport).one().report == saved
    if action == 'record_manual':
        response = client.post(url + '/follow-up', json=manual_request(current))
        assert response.status_code == 200, response.text
        assert db.get(BillingPayment, payment.id).received_method == 'bank_transfer'
        assert follow(client, response.json(), 'prepare_retry', [payment.id]).status_code == 409
    else:
        response = follow(client, current, 'prepare_retry', [payment.id])
        assert response.status_code == 200, response.text
        assert response.json()['reconciliation']['retry_file']['payment_count'] == 1
        assert client.post(url + '/follow-up', json=manual_request(response.json())).status_code == 409


def direct_receipt(client, payment, stage):
    info = client.get(f'/api/billing/payments/{payment.id}').json()
    assert info['receipt_bank_file']['stage'] == stage
    return (f'/api/billing/autopay/manual/101/{payment.id}',
            dict(expected_version=payment.version, amount=info['review']['period']['total_fee'],
                 method='bank_transfer', payment_date='2026-11-16', idempotency_key='direct-receipt',
                 bank_file=info['receipt_bank_file']))


@pytest.mark.parametrize('last', [True, False])
def test_direct_receipt_replaces_only_prepared_file_once(env, last):
    client, db, _, payment = env
    other = None if last else clone_payment_for_student(db, payment, 201)
    old, _ = prepared(client)
    url, body = direct_receipt(client, payment, 'prepared')
    assert body['bank_file']['removes_file'] is last
    bad = client.post(url, json={**body, 'amount': 1})
    assert bad.status_code in (400, 422)
    assert db.get(BankRun, old['id']).status == 'prepared'
    assert db.query(BankRunClaim).count() == old['payment_count']
    paid = client.post(url, json=body)
    assert paid.status_code == 200, paid.text
    assert client.post(url, json=body).json() == paid.json()
    assert payment.received_method == 'bank_transfer'
    assert db.get(BankRun, old['id']).status == 'discarded'
    assert client.get(f"/api/billing/autopay/runs/{old['id']}/file").status_code == 409
    assert db.get(BankRunClaim, payment.id) is None
    assert db.query(BankRun).count() == (1 if last else 2)
    if other:
        replacement = db.get(BankRun, db.get(BankRunClaim, other.id).run_id)
        assert replacement.status == 'prepared'
        assert client.get(f'/api/billing/autopay/runs/{replacement.id}').json()['replaces_run_id'] == old['id']
        assert replacement.content_hash != old['content_hash']
        assert replacement.export_snapshot['payment_count'] == 1
        assert replacement.export_snapshot['rows'][0]['payment_id'] == other.id
        assert replacement.export_snapshot['total_amount'] == replacement.export_snapshot['rows'][0]['amount']
        assert client.get(f'/api/billing/autopay/runs/{replacement.id}/file').status_code == 200
        assert other.status == 'Pending Payment'


def test_submitted_transfer_keeps_evidence_and_only_holds_paid_contract(env, monkeypatch):
    client, db, _, payment = env
    other = clone_payment_for_student(db, payment, 201)
    run, _ = prepared(client)
    url, body = direct_receipt(client, payment, 'prepared')
    run, _ = submitted(client, run)
    assert client.post(url, json=body).status_code == 409
    url, body = direct_receipt(client, payment, 'submitted')
    assert client.post(url, json=body).status_code == 200
    assert db.get(BankRunClaim, payment.id).run_id == run['id']
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 23))
    run = client.get(f"/api/billing/autopay/runs/{run['id']}").json()
    review = uploaded(client, run, report_for(run))
    assert review['can_confirm'] and review['ready_count'] == review['review_count'] == 1
    assert confirm(client, review)[0].status_code == 200
    assert payment.received_method == 'bank_transfer' and other.received_method == 'autopay'
    assert db.query(BillingOperation).filter_by(kind='paid').count() == 2


@pytest.mark.parametrize('retry', [True, False])
def test_rejected_direct_receipt_removes_retry(env, monkeypatch, retry):
    monkeypatch.setattr('routers.billing_workflow.today', lambda: date(2026, 11, 30))
    client, db, _, payment = env
    run = rejected_collection(client, monkeypatch)
    if retry:
        run = follow(client, run, 'prepare_retry', [payment.id]).json()
    url, data = direct_receipt(client, payment, 'retry' if retry else 'rejected')
    response = client.post(url, json=data)
    assert response.status_code == 200, response.text
    current = client.get(f"/api/billing/autopay/runs/{run['id']}").json()['reconciliation']
    assert not current['retry_file'] and not current['rows'][0]['retryable']


def test_direct_receipt_cannot_override_collected_result(env, monkeypatch):
    client, db, _, payment = env
    run, _ = submitted(client, prepared(client)[0])
    url, body = direct_receipt(client, payment, 'submitted')
    monkeypatch.setattr('routers.billing_bank_runs.today', lambda: date(2026, 11, 30))
    monkeypatch.setattr('routers.billing_workflow.today', lambda: date(2026, 11, 30))
    report = uploaded(client, run, report_for(run))
    assert report['can_confirm']
    info = client.get(f'/api/billing/payments/{payment.id}').json()
    assert info['batch_action_issue'] and not info.get('receipt_bank_file')
    assert client.post(url, json=body).status_code == 409
    assert payment.status == 'Pending Payment'


def test_direct_receipt_requires_admin_even_after_review(env):
    client, db, actor, payment = env
    run, _ = prepared(client)
    url, body = direct_receipt(client, payment, 'prepared')
    actor.role = 'Super Admin'
    headers = {'X-Effective-Role': 'Supervisor'}
    info = client.get(f'/api/billing/payments/{payment.id}', headers=headers)
    assert info.status_code == 200 and not info.json().get('receipt_bank_file')
    assert client.post(url, json=body, headers=headers).status_code == 403
    assert payment.status == 'Pending Payment'
    assert db.get(BankRunClaim, payment.id).run_id == run['id']
