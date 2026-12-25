import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, type RefObject } from 'react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPaymentBatchModal } from './BillingPaymentBatchModal';
import type { PaymentBatchAction, PaymentBatchTarget } from '@/lib/billing-payment-batch';
import type { BillingPaymentDetail } from '@/types/billing';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), payment: vi.fn(), markPaymentSent: vi.fn(), recordPayment: vi.fn(), recordAutopayTransfer: vi.fn(), recordManualPayment: vi.fn(), invalidate: vi.fn(), close: vi.fn(), changed: vi.fn(), clipboard: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: mocks.auth }));
vi.mock('@/lib/billing-api', () => ({ billingAPI: mocks }));
vi.mock('@/lib/renewal-queue', () => ({ invalidateRenewalQueueCache: mocks.invalidate }));
vi.mock('@/lib/hooks/useSummerPreGradeWindow', () => ({ useSummerPreGradeWindow: () => false }));

function target(id: number): PaymentBatchTarget & { enrollmentIds: number[] } {
  return { paymentId: `payment-${id}`, student: { id, student_name: `Synthetic Student ${id}`, school_student_id: String(id), home_location: 'MSA', grade: 'F1', is_staff_referral: false }, enrollmentIds: [id * 10, id * 10 + 1] };
}
function payment(id: number): BillingPaymentDetail {
  return { id: `payment-${id}`, student_id: id, version: 2, status: 'Pending Payment', created_at: '2026-10-19', sent_at: null, sent_language: null, paid_at: null, payment_date: null, received_method: null, receipt_reference: null, coupon_status: 'reserved', note: null, can_copy: true, review_issues: [], batch_action_issue: null, history: [],
    lines: target(id).enrollmentIds.map((enrollment_id, index) => ({ enrollment_id, slot_index: index, tutor_id: 7, tutor_name: 'Synthetic Tutor', lesson_count: 4, gross_tuition: 1600, discount_amount: index === 0 ? 300 : 0, tuition_amount: index === 0 ? 1300 : 1600, materials_fee: 0 })),
    review: { student: target(id).student, source_fingerprint: `source-${id}`, evidence_hash: 'evidence', calendar_hash: 'calendar', policy_version: 'policy', review_hash: 'review', basis: 'paid_only', selected_enrollment_ids: [], confirmed_checks: [], issues: [],
      scenario: { first_lesson_date: '2026-11-02', slots: [{ weekday: 'Mon', location: 'MSA' }, { weekday: 'Thu', location: 'MSA' }], mode: 'transition', payment_method: 'autopay', materials_fee: 0, trial_deduction: false, mandate_ready: false },
      message: { template_version: 'v2', zh: 'Synthetic Chinese message', en: 'Synthetic English message', blocked_reasons: [] },
      period: { number: 1, kind: 'transition', explanation: '', coverage_from: '2026-11-01', coverage_through: '2026-12-31', first_lesson_date: '2026-11-02', last_lesson_date: '2026-12-21', lesson_count: 8, counts_by_month: [{ month: '2026-11', lessons: 4 }, { month: '2026-12', lessons: 4 }], counts_by_slot: [4, 4], lessons: [], gross_tuition: 3200, deductions: [{ kind: 'ordinary', amount: 300 }], tuition_after_deductions: 2900, materials_fee: 0, total_fee: 2900, adjustment_reason: null, requires_review: false,
        collection: { method: 'manual', notice_from: '2026-10-12', notice_to: '2026-10-18', debit_from: null, debit_to: null, due_before_lesson: '2026-11-02', gap_min_days: null, gap_max_days: null } } },
  };
}
function studentId(paymentId: string) { return Number(paymentId.split('-')[1]); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function Wrapper({ children }: { children: React.ReactNode }) { return <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, shouldRetryOnError: false }}>{children}</SWRConfig>; }
function show(action: PaymentBatchAction = 'paid', targets = [target(10), target(2)], writesAvailable = true) {
  const props = { targets, action, writesAvailable, trigger: createRef<HTMLButtonElement>(), onClose: mocks.close, onChanged: mocks.changed };
  return { ...render(<BillingPaymentBatchModal {...props} />, { wrapper: Wrapper }), props };
}
async function ready() {
  await waitFor(() => expect(screen.queryByText('Checking payments…')).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole('dialog')).toBeVisible());
}
function row(id: number) { return screen.getByRole('article', { name: `Payment for Synthetic Student ${id}` }); }
function openMessage(id: number) {
  fireEvent.click(within(row(id)).getByRole('button', { name: 'Fee message' }));
}
function acknowledge(action: PaymentBatchAction = 'paid') { if (action === 'sent') fireEvent.click(screen.getByRole('checkbox', { name: 'I’ve sent the selected fee messages.' })); }
function confirm(action: PaymentBatchAction = 'paid') { fireEvent.click(screen.getByRole('button', { name: action === 'paid' ? /^Record \d+ payments?$/ : /^Mark .*messages? as sent$/ })); }
function sharedDate() { return screen.getByLabelText('Date for selected payments'); }
function methodButton(id: number, name: string) { return within(row(id)).getByRole('button', { name }); }
function sharedLanguage() { return screen.getByLabelText('Language for selected messages', { selector: '#batch-message-language' }); }
function selectStudent(id: number) { fireEvent.click(within(row(id)).getByRole('checkbox', { name: `Select Synthetic Student ${id}` })); }

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.clipboard } });
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: true, effectiveRole: 'Admin', isReadOnly: false });
  mocks.payment.mockImplementation(async (id: string) => payment(studentId(id)));
  mocks.recordManualPayment.mockImplementation(async (id: string, body: { payment_date: string; method: 'bank_transfer' | 'cash' }) => ({ ...payment(studentId(id)), version: 3, status: 'Paid', payment_date: body.payment_date, received_method: body.method }));
  mocks.markPaymentSent.mockImplementation(async (id: string, body: { language: 'zh' | 'en' }) => ({ ...payment(studentId(id)), version: 3, sent_at: '2026-10-22T01:00:00', sent_language: body.language }));
  mocks.invalidate.mockResolvedValue(undefined);
});

