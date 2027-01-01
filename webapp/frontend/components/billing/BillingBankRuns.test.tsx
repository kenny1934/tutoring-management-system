import { BillingBankReconciliation } from './BillingBankReconciliation';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingAutopayExport, BillingBankFileDialog } from './BillingAutopayExport';
import { BillingBankResults } from './BillingBankResults';
import { formatShortDate } from '@/lib/formatters';
import type { BillingAutopayExportPreview, BillingBankResultReview, BillingBankRunDetail } from '@/types/billing';

const mocks = vi.hoisted(() => ({ payment: vi.fn(), auth: vi.fn(), bankFollowUp: vi.fn(), recordAutopayTransfer: vi.fn(), bankRuns: vi.fn(), autopayExportPreview: vi.fn(), autopayExport: vi.fn(), saveBankRun: vi.fn(), bankRun: vi.fn(), bankRunFile: vi.fn(), submitBankRun: vi.fn(), discardBankRun: vi.fn(), previewBankResult: vi.fn(), bankResult: vi.fn(), confirmBankResult: vi.fn(), download: vi.fn(), copy: vi.fn(), busy: vi.fn(), version: vi.fn(), refresh: vi.fn(), changed: vi.fn(), invalidate: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: mocks.auth }));
vi.mock('@/lib/billing-api', () => ({ billingAPI: mocks }));
vi.mock('@/lib/geometry-utils', () => ({ downloadBlob: mocks.download }));
vi.mock('@/lib/hooks', () => ({ invalidateCaches: mocks.invalidate }));
vi.mock('@/lib/hooks/useSummerPreGradeWindow', () => ({ useSummerPreGradeWindow: () => false }));
vi.mock('./BillingPayments', () => ({ BillingPayments: () => <div>Exact payment details</div> }));

function preview(): BillingAutopayExportPreview {
  return { collection_month: '2026-11', branch: 'MSA', payment_count: 1, total_amount: '1600.00', content_hash: 'a'.repeat(64), filename: `autopay-MSA-2026-11-${'a'.repeat(12)}.xlsx`, issues: [], can_download: true, rows: [{ payment_id: 'payment-one', payment_version: 2, contract_no: 'MSA02100', amount: '1600.00', student: { id: 4, student_name: 'Synthetic Student', school_student_id: '2100', home_location: 'MSA', grade: 'F1', is_staff_referral: false } }] };
}
function run(overrides: Partial<BillingBankRunDetail> = {}): BillingBankRunDetail {
  const file = preview();
  return { id: 'run-one', version: 1, status: 'prepared', collection_month: file.collection_month, branch: file.branch, filename: file.filename, payment_count: file.payment_count, total_amount: file.total_amount!, content_hash: file.content_hash, created_at: '2026-11-20T08:00:00Z', created_by_name: 'Synthetic Admin', export_preview: file, issues: [], can_submit: true, can_discard: true, can_download: true, can_import_results: false, latest_import: null, history: [{ kind: 'prepared', actor_name: 'Synthetic Admin', created_at: '2026-11-20T08:00:00Z' }], ...overrides };
}
function submitted(): BillingBankRunDetail { return run({ status: 'submitted', version: 2, submitted_at: '2026-11-20T09:00:00Z', bank_batch_no: '00012', can_submit: false, can_discard: false, can_import_results: true }); }
function review(overrides: Partial<BillingBankResultReview> = {}): BillingBankResultReview {
  return { id: 'result-one', run_id: 'run-one', run_version: 3, source_format: 'html_en', bank_batch_no: '00012', debit_date: '2026-11-20', currency: 'MOP', report_hash: 'b'.repeat(64), review_hash: 'c'.repeat(64), payment_count: 1, total_amount: '1600.00', success_count: 1, successful_amount: '1600.00', failed_count: 0, failed_amount: '0.00', ready_count: 1, ready_amount: '1600.00', recorded_count: 0, recorded_amount: '0.00', review_count: 0, issues: [], rows: [{ contract_no: 'MSA02100', amount: '1600.00', raw_status: 'Successed', reject_code: '', outcome: 'collected', reason: 'Ready to record.', student: preview().rows[0].student, payment_id: 'payment-one', payment_version: 2, record_status: 'ready' }], can_confirm: true, ...overrides };
}
function file(headers: Record<string, string> = {}) { const value = preview(); return new Response(new Uint8Array([80, 75, 3, 4]), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${value.filename}"`, 'X-CSM-Export-Total': '1600.00', 'X-CSM-Export-Count': '1', 'X-CSM-Export-Hash': value.content_hash, ...headers } }); }
function show() { return render(<BillingAutopayExport collectionMonth="2026-11" defaultBranch="MSA" />); }
async function open() { fireEvent.click(screen.getByRole('button', { name: 'Bank file' })); return screen.findByRole('dialog', { name: 'Bank file & results' }); }
async function ready() { await waitFor(() => expect(screen.getByRole('button', { name: 'Save and download' })).toBeEnabled()); }
async function openHistory(value = run()) {
  mocks.bankRuns.mockResolvedValue({ storage_available: true, writes_available: true, runs: [value] }); mocks.bankRun.mockResolvedValue(value);
  show(); await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Run history (1)' }));
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(value.filename) }));
  return screen.findByRole('region', { name: 'Saved bank run' });
}
function results(value = submitted()) { return render(<BillingBankResults run={value} canWrite disabled={false} onBusyChange={mocks.busy} onRunVersion={mocks.version} onRunRefresh={mocks.refresh} />); }
function chooseFile() { if (!screen.queryByLabelText('Bank result file')) fireEvent.click(screen.getByRole('button', { name: 'Import another file' })); const value = new File(['synthetic report'], 'results.xls', { type: 'application/vnd.ms-excel' }); fireEvent.change(screen.getByLabelText('Bank result file'), { target: { files: [value] } }); return value; }

beforeEach(() => {
  for (const value of Object.values(mocks)) value.mockReset();
  mocks.auth.mockReturnValue({ user: { id: 1 }, effectiveRole: 'Admin', isAdmin: true, isReadOnly: false });
  mocks.bankRuns.mockResolvedValue({ storage_available: true, writes_available: true, runs: [] });
  mocks.autopayExportPreview.mockResolvedValue(preview()); mocks.saveBankRun.mockResolvedValue(run()); mocks.bankRunFile.mockImplementation(() => Promise.resolve(file())); mocks.previewBankResult.mockResolvedValue(review());
  mocks.copy.mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.copy } });
});

