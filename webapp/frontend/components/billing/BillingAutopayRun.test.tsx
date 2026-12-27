import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig, useSWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingAutopayRun } from './BillingAutopayRun';
import type { BillingAutopayResponse, BillingAutopayRow, BillingAutopayStage, BillingQueueRow } from '@/types/billing';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), location: vi.fn(), setLocation: vi.fn(), options: vi.fn(), autopay: vi.fn(), payment: vi.fn(), bankRuns: vi.fn(), bankRun: vi.fn(), preferences: vi.fn(), savePreferences: vi.fn(), workspace: vi.fn(), autopayExportPreview: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: mocks.auth }));
vi.mock('@/contexts/LocationContext', () => ({ useLocation: mocks.location }));
vi.mock('@/lib/billing-api', () => ({ billingAPI: { autopay: mocks.autopay, options: mocks.options, bankRuns: mocks.bankRuns, bankRun: mocks.bankRun, preferences: mocks.preferences, savePreferences: mocks.savePreferences, autopayExportPreview: mocks.autopayExportPreview } }));
vi.mock('@/lib/hooks', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/hooks')>(), usePageTitle: vi.fn(), useVisibilityAwareInterval: () => 0 }));
vi.mock('@/lib/hooks/useSummerPreGradeWindow', () => ({ useSummerPreGradeWindow: () => false }));
vi.mock('@/components/layout/PageSurface', () => ({ PageSurface: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('./BillingPayments', () => ({ BillingPayments: (props: { studentId: number; initialPaymentId: string; canWrite: boolean }) => {
  mocks.payment(props); return <section aria-label="Reviewed payment">{props.studentId}:{props.initialPaymentId}</section>;
} }));

vi.mock('./BillingRenewalWorkspace', () => ({ BillingRenewalWorkspace: (props: { row: BillingQueueRow; initialAction?: { kind: string; id?: string }; allowPreparation?: boolean; onClose: () => void; onChanged: () => void }) => {
  mocks.workspace(props);
  return <div role="dialog" aria-label={props.row.stage === 'attention' && !props.initialAction ? "Enrollment review" : "Enrollment renewal"}><p>{props.row.student.student_name}</p><p>{props.row.stage === 'attention' && !props.initialAction ? 'Record review' : props.initialAction?.kind === 'draft' ? `Draft ${props.initialAction.id}` : 'Renewal form'}</p><button onClick={props.onChanged}>Confirm reviewed enrollment</button><button onClick={props.onClose}>Close renewal</button></div>;
} }));

const options = { workflow_writes_available: true, autopay_first_collection_month: '2026-11', autopay_last_collection_month: '2027-06', workflow_available: true, preferences_writes_available: true };
function row(overrides: Partial<BillingAutopayRow> = {}): BillingAutopayRow {
  return { key: 'payment-one', student: { id: 4, student_name: 'Synthetic Student', school_student_id: '004', home_location: 'MSA', grade: 'F1', lang_stream: 'E', school: 'Synthetic School', is_staff_referral: false },
    stage: 'ready', origin: 'payment', payment_id: 'payment-one', draft_id: 'draft-one', payment_status: 'Pending Payment',
    collection: { method: 'autopay', notice_from: '2026-11-12', notice_to: '2026-11-18', debit_from: '2026-11-20', debit_to: '2026-11-22', due_before_lesson: null, gap_min_days: null, gap_max_days: null },
    coverage_from: '2026-12-19', coverage_through: '2027-01-31', lesson_count: 6, total_fee: 2400, amount_basis: 'confirmed', recorded_payment_method: 'autopay', mandate_ready: true, sent_at: '2026-11-14T12:00:00', reasons: [{ code: 'READY', label: 'Message sent' }], enrollment_ids: [7], action_url: '/billing/students/4?view=payments&payment=payment-one', ...overrides };
}
function response(rows: BillingAutopayRow[] = [row()], overrides: Partial<BillingAutopayResponse> = {}): BillingAutopayResponse {
  return { as_of: '2026-11-15', collection_month: '2026-11', confirmed_storage_available: true, preparation_available: true, notice_from: '2026-11-12', notice_to: '2026-11-18', debit_from: '2026-11-20', debit_to: '2026-11-22', counts: { ready: 2, attention: 3, prepare: 4, skipped: 5 }, ready_total: 6000, total: rows.length, offset: 0, limit: 25, rows, ...overrides };
}
function show(initialCollectionMonth = '2026-11') {
  const cache = new Map();
  let refresh: () => Promise<unknown> = async () => {};
  function CaptureRefresh() {
    const { mutate } = useSWRConfig();
    refresh = () => mutate(key => Array.isArray(key) && key[0] === 'billing-autopay');
    return null;
  }
  function Wrapper({ children }: { children: React.ReactNode }) { return <SWRConfig value={{ provider: () => cache, dedupingInterval: 0, revalidateOnFocus: false, shouldRetryOnError: false }}><CaptureRefresh />{children}</SWRConfig>; }
  return { ...render(<BillingAutopayRun initialCollectionMonth={initialCollectionMonth} />, { wrapper: Wrapper }), refresh: () => refresh() };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: true, canViewAdminPages: true, isLoading: false, effectiveRole: 'Admin' });
  mocks.location.mockReturnValue({ selectedLocation: 'MSA', locations: ['All Locations', 'MSA', 'MSB', 'Various'], setSelectedLocation: mocks.setLocation });
  mocks.options.mockReset().mockResolvedValue(options);
  mocks.autopayExportPreview.mockReset().mockRejectedValue(new Error('Synthetic bank preview.'));
  mocks.preferences.mockReset().mockResolvedValue({ student_id: 4, payment_method: 'autopay', mandate_ready: false, version: 3, updated_at: null });
  mocks.savePreferences.mockReset().mockImplementation(async (id, body) => ({ student_id: id, payment_method: body.payment_method, mandate_ready: body.mandate_ready, version: body.expected_version + 1, updated_at: null }));
  mocks.autopay.mockReset().mockResolvedValue(response());
  mocks.bankRuns.mockReset().mockResolvedValue({ storage_available: true, writes_available: false, runs: [] });
  mocks.bankRun.mockReset().mockRejectedValue(new Error('Synthetic selected run.'));
});
afterEach(() => vi.useRealTimers());

describe('autopay collection review', () => {
  it.each([
    row(),
    row({ stage: 'attention', mandate_ready: false, reasons: [{ code: 'MESSAGE_NOT_SENT', label: 'Send fee message' }] }),
    row({ stage: 'attention', mandate_ready: true, reasons: [{ code: 'MANDATE_NOT_READY', label: 'Check bank authorisation' }] }),
  ])('keeps authorisation editing out of the row unless its bank-authorisation check is unresolved', async value => {
    mocks.autopay.mockResolvedValue(response([value]));show();
    const card=await screen.findByRole('article');
    expect(within(card).queryByRole('button', { name: /Record authorisation for/ })).not.toBeInTheDocument();
    expect(within(card).queryByText('Update authorisation')).not.toBeInTheDocument();
  });

  it('makes a secondary bank-authorisation check actionable alongside saved-run status', async () => {
    mocks.autopay.mockResolvedValue(response([row({stage:'attention',mandate_ready:false,reasons:[{code:'CHECK_OTHER',label:'Check enrollment'},{code:'MANDATE_NOT_READY',label:'Check bank authorisation'}],bank_run:{id:'saved-run',branch:'MSA',collection_month:'2026-11',follow_up:'prepared',reason:'Saved bank file'}})]));
    show();const card=await screen.findByRole('article');
    expect(within(card).getByText('File saved')).toBeVisible();
    expect(within(card).getByText('Check enrollment')).toBeVisible();
    expect(within(card).getAllByRole('button',{name:'Record authorisation for Synthetic Student'})).toHaveLength(1);
    expect(within(card).queryByText('+1 check')).not.toBeInTheDocument();
  });

  it('shows each separate check and keeps the bank file shortcut off rows with additional blockers', async () => {
    mocks.autopay.mockResolvedValue(response([row({stage: 'attention', reasons: [
      {code: 'OUTSTANDING_PAYMENT', label: 'Earlier Autopay fee unpaid'},
      {code: 'ACCOUNT_INACTIVE', label: 'Inactive billing account'},
    ]})]));
    show();
    const card = within(await screen.findByRole('article'));
    expect(card.getByText('Earlier Autopay fee unpaid')).toBeVisible();
    expect(card.getByText('Inactive billing account')).toBeVisible();
    expect(card.queryByRole('button', {name: /Bank file/})).toBeNull();
  });

  it('opens the home branch file for an earlier unpaid fee without starting a debit', async () => {
    mocks.location.mockReturnValue({selectedLocation: 'MSB', locations: ['MSA','MSB'], setSelectedLocation: mocks.setLocation});
    mocks.autopay.mockResolvedValue(response([row({stage: 'attention', reasons: [
      {code: 'OUTSTANDING_PAYMENT', label: 'An earlier Autopay payment is unpaid.'},
    ]})]));
    show();
    const card = within(await screen.findByRole('article'));
    expect(card.getByText('Earlier Autopay fee unpaid')).toBeVisible();
    fireEvent.click(card.getByRole('button', {name: /Open bank file/}));
    const dialog = await screen.findByRole('dialog', {name: 'Bank file & results'});
    expect(within(dialog).getByLabelText('Home branch')).toHaveValue('MSA');
    expect(mocks.bankRun).not.toHaveBeenCalled();
  });

  it('opens preparation once for the Ready collection without saving a file', async () => {
    show();
    const create = await screen.findByRole('button', { name: 'Create bank file' });
    expect(screen.getByRole('region', { name: 'Collection summary' })).toContainElement(create);
    expect(screen.getByText('Home branch: MSA')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Bank file' })).toBeNull();
    expect(within(screen.getByRole('article')).getByText('Ready')).toBeVisible();
    fireEvent.click(create);
    const dialog = await screen.findByRole('dialog', { name: 'Bank file & results' });
    expect(within(dialog).getByLabelText('Home branch')).toHaveValue('MSA');
    expect(mocks.bankRun).not.toHaveBeenCalled();
  });

  it('keeps branch file creation separate from student search totals', async () => {
    show();
    await screen.findByRole('button', { name: 'Create bank file' });
    fireEvent.change(screen.getByLabelText('Find a student'), { target: { value: 'Synthetic' } });
    await waitFor(() => expect(mocks.autopay).toHaveBeenCalledWith(expect.objectContaining({ search: 'Synthetic' })));
    await screen.findByRole('article');
    expect(screen.queryByRole('button', { name: 'Create bank file' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Bank file' })).toBeVisible();
  });

  it('opens a new Ready bank workflow for the student profile branch, not the teaching filter', async () => {
    mocks.location.mockReturnValue({ selectedLocation: 'MSB', locations: ['All Locations', 'MSA', 'MSB'], setSelectedLocation: mocks.setLocation });
    show();
    const ready = within(await screen.findByRole('article'));
    expect(ready.getAllByRole('button').map(button => button.textContent)).toEqual(['Details']);
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' }));
    const details = await screen.findByRole('dialog', { name: 'Payment' });
    fireEvent.click(within(details).getByRole('button', { name: 'Bank file & results' }));
    const bank = await screen.findByRole('dialog', { name: 'Bank file & results' });
    expect(screen.queryByRole('dialog', { name: 'Payment' })).not.toBeInTheDocument();
    expect(within(bank).getByLabelText('Home branch')).toHaveValue('MSA');
    await waitFor(() => expect(mocks.bankRuns).toHaveBeenCalledWith({ collection_month: '2026-11', branch: 'MSA' }, expect.any(AbortSignal)));
    expect(mocks.bankRun).not.toHaveBeenCalled();
  });

  it('keeps the bank file action out of the authorisation editor and restores it on cancel', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(await dialog.findByRole('button', { name: 'Edit authorisation' }));
    await waitFor(() => expect(dialog.getByRole('checkbox')).toBeEnabled());
    const save = dialog.getByRole('button', { name: 'Save authorisation' });
    expect(save).toBeDisabled();
    fireEvent.submit(save.closest('form')!);
    expect(mocks.savePreferences).not.toHaveBeenCalled();
    expect(dialog.queryByRole('button', { name: 'Bank file & results' })).toBeNull();
    fireEvent.click(dialog.getByRole('checkbox'));
    expect(save).toBeEnabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Bank file & results' })).toBeVisible());
    expect(mocks.savePreferences).not.toHaveBeenCalled();
  });

  it('updates authorisation from the attention row using the fresh preference version and refreshes the collection', async () => {
    const attention = row({ stage: 'attention', mandate_ready: false, reasons: [{ code: 'MANDATE_NOT_READY', label: 'Check bank authorisation' }] });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'attention' ? [attention] : [])));
    show();fireEvent.click(await screen.findByRole('tab', { name: 'Needs attention 3' }));
    const card = await screen.findByRole('article');
    expect(within(card).getByRole('button', { name: 'Record authorisation for Synthetic Student' })).toHaveTextContent('Record authorisation');
    fireEvent.click(within(card).getByRole('button', { name: 'Record authorisation for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Payment' });
    const checkbox = await within(dialog).findByRole('checkbox', { name: 'Bank authorisation is ready.' });
    await waitFor(() => expect(checkbox).toBeEnabled());fireEvent.click(checkbox);
    mocks.autopay.mockResolvedValue(response([], { counts: { ready: 3, attention: 2, prepare: 4, skipped: 5 } }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save authorisation' }));
    await waitFor(() => expect(mocks.savePreferences).toHaveBeenCalledWith(4, expect.objectContaining({ payment_method: 'autopay', mandate_ready: true, expected_version: 3 }), expect.any(AbortSignal)));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await screen.findByRole('tab', { name: 'Ready 3' });
  });

  it.each(['read_only', 'preferences_disabled', 'options_error'])('does not expose authorisation writes when %s', async mode => {
    if (mode === 'read_only') mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: true, isReadOnly: true, canViewAdminPages: true, isLoading: false, effectiveRole: 'Admin' });
    if (mode === 'preferences_disabled') mocks.options.mockResolvedValue({ ...options, preferences_writes_available: false });
    if (mode === 'options_error') mocks.options.mockRejectedValue(new Error('Options unavailable'));
    show();
    if (mode === 'options_error') { await screen.findByText('Options unavailable'); expect(screen.queryByRole('article')).not.toBeInTheDocument(); }
    else { const card = await screen.findByRole('article');expect(within(card).queryByRole('button', { name: /Record authorisation for/ })).not.toBeInTheDocument(); }
    expect(mocks.savePreferences).not.toHaveBeenCalled();
  });

  it('keeps older actions visible, separates imports and collapses only verified collections', async () => {
    mocks.autopay.mockResolvedValue(response([], { collection_month: '2026-12' }));
    const saved = { branch: 'MSA', collection_month: '2026-11', payment_count: 5,
      created_at: '2026-11-28T12:55:00Z', status: 'needs_attention' };
    mocks.bankRuns.mockResolvedValue({ storage_available: true, writes_available: true, runs: [
      { ...saved, id: 'new', collection_month: '2026-12', task: { action: 'record', count: 2, unpaid_count: 1 } },
      { ...saved, id: 'close', task: { action: 'close' } },
      { ...saved, id: 'retry', task: { action: 'import_retry' } },
      { ...saved, id: 'older', task: { action: 'unpaid', count: 3 } },
    ] });
    show('2026-12');
    const attention = await screen.findByRole('region', {name: 'Needs attention (2)'});
    const rows = within(attention).getAllByRole('button');
    expect(rows[0]).toHaveAccessibleName(/Review unpaid \(3\) for MSA Nov/);
    expect(rows[1]).toHaveAccessibleName(/Record 2 payments for MSA Dec/);
    expect(rows[1]).toHaveAccessibleDescription(/1 unpaid/);
    const waiting = screen.getByRole('region', {name: 'Awaiting bank results (1)'});
    expect(within(waiting).getByRole('button', {name: /Import retry results/})).toBeVisible();
    const toggle = screen.getByRole('button', {name: 'Ready to close (1)'});
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', {name: /Close collection/})).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole('button', {name: /Close collection/})).toBeVisible();
  });

  it('opens the only remaining group and respects disabled writes', async () => {
    mocks.autopay.mockResolvedValue(response([], { collection_month: '2026-12' }));
    mocks.bankRuns.mockResolvedValue({ storage_available: true, writes_available: false, runs: [
      { id: 'done', branch: 'MSA', collection_month: '2026-11', payment_count: 2,
        created_at: '2026-11-28T12:55:00Z', status: 'needs_attention', task: { action: 'close' } },
    ] });
    show('2026-12');
    expect(await screen.findByRole('button', {name: 'Ready to close (1)'})).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', {name: /View bank run for MSA/})).toBeVisible();
  });

  it('shows unfinished runs across months and branches and opens the exact run', async () => {
    mocks.autopay.mockResolvedValue(response([], { collection_month: '2026-12' }));
    mocks.location.mockReturnValue({ selectedLocation: 'MSB', locations: ['MSA', 'MSB'], setSelectedLocation: mocks.setLocation });
    const saved = { id: 'november', branch: 'MSA', collection_month: '2026-11', payment_count: 21,
      created_at: '2026-11-28T12:55:00Z', status: 'prepared' };
    const uploaded = { ...saved, id: 'uploaded', branch: 'MSB', status: 'submitted', submitted_at: '2026-11-29T10:00:00Z' };
    mocks.bankRuns.mockImplementation(async scope => ({ storage_available: true, writes_available: true,
      runs: scope.unfinished ? [saved, uploaded, { ...uploaded, id: 'review', latest_import_id: 'report' },
        { ...uploaded, id: 'check', status: 'needs_attention', latest_import_id: 'check-report' },
        { ...uploaded, id: 'closed', status: 'processed' }] : [] }));

    show('2026-12');
    const panel = await screen.findByRole('region', { name: 'Bank runs to finish (4)' });
    expect(panel.compareDocumentPosition(screen.getByLabelText('Collection month')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(panel).getAllByRole('listitem')).toHaveLength(4);
    expect(within(panel).getByRole('button', { name: /Import results for MSB/ })).toBeVisible();
    expect(within(panel).getByRole('button', { name: /Review payments/ })).toBeVisible();
    expect(within(panel).getByRole('button', { name: /Check results/ })).toBeVisible();
    fireEvent.click(within(panel).getByRole('button', { name: /Confirm upload for MSA.*Nov 2026/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Bank file & results' });
    await waitFor(() => expect(within(dialog).getByRole('heading', {name:'MSA November 2026'})).toBeVisible());
    await waitFor(() => expect(mocks.bankRun).toHaveBeenCalledWith('november', expect.any(AbortSignal)));
  });

  it('opens the exact saved run month and profile branch while preserving the familiar Details action', async () => {
    mocks.location.mockReturnValue({ selectedLocation: 'MSB', locations: ['All Locations', 'MSA', 'MSB', 'Various'], setSelectedLocation: mocks.setLocation });
    mocks.autopay.mockResolvedValue(response([row({ stage: 'attention', bank_run: { id: 'earlier-run', branch: 'MSA', collection_month: '2026-11', follow_up: 'awaiting_results', reason: 'Awaiting bank results' } })], { collection_month: '2026-12', ready_total: 0 }));
    show('2026-12'); const card = await screen.findByRole('article', { name: 'Synthetic Student autopay' }); expect(within(card).getByText('Awaiting bank results')).toBeInTheDocument(); expect(within(card).getByRole('button', { name: 'Details for Synthetic Student' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Open bank file for Synthetic Student' })).toHaveTextContent('Open bank file');
    expect(within(card).queryByText('Open run')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Open bank file for Synthetic Student' })); const dialog = await screen.findByRole('dialog', { name: 'Bank file & results' });
    await within(dialog).findByText('Synthetic selected run.'); await waitFor(() => expect(within(dialog).getByRole('heading', {name:'MSA November 2026'})).toBeVisible());
    expect(mocks.bankRuns).toHaveBeenCalledWith({ collection_month: '2026-11', branch: 'MSA' }, expect.any(AbortSignal)); expect(mocks.bankRun).toHaveBeenCalledWith('earlier-run', expect.any(AbortSignal)); expect(mocks.autopay.mock.calls[0][0].location).toBe('MSB');
  });

  it.each([
    ['prepared', 'File saved'],
    ['awaiting_results', 'Awaiting bank results'],
    ['rejected', 'Rejected'],
    ['review', 'Needs review'],
    ['record_payment', 'Ready to record'],
    ['recorded', 'Recorded'],
  ] as const)('keeps the bank-file-and-results action and current progress visible for %s', async (followUp, label) => {
    mocks.autopay.mockResolvedValue(response([row({ stage: 'attention', bank_run: {
      id: 'run-one', branch: 'MSA', collection_month: '2026-11', follow_up: followUp, reason: label,
    } })]));
    show();
    const card = await screen.findByRole('article', { name: 'Synthetic Student autopay' });
    expect(within(card).getByText(label)).toBeInTheDocument();
    const action = followUp === 'rejected' ? 'Review payment' : 'Open bank file';
    expect(within(card).getByRole('button', { name: action + ' for Synthetic Student' })).toHaveTextContent(action);
    expect(within(card).getByRole('button', { name: 'Details for Synthetic Student' })).toBeInTheDocument();
    expect(within(card).queryByText('Open run')).not.toBeInTheDocument();
  });

  it('opens a rejected payment from the row and restores focus when the dialog closes', async () => {
    mocks.autopay.mockResolvedValue(response([row({stage:'attention', bank_run:{
      id:'run-one', branch:'MSA', collection_month:'2026-11', follow_up:'rejected', reason:'Insufficient funds',
    }})]));
    show();
    const trigger = await screen.findByRole('button',{name:'Review payment for Synthetic Student'});
    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole('dialog',{name:'Review payment'}));
    await dialog.findByText('Synthetic selected run.');
    expect(mocks.bankRun).toHaveBeenCalledWith('run-one',expect.any(AbortSignal));
    expect(dialog.queryByRole('button',{name:'Record payment'})).toBeNull();
    fireEvent.click(dialog.getByRole('button',{name:'Close modal'}));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('shows follow-up metadata without exposing bank history actions to read-only staff', async () => {
    mocks.auth.mockReturnValue({ user: { id: 9 }, canViewAdminPages: true, isAdmin: false, isReadOnly: true, isLoading: false, effectiveRole: 'Supervisor' }); mocks.autopay.mockResolvedValue(response([row({ stage: 'attention', bank_run: { id: 'run-one', branch: 'MSA', collection_month: '2026-11', follow_up: 'review', reason: 'Check possible duplicate collection' } })]));
    show(); const card = await screen.findByRole('article', { name: 'Synthetic Student autopay' }); expect(within(card).getByText('Check possible duplicate collection')).toBeInTheDocument(); expect(within(card).queryByRole('button', { name: /Bank file & results/ })).not.toBeInTheDocument(); expect(within(card).getByRole('button', { name: 'Details for Synthetic Student' })).toBeInTheDocument();
  });

  it('keeps the original attention reason visible when a prepared file also exists', async () => {
    mocks.autopay.mockResolvedValue(response([row({ stage: 'attention', reasons: [{ code: 'MANDATE_NOT_READY', label: 'Check bank authorisation' }], bank_run: { id: 'run-one', branch: 'MSA', collection_month: '2026-11', follow_up: 'prepared', reason: 'Saved bank file' } })]));
    show(); const card = await screen.findByRole('article', { name: 'Synthetic Student autopay' }); expect(within(card).getByText('File saved')).toBeInTheDocument(); expect(within(card).getByText('Check bank authorisation')).toBeInTheDocument();
  });
  it('separates collection dates, lesson coverage and the scoped exact ready total', async () => {
    show();
    const card = await screen.findByRole('article', { name: 'Synthetic Student autopay' });
    const summary = screen.getByRole('region', { name: 'Collection summary' });
    expect(within(summary).getByText('MOP 6,000')).toBeInTheDocument();
    expect(within(summary).getByText('Ready (2 payments)')).toBeInTheDocument();
    expect(within(summary).getByText('Nov 20, 2026 to Nov 22, 2026')).toBeInTheDocument();
    expect(within(card).getByText('Dec 19, 2026 to Jan 31, 2027')).toBeInTheDocument();
    expect(within(card).getByText('6 sessions')).toBeInTheDocument();
    expect(within(card).getByText('MOP 2,400')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Synthetic Student' })).toHaveAttribute('href', '/students/4');
    expect(within(card).getByText('Synthetic School')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Needs attention 3' })).toBeInTheDocument();
    expect(mocks.autopay).toHaveBeenCalledWith({ collection_month: '2026-11', stage: 'ready', location: 'MSA', search: undefined, offset: 0, limit: 25 });
    fireEvent.click(within(card).getByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Payment' });
    expect(mocks.payment.mock.lastCall![0]).toEqual(expect.objectContaining({ studentId: 4, initialPaymentId: 'payment-one', canWrite: false, inline: true, presentation: 'autopay' }));
    expect(within(dialog).queryByRole('link', { name: 'Open payment' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Synthetic Student' })).toHaveAttribute('href', '/students/4');
    expect(within(dialog).queryByText('Bank debit')).not.toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Bank file & results' })).toBeVisible());
    expect(within(dialog).queryByRole('link', { name: 'Continue renewal' })).not.toBeInTheDocument();
  });

  it('keeps saved and projected preparation estimates out of the ready amount', async () => {
    const draft = row({ key: 'draft-two', stage: 'prepare', origin: 'draft', payment_id: null, payment_status: null, amount_basis: 'estimate', total_fee: 3200, reasons: [{ code: 'CREATE_ENROLLMENT', label: 'Create enrollment' }], action_url: '/billing/students/4?view=drafts&draft=draft-one' });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'prepare' ? [draft] : [], { counts: { ready: 0, attention: 0, prepare: 1, skipped: 0 }, ready_total: 0, total: stage === 'prepare' ? 1 : 0, confirmed_storage_available: false })));
    show(); await screen.findByText('Confirmed payments are not available yet.');
    fireEvent.click(screen.getByRole('tab', { name: 'To prepare 1' }));
    const card = await screen.findByRole('article');
    expect(within(card).getByText('Draft amount')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Collection summary' })).getByText('MOP 0')).toBeInTheDocument();
    expect(screen.queryByText('Ready (1 payment)')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Details for Synthetic Student' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue renewal' })).toBeVisible());
    expect(screen.queryByRole('link', { name: 'Continue renewal' })).not.toBeInTheDocument();
    expect(screen.getByText('Confirm the amount when reviewing the enrollment.')).toBeInTheDocument();
    expect(mocks.payment).not.toHaveBeenCalled();
  });

  it('shows paid and manual-first skips with direct reasons and paid amount context', async () => {
    const paid = row({ stage: 'skipped', payment_status: 'Paid', reasons: [{ code: 'PAID', label: 'Already paid' }] });
    const manual = row({ key: 'manual', stage: 'skipped', student: { ...row().student, id: 5, student_name: 'Second Student', school_student_id: '005' }, collection: { ...row().collection!, method: 'manual' }, reasons: [{ code: 'FIRST_MANUAL', label: 'First payment is manual' }] });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'skipped' ? [paid, manual] : [])));
    show(); await screen.findByRole('tab', { name: 'Skipped 5' }); fireEvent.click(screen.getByRole('tab', { name: 'Skipped 5' }));
    const card = await screen.findByRole('article', { name: 'Synthetic Student autopay' });
    expect(within(card).queryByText('Already paid')).not.toBeInTheDocument(); expect(within(card).getByText('Paid')).toBeInTheDocument();
    const manualCard = screen.getByRole('article', { name: 'Second Student autopay' });
    expect(within(manualCard).getByText('Manual')).toBeInTheDocument(); expect(within(manualCard).getByText('First payment is manual')).toBeInTheDocument();
    expect(screen.getAllByRole('article').map(value => value.getAttribute('aria-label'))).toEqual(['Synthetic Student autopay', 'Second Student autopay']);
  });

  it('opens the exact unpaid manual payment and shows its deadline without recording it', async () => {
    const manual = row({ stage: 'skipped', payment_id: 'manual-two',
      collection: { ...row().collection!, method: 'manual', due_before_lesson: '2026-12-19' },
      reasons: [{ code: 'MANUAL_COLLECTION', label: 'Collect this enrollment manually' }] });
    mocks.autopay.mockResolvedValue(response([manual]));
    show();
    const card = within(await screen.findByRole('article'));
    expect(card.getByText('Unpaid')).toBeVisible();
    expect(card.getByText('Due before Dec 19, 2026')).toBeVisible();
    expect(card.getByRole('link', { name: 'Open payment for Synthetic Student' })).toHaveAttribute('href', '/billing/students/4?view=payments&payment=manual-two');
    expect(card.getByRole('button', { name: 'Details for Synthetic Student' })).toBeVisible();
    expect(mocks.payment).not.toHaveBeenCalled();
  });

  it.each(['Paid', 'Cancelled'])('keeps %s manual payments out of the unpaid workflow', async payment_status => {
    const closed = row({ stage: 'skipped', payment_status,
      collection: { ...row().collection!, method: 'manual' },
      reasons: [{ code: payment_status === 'Paid' ? 'ALREADY_PAID' : 'CANCELLED', label: 'Original reason' }] });
    mocks.autopay.mockResolvedValue(response([closed]));
    show();
    const card = within(await screen.findByRole('article'));
    expect(card.getByText(payment_status)).toBeVisible();
    expect(card.queryByText('Original reason')).toBeNull();
    expect(card.queryByRole('link', { name: /Open payment/ })).toBeNull();
  });

  it('shows a proven legacy prepayment without inventing a payment or amount', async () => {
    const legacy = row({ key: 'legacy-paid', stage: 'skipped', origin: 'projection', payment_id: null,
      draft_id: null, payment_status: null, collection: null, total_fee: null, amount_basis: 'unknown',
      reasons: [{ code: 'PREPAID', label: 'Already paid for these lessons' }], action_url: '/billing/students/4' });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(
      stage === 'skipped' ? [legacy] : [], { ready_total: 0, counts: { ready: 0, attention: 0, prepare: 0, skipped: 1 } },
    )));
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'Skipped 1' }));
    const card = await screen.findByRole('article');
    expect(within(card).getByText('Lessons covered')).toBeVisible();
    expect(within(card).queryByText('Paid')).toBeNull();
    expect(within(card).getByText('No debit')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Autopay details' });
    expect(within(dialog).getByText('No debit')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Payment journey' })).toHaveAttribute('href', '/billing/students/4');
    expect(mocks.payment).not.toHaveBeenCalled();
  });

  it('waits for explicit policy dates and defaults an October visit to the first November collection', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-20T08:00:00Z'));
    let finish!: (value: typeof options) => void;
    mocks.options.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    show(''); expect(mocks.autopay).not.toHaveBeenCalled(); expect(screen.getByLabelText('Collection month')).toBeDisabled();
    await act(async () => finish(options));
    await screen.findByRole('article');
    expect(mocks.autopay.mock.lastCall![0].collection_month).toBe('2026-11');
    expect(screen.getByLabelText('Collection month')).toHaveValue('2026-11');
    expect(screen.getByLabelText('Collection month')).toHaveAttribute('min', '2026-11'); expect(screen.getByLabelText('Collection month')).toHaveAttribute('max', '2027-06');
  });

  it('explains unsupported months without silently opening another collection', async () => {
    show('2026-10');
    await screen.findByText('Choose a collection month from Nov 2026 to Jun 2027.');
    expect(mocks.autopay).not.toHaveBeenCalled(); expect(screen.getByLabelText('Collection month')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(screen.getByLabelText('Collection month'), { target: { value: '2026-11' } });
    await screen.findByRole('article'); expect(screen.queryByText('Choose a collection month from Nov 2026 to Jun 2027.')).not.toBeInTheDocument();
  });

  it('normalizes Various to all branches and resets paging when scope changes', async () => {
    mocks.location.mockReturnValue({ selectedLocation: 'Various', locations: ['All Locations', 'MSA', 'MSB', 'Various'], setSelectedLocation: mocks.setLocation });
    mocks.autopay.mockImplementation((params: { offset: number }) => Promise.resolve(response([row()], { total: 40, offset: params.offset })));
    const view = show(); await screen.findByRole('article');
    expect(screen.getByLabelText('Teaching branch')).toHaveValue('All Locations'); expect(screen.queryByRole('option', { name: 'Various' })).not.toBeInTheDocument();
    expect(screen.getByText('Choose home branch')).toBeVisible();
    expect(mocks.autopay.mock.lastCall![0].location).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(mocks.autopay.mock.lastCall![0].offset).toBe(25));
    mocks.location.mockReturnValue({ selectedLocation: 'MSB', locations: ['All Locations', 'MSA', 'MSB', 'Various'], setSelectedLocation: mocks.setLocation });
    view.rerender(<BillingAutopayRun initialCollectionMonth="2026-11" />);
    await waitFor(() => expect(mocks.autopay.mock.lastCall![0]).toEqual(expect.objectContaining({ location: 'MSB', offset: 0 })));
  });

  it('withholds stale totals and closes old details during a month change', async () => {
    const view = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' })); await screen.findByRole('dialog');
    let finish!: (value: BillingAutopayResponse) => void;
    mocks.autopay.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.change(screen.getByLabelText('Collection month'), { target: { value: '2026-12' } });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(screen.queryByText('MOP 6,000')).not.toBeInTheDocument(); expect(screen.queryByRole('article')).not.toBeInTheDocument();
    await act(async () => finish(response([], { collection_month: '2026-12', counts: { ready: 0, attention: 0, prepare: 0, skipped: 1 }, ready_total: 0 })));
    await screen.findByText('No payments are ready for this collection.');
    expect(screen.getByText('MOP 0')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Collection month'), { target: { value: '2026-11' } });
    await screen.findByRole('article'); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    view.unmount();
  });

  it('withholds open Ready details during refresh and closes them when the payment has been collected', async () => {
    const view = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Autopay ready')).toBeVisible());
    let finish!: (value: BillingAutopayResponse) => void;
    mocks.autopay.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    let refresh!: Promise<unknown>;
    act(() => { refresh = view.refresh(); });
    await within(dialog).findByText('Checking collection…');
    expect(dialog).toBeInTheDocument(); expect(within(dialog).getByText('Autopay ready')).not.toBeVisible();
    await act(async () => { finish(response([], { ready_total: 0, counts: { ready: 0, attention: 0, prepare: 0, skipped: 1 }, total: 0 })); await refresh; });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Ready 0' })).toHaveFocus());
    expect(screen.getByText('MOP 0')).toBeInTheDocument();
  });

  it('rebases an open detail onto changed collection checks for a row that remains in the tab', async () => {
    const first = row({ stage: 'attention', reasons: [{ code: 'MANDATE_NOT_READY', label: 'Autopay setup is not ready' }] });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'attention' ? [first] : [])));
    const view = show();
    fireEvent.click(await screen.findByRole('tab', { name: 'Needs attention 3' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Autopay setup is not ready')).toBeVisible());
    mocks.autopay.mockResolvedValueOnce(response([{ ...first, reasons: [{ code: 'ACCOUNT_INACTIVE', label: 'Autopay participation needs review' }] }]));
    await act(async () => { await view.refresh(); });
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(dialog).getByText('Autopay participation needs review')).toBeVisible();
    expect(within(dialog).queryByText('Autopay setup is not ready')).not.toBeInTheDocument();
  });

  it('keeps a selected phone tab in view after returning counts change the tab widths', async () => {
    show();
    const skipped = await screen.findByRole('tab', { name: 'Skipped 5' });
    const bar = screen.getByRole('tablist', { name: 'Autopay stages' });
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 240 } as DOMRect);
    vi.spyOn(skipped, 'getBoundingClientRect').mockImplementation(() => skipped.querySelector('span')
      ? { left: 270, right: 330 } as DOMRect : { left: 160, right: 220 } as DOMRect);
    let finish!: (value: BillingAutopayResponse) => void;
    mocks.autopay.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(skipped);
    await waitFor(() => expect(mocks.autopay.mock.lastCall![0].stage).toBe('skipped'));
    expect(bar.scrollLeft).toBe(0);
    await act(async () => finish(response([])));
    await screen.findByRole('tab', { name: 'Skipped 5' });
    await waitFor(() => expect(bar.scrollLeft).toBeGreaterThan(0));
    expect(skipped).toHaveAttribute('aria-selected', 'true');
  });

  it('isolates effective-role access and never exposes a write action in a Supervisor view', async () => {
    const view = show(); await screen.findByRole('article');
    mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: false, isReadOnly: true, canViewAdminPages: true, effectiveRole: 'Supervisor' });
    view.rerender(<BillingAutopayRun initialCollectionMonth="2026-11" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' }));
    await screen.findByRole('dialog'); expect(mocks.payment.mock.lastCall![0].canWrite).toBe(false);
    const calls = mocks.autopay.mock.calls.length;
    mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: false, canViewAdminPages: false, effectiveRole: 'Tutor', isImpersonating: true, impersonatedTutor: { id: 9 } });
    view.rerender(<BillingAutopayRun initialCollectionMonth="2026-11" />);
    expect(screen.getByText('Admin access is required to review autopay.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(screen.queryByText('MOP 6,000')).not.toBeInTheDocument(); expect(mocks.autopay).toHaveBeenCalledTimes(calls);
  });

  it('hides old results while a search is pending and retries an error without reporting zero readiness', async () => {
    show(); await screen.findByRole('article');
    mocks.autopay.mockRejectedValueOnce(new Error('Collection unavailable.'));
    fireEvent.change(screen.getByLabelText('Find a student'), { target: { value: '004' } });
    expect(screen.queryByRole('article')).not.toBeInTheDocument(); expect(screen.queryByText('MOP 6,000')).not.toBeInTheDocument();
    await screen.findByText('Collection unavailable.'); expect(screen.queryByText('MOP 0')).not.toBeInTheDocument();
    expect(mocks.autopay.mock.lastCall![0].search).toBe('004');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' })); await screen.findByRole('article');
  });
});


describe('direct autopay preparation', () => {
  function prepare(origin: 'draft' | 'projection' = 'projection') {
    const value = row({ key: 'prepare-one', stage: 'prepare', origin, payment_id: null, payment_status: null, draft_id: origin === 'draft' ? 'saved-one' : null, amount_basis: 'estimate', reasons: [origin === 'draft' ? { code: 'DRAFT_NOT_CONFIRMED', label: 'Confirm the saved enrollment' } : { code: 'ENROLLMENT_NOT_PREPARED', label: 'Prepare the enrollment' }] });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'prepare' ? [value] : [])));
    return value;
  }
  async function list() {
    const view = show(); fireEvent.click(await screen.findByRole('tab', { name: /To prepare/ })); await screen.findByRole('article'); return view;
  }
  it.each(['draft', 'projection'] as const)('opens the exact %s directly from its row', async origin => {
    const value = prepare(origin); await list();
    expect(screen.getByText(origin === 'draft' ? 'Draft' : 'Not started')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: `${origin === 'draft' ? 'Continue renewal' : 'Renew enrollment'} for Synthetic Student` }));
    await screen.findByRole('dialog', { name: 'Enrollment renewal' });
    expect(mocks.workspace.mock.lastCall![0]).toMatchObject({ row: { student: value.student, enrollment_ids: [7], origin, total_fee: null, amount_basis: 'unknown' }, initialAction: origin === 'draft' ? { kind: 'draft', id: 'saved-one' } : { kind: 'renew' } });
  });
  it.each(['draft', 'projection'] as const)('replaces the %s details journey link with direct review', async origin => {
    prepare(origin); await list(); const details = screen.getByRole('button', { name: 'Details for Synthetic Student' }); fireEvent.click(details);
    const dialog = await screen.findByRole('dialog', { name: 'Autopay details' });
    expect(within(dialog).queryByRole('link', { name: /Review/ })).not.toBeInTheDocument();
    if (origin === 'draft') {
      await waitFor(() => expect(within(dialog).getByText('Draft')).toBeVisible());
      expect(within(dialog).queryByText('Confirm the saved enrollment')).toBeNull();
    }
    fireEvent.click(within(dialog).getByRole('button', { name: origin === 'draft' ? 'Continue renewal' : 'Renew enrollment' }));
    await screen.findByRole('dialog', { name: 'Enrollment renewal' });
    expect(screen.queryByRole('dialog', { name: 'Autopay details' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close renewal' })); await waitFor(() => expect(details).toHaveFocus());
  });
  it('refreshes rows after creation without unmounting the open renewal', async () => {
    prepare(); await list(); fireEvent.click(screen.getByRole('button', { name: 'Renew enrollment for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Enrollment renewal' });
    mocks.autopay.mockResolvedValue(response([], { counts: { ready: 0, attention: 1, prepare: 0, skipped: 0 } }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm reviewed enrollment' })); await screen.findByRole('tab', { name: 'To prepare 0' });
    expect(screen.getByRole('dialog', { name: 'Enrollment renewal' })).toBe(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close renewal' })); await waitFor(() => expect(screen.getByRole('tab', { name: 'To prepare 0' })).toHaveFocus());
  });
  it.each(['readonly', 'paused', 'unavailable'])('does not offer creation when %s', async mode => {
    prepare();
    if (mode === 'readonly') mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: false, isReadOnly: true, canViewAdminPages: true, effectiveRole: 'Supervisor' });
    if (mode === 'paused') mocks.options.mockResolvedValue({ ...options, workflow_writes_available: false });
    if (mode === 'unavailable') mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'prepare' ? [row({ stage: 'prepare', origin: 'projection', payment_id: null })] : [], { preparation_available: false })));
    await list(); expect(screen.queryByRole('button', { name: /Renew enrollment for|Continue renewal for/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Details for Synthetic Student' })); const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /Renew enrollment|Continue renewal/ })).not.toBeInTheDocument(); expect(within(dialog).queryByRole('link', { name: /Review enrollment|Continue renewal/ })).not.toBeInTheDocument();
  });
  it.each(['month', 'branch', 'role', 'search'])('isolates open preparation when %s changes', async mode => {
    prepare(); const view = await list(); fireEvent.click(screen.getByRole('button', { name: 'Renew enrollment for Synthetic Student' })); await screen.findByRole('dialog', { name: 'Enrollment renewal' });
    if (mode === 'month') fireEvent.change(screen.getByLabelText('Collection month'), { target: { value: '2026-12' } });
    if (mode === 'search') fireEvent.change(screen.getByLabelText('Find a student'), { target: { value: 'Another' } });
    if (mode === 'branch') { mocks.location.mockReturnValue({ selectedLocation: 'MSB', locations: ['All Locations', 'MSA', 'MSB'], setSelectedLocation: mocks.setLocation }); view.rerender(<BillingAutopayRun initialCollectionMonth="2026-11" />); }
    if (mode === 'role') { mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: false, isReadOnly: true, canViewAdminPages: true, effectiveRole: 'Supervisor' }); view.rerender(<BillingAutopayRun initialCollectionMonth="2026-11" />); }
    expect(screen.queryByRole('dialog', { name: 'Enrollment renewal' })).not.toBeInTheDocument();
    await act(async () => {});
  });
});


describe('actionable Autopay attention', () => {
  function attention(onlyMandate = false) {
    const issue = onlyMandate
      ? { code: 'MANDATE_NOT_READY', message: 'Record bank authorisation before collecting this payment.', period: null }
      : { code: 'OFF_SLOT_ORIGINALS', message: 'Some original lessons use a different timetable.', period: null, record_evidence: [{ enrollment_id: 7, date: '2026-12-11', time_slot: '18:00 - 19:30' }] };
    const value = row({ key: 'attention-projection', stage: 'attention', origin: 'projection', payment_id: null,
      draft_id: null, payment_status: null, mandate_ready: false, amount_basis: 'estimate',
      reasons: [{ code: issue.code, label: issue.message }], issues: [issue] });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(stage === 'attention' ? [value] : [])));
    return value;
  }
  async function list() { const view = show();fireEvent.click(await screen.findByRole('tab', { name: /Needs attention/ }));await screen.findByRole('article');return view; }
  it('shows the actual problem and related record with suggested dates and estimated money', async () => {
    attention();await list();fireEvent.click(screen.getByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Autopay details' });
    await waitFor(() => expect(within(dialog).getByText('Some original lessons use a different timetable.')).toBeVisible());
    expect(within(dialog).getByRole('button', { name: 'Enrollment #7' })).toBeVisible();
    expect(within(dialog).getByText('Suggested notice')).toBeVisible();
    expect(within(dialog).getByText('Suggested bank debit')).toBeVisible();
    expect(within(dialog).getByText('Est. tuition')).toBeVisible();
    expect(within(dialog).queryByText('Check the enrollment records')).not.toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Record bank authorisation' })).toBeVisible());
    expect(within(dialog).queryByRole('link', { name: 'Payment journey' })).not.toBeInTheDocument();
  });
  it('opens the affected record without promoting a blocked entry to preparation', async () => {
    const value = attention();await list();fireEvent.click(screen.getByRole('button', { name: 'Review enrollment for Synthetic Student' }));
    await screen.findByRole('dialog', { name: 'Enrollment review' });
    expect(mocks.workspace.mock.lastCall![0]).toMatchObject({ allowPreparation: true, row: { stage: 'attention', enrollment_ids: [7], issues: value.issues, total_fee: null, amount_basis: 'unknown' } });
    expect(mocks.workspace.mock.lastCall![0].initialAction).toBeUndefined();
    expect(screen.queryByText('Renewal form')).not.toBeInTheDocument();
  });
  it('keeps authorisation-only attention focused on recording the mandate', async () => {
    attention(true);await list();
    expect(screen.queryByRole('button', { name: 'Review enrollment for Synthetic Student' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Details for Synthetic Student' }));
    const dialog=await screen.findByRole('dialog', { name: 'Autopay details' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Record bank authorisation' })).toBeVisible());
    expect(within(dialog).getByText('Autopay blocked')).toBeVisible();
    const record = within(dialog).getByRole('button', { name: 'Record bank authorisation' });
    expect(record).toHaveTextContent('Record bank authorisation');
    fireEvent.click(record);
    await waitFor(() => expect(within(dialog).getByRole('checkbox')).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByText('Autopay blocked')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Record bank authorisation' })).toHaveFocus();
    expect(mocks.savePreferences).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole('region', { name: 'Enrollment checks' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: 'Payment journey' })).not.toBeInTheDocument();
  });
  it('allows record inspection when creation is paused', async () => {
    attention();mocks.options.mockResolvedValue({ ...options, workflow_writes_available: false });await list();
    fireEvent.click(screen.getByRole('button', { name: 'Review enrollment for Synthetic Student' }));
    await screen.findByRole('dialog', { name: 'Enrollment review' });
    expect(mocks.workspace.mock.lastCall![0].allowPreparation).toBe(false);
    expect(screen.queryByText('Renewal form')).not.toBeInTheDocument();
  });
});

it('restores a skipped student’s details after visiting their payment journey', async () => {
  history.replaceState({}, '', '/admin/autopay');
  try {
    const legacy = row({ key: 'already-covered', stage: 'skipped', origin: 'projection', payment_id: null,
      draft_id: null, payment_status: null, collection: null, total_fee: null, amount_basis: 'unknown',
      reasons: [{ code: 'PREPAID', label: 'Already paid for these lessons' }], action_url: '/billing/students/4' });
    mocks.autopay.mockImplementation(({ stage }: { stage: BillingAutopayStage }) => Promise.resolve(response(
      stage === 'skipped' ? [legacy] : [], { ready_total: 0, counts: { ready: 0, attention: 0, prepare: 0, skipped: 1 } },
    )));
    const first = show();
    fireEvent.click(await screen.findByRole('tab', { name: 'Skipped 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Details for Synthetic Student' }));
    const link = await screen.findByRole('link', { name: 'Payment journey' });
    link.addEventListener('click', event => event.preventDefault());
    fireEvent.click(link);
    first.unmount();
    show();
    expect(await screen.findByRole('dialog', {name: 'Autopay details'})).toHaveTextContent('No debit');
  } finally { history.replaceState({}, '', '/'); }
});