describe('combined-payment batch review', () => {
  it('deduplicates payments, sorts school IDs and displays both weekly classes as one payment', async () => {
    show('paid', [target(10), target(2), target(2)]); await ready();
    expect(screen.getAllByRole('article').map(element => element.getAttribute('aria-label'))).toEqual(['Payment for Synthetic Student 2', 'Payment for Synthetic Student 10']);
    expect(mocks.payment).toHaveBeenCalledTimes(2);
    expect(within(row(2)).getByText('8 sessions')).toBeVisible();
    expect(within(row(2)).getByText('2 weekly classes')).toBeVisible();
    expect(within(row(2)).getByText('MOP 2,900')).toBeVisible();
    expect(within(row(2)).getByRole('link', { name: 'Synthetic Student 2' })).toHaveAttribute('href', '/students/2');
    expect(screen.getByText('MOP 5,800')).toBeVisible();
    expect(mocks.recordManualPayment).not.toHaveBeenCalled(); expect(mocks.markPaymentSent).not.toHaveBeenCalled(); expect(mocks.clipboard).not.toHaveBeenCalled();
  });

  it('confirms directly without receipt acknowledgement and validates dates', async () => {
    show(); await ready();
    const submit = screen.getByRole('button', { name: /^Record \d+ payments?$/ });
    expect(submit).toBeEnabled();
    expect(methodButton(10, 'Bank transfer')).toHaveAttribute('aria-pressed', 'true');
    expect(methodButton(10, 'Cash')).toHaveAttribute('aria-pressed', 'false');
    expect(within(row(10)).queryByRole('button', { name: 'Autopay' })).toBeNull();
    expect(screen.queryByText('Selected payments only.')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /full amounts/ })).not.toBeInTheDocument();
    fireEvent.change(sharedDate(), { target: { value: '' } });
    expect(submit).toBeDisabled();
    fireEvent.change(sharedDate(), { target: { value: '2026-10-20' } });
    expect(submit).toBeEnabled();
    expect(mocks.recordManualPayment).not.toHaveBeenCalled();
  });

  it('blocks future dates only for selected payments and updates the total', async () => {
    show(); await ready();
    const date = within(row(2)).getByLabelText(/^Payment date for /);
    fireEvent.change(date, { target: { value: '2099-12-31' } });
    expect(within(row(2)).getByRole('alert')).toHaveTextContent('Choose today or an earlier date.');
    expect(screen.getByRole('button', { name: 'Record 2 payments' })).toBeDisabled();
    selectStudent(2);
    expect(screen.getByRole('button', { name: 'Record 1 payment' })).toBeEnabled();
    expect(screen.queryByText('MOP 5,800')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBePartiallyChecked();
    fireEvent.change(sharedDate(), { target: { value: '2026-10-20' } });
    expect(date).toHaveValue('2099-12-31');
    confirm();
    await screen.findByRole('button', { name: 'Paid 1' });
    expect(mocks.recordManualPayment).toHaveBeenCalledExactlyOnceWith('payment-10', expect.objectContaining({ payment_date: '2026-10-20' }), expect.any(AbortSignal));
  });

  it('holds confirmation for an empty common date without describing matching dates as mixed', async () => {
    show(); await ready();
    fireEvent.change(sharedDate(), { target: { value: '' } });
    expect(sharedDate()).toHaveValue('');
    expect(screen.queryByText('Mixed dates')).not.toBeInTheDocument();
    for (const id of [2, 10]) expect(within(row(id)).getByLabelText(/^Payment date for /)).toHaveValue('');
    expect(screen.getByRole('button', { name: /^Record \d+ payments?$/ })).toBeDisabled();
    expect(mocks.recordManualPayment).not.toHaveBeenCalled();
  });

  it('copies a freshly checked message without recording it, and resets confirmation on select all', async () => {
    show('sent'); await ready(); openMessage(2);
    expect(within(row(2)).getByText('Synthetic Chinese message')).toBeVisible();
    fireEvent.click(within(row(2)).getByRole('button', { name: 'Copy message' }));
    expect(await screen.findByText('Copied')).toBeVisible();
    expect(mocks.payment).toHaveBeenCalledTimes(3);
    expect(mocks.clipboard).toHaveBeenCalledWith('Synthetic Chinese message');
    fireEvent.change(sharedLanguage(), { target: { value: 'en' } });
    expect(screen.queryByText('Copied')).toBeNull();
    expect(within(row(2)).getByText('Synthetic English message')).toBeVisible();
    acknowledge('sent');
    const all = screen.getByRole('checkbox', { name: 'Select all' });
    fireEvent.click(all);
    expect(screen.getByRole('button', { name: 'Mark as sent' })).toBeDisabled();
    selectStudent(2);
    expect(all).toBePartiallyChecked();
    expect(screen.getByRole('button', { name: 'Mark 1 message as sent' })).toBeDisabled();
    expect(mocks.markPaymentSent).not.toHaveBeenCalled();
  });

  it('keeps the text available if clipboard access fails', async () => {
    mocks.clipboard.mockRejectedValueOnce(new Error('Access denied'));
    show('sent'); await ready(); openMessage(2);
    fireEvent.click(within(row(2)).getByRole('button', { name: 'Copy message' }));
    expect(await within(row(2)).findByRole('alert')).toHaveTextContent('Select the text');
    expect(within(row(2)).getByText('Synthetic Chinese message')).toBeVisible();
    expect(mocks.markPaymentSent).not.toHaveBeenCalled();
  });

  it('blocks stale copies and keeps the other student available', async () => {
    show('sent'); await ready(); openMessage(2); acknowledge('sent');
    mocks.payment.mockResolvedValueOnce({ ...payment(2), version: 99 });
    fireEvent.click(within(row(2)).getByRole('button', { name: 'Copy message' }));
    const blocked = await screen.findByRole('region', { name: 'Messages needing review' });
    expect(within(blocked).getByRole('link', { name: 'Open payment' })).toHaveAttribute('href', '/billing/students/2?view=payments&payment=payment-2');
    expect(within(blocked).queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark 1 message as sent' })).toBeDisabled();
    expect(mocks.clipboard).not.toHaveBeenCalled();
    expect(mocks.markPaymentSent).not.toHaveBeenCalled();
  });

  it('retries only the unconfirmed message with its original request', async () => {
    mocks.markPaymentSent.mockRejectedValueOnce(new Error('Connection lost'));
    show('sent'); await ready(); acknowledge('sent'); confirm('sent');
    await screen.findByRole('button', { name: 'Sent 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Sent 2' });
    expect(mocks.markPaymentSent.mock.calls.map(([id]) => id)).toEqual(['payment-2', 'payment-10', 'payment-2']);
    expect(mocks.markPaymentSent.mock.calls[2][1]).toEqual(mocks.markPaymentSent.mock.calls[0][1]);
  });

  it('updates the selected message languages immediately and shows mixed individual choices', async () => {
    show('sent'); await ready(); openMessage(2); openMessage(10);
    expect(screen.queryByRole('button', { name: 'Apply to selected' })).not.toBeInTheDocument();
    acknowledge('sent');
    fireEvent.change(sharedLanguage(), { target: { value: 'en' } });
    expect(screen.getByRole('button', { name: /^Mark .*messages? as sent$/ })).toBeDisabled();
    for (const id of [2, 10]) expect(within(row(id)).getByLabelText(`Message language for Synthetic Student ${id}`)).toHaveValue('en');
    fireEvent.change(within(row(2)).getByLabelText('Message language for Synthetic Student 2'), { target: { value: 'zh' } });
    expect(sharedLanguage()).toHaveDisplayValue('Mixed');
    selectStudent(2);
    expect(sharedLanguage()).toHaveDisplayValue('English');
    fireEvent.change(sharedLanguage(), { target: { value: 'zh' } });
    expect(within(row(2)).getByLabelText('Message language for Synthetic Student 2')).toHaveValue('zh');
    selectStudent(2);
    expect(sharedLanguage()).toHaveDisplayValue('Chinese');
    selectStudent(2);
    fireEvent.change(sharedLanguage(), { target: { value: 'en' } });
    expect(within(row(2)).getByLabelText('Message language for Synthetic Student 2')).toHaveValue('zh');
    expect(within(row(10)).getByLabelText('Message language for Synthetic Student 10')).toHaveValue('en');
    selectStudent(2);
    expect(sharedLanguage()).toHaveDisplayValue('Mixed');
    acknowledge('sent'); confirm('sent');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sent 2' })).toBeVisible());
    expect(mocks.markPaymentSent).toHaveBeenNthCalledWith(1, 'payment-2', expect.objectContaining({ language: 'zh' }), expect.any(AbortSignal));
    expect(mocks.markPaymentSent).toHaveBeenNthCalledWith(2, 'payment-10', expect.objectContaining({ language: 'en' }), expect.any(AbortSignal));
    expect(mocks.clipboard).not.toHaveBeenCalled();
  });

  it('requires sent acknowledgement and sends each chosen language without copying messages', async () => {
    show('sent'); await ready(); openMessage(2); openMessage(10);
    expect(screen.getByRole('button', { name: /^Mark .*messages? as sent$/ })).toBeDisabled();
    fireEvent.change(within(row(2)).getByLabelText('Message language for Synthetic Student 2'), { target: { value: 'en' } });
    acknowledge('sent'); confirm('sent');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sent 2' })).toBeVisible());
    expect(mocks.markPaymentSent).toHaveBeenNthCalledWith(1, 'payment-2', expect.objectContaining({ language: 'en' }), expect.any(AbortSignal));
    expect(mocks.markPaymentSent).toHaveBeenNthCalledWith(2, 'payment-10', expect.objectContaining({ language: 'zh' }), expect.any(AbortSignal));
    expect(mocks.clipboard).not.toHaveBeenCalled(); expect(mocks.recordManualPayment).not.toHaveBeenCalled();
  });

  it('blocks bank-claimed records while leaving eligible students selected', async () => {
    mocks.payment.mockImplementation(async (id: string) => {
      const value = payment(studentId(id));
      if (id === 'payment-2') value.batch_action_issue = 'Open this payment in the Autopay list.';
      if (id === 'payment-3') value.batch_action_issue = 'Payment is already in a bank file.';
      return value;
    });
    show('paid', [target(2), target(3), target(10)]); await ready();
    expect(within(row(2)).getByText('Open this payment in the Autopay list.')).toBeVisible();
    expect(within(row(3)).getByText('Payment is already in a bank file.')).toBeVisible();
    expect(within(row(2)).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(row(3)).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Needs review 2' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Record 1 payment' })).toBeEnabled();
    expect(screen.getByText('1 selected').parentElement).toHaveTextContent('MOP 2,900');
    fireEvent.click(methodButton(10, 'Cash'));
     confirm();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Paid 1' })).toBeVisible());
    expect(mocks.recordManualPayment).toHaveBeenCalledOnce(); expect(mocks.recordManualPayment.mock.calls[0][0]).toBe('payment-10');
    expect(mocks.recordManualPayment.mock.calls[0][1]).toEqual(expect.objectContaining({ method: 'cash' }));
  });

  it('keeps successful students complete while an uncertain request retries its exact original body', async () => {
    mocks.recordManualPayment.mockImplementation(async (id: string, body: { payment_date: string; method: 'bank_transfer' | 'cash' }) => {
      if (id === 'payment-2' && mocks.recordManualPayment.mock.calls.filter(call => call[0] === id).length === 1) throw new TypeError('Response lost.');
      return { ...payment(studentId(id)), version: 3, status: 'Paid', payment_date: body.payment_date, received_method: body.method };
    });
    show(); await ready();  confirm();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Paid 1' })).toBeVisible());
    const request = mocks.recordManualPayment.mock.calls[0][1];
    expect(within(row(2)).getByRole('alert')).toHaveTextContent('Response lost.');
    expect(within(row(2)).queryByLabelText(/^Payment date for /)).not.toBeInTheDocument();
    expect(within(row(2)).queryByRole('button', { name: 'Recheck' })).not.toBeInTheDocument();

    fireEvent.click(within(row(2)).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Paid 2' })).toBeVisible());
    expect(mocks.recordManualPayment.mock.calls.map(call => call[0])).toEqual(['payment-2', 'payment-10', 'payment-2']);
    expect(mocks.recordManualPayment.mock.calls[2][1]).toBe(request);
    expect(mocks.payment).toHaveBeenCalledTimes(4);
    expect(within(row(10)).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('shows a missing language as a review issue and never marks that message sent', async () => {
    mocks.payment.mockImplementation(async (id: string) => { const value = payment(studentId(id)); value.review.message.en = null; return value; });
    show('sent', [target(2)]); await ready(); openMessage(2);
    fireEvent.change(screen.getByLabelText('Message language for Synthetic Student 2'), { target: { value: 'en' } });
    acknowledge('sent'); confirm('sent');
    expect(await screen.findByText('This language is not available.')).toBeVisible();
    expect(mocks.markPaymentSent).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Mark .*messages? as sent$/ })).toBeDisabled();
  });

  it.each(['read-only role', 'another administrator', 'writes disabled'] as const)('aborts a held write and stops remaining students on %s change', async change => {
    const held = deferred<BillingPaymentDetail>(); mocks.recordManualPayment.mockReturnValue(held.promise);
    const view = show(); await ready();  confirm();
    await waitFor(() => expect(mocks.recordManualPayment).toHaveBeenCalledOnce());
    const signal = mocks.recordManualPayment.mock.calls[0][2] as AbortSignal;
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText('Open payment')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Close modal$/ })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' }); expect(mocks.close).not.toHaveBeenCalled();
    const nextProps = { ...view.props };
    if (change === 'read-only role') mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: false, effectiveRole: 'Supervisor', isReadOnly: true });
    if (change === 'another administrator') mocks.auth.mockReturnValue({ user: { id: 9 }, isAdmin: true, effectiveRole: 'Admin', isReadOnly: false });
    if (change === 'writes disabled') nextProps.writesAvailable = false;
    view.rerender(<BillingPaymentBatchModal {...nextProps} />);
    expect(signal.aborted).toBe(true);
    const request = mocks.recordManualPayment.mock.calls[0][1];
    await act(async () => held.resolve({ ...payment(2), status: 'Paid', payment_date: request.payment_date, received_method: request.method }));
    expect(mocks.recordManualPayment).toHaveBeenCalledOnce();
    expect(screen.queryByRole('region', { name: 'Recorded payments' })).not.toBeInTheDocument();
  });

  it('aborts held initial reads on unmount without any mutations', async () => {
    const held = deferred<BillingPaymentDetail>(); mocks.payment.mockReturnValue(held.promise);
    const view = show(); const signals = mocks.payment.mock.calls.map(call => call[2] as AbortSignal);
    view.unmount(); expect(signals.every(signal => signal.aborted)).toBe(true);
    await act(async () => held.resolve(payment(2)));
    expect(mocks.recordManualPayment).not.toHaveBeenCalled(); expect(mocks.markPaymentSent).not.toHaveBeenCalled();
  });

  it('keeps disabled activation and read-only access from confirming payments', async () => {
    const view = show('paid', [target(2)], false); await ready();
    expect(screen.getByText('Payment recording is not enabled yet.')).toBeVisible();
    expect(screen.getByRole('button', { name: /^Record \d+ payments?$/ })).toBeDisabled();
    expect(screen.queryByRole('checkbox', { name: 'The full amounts shown have been received.' })).not.toBeInTheDocument();
    mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: false, effectiveRole: 'Tutor', isReadOnly: true });
    view.rerender(<BillingPaymentBatchModal {...view.props} />);
    await waitFor(() => expect(screen.getByText('Read-only access.')).toBeVisible());
    expect(mocks.recordManualPayment).not.toHaveBeenCalled();
  });

  it('focuses results after confirmation and returns focus to the original trigger on unmount', async () => {
    const trigger = document.createElement('button'); trigger.textContent = 'Open batch'; document.body.append(trigger);
    const ref = { current: trigger } as RefObject<HTMLButtonElement>;
    const props = { targets: [target(2)], action: 'paid' as const, writesAvailable: true, trigger: ref, onClose: mocks.close, onChanged: mocks.changed };
    const view = render(<BillingPaymentBatchModal {...props} />, { wrapper: Wrapper }); await ready();
    expect(screen.getByRole('dialog', { name: /^Review payments$/ })).toBeVisible();
     confirm();
    const result = await screen.findByRole('heading', { name: /1 payment, 1 paid/ }); await waitFor(() => expect(result).toHaveFocus());
    view.unmount(); expect(trigger).toHaveFocus(); trigger.remove();
  });
});