describe('saved bank file lifecycle', () => {
  it('saves the exact reviewed scope before downloading its immutable file and keeps the verified copy total', async () => {
    show(); const dialog = await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    const snapshot = await screen.findByRole('region', { name: 'Downloaded bank file' });
    expect(within(dialog).getByText(/Upload the file in the bank portal/)).toBeInTheDocument();
    expect(mocks.saveBankRun).toHaveBeenCalledWith({ collection_month: '2026-11', branch: 'MSA', expected_content_hash: preview().content_hash, idempotency_key: expect.any(String) }, expect.any(AbortSignal));
    expect(mocks.bankRunFile).toHaveBeenCalledWith('run-one', expect.any(AbortSignal)); expect(mocks.autopayExport).not.toHaveBeenCalled();
    expect(mocks.saveBankRun.mock.invocationCallOrder[0]).toBeLessThan(mocks.bankRunFile.mock.invocationCallOrder[0]);
    expect(within(snapshot).getByText('1600.00')).toBeInTheDocument(); expect(screen.getAllByText(preview().filename)).toHaveLength(1); expect(screen.getByRole('button', { name: 'Run history' })).toBeEnabled();
    fireEvent.click(within(snapshot).getByRole('button', { name: 'Copy total' })); await within(dialog).findByText('Total copied.'); expect(mocks.copy).toHaveBeenCalledWith('1600.00');
    expect(mocks.submitBankRun).not.toHaveBeenCalled(); expect(mocks.confirmBankResult).not.toHaveBeenCalled();
  });

  it('directs staff to the replacement workbook after a direct receipt', async () => {
    const saved = await openHistory(run({ replaces_run_id: 'old-run' }));
    fireEvent.click(within(saved).getByRole('button', { name: 'Download updated file' }));
    await screen.findByRole('region', { name: 'Downloaded bank file' });
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(within(saved).getByRole('button', { name: 'Mark as uploaded' })).toBeEnabled();
  });

  it('retains a saved run for re-download when the attachment headers fail verification', async () => {
    mocks.bankRunFile.mockResolvedValueOnce(file({ 'X-CSM-Export-Total': '1600.01' })); show(); await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    const saved = await screen.findByRole('region', { name: 'Saved bank run' }); await within(saved).findByRole('alert');
    expect(mocks.download).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Copy total' })).not.toBeInTheDocument();
    fireEvent.click(within(saved).getByRole('button', { name: 'Download Excel' })); await screen.findByRole('region', { name: 'Downloaded bank file' });
    expect(mocks.saveBankRun).toHaveBeenCalledOnce(); expect(mocks.download).toHaveBeenCalledOnce();
  });

  it('does not download a saved response that differs from the reviewed file hash', async () => {
    const different = preview(); different.content_hash = 'b'.repeat(64); different.filename = `autopay-MSA-2026-11-${'b'.repeat(12)}.xlsx`;
    mocks.saveBankRun.mockResolvedValueOnce(run({ content_hash: different.content_hash, filename: different.filename, export_preview: different })); show(); await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    await screen.findByText('Could not verify the saved file against this preview. Refresh the preview.'); expect(mocks.bankRunFile).not.toHaveBeenCalled(); expect(mocks.download).not.toHaveBeenCalled();
  });

  it('reuses the save idempotency key after an interrupted response', async () => {
    mocks.saveBankRun.mockRejectedValueOnce(new Error('Connection interrupted.')); show(); await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    await screen.findByText('Connection interrupted.'); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    await screen.findByRole('region', { name: 'Saved bank run' }); expect(mocks.saveBankRun.mock.calls[0][0]).toEqual(mocks.saveBankRun.mock.calls[1][0]);
  });

  it('requires a new review after a changed Ready set and never automatically resubmits', async () => {
    mocks.saveBankRun.mockRejectedValueOnce(Object.assign(new Error('Changed.'), { status: 409 })); show(); await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    await screen.findByText('Ready payments changed. Refresh the preview.'); expect(screen.getByRole('button', { name: 'Save and download' })).toBeDisabled(); expect(mocks.bankRunFile).not.toHaveBeenCalled(); expect(mocks.saveBankRun).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh preview' })); await ready(); expect(mocks.saveBankRun).toHaveBeenCalledOnce();
  });

  it('does not bypass unavailable saved-run writes with the old export endpoint', async () => {
    mocks.bankRuns.mockResolvedValue({ storage_available: true, writes_available: false, runs: [] }); show(); await open(); await screen.findByText('Saving bank runs is not available yet.');
    expect(await screen.findByRole('button', { name: 'Save and download' })).toBeDisabled(); expect(mocks.autopayExport).not.toHaveBeenCalled(); expect(mocks.saveBankRun).not.toHaveBeenCalled();
  });

  it('does not guess capabilities on a failed history read or accept a different branch run', async () => {
    mocks.bankRuns.mockRejectedValueOnce(new Error('Read denied.')); show(); await open(); await screen.findByText('Read denied.'); expect(mocks.autopayExportPreview).not.toHaveBeenCalled();
    mocks.bankRuns.mockResolvedValueOnce({ storage_available: true, writes_available: true, runs: [run({ branch: 'MSB' })] }); fireEvent.click(screen.getByRole('button', { name: 'Retry bank runs' }));
    await screen.findByText('Could not verify this run history. Refresh the list.'); expect(mocks.autopayExportPreview).not.toHaveBeenCalled();
  });

  it('records actual bank upload only after an explicit check with the exact run version and optional batch', async () => {
    const next = submitted(); mocks.submitBankRun.mockResolvedValue(next); const saved = await openHistory();
    expect(within(saved).queryByRole('button', { name: 'Copy total' })).not.toBeInTheDocument(); fireEvent.click(within(saved).getByRole('button', { name: 'Mark as uploaded' }));
    const confirm = screen.getByRole('button', { name: 'Save upload confirmation' }); expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Bank batch number (optional)'), { target: { value: ' 00012 ' } }); fireEvent.click(screen.getByRole('checkbox', { name: 'I uploaded this file in the bank portal.' })); fireEvent.click(confirm);
    const notice = await screen.findByText('Upload confirmed.'); expect(notice).toHaveFocus(); expect(mocks.submitBankRun).toHaveBeenCalledWith('run-one', { expected_version: 1, bank_batch_no: '00012', idempotency_key: expect.any(String) }, expect.any(AbortSignal));
    expect(mocks.confirmBankResult).not.toHaveBeenCalled(); expect(mocks.previewBankResult).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Discard run' })).not.toBeInTheDocument();
    const upload = screen.getByRole('region', { name: 'Bank result review' }); const fileDetails = screen.getByRole('region', {name:'File details'});
    expect(fileDetails).toBeVisible(); expect(upload.compareDocumentPosition(fileDetails) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(upload).getByLabelText('Bank result file')).toBeVisible(); expect(within(fileDetails).getByRole('button', { name: 'Download Excel' })).toBeVisible();
  });

  it('requires an unsubmitted confirmation and reason to discard and holds a stale version for review', async () => {
    mocks.discardBankRun.mockRejectedValueOnce(Object.assign(new Error('Run changed.'), { status: 409 })); await openHistory(); fireEvent.click(screen.getByRole('button', { name: 'Discard run' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have not uploaded this file to the bank.' })); expect(screen.getByRole('button', { name: 'Confirm discard' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Wrong month.' } }); expect(screen.getByRole('button', { name: 'Confirm discard' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have not uploaded this file to the bank.' })); fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }));
    await screen.findByText('Refresh the run before continuing.'); expect(mocks.discardBankRun).toHaveBeenCalledWith('run-one', { expected_version: 1, reason: 'Wrong month.', idempotency_key: expect.any(String) }, expect.any(AbortSignal)); expect(screen.getByRole('button', { name: 'Confirm discard' })).toBeDisabled();
  });

  it('contains keyboard focus in nested payment details and restores the exact triggering button', async () => {
    await openHistory(); expect(screen.getByText('Payments in this file')).toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: 'Payment details' }); trigger.focus(); fireEvent.click(trigger);
    const payment = await screen.findByRole('dialog', { name: 'Payment' }); const close = within(payment).getByRole('button', { name: 'Close modal' });
    await waitFor(() => expect(close).toHaveFocus()); expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(false); expect(close).toHaveFocus();
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false); expect(close).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' }); await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Payment' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus(); expect(screen.getByRole('dialog', { name: 'Bank file & results' })).toBeInTheDocument();
  });

  it('keeps the review action in the dialog footer and opens payment details from the result row', async () => {
    const value = { ...submitted(), version: 3, latest_import: review() }; await openHistory(value);
    const result = screen.getByRole('region', { name: 'Bank result review' });
    expect(screen.queryByText('Payments in this file')).not.toBeInTheDocument(); expect(screen.getByRole('region', {name:'File details'})).toBeVisible();
    expect(screen.queryByLabelText('Bank result file')).not.toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Import another file' })).toBeInTheDocument();
    const footer = await screen.findByRole('region', { name: 'Record reviewed payments' }); expect(result.contains(footer)).toBe(false); expect(screen.getByRole('dialog', { name: 'Bank file & results' }).contains(footer)).toBe(true);
    // The dialog body must absorb the height reduction on a narrow phone.
    // Its fixed review footer must not shrink and clip the confirmation button.
    expect(screen.getByRole('dialog', { name: 'Bank file & results' })).toHaveClass('[&>div:has([data-bank-run-footer])]:shrink-0'); expect(footer.closest('[data-bank-run-footer]')).not.toBeNull();
    expect(within(footer).getByText('1 payment to record')).toBeInTheDocument(); expect(within(footer).getByText('MOP 1,600.00')).toBeInTheDocument();
    const trigger = within(result).getByRole('button', { name: 'Payment details' }); trigger.focus(); fireEvent.click(trigger); const popup = await screen.findByRole('dialog', { name: 'Payment' });
    expect(within(popup).getByText('Exact payment details')).toBeInTheDocument(); fireEvent.keyDown(document, { key: 'Escape' }); await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Payment' })).not.toBeInTheDocument()); expect(trigger).toHaveFocus();
  });

  it('shows the review count while one collected payment still needs checking', async () => {
    const frozen = preview(); frozen.payment_count = 2; frozen.total_amount = '3200.00'; frozen.rows.push({ ...frozen.rows[0], payment_id: 'payment-two', contract_no: 'MSA02101', student: { ...frozen.rows[0].student, id: 5, school_student_id: '2101' } });
    const partial = review({ payment_count: 2, total_amount: '3200.00', success_count: 2, successful_amount: '3200.00', ready_count: 0, ready_amount: '0.00', recorded_count: 1, recorded_amount: '1600.00', review_count: 1, can_confirm: false }); partial.rows[0].record_status = 'recorded'; partial.rows.push({ ...partial.rows[0], contract_no: 'MSA02101', payment_id: 'payment-two', record_status: 'review', reason: 'Payment changed.' });
    await openHistory({ ...submitted(), version: 3, payment_count: 2, total_amount: '3200.00', export_preview: frozen, latest_import: partial });
    expect(screen.queryByRole('list', { name: 'Bank run progress' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Needs review (1)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record 1 payment' })).not.toBeInTheDocument();
  });

  it('aborts a held saved-file download and clears private run data on an auth change', async () => {
    let finish!: (value: Response) => void; mocks.bankRunFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })); const view = show(); await open(); await ready(); fireEvent.click(screen.getByRole('button', { name: 'Save and download' }));
    await waitFor(() => expect(mocks.bankRunFile).toHaveBeenCalledOnce()); const signal = mocks.bankRunFile.mock.calls[0][1];
    mocks.auth.mockReturnValue({ user: { id: 1 }, effectiveRole: 'Supervisor', isAdmin: false, isReadOnly: true }); view.rerender(<BillingAutopayExport collectionMonth="2026-11" defaultBranch="MSA" />); await act(async () => finish(file()));
    expect(signal.aborted).toBe(true); expect(mocks.download).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('reviewed bank results', () => {
  it('shows the correct fee period for a payment note directly in bank results', () => {
    const file = preview();
    const current = {payment_id:'payment-one', payment_version:2, method:'autopay' as const, amount:'800.00',
      coverage_from:'2026-11-01', coverage_through:'2026-11-30'};
    const earlier = {...current, payment_id:'earlier', coverage_from:'2026-10-01', coverage_through:'2026-10-31'};
    file.rows[0].allocations = [earlier, current];
    results({...submitted(), export_preview:file, latest_import:review(), reconciliation:{
      summary_hash:'scope', closed:false, can_close:false, retry_file:null, retry_submitted:false,
      rows:[{payment_id:current.payment_id, status:'Check payment against bank', payment_status:'Paid',
        needs_verification:true, retryable:false, receipts:[], debit_dates:[], payment_notes:{earlier:'October transfer',other:'Unrelated'}}]
    }});
    const row = within(screen.getByRole('article'));
    expect(row.getByText('Payment note (' + formatShortDate(earlier.coverage_from) + ')')).toBeVisible();
    expect(row.getByText('October transfer')).toBeVisible();
    expect(row.queryByText('Unrelated')).not.toBeInTheDocument();
  });

  it('puts every row in exactly one record-status group and shows bank status inline', () => {
    const value = review({ payment_count: 4, review_count: 1, failed_count: 1, recorded_count: 1 });
    value.rows = (['ready', 'recorded', 'unpaid', 'review'] as const).map((status, index) => ({ ...value.rows[0], contract_no: `MSA0210${index}`, record_status: status, outcome: status === 'unpaid' ? 'rejected' : 'collected', reason: `Reason ${status}`, student: null }));
    results({ ...submitted(), latest_import: value });
    for (const [group, reason] of [['Ready to record', 'ready'], ['Recorded', 'recorded'], ['Not collected', 'unpaid'], ['Needs review', 'review']]) {
      fireEvent.click(screen.getByRole('button', { name: `${group} (1)` })); expect(screen.getAllByRole('article')).toHaveLength(1); expect(screen.getByText(`Reason ${reason}`)).toBeInTheDocument();
      expect(screen.getByLabelText('Bank status and code').closest('details')).toBeNull();
    }
  });

  it('moves focus into the optional importer and back without enabling a stale confirmation', () => {
    results({ ...submitted(), latest_import: review() }); fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the collected payments and debit date.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import another file' })); expect(screen.getByLabelText('Bank result file')).toHaveFocus(); expect(screen.getByRole('button', { name: 'Record 1 payment' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel import' })); expect(screen.getByRole('button', { name: 'Import another file' })).toHaveFocus(); expect(screen.getByRole('checkbox', { name: 'I checked the collected payments and debit date.' })).not.toBeChecked();
  });
  it('previews the uploaded evidence without recording money and shows actual debit date and original status on demand', async () => {
    results(); const selected = chooseFile(); fireEvent.click(screen.getByRole('button', { name: 'Import bank results' })); await screen.findByText('Actual debit date');
    expect(mocks.previewBankResult).toHaveBeenCalledWith('run-one', selected, 2, expect.any(AbortSignal)); expect(mocks.confirmBankResult).not.toHaveBeenCalled(); expect(screen.getByText(formatShortDate('2026-11-20'))).toBeInTheDocument(); expect(screen.getByText('Successed')).toBeInTheDocument(); expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Record 1 payment' })).toBeDisabled();
  });

  it('shows a collected but changed payment in Needs review and selects the first nonempty failure group', async () => {
    const held = review(); held.rows[0].record_status = 'review'; held.rows[0].reason = 'Payment changed.'; held.ready_count = 0; held.ready_amount = '0.00'; held.review_count = 1; held.can_confirm = false;
    const view = results(submitted()); mocks.previewBankResult.mockResolvedValueOnce(held); chooseFile(); fireEvent.click(screen.getByRole('button', { name: 'Import bank results' }));
    const checking = await screen.findByRole('button', { name: 'Needs review (1)' }); fireEvent.click(checking); expect(screen.getByText('Payment changed.')).toBeInTheDocument(); expect(screen.queryByRole('button', { name: /Record \d/ })).not.toBeInTheDocument();
    view.unmount(); const rejected = review(); rejected.rows[0].outcome = 'rejected'; rejected.rows[0].record_status = 'unpaid'; rejected.rows[0].reason = 'Account closed.'; rejected.success_count = 0; rejected.failed_count = 1; rejected.ready_count = 0; rejected.can_confirm = false;
    results({ ...submitted(), latest_import: rejected }); expect(screen.getByRole('button', { name: 'Not collected (1)' })).toHaveAttribute('aria-pressed', 'true'); expect(screen.getByText('Account closed.')).toBeInTheDocument();
  });

  it('does not display zero or NaN for malformed bank amounts', () => {
    const malformed = review({ total_amount: null, successful_amount: null, ready_count: 0, can_confirm: false }); malformed.rows[0].amount = ''; results({ ...submitted(), latest_import: malformed });
    expect(screen.getAllByText('Amount to confirm')).toHaveLength(3); expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('records only after explicit reviewed confirmation and reuses the identical request after an interrupted response', async () => {
    const next = review({ run_version: 4, ready_count: 0, ready_amount: '0.00', recorded_count: 1, recorded_amount: '1600.00', can_confirm: false }); next.rows[0].record_status = 'recorded';
    mocks.confirmBankResult.mockRejectedValueOnce(new Error('Response interrupted.')).mockResolvedValueOnce(next); results({ ...submitted(), latest_import: review() });
    fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the collected payments and debit date.' })); fireEvent.click(screen.getByRole('button', { name: 'Record 1 payment' })); await screen.findByText('Response interrupted.');
    fireEvent.click(screen.getByRole('button', { name: 'Record 1 payment' })); expect(await screen.findByText('Payments recorded.')).toHaveFocus();
    expect(mocks.confirmBankResult.mock.calls[0].slice(0, 3)).toEqual(mocks.confirmBankResult.mock.calls[1].slice(0, 3)); expect(mocks.confirmBankResult.mock.calls[0][2]).toEqual({ expected_review_hash: review().review_hash, idempotency_key: expect.any(String) });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Recorded (1)' })).toHaveAttribute('aria-pressed', 'true')); expect(screen.queryByRole('button', { name: 'Record 1 payment' })).not.toBeInTheDocument(); expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('requires refreshed review after a conflict and shows an equivalent re-import as already recorded', async () => {
    mocks.confirmBankResult.mockRejectedValueOnce(Object.assign(new Error('Payment changed.'), { status: 409 })); const already = review({ ready_count: 0, recorded_count: 1, recorded_amount: '1600.00', can_confirm: false }); already.rows[0].record_status = 'recorded'; mocks.bankResult.mockResolvedValueOnce(already);
    results({ ...submitted(), latest_import: review() }); fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the collected payments and debit date.' })); fireEvent.click(screen.getByRole('button', { name: 'Record 1 payment' })); await screen.findByText('Refresh the results before recording payments.');
    expect(screen.getByRole('button', { name: 'Record 1 payment' })).toBeDisabled(); chooseFile(); fireEvent.click(screen.getByRole('button', { name: 'Cancel import' })); expect(screen.getByRole('button', { name: 'Record 1 payment' })).toBeDisabled(); expect(screen.getByText('Refresh the results before recording payments.')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Refresh results' })); await screen.findByText('These results are already recorded.'); expect(mocks.confirmBankResult).toHaveBeenCalledOnce();
    mocks.previewBankResult.mockResolvedValueOnce({ ...already, source_format: 'txt' }); chooseFile(); fireEvent.click(screen.getByRole('button', { name: 'Import bank results' })); await screen.findByText('These results are already recorded.'); expect(mocks.confirmBankResult).toHaveBeenCalledOnce();
  });

  it('rejects a late report from another run before exposing any record action', async () => {
    mocks.previewBankResult.mockResolvedValueOnce(review({ run_id: 'different-run' })); results(); chooseFile(); fireEvent.click(screen.getByRole('button', { name: 'Import bank results' }));
    await screen.findByText('The bank result changed. Refresh the run before continuing.'); expect(screen.queryByRole('button', { name: 'Record 1 payment' })).not.toBeInTheDocument(); expect(mocks.confirmBankResult).not.toHaveBeenCalled();
  });

  it('keeps unresolved rows visible after a partial replay without describing the whole report as recorded', async () => {
    const partial = review({ ready_count: 0, recorded_count: 1, recorded_amount: '1600.00', payment_count: 2, failed_count: 1, can_confirm: false }); partial.rows[0].record_status = 'recorded'; partial.rows.push({ ...partial.rows[0], contract_no: 'MSA02101', outcome: 'rejected', record_status: 'unpaid', reason: 'Account closed.' });
    mocks.previewBankResult.mockResolvedValueOnce(partial); results(); chooseFile(); fireEvent.click(screen.getByRole('button', { name: 'Import bank results' })); await screen.findByText('No new payments to record.');
    expect(screen.queryByText('These results are already recorded.')).not.toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Not collected (1)' })); expect(screen.getByText('Account closed.')).toBeInTheDocument(); expect(mocks.confirmBankResult).not.toHaveBeenCalled();
  });
});

describe('Autopay exceptions', () => {
  it('shows a rejected transfer inside the open payment dialog', async () => {
    const file = preview();
    const current = {payment_id: 'payment-one', payment_version: 2, method: 'autopay' as const, amount: '1600.00', coverage_from: '2026-12-01', coverage_through: '2026-12-31'};
    mocks.autopayExportPreview.mockResolvedValueOnce({...file, choices: [{student: file.rows[0].student, current, earlier: [], requires_combination: false}]});
    mocks.recordAutopayTransfer.mockRejectedValueOnce(new Error('Payment changed. Refresh the preview.'));
    show(); await open(); await ready();
    fireEvent.click(screen.getByRole('button', {name: 'Record manual payment for Synthetic Student'}));
    await screen.findByLabelText('Payment date');
    fireEvent.change(screen.getByLabelText('Payment date'), {target: {value: '2026-11-15'}});
    fireEvent.click(screen.getByRole('button', {name: 'Mark as paid'}));
    const dialog = screen.getByLabelText('Payment date').closest('[role="dialog"]')!;
    expect(await within(dialog as HTMLElement).findByRole('alert')).toHaveTextContent('Payment changed. Refresh the preview.');
    expect(screen.getByLabelText('Payment date')).toHaveValue('2026-11-15');
    expect(mocks.saveBankRun).not.toHaveBeenCalled();
  });

  it('records a dated bank transfer without saving or downloading an autopay file', async () => {
    const file = preview();
    const current = {payment_id: 'payment-one', payment_version: 2, method: 'autopay' as const, amount: '1600.00', coverage_from: '2026-12-01', coverage_through: '2026-12-31'};
    mocks.autopayExportPreview.mockResolvedValueOnce({...file, choices: [{student: file.rows[0].student, current, earlier: [], requires_combination: false}]});
    mocks.recordAutopayTransfer.mockResolvedValue({});
    show(); await open(); await ready();
    fireEvent.click(screen.getByRole('button', {name: 'Record manual payment for Synthetic Student'}));
    await screen.findByLabelText('Payment date');
    expect(screen.getByRole('button', {name: 'Save and download'})).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Payment date'), {target: {value: '2026-11-15'}});
    fireEvent.click(screen.getByRole('button', {name: 'Mark as paid'}));
    await waitFor(() => expect(mocks.recordAutopayTransfer).toHaveBeenCalledWith(4, 'payment-one', expect.objectContaining({
      amount: 1600, method: 'bank_transfer', payment_date: '2026-11-15', expected_version: 2,
    }), expect.any(AbortSignal)));
    await ready();
    expect(mocks.saveBankRun).not.toHaveBeenCalled();
  });

  it('requires a specific period for a manual transfer when earlier fees are unpaid', async () => {
    const file = preview();
    const row = file.rows[0];
    const current = { payment_id: row.payment_id, payment_version: 2, amount: '1600.00', method: 'autopay' as const, coverage_from: '2026-12-01', coverage_through: '2026-12-31' };
    const earlier = { ...current, payment_id: 'earlier', method: 'manual' as const, coverage_from: '2026-11-01', coverage_through: '2026-11-30' };
    file.choices = [{ current, student: row.student, earlier: [earlier], requires_combination: false }];
    mocks.autopayExportPreview.mockResolvedValueOnce(file);
    mocks.recordAutopayTransfer.mockResolvedValueOnce({});
    show(); await open(); await ready();
    fireEvent.click(screen.getByRole('button', {name: 'Record manual payment for Synthetic Student'}));
    fireEvent.change(await screen.findByLabelText('Payment date'), {target: {value: '2026-11-15'}});
    const submit = screen.getByRole('button', {name: 'Mark as paid'});
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Payment period'), {target: {value: earlier.payment_id}});
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.recordAutopayTransfer).toHaveBeenCalledWith(4, earlier.payment_id,
      expect.objectContaining({amount: 1600, payment_date: '2026-11-15'}), expect.any(AbortSignal)));
    expect(mocks.saveBankRun).not.toHaveBeenCalled();
  });

  it('cancels fee edits without changing the file and applies exclusion only to the preview', async () => {
    const file = preview();
    const row = file.rows[0];
    const current = { payment_id: row.payment_id, payment_version: 2, amount: '1600.00', method: 'autopay' as const, coverage_from: '2026-12-01', coverage_through: '2026-12-31' };
    const earlier = { ...current, payment_id: 'earlier', method: 'manual' as const, coverage_from: '2026-11-01', coverage_through: '2026-11-30' };
    file.choices = [{ current, student: row.student, earlier: [earlier], requires_combination: false }];
    mocks.autopayExportPreview.mockResolvedValueOnce(file)
      .mockResolvedValueOnce({...file, rows: [], payment_count: 0, total_amount: '0.00', can_download: false});
    show(); await open(); await ready();
    const review = screen.getByRole('button', {name: 'Review fees for Synthetic Student'});
    fireEvent.click(review);
    expect(screen.getByRole('radio', {name: /Tuition only/})).toBeChecked();
    expect(screen.getByRole('button', {name: 'Update preview'})).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', {name: /Exclude from this file/}));
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(screen.getByRole('checkbox', {name: /Synthetic Student/})).toBeChecked();
    expect(mocks.autopayExportPreview).toHaveBeenCalledTimes(1);
    fireEvent.click(review);
    expect(screen.getByRole('radio', {name: /Tuition only/})).toBeChecked();
    fireEvent.click(screen.getByRole('radio', {name: /Exclude from this file/}));
    fireEvent.click(screen.getByRole('button', {name: 'Update preview'}));
    await waitFor(() => expect(screen.getByRole('checkbox', {name: /Synthetic Student/})).not.toBeChecked());
    expect(mocks.autopayExportPreview).toHaveBeenLastCalledWith(expect.objectContaining({exclude_ids: ['payment-one'], combine_ids: []}), expect.any(AbortSignal));
    expect(mocks.saveBankRun).not.toHaveBeenCalled();
    expect(mocks.recordAutopayTransfer).not.toHaveBeenCalled();
  });

  it('rechecks excluded payments and requires notice before combining fees', async () => {
    const file = preview();
    const row = file.rows[0];
    const current = { payment_id: row.payment_id, payment_version: 2, amount: '1600.00', method: 'autopay' as const, coverage_from: '2026-12-01', coverage_through: '2026-12-31' };
    const earlier = { ...current, payment_id: 'earlier', method: 'manual' as const, coverage_from: '2026-11-01', coverage_through: '2026-11-30' };
    file.choices = [{ current, student: row.student, earlier: [earlier], requires_combination: false }];
    mocks.autopayExportPreview.mockResolvedValueOnce(file)
      .mockResolvedValueOnce({...file, rows: [], payment_count: 0, total_amount: '0.00', can_download: false})
      .mockResolvedValueOnce({...file, rows: [{...row, allocations: [earlier, current], amount: '3200.00'}], total_amount: '3200.00'});
    show(); await open(); await ready();
    fireEvent.click(screen.getByRole('checkbox', {name: /Synthetic Student/}));
    await waitFor(() => expect(screen.getByRole('checkbox', {name: /Synthetic Student/})).not.toBeChecked());
    expect(mocks.autopayExportPreview).toHaveBeenLastCalledWith(expect.objectContaining({exclude_ids: ['payment-one']}), expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', {name: 'Review fees for Synthetic Student'}));
    fireEvent.click(await screen.findByRole('radio', {name: /Tuition \+ earlier unpaid fees/}));
    fireEvent.click(screen.getByRole('button', {name: 'Update preview'}));
    const notice = await screen.findByLabelText(/I verified bank authorisation/);
    expect(screen.getByRole('button', {name: 'Save and download'})).toBeDisabled();
    fireEvent.click(notice);
    await ready();
    expect(screen.getByText('Combined')).toBeVisible();
    expect(mocks.autopayExportPreview).toHaveBeenLastCalledWith(expect.objectContaining({combine_ids: ['payment-one'], exclude_ids: []}), expect.any(AbortSignal));
  });

  it('refreshes missing schedule details before presenting a changed payment for verification', async () => {
    const value: BillingBankRunDetail = {...submitted(), version:3, latest_import:review(),
      reconciliation:{can_close:true, closed:false,retry_file:null,retry_submitted:false,summary_hash:'old',
        rows:[{payment_id:'payment-one', status:'Check payment against bank', group:'dates', method:'autopay',
          changed:true, payment_date:'2026-12-03',payment_status:'Paid',retryable:false,needs_verification:true,
          receipts:[],debit_dates:['2026-11-30']}]}};
    await openHistory(value);
    const button = await screen.findByRole('button',{name:'Review Synthetic Student'});
    const current = structuredClone(value);
    current.reconciliation!.summary_hash = 'fresh';
    current.reconciliation!.rows[0].enrollment_ids = [91];
    current.reconciliation!.rows[0].schedule_changes = ['2026-12-13','2026-12-27'].map(lesson_date =>
      ({lesson_date,field:'Tutor',before:'First tutor',current:'Cover tutor',enrollment_id:91}));
    mocks.bankRun.mockResolvedValueOnce(current);
    fireEvent.click(button);
    const changes = await screen.findByRole('region',{name:'Enrollment changes'});
    expect(within(changes).getAllByText('Cover tutor')).toHaveLength(2);
    expect(within(changes).getByRole('link',{name:'Enrollment #91'})).toHaveAttribute('href','/enrollments/91');
    expect(screen.queryByText('Earlier schedule unavailable')).not.toBeInTheDocument();
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
    mocks.bankFollowUp.mockRejectedValueOnce(new Error('Refresh first'));
    fireEvent.click(screen.getByRole('button',{name:'Verify 1 payment'}));
    await screen.findByText('Refresh first');
    expect(mocks.bankFollowUp).toHaveBeenCalledWith('run-one',expect.objectContaining({expected_summary:'fresh'}),expect.any(AbortSignal));
  });

  it('groups interleaved results, keeps student number order and separates later collections', async () => {
    const file = preview();
    const outcomes = ['collected','rejected','collected','unknown','rejected','rejected','collected'] as const;
    file.rows = outcomes.map((_,i) => ({...file.rows[0], payment_id:'p'+i, contract_no:'MSA0'+(100+i),
      student:{...file.rows[0].student, id:100+i, school_student_id:String(100+i),student_name:'Student '+i}}));
    file.payment_count = outcomes.length;
    file.total_amount = '11200.00';
    const batch = review({ready_count:0, review_count:7, success_count:3, failed_count:4, payment_count:7, can_confirm:false});
    batch.rows = file.rows.map((entry,i) => ({...batch.rows[0], ...entry, outcome:outcomes[i], record_status:'review', reason:'Check payment'}));
    const rows = file.rows.map(({payment_id},i) => ({
      payment_id, group:outcomes[i]==='collected' || i===4 ? 'dates' as const : 'check' as const,
      payment_status:'Paid', method:'autopay', status:'Check payment against bank', payment_date:'2026-11-26',
      receipts:[], debit_dates:i===4 ? ['2026-11-25'] : outcomes[i]==='collected' ? ['2026-11-20'] : [],
      needs_verification:true, retryable:false}));
    batch.rows.reverse();
    results({...submitted(), export_preview:file, latest_import:batch, reports:[batch],
      reconciliation:{rows,closed:false,can_close:true,summary_hash:'test',retry_file:null,retry_submitted:false}});
    fireEvent.click(screen.getByRole('button',{name:/Batch 00012/}));
    const report = within(screen.getByRole('region',{name:'Bank result review'}));
    expect(report.getAllByRole('region').map(section => section.getAttribute('aria-label'))).toEqual([
      'Rejected (2)', 'Unconfirmed (1)', 'Rejected, collected later (1)', 'Collected (3)',
    ]);
    const toggles = report.getAllByRole('button', {expanded:false});
    expect(toggles).toHaveLength(4);
    expect(report.queryByRole('article')).toBeNull();
    toggles.forEach(toggle => fireEvent.click(toggle));
    expect(report.getAllByRole('article').map(row => within(row).getByText(/^Student /).textContent)).toEqual(
      [1,5,3,4,0,2,6].map(i => 'Student '+i));
    expect(report.getAllByText('Check dates')).toHaveLength(1);
    expect(report.getAllByText('Check receipt')).toHaveLength(2);
    expect(report.getByText('Collected ' + formatShortDate('2026-11-25'))).toBeVisible();
    fireEvent.click(toggles[0]);
    expect(toggles[0]).toHaveAttribute('aria-expanded','false');
    expect(report.getAllByRole('article')).toHaveLength(5);
    expect(batch.rows[0].payment_id).toBe('p6');
    expect(mocks.confirmBankResult).not.toHaveBeenCalled();
  });

  it('keeps separate reports accessible and requires verification of date differences before closing', async () => {
    const original = review({id: 'first', bank_batch_no: '00111', debit_date: '2026-11-20'});
    const retry = review({id: 'second', bank_batch_no: '00222', debit_date: '2026-11-25', ready_count:0, review_count:1, can_confirm:false});
    retry.rows[0].record_status = 'review';
    retry.rows[0].reason = 'Payment is already marked paid. Check it against the bank result';
    await openHistory({...submitted(), version: 3, latest_import: retry, reports: [original, retry],
      reconciliation: {can_close: true, closed: false, retry_file: null, retry_submitted: false, summary_hash: 'hash',
        rows: [{payment_id: 'payment-one', status: 'Check payment against bank', group: 'dates', method: 'autopay', payment_date: '2026-11-26', payment_status: 'Paid', retryable: false,
          needs_verification: true, receipts: ['autopay · 2026-11-26 · 1600'], debit_dates: ['2026-11-25']}]}
    });
    expect(await screen.findByRole('button', {name:'Check dates (1)'})).toHaveAttribute('aria-pressed','true');
    expect(screen.getByText('Compare the bank and CSM dates for each group.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Bank submissions (2)'}));
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.queryByRole('region',{name:'Record reviewed payments'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Batch 00111/}));
    expect(screen.getByText('00111')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'All submissions'}));
    fireEvent.click(screen.getByRole('button',{name:/Batch 00222/}));
    const batchRow = within(screen.getByRole('article').closest('section')!);
    expect(batchRow.getByText('Check dates')).toBeVisible();
    expect(batchRow.getByText('Paid')).toBeVisible();
    expect(batchRow.getByText('Collected')).toBeVisible();
    expect(batchRow.getByText(formatShortDate('2026-11-25'))).toBeVisible();
    expect(batchRow.getByText(formatShortDate('2026-11-26'))).toBeVisible();
    expect(batchRow.queryByText(retry.rows[0].reason)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name:'Collection'}));
    fireEvent.click(screen.getByRole('button', {name:'Review 1 payment'}));
    expect(screen.queryByRole('button', {name: 'Close collection'})).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name:'Verify 1 payment'})).toBeEnabled();
    mocks.bankFollowUp.mockRejectedValueOnce(new Error('Refresh first'));
    fireEvent.click(screen.getByRole('button', {name:'Verify 1 payment'}));
    await screen.findByText('Refresh first');
    expect(mocks.bankFollowUp).toHaveBeenCalledWith('run-one',expect.objectContaining({action:'verify', payment_ids:['payment-one'],reason:expect.stringContaining('Verified bank debit')}),expect.any(AbortSignal));
    expect(screen.queryByRole('textbox', {name:'What did you check?'})).not.toBeInTheDocument();
  });

  it('opens payment checks first and keeps enrolment changes out of grouped date verification', async () => {
    const file = preview();
    file.rows = Array.from({length:4}, (_,i) => ({...file.rows[0], payment_id:'p'+i, contract_no:'MSA0'+(100+i),
      student: {...file.rows[0].student, id:100+i, school_student_id:String(100+i), student_name:'Student '+i}}));
    file.total_amount = '6400.00';
    file.payment_count = 4;
    const rows = file.rows.map(({payment_id},i) => ({payment_id, group:i===0 ? 'check' as const : 'dates' as const, changed:i===3,
      payment_status:'Paid', method:'autopay', status:'Check payment against bank', payment_date:'2026-11-24',
      receipts:[], debit_dates:i===0 ? [] : ['2026-11-20'], needs_verification:true, retryable:false}));
    await openHistory({...submitted(), version:3, latest_import:review(), export_preview:file, payment_count:4, total_amount:'6400.00',
      reconciliation:{rows,closed:false,can_close:true,summary_hash:'proof',retry_file:null,retry_submitted:false}});
    expect(await screen.findByRole('button',{name:'Check payment (1)'})).toHaveAttribute('aria-pressed','true');
    expect(screen.getByText('No bank result')).toBeVisible();
    expect(screen.queryByText('Student 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Check dates (3)'}));
    expect(screen.getByText('Check enrollment')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Review 2 payments'}));
    expect(within(screen.getByRole('list', {name:'Students'})).getAllByRole('listitem')).toHaveLength(2);
    const all = screen.getByRole('checkbox', {name:'Select all (2)'});
    expect(all).not.toBeChecked();
    expect(screen.getByRole('button',{name:'Verify selected'})).toBeDisabled();
    fireEvent.click(all);
    expect(screen.getByText(/2 of 2 selected/)).toHaveTextContent('MOP 3,200.00');
    mocks.bankFollowUp.mockRejectedValueOnce(new Error('Updated'));
    fireEvent.click(screen.getByRole('button',{name:'Verify 2 payments'}));
    await screen.findByText('Updated');
    expect(mocks.bankFollowUp).toHaveBeenCalledWith('run-one',expect.objectContaining({action:'verify',payment_ids:['p1','p2'],expected_summary:'proof'}),expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('checkbox',{name:/Student 1/}));
    expect(all).toBePartiallyChecked();
    expect(screen.getByText(/1 of 2 selected/)).toHaveTextContent('MOP 1,600.00');
    mocks.bankFollowUp.mockRejectedValueOnce(new Error('Try again'));
    fireEvent.click(screen.getByRole('button',{name:'Verify 1 payment'}));
    await screen.findByText('Try again');
    expect(mocks.bankFollowUp).toHaveBeenLastCalledWith('run-one',expect.objectContaining({action:'verify',payment_ids:['p2']}),expect.any(AbortSignal));
  });

  it('shows four payment checks and three date groups for 45 students, with seven date exceptions', async () => {
    const file = preview();
    file.rows = Array.from({length:45}, (_,i) => ({...file.rows[0], payment_id:'p'+i, contract_no:'MSA0'+(100+i),
      student:{...file.rows[0].student, id:100+i, school_student_id:String(100+i), student_name:'Student '+i}}));
    file.total_amount = '72000.00';
    file.payment_count = 45;
    const rows = file.rows.map(({payment_id},i) => ({payment_id,
      group:i<4 ? 'check' as const : i<43 ? 'dates' as const : 'cancelled' as const,
      enrollment_ids:i===30 ? [72] : [],
      schedule_changes:i===30 ? [{enrollment_id:72,makeup:true,lesson_date:'2026-11-21',field:'Tutor',before:'Old tutor',current:'New tutor'}] : null,
      payment_notes:i===0 ? {[payment_id]:'手動轉帳'} : {}, changed:i===2 || (i>=30 && i<37), payment_status:i<43 ? 'Paid' : 'Cancelled',
      method:'autopay', status:'Check payment against bank', payment_date:i<37?'2026-12-03':i<42?'2026-12-09':'2026-12-10',
      receipts:[], debit_dates:i>=4 && i<43 ? [i<37?'2026-11-30':'2026-12-03'] : [], needs_verification:true, retryable:false}));
    await openHistory({...submitted(), version:3, latest_import:review(), export_preview:file, payment_count:45, total_amount:file.total_amount,
      reconciliation:{rows,closed:false,can_close:true,summary_hash:'proof',retry_file:null,retry_submitted:false}});
    expect(await screen.findByRole('button',{name:'Check payment (4)'})).toHaveAttribute('aria-pressed','true');
    expect(screen.getAllByRole('button',{name:/Review Student/})).toHaveLength(4);
    fireEvent.click(screen.getByRole('button',{name:'Check dates (39)'}));
    for (const name of ['Review 26 payments','Review 5 payments','Review 1 payment']) {
      expect(screen.getByRole('button',{name})).toBeInTheDocument();
    }
    expect(screen.getAllByRole('button',{name:/Review Student/})).toHaveLength(7);
    expect(screen.getByRole('button',{name:'Cancelled (2)'})).toBeInTheDocument();
    expect(screen.getByText('Tutor changed')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Review Student 30'}));
    const change = await screen.findByRole('region',{name:'Enrollment changes'});
    expect(within(change).getByRole('link',{name:'Enrollment #72'})).toHaveAttribute('href','/enrollments/72');
    await waitFor(() => expect(within(change).getByText('Make-up')).toBeVisible());
    expect(within(change).getByText('Before change')).toBeVisible();
    expect(within(change).getByText('Old tutor')).toBeInTheDocument();
    expect(within(change).getByText('New tutor')).toBeInTheDocument();
    expect(within(change).getByText(formatShortDate('2026-11-21'))).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog',{name:'Review payment'})).getByRole('button',{name:'Close modal'}));
    await waitFor(() => expect(screen.queryByRole('dialog',{name:'Review payment'})).not.toBeInTheDocument());
    expect(screen.queryByText('手動轉帳')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Check payment (4)'}));
    expect(screen.getByText('手動轉帳')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Review Student 0'}));
    const dialog = await screen.findByRole('dialog',{name:'Review payment'});
    await waitFor(() => expect(within(dialog).getByText('手動轉帳')).toBeVisible());
    expect(within(dialog).getByText('Payment note')).toBeVisible();
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
  });
});

describe('payments after a rejected debit', () => {
  function rejected() {
    const report = review();
    Object.assign(report.rows[0], {outcome:'rejected', reject_code:'AT0311', record_status:'unpaid', reason:'Insufficient funds'});
    return run({...submitted(), version:3, reports:[report], latest_import:report, reconciliation:{
      summary_hash:'rejected', closed:false, can_close:false, retry_file:null, retry_submitted:false,
      rows:[{payment_id:'payment-one', payment_status:'Pending Payment', status:'Rejected', group:'unpaid',
        manual_payment_version:2, retryable:true, needs_verification:false, receipts:[], debit_dates:[]}]
    }});
  }
  it('opens the importer for an unpaid contract absent from the results without offering collection', async () => {
    const value = twoStudents();
    value.reports![0].rows = [];
    value.reconciliation!.rows.forEach(row => Object.assign(row, {
      status: 'Missing from reports', retryable: false, manual_payment_version: undefined,
    }));
    value.task = { action: 'unpaid', count: 2, unpaid_count: 0 };
    mocks.bankRuns.mockResolvedValue({storage_available:true, writes_available:true, runs:[value]});
    mocks.bankRun.mockResolvedValue(value);
    render(<BillingBankFileDialog collectionMonth={value.collection_month} defaultBranch={value.branch}
      initialRunId={value.id} followTask trigger={{current:null}} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Unpaid (2)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('No bank result (2)')).toBeVisible();
    expect(record()).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Import another file' }));
    expect(await screen.findByLabelText('Bank result file')).toBeVisible();
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
  });

  it('opens the exact actionable submission from fresh detail even when a different report was imported last', async () => {
    const value = rejected();
    const readyReport = review({id:'first', bank_batch_no:'00001'});
    value.reports!.unshift(readyReport);
    value.task = {action:'record', count:1, unpaid_count:0, report_id:readyReport.id};
    mocks.bankRuns.mockResolvedValue({storage_available:true, writes_available:true, runs:[value]});
    mocks.bankRun.mockResolvedValue(value);
    render(<BillingBankFileDialog collectionMonth={value.collection_month} defaultBranch={value.branch}
      initialRunId={value.id} followTask trigger={{current:null}} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', {name:'Record 1 payment'})).toBeDisabled();
    expect(screen.getByRole('button', {name:'All submissions'})).toBeVisible();
  });

  function showCollection(value = rejected(), writable = true) {
    return render(<BillingBankReconciliation run={value} active writable={writable} disabled={false}
      onRefresh={mocks.refresh} onBusy={mocks.busy} onReports={vi.fn()} onOpen={vi.fn()} reloadReview={vi.fn()} />);
  }
  const record = () => screen.queryByRole('button', {name:'Record payment'});
  const save = () => screen.getByRole('button', {name:'Record MOP 1,600'});
  const retry = () => screen.queryByLabelText('Retry Synthetic Student');

  function openPayment(value = rejected(), studentId = 4, writable = true) {
    mocks.bankRuns.mockResolvedValue({storage_available:true, writes_available:writable, runs:[value]});
    mocks.bankRun.mockResolvedValue(value);
    return render(<BillingBankFileDialog collectionMonth={value.collection_month} defaultBranch={value.branch}
      initialRunId={value.id} initialPayment={{runId:value.id, paymentId:'payment-one', studentId}}
      trigger={{current:null}} onClose={vi.fn()} />);
  }

  function twoStudents() {
    const value = rejected();
    value.total_amount = value.export_preview.total_amount = '3200.00';
    value.payment_count = value.export_preview.payment_count = 2;
    const first = value.export_preview.rows[0];
    value.export_preview.rows.unshift({...first, student:{...first.student,id:5,school_student_id:'2101'},
      contract_no:'MSA02101', payment_id:'payment-two'});
    value.reconciliation!.rows.unshift({...value.reconciliation!.rows[0], payment_id:'payment-two'});
    return value;
  }

  it('offers a receipt for a confirmed missing agreement when the server permits it', async () => {
    const value = rejected();
    Object.assign(value.reports![0].rows[0], { reject_code: 'AT0063', reason: 'Direct debit agreement not found' });
    openPayment(value);
    await screen.findByText('Direct debit agreement not found');
    const button = await screen.findByRole('button', { name: 'Record payment' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByText('Bank transfer')).toBeVisible();
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
  });

  it('opens only the requested fee, confirms before preparing and returns to all students', async () => {
    const value = twoStudents();
    openPayment(value);
    const review = await screen.findByRole('dialog',{name:'Review payment'});
    fireEvent.click(await within(review).findByRole('button',{name:'Retry with bank'}));
    await waitFor(() => expect(within(review).getByText('2100')).toBeVisible());
    expect(within(review).queryByText('2101')).toBeNull();
    await screen.findByRole('dialog',{name:'Retry with bank'});
    await waitFor(() => expect(screen.getByText('Prepare a file for this payment only?')).toBeVisible());
    expect(record()).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Back'}));
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'All students (2)'}));
    await screen.findByRole('dialog',{name:'Bank file & results'});
    expect(screen.getByText('2101')).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Prepare retry file'})).toBeNull();
  });

  it('uses the exact payment ID and separates retry preparation from bank upload', async () => {
    const value = twoStudents();
    openPayment(value);
    fireEvent.click(await screen.findByRole('button',{name:'Retry with bank'}));
    const prepared = twoStudents();
    prepared.version++;
    prepared.reconciliation!.retry_file = preview();
    prepared.reconciliation!.summary_hash = 'prepared';
    Object.assign(prepared.reconciliation!.rows[1],{group:'retry',retryable:false});
    mocks.bankRun.mockResolvedValue(prepared);
    mocks.bankFollowUp.mockResolvedValueOnce(prepared);
    fireEvent.click(screen.getByRole('button',{name:'Prepare retry file'}));
    await screen.findByRole('button',{name:'Download retry Excel'});
    expect(mocks.bankFollowUp).toHaveBeenCalledWith('run-one',expect.objectContaining({
      action:'prepare_retry',payment_ids:['payment-one'],expected_summary:'rejected',expected_version:3,
    }),expect.any(AbortSignal));
    const upload = screen.getByRole('button',{name:'Mark retry as uploaded'});
    expect(upload).toBeDisabled();
    expect(record()).toBeNull();
    const submitted = structuredClone(prepared);
    submitted.version++;
    submitted.reconciliation!.retry_submitted = true;
    mocks.bankRun.mockResolvedValue(submitted);
    mocks.bankFollowUp.mockResolvedValueOnce(submitted);
    fireEvent.click(screen.getByLabelText('I uploaded this file to the bank.'));
    expect(screen.getByRole('button',{name:'Discard unsubmitted retry'})).toBeDisabled();
    fireEvent.click(upload);
    await screen.findByText('Awaiting bank results');
    expect(mocks.bankFollowUp.mock.calls[1][1]).toMatchObject({action:'submit_retry',expected_summary:'prepared',expected_version:4});
    expect(record()).toBeNull();
  });

  it.each(['wrong student','shared retry','changed','combined','missing','debit'])('withholds single-fee actions for %s', async reason => {
    const value = twoStudents();
    const row = value.reconciliation!.rows[1];
    if (reason === 'shared retry') {
      row.group = 'retry';
      value.reconciliation!.retry_file = value.export_preview;
    }
    if (reason === 'changed') row.changed = true;
    if (reason === 'missing') value.reports![0].rows = [];
    if (reason === 'debit') row.debit_dates = ['2026-11-20'];
    if (reason === 'combined') {
      value.export_preview.rows[1].allocations = ['payment-one','earlier'].map(payment_id =>
        ({payment_id, payment_version:2, amount:'800.00', method:'autopay', coverage_from:'2026-11-01',coverage_through:'2026-11-30'}));
    }
    openPayment(value,reason === 'wrong student' ? 5 : 4);
    await screen.findByRole('button',{name:'Review collection'});
    expect(record()).toBeNull();
    expect(screen.queryByRole('button',{name:/Retry with bank|Download retry|Discard unsubmitted/})).toBeNull();
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
  });

  it('shows a receipt recorded meanwhile and preserves read-only mode', async () => {
    const view = openPayment(rejected(),4,false);
    await screen.findByText('Insufficient funds');
    expect(record()).toBeNull();
    expect(screen.queryByRole('button',{name:'Retry with bank'})).toBeNull();
    view.unmount();
    const value = rejected();
    Object.assign(value.reconciliation!.rows[0],{group:'check',payment_status:'Paid',payment_date:'2026-11-21',
      method:'bank_transfer',payment_notes:{'payment-one':'Paid at reception'}});
    value.reports![0].rows[0].reason = 'The payment changed. Review it before recording the bank result';
    openPayment(value);
    await screen.findByText('Already paid');
    expect(screen.queryByText(/The payment changed/)).toBeNull();
    await waitFor(() => expect(screen.getByText('Paid at reception')).toBeVisible());
    expect(record()).toBeNull();
    expect(screen.queryByRole('button',{name:'Retry with bank'})).toBeNull();
  });

  it('records a transfer on the focused fee and keeps the confirmed note visible', async () => {
    const value = twoStudents();
    openPayment(value);
    mocks.bankFollowUp.mockImplementationOnce(async (_,body) => {
      const saved = twoStudents();
      saved.version++;
      Object.assign(saved.reconciliation!.rows[1], {payment_status:'Paid',retryable:false,method:'bank_transfer',
        group:'check',needs_verification:true,payment_date:body.payment.payment_date,
        payment_notes:{'payment-one':body.payment.note}});
      mocks.bankRun.mockResolvedValue(saved);
      return saved;
    });
    fireEvent.click(await screen.findByRole('button',{name:'Record payment'}));
    expect(screen.queryByRole('button',{name:'Retry with bank'})).toBeNull();
    fireEvent.change(screen.getByLabelText('Payment note (optional)'),{target:{value:'Transfer confirmed at reception'}});
    fireEvent.click(screen.getByLabelText(/I checked the bank/));
    fireEvent.click(save());
    await screen.findByText('Payment recorded');
    expect(screen.getByText('Transfer confirmed at reception')).toBeInTheDocument();
    expect(mocks.bankFollowUp.mock.calls[0][1]).toMatchObject({
      action:'record_manual', payment_ids:['payment-one'],payment:{method:'bank_transfer',amount:1600,expected_version:2}});
    expect(record()).toBeNull();
  });

  it('records from the saved run footer and refreshes into receipt verification', async () => {
    await openHistory(rejected());
    fireEvent.click(await screen.findByRole('button',{name:'Record payment'}));
    fireEvent.click(screen.getByLabelText(/I checked the bank/));
    mocks.bankFollowUp.mockImplementationOnce(async (_,body) => {
      const saved = rejected();
      saved.version++;
      saved.reconciliation!.can_close = true;
      Object.assign(saved.reconciliation!.rows[0], {payment_status:'Paid',retryable:false,method:'bank_transfer',
        group:'check',needs_verification:true,payment_date:body.payment.payment_date,
        receipts:['bank_transfer · ' + body.payment.payment_date + ' · 1600']});
      mocks.bankRun.mockResolvedValue(saved);
      return saved;
    });
    fireEvent.click(save());
    await screen.findByRole('button',{name:'Check payment (1)'});
    expect(record()).toBeNull();
    expect(retry()).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Review Synthetic Student'}));
    expect(await screen.findByRole('button',{name:'Verify 1 payment'})).toBeEnabled();
    expect(mocks.bankFollowUp).toHaveBeenCalledOnce();
  });

  it('keeps retry selection and payment entry mutually exclusive', () => {
    showCollection();
    fireEvent.click(retry()!);
    expect(record()).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Clear'}));
    fireEvent.click(record()!);
    expect(retry()).toBeNull();
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
    expect(retry()).toBeEnabled();
    expect(mocks.bankFollowUp).not.toHaveBeenCalled();
  });

  it('requires a server-approved current payment with no retry, report issue or debit', () => {
    const readOnly = showCollection(rejected(), false);
    expect(record()).toBeNull();
    readOnly.unmount();
    for (const change of [{manual_payment_version:undefined}, {manual_payment_version:3}, {changed:true},
      {retryable:false}, {payment_status:'Paid'}, {debit_dates:['2026-11-20']}]) {
      const value = rejected();
      Object.assign(value.reconciliation!.rows[0],change);
      const view = showCollection(value);
      expect(record()).toBeNull();
      view.unmount();
    }
    const value = rejected();
    value.reconciliation!.retry_file = preview();
    const view = showCollection(value);
    expect(record()).toBeNull();
    expect(screen.getByRole('button',{name:'Mark retry as uploaded'})).toBeDisabled();
    view.unmount();
    value.reconciliation!.retry_file = null;
    value.reports![0].issues = [{code:'CHECK',message:'Check file'}];
    showCollection(value);
    expect(record()).toBeNull();
  });

  it('sends one full transfer, reuses the exact request on lost response and refreshes after confirmation', async () => {
    showCollection();
    mocks.bankFollowUp.mockRejectedValueOnce(new Error('Connection interrupted')).mockImplementationOnce(async (_,body) => {
      const saved = rejected();
      saved.version++;
      Object.assign(saved.reconciliation!.rows[0], {payment_status:'Paid',retryable:false,method:'bank_transfer',payment_date:body.payment.payment_date});
      return saved;
    });
    fireEvent.click(record()!);
    fireEvent.change(screen.getByLabelText('Payment note (optional)'),{target:{value:'Transfer confirmed'}});
    fireEvent.click(screen.getByLabelText(/I checked the bank/));
    fireEvent.click(save());
    const again = await screen.findByRole('button',{name:'Retry save'});
    expect(mocks.refresh).not.toHaveBeenCalled();
    const body = mocks.bankFollowUp.mock.calls[0][1];
    expect(body).toMatchObject({action:'record_manual',payment_ids:['payment-one'],expected_version:3,expected_summary:'rejected',
      payment:{method:'bank_transfer',amount:1600,note:'Transfer confirmed',confirmed_received:true,expected_version:2,idempotency_key:body.idempotency_key}});
    fireEvent.click(again);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.bankFollowUp.mock.calls[1][1]).toEqual(body);
    expect(screen.getByRole('status')).toHaveTextContent('Bank transfer');
  });

  it('requires coupon and duplicate receipt checks for cash', async () => {
    const value = rejected();
    value.reconciliation!.rows[0].coupon_value = 100;
    showCollection(value);
    mocks.bankFollowUp.mockRejectedValueOnce(Object.assign(new Error('This student already has this receipt number.'),{status:409}));
    fireEvent.click(record()!);
    fireEvent.click(screen.getByText('Cash'));
    fireEvent.change(screen.getByLabelText('KMS receipt (optional)'),{target:{value:'MSA-000123'}});
    fireEvent.click(screen.getByLabelText(/I checked the bank/));
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/The coupon was selected/));
    fireEvent.click(save());
    const duplicate = await screen.findByLabelText(/I checked KMS/);
    expect(mocks.bankFollowUp.mock.calls[0][1].payment).toMatchObject({coupon_selected:true,method:'cash',receipt_reference:'MSA-000123'});
    fireEvent.click(screen.getByLabelText(/I checked the bank/));
    expect(save()).toBeDisabled();
    fireEvent.click(duplicate);
    expect(save()).toBeEnabled();
  });
});