it('reviews autopay with the planned method selected, editable date and direct confirmation', async () => {
  function autopay(id: string) { const value = payment(studentId(id)); value.review.period.collection.method = 'autopay'; return value; }
  mocks.payment.mockImplementation(async (id: string) => autopay(id));
  mocks.recordPayment.mockImplementation(async (id: string, body) => ({ ...autopay(id), version: 3, status: 'Paid', payment_date: body.payment_date, received_method: body.method }));
  show(); await ready();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Record \d+ payments?$/ })).toBeEnabled();
  expect(within(row(2)).getByText('Autopay')).toBeVisible();
  fireEvent.change(sharedDate(), { target: { value: '2026-10-20' } });
   confirm();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Paid 2' })).toBeVisible());
  expect(mocks.recordPayment).toHaveBeenCalledTimes(2);
  expect(mocks.recordPayment).toHaveBeenNthCalledWith(1, 'payment-2', expect.objectContaining({ method: 'autopay', payment_date: '2026-10-20', amount: 2900 }), expect.any(AbortSignal));
  expect(mocks.recordManualPayment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(mocks.close).toHaveBeenCalledWith(['payment-2', 'payment-10']);
});

it('keeps a manual receipt on just one Autopay row when setting a shared date', async () => {
  const autopay = (id: string) => {
    const value = payment(studentId(id));
    value.review.period.collection.method = 'autopay';
    return value;
  };
  mocks.payment.mockImplementation(async (id: string) => autopay(id));
  const paid = (id: string, body: { method: string; payment_date: string }) =>
    ({ ...autopay(id), status: 'Paid', received_method: body.method, payment_date: body.payment_date });
  mocks.recordAutopayTransfer.mockImplementation(async (_student, id, body) => paid(id, body));
  mocks.recordPayment.mockImplementation(async (id, body) => paid(id, body));
  show(); await ready();
  expect(screen.queryByText('Selected payments only.')).toBeNull();
  fireEvent.click(methodButton(2, 'Bank transfer'));
  await waitFor(() => expect(screen.getByText(/Future Autopay stays unchanged/)).toBeVisible());
  selectStudent(2);
  await waitFor(() => expect(screen.queryByText(/Future Autopay stays unchanged/)).toBeNull());
  selectStudent(2);
  await waitFor(() => expect(screen.getByText(/Future Autopay stays unchanged/)).toBeVisible());
  fireEvent.change(sharedDate(), { target: { value: '2026-10-20' } });
  expect(mocks.recordAutopayTransfer).not.toHaveBeenCalled();
  confirm();
  await screen.findByRole('button', { name: 'Paid 2' });
  expect(mocks.recordAutopayTransfer).toHaveBeenCalledExactlyOnceWith(2, 'payment-2',
    expect.objectContaining({ method: 'bank_transfer', payment_date: '2026-10-20', amount: 2900 }), expect.any(AbortSignal));
  expect(mocks.recordPayment).toHaveBeenCalledExactlyOnceWith('payment-10',
    expect.objectContaining({ method: 'autopay' }), expect.any(AbortSignal));
  expect(within(row(2)).getByText('Bank transfer')).toBeVisible();
  expect(mocks.recordManualPayment).not.toHaveBeenCalled();
});

it('records mixed manual and autopay selections with shared dates and separate method controls',async()=>{
 const getPayment=(id:string)=>{const value=payment(studentId(id));if(id==='payment-2')value.review.period.collection.method='autopay';return value;};
 mocks.payment.mockImplementation(async(id:string)=>getPayment(id));
 mocks.recordPayment.mockImplementation(async(id:string,body)=>({...getPayment(id),version:3,status:'Paid',payment_date:body.payment_date,received_method:body.method}));
 show();await ready();
 const manualMethod = methodButton(10, 'Bank transfer');
 expect(manualMethod).toHaveAttribute('aria-pressed', 'true');expect(manualMethod).toBeEnabled();
 expect(screen.queryByRole('option',{name:'Mixed'})).not.toBeInTheDocument();
 expect(screen.queryByRole('checkbox',{name:/full amounts/})).not.toBeInTheDocument();
 expect(within(row(2)).queryByRole('combobox')).not.toBeInTheDocument();
 fireEvent.click(methodButton(10, 'Cash'));
 fireEvent.change(sharedDate(),{target:{value:'2026-10-20'}});
 expect(within(row(2)).getByText('Autopay')).toBeVisible();
 confirm();await waitFor(()=>expect(screen.getByRole('button', { name: 'Paid 2' })).toBeVisible());
 expect(mocks.recordPayment).toHaveBeenCalledExactlyOnceWith('payment-2',expect.objectContaining({method:'autopay',payment_date:'2026-10-20'}),expect.any(AbortSignal));
 expect(mocks.recordManualPayment).toHaveBeenCalledExactlyOnceWith('payment-10',expect.objectContaining({method:'cash',payment_date:'2026-10-20'}),expect.any(AbortSignal));
});

it('preserves separate manual methods and dates when updating selected payment dates', async () => {
 show('paid', [target(2), target(3), target(10)]); await ready();
 expect(screen.queryByRole('link', { name: 'Open payment' })).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Recheck' })).not.toBeInTheDocument();
 expect(within(row(2)).getByLabelText(/^Payment date for /)).toBeVisible();
 fireEvent.change(within(row(2)).getByLabelText(/^Payment date for /), {target:{value:'2026-10-19'}});
 fireEvent.click(methodButton(2, 'Cash'));
 selectStudent(2);
 fireEvent.change(sharedDate(), {target:{value:'2026-10-20'}});
 selectStudent(2);
 expect(screen.getByText('Mixed dates')).toBeVisible();
 expect(within(row(2)).getByLabelText(/^Payment date for /)).toHaveValue('2026-10-19');
 confirm(); await waitFor(()=>expect(screen.getByRole('button', { name: 'Paid 3' })).toBeVisible());
 expect(mocks.recordManualPayment).toHaveBeenNthCalledWith(1,'payment-2',expect.objectContaining({method:'cash',payment_date:'2026-10-19'}),expect.any(AbortSignal));
 expect(mocks.recordManualPayment).toHaveBeenNthCalledWith(2,'payment-3',expect.objectContaining({method:'bank_transfer',payment_date:'2026-10-20'}),expect.any(AbortSignal));
});

it('holds changed records without recheck controls while completing unchanged payments', async () => {
 show(); await ready();
 mocks.payment.mockImplementation(async (id: string) => {const value=payment(studentId(id));if(id==='payment-2')value.version=3;return value;});
 confirm();await waitFor(()=>expect(screen.getByRole('button', { name: 'Paid 1' })).toBeVisible());
 expect(within(row(2)).getByRole('alert')).toHaveTextContent('This payment changed. Check it again.');
 expect(screen.queryByRole('button',{name:'Recheck'})).not.toBeInTheDocument();
 expect(mocks.recordManualPayment).toHaveBeenCalledOnce();
});

it('keeps an uncertain payment frozen while another manual entry changes method', async () => {
 mocks.recordManualPayment.mockImplementation(async (id: string, body) => {
  if(id === 'payment-2' && mocks.recordManualPayment.mock.calls.filter(call=>call[0]===id).length===1) throw new TypeError('Response lost.');
  return {...payment(studentId(id)),version:3,status:'Paid',payment_date:body.payment_date,received_method:body.method};
 });
 show();await ready();selectStudent(10);confirm();
 const review = await screen.findByRole('region', { name: 'Payments needing review' });
 expect(within(review).getByRole('button', { name: 'Retry' })).toBeEnabled();
 const original=mocks.recordManualPayment.mock.calls[0][1];
 fireEvent.click(methodButton(10, 'Cash'));
 selectStudent(10);fireEvent.change(within(row(10)).getByLabelText(/^Payment date for /),{target:{value:'2026-10-20'}});
 fireEvent.click(within(row(2)).getByRole('button',{name:'Retry'}));
 await waitFor(()=>expect(screen.getByRole('button', { name: 'Paid 1' })).toBeVisible());
 expect(mocks.recordManualPayment.mock.calls[1][1]).toBe(original);
 confirm();await waitFor(()=>expect(screen.getByRole('button', { name: 'Paid 2' })).toBeVisible());
 expect(mocks.recordManualPayment.mock.calls[2][1]).toEqual(expect.objectContaining({method:'cash',payment_date:'2026-10-20'}));
});

it('shows a plain date field without batch controls when confirming one payment', async () => {
 show('paid', [target(2)]); await ready();
 expect(screen.queryByText('Selected payments')).not.toBeInTheDocument();
 expect(screen.queryByRole('button', {name:'Use individual dates'})).not.toBeInTheDocument();
 expect(screen.queryByLabelText('Date for selected payments')).toBeNull();
 const singleDate = within(row(2)).getByLabelText(/^Payment date for /);
 expect(singleDate).toBeEnabled();
 fireEvent.change(singleDate, {target:{value:'2026-10-20'}});
 fireEvent.click(methodButton(2, 'Cash'));
 expect(screen.getByRole('button',{name:'Record 1 payment'})).toBeEnabled();
 confirm(); await screen.findByRole('button', { name: 'Paid 1' });
 expect(mocks.recordManualPayment).toHaveBeenCalledExactlyOnceWith('payment-2',expect.objectContaining({payment_date:'2026-10-20',method:'cash'}),expect.any(AbortSignal));
});
