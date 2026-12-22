import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import useSWR, { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillingPaymentDetail, BillingQueueRow } from '@/types/billing';
import { BillingRenewalWorkspace } from './BillingRenewalWorkspace';
import type { BillingRenewalAction } from './BillingRenewalPanel';

const mocks = vi.hoisted(() => ({ detail: vi.fn(), modal: vi.fn() }));
vi.mock('@/components/ui/modal', () => ({ Modal: (props: { children: React.ReactNode; headerEnd?: React.ReactNode; onClose: () => void; footer?: React.ReactNode; persistent?: boolean }) => { mocks.modal(props); return <div role="dialog">{props.headerEnd}<button onClick={props.onClose}>Close modal</button>{props.children}{props.footer}</div>; } }));
vi.mock('@/hooks/useOverlayLayer', () => ({ useOverlayLayer: () => ({ isTopmost: true, zIndex: 50 }) }));
vi.mock('./BillingDraftReview', () => ({ BillingDraftFocus: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/enrollments/EnrollmentDetailModal', () => ({ EnrollmentDetailModal: (props: { enrollmentId: number; onCreateBillingRenewal?: () => void; onOpenBillingPayment?: (id: string) => void }) => {
  mocks.detail(props);
  return <div aria-label="Current enrollment"><p>Enrollment {props.enrollmentId}</p>{props.onCreateBillingRenewal && <button onClick={props.onCreateBillingRenewal}>Renew</button>}<button onClick={() => props.onOpenBillingPayment?.('exact-payment')}>Open existing payment</button></div>;
} }));
vi.mock('./BillingRenewalPanel', () => ({ BillingRenewalPanel: ({ initialAction, onActionChange, onOpenEnrollment, onBusyChange, onCreated, onChanged }: { onChanged: () => void; onCreated?: (payment: BillingPaymentDetail) => void; onBusyChange: (busy: boolean) => void; initialAction: BillingRenewalAction; onActionChange: (action: BillingRenewalAction) => void; onOpenEnrollment: (id: number) => void }) => <div aria-label="Renewal form"><input aria-label="Renewal note" /><p>{initialAction.kind === 'renew' ? 'Next enrollment' : initialAction.id}</p><button onClick={() => onActionChange({ kind: 'draft', id: 'saved-3' })}>Save reviewed draft</button><button onClick={() => { onActionChange({ kind: 'payment', id: 'created-4' }); onChanged(); onCreated?.({ id: 'created-4', lines: [{ enrollment_id: 22 }] } as BillingPaymentDetail); }}>Confirm reviewed enrollment</button><button onClick={() => onOpenEnrollment(22)}>View created enrollment</button><button onClick={onChanged}>Record payment update</button><button onClick={() => onBusyChange(true)}>Start saving</button><button onClick={() => onBusyChange(false)}>Finish saving</button></div> }));

function row(): BillingQueueRow {
  const enrollment = { enrollment_id: 7, tutor_id: 2, tutor_name: 'Tutor A', weekday: 'Mon', time_slot: '16:45 - 18:15', location: 'MSA', first_lesson_date: '2026-09-07', effective_end_date: '2026-11-30', last_original_date: '2026-11-02', last_paid_original_date: '2026-11-02', payment_status: 'Paid', lesson_count: 6, sessions_remaining: 2, fee_message_marked_sent: true };
  return { key: 'student-4', student: { id: 4, student_name: 'Example Student', school_student_id: '004', home_location: 'MSA', grade: 'F1', is_staff_referral: false }, stage: 'prepare', origin: 'projection', payment_method: null, collection: null, first_lesson_date: null, coverage_through: null, lesson_count: null, total_fee: null, amount_basis: 'unknown', prepare_on: null, due_date: null, overdue: false, ready_now: true, draft_id: null, payment_id: null, enrollment_ids: [7, 8], payment_ids: [], issues: [], note: '', action_url: '/billing/students/4', current_enrollments: [enrollment, { ...enrollment, enrollment_id: 8, weekday: 'Thu' }] };
}
function show(value = row(), initialAction?: BillingRenewalAction) {
  return render(<BillingRenewalWorkspace row={value} initialAction={initialAction} trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} />);
}
beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 }); mocks.detail.mockReset(); });

describe('familiar renewal workspace', () => {
  it('keeps the queue warning with the affected enrollment before renewal', () => {
    show({ ...row(), needs_checking: true, issues: [{ code: 'TIMETABLE_CHANGE_REVIEW', message: 'Confirm the Sunday class time.', period: null }] });
    expect(mocks.modal.mock.lastCall![0].title).toBe('Check enrollment');
    expect(screen.getByText('Confirm the Sunday class time.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
    expect(screen.queryByText('Confirm the Sunday class time.')).not.toBeInTheDocument();
  });

  it('retains entered payment details when checking either timetable on desktop', () => {
    show(row(), { kind: 'payment', id: 'exact-payment' });
    expect(screen.getByRole('tab', { name: 'Payment' })).toHaveAttribute('aria-selected', 'true');
    expect(mocks.detail.mock.lastCall![0].activePaymentId).toBe('exact-payment');
    fireEvent.change(screen.getByLabelText('Renewal note'), { target: { value: 'Transfer receipt' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Enrollment' }));
    fireEvent.change(screen.getByLabelText('Enrollment details'), { target: { value: '8' } });
    expect(screen.getByText('Enrollment 8')).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Payment' }));
    expect(screen.getByLabelText('Renewal note')).toHaveValue('Transfer receipt');
  });

  it('requires a decision before replacing renewal edits with the previous payment', () => {
    show(row(), { kind: 'renew' });
    fireEvent.change(screen.getByLabelText('Renewal note'), { target: { value: 'New timetable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Renewal note')).toHaveValue('New timetable');
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('exact-payment');
  });

  it('preserves edits when the close prompt is dismissed', () => {
    const close = vi.fn();
    render(<BillingRenewalWorkspace row={row()} initialAction={{ kind: 'renew' }} trigger={createRef()} onClose={close} onChanged={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Renewal note'), { target: { value: 'Thursday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Renewal note')).toHaveValue('Thursday');
  });

  it('distinguishes the previous payment when switching away from a new enrollment', () => {
    show(row(), { kind: 'renew' });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reviewed enrollment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    expect(screen.getByRole('tab', { name: 'Payment' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('exact-payment');
  });

  it('keeps the mobile dialog mounted while resetting all content for the next student', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const props = { initialAction: { kind: 'renew' as const }, trigger: createRef<HTMLButtonElement>(), onClose: vi.fn(), onChanged: vi.fn(), onNext: vi.fn(), nextAvailable: true };
    const view = render(<BillingRenewalWorkspace {...props} row={row()} />);
    const dialog = screen.getByRole('dialog');
    const oldInput = screen.getByLabelText('Renewal note');
    fireEvent.change(oldInput, { target: { value: 'Previous student note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reviewed enrollment' }));
    fireEvent.click(screen.getByRole('button', { name: 'View created enrollment' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Enrollment' }));
    const next = { ...row(), key: 'student-5', student: { ...row().student, id: 5, student_name: 'Next Student' }, enrollment_ids: [99], current_enrollments: [{ ...row().current_enrollments![0], enrollment_id: 99 }] };
    view.rerender(<BillingRenewalWorkspace {...props} row={next} />);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(screen.getByLabelText('Renewal note')).not.toBe(oldInput);
    expect(screen.getByLabelText('Renewal note')).toHaveValue('');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('Enrollment 99')).toBeInTheDocument();
    expect(screen.queryByText('Enrollment 22')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'New enrollment' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Next student' }));
    expect(props.onNext).toHaveBeenCalledOnce();
  });

  it('keeps unsaved edits until staff explicitly discard them before opening the next student', () => {
    const next = vi.fn();
    render(<BillingRenewalWorkspace row={row()} initialAction={{ kind: 'renew' }} trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} onNext={next} nextAvailable position={1} worklistSize={20} />);
    fireEvent.change(screen.getByLabelText('Renewal note'), { target: { value: 'Parent requested Thursday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next student' }));
    expect(next).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Renewal note')).toHaveValue('Parent requested Thursday');
    fireEvent.click(screen.getByRole('button', { name: 'Next student' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and continue' }));
    expect(next).toHaveBeenCalledOnce();
  });

  it('continues directly after creation but disables navigation during a save', () => {
    const next = vi.fn();
    render(<BillingRenewalWorkspace row={row()} initialAction={{ kind: 'renew' }} trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} onNext={next} nextAvailable position={2} worklistSize={20} />);
    fireEvent.change(screen.getByLabelText('Renewal note'), { target: { value: 'Checked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start saving' }));
    expect(screen.getByRole('button', { name: 'Next student' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Finish saving' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reviewed enrollment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next student' }));
    expect(next).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Discard and continue' })).not.toBeInTheDocument();
  });

  it('labels original and created enrollments correctly and dismisses success after later mutations', () => {
    const original = { ...row(), enrollment_ids: [] };
    const changed = vi.fn();
    render(<BillingRenewalWorkspace row={original} initialAction={{ kind: 'renew' }} trigger={createRef()} onClose={vi.fn()} onChanged={changed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reviewed enrollment' }));
    expect(screen.getByRole('status')).toHaveTextContent('Enrollment created.');
    expect(screen.getByRole('heading', { name: 'Previous enrollment' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'View created enrollment' }));
    expect(screen.getByText('Enrollment 22')).toBeVisible();
    expect(screen.getAllByRole('heading', { name: 'New enrollment' })).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'Previous enrollment' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record payment update' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'New enrollment' })).toHaveLength(2);
    expect(changed).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByLabelText('Enrollment details'), { target: { value: '8' } });
    expect(screen.getByRole('heading', { name: 'Previous enrollment' })).toBeVisible();
    expect(screen.getByText('Enrollment 8')).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Enrollment details'), { target: { value: '22' } });
    expect(screen.getAllByRole('heading', { name: 'New enrollment' })).toHaveLength(2);
  });

  it('refreshes the previous enrollment in place after creation without clearing it', async () => {
    let finish!: (value: string) => void;
    const refreshed = new Promise<string>(resolve => { finish = resolve; });
    const detail = vi.fn().mockResolvedValueOnce('Not renewed').mockReturnValue(refreshed);
    const other = vi.fn().mockResolvedValue('Other student');
    function ObservedDetails() {
      const { data } = useSWR(['enrollment-detail', 7], detail);
      const { data: unrelated } = useSWR(['enrollment-detail', 99], other);
      return <><p>{data}</p><p>{unrelated}</p></>;
    }
    render(<SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, dedupingInterval: 0 }}>
      <ObservedDetails />
      <BillingRenewalWorkspace row={row()} initialAction={{ kind: 'renew' }} trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} />
    </SWRConfig>);
    await screen.findByText('Not renewed');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reviewed enrollment' }));
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Not renewed')).toBeVisible();
    expect(screen.getByText('Enrollment 7')).toBeVisible();
    expect(other).toHaveBeenCalledTimes(1);
    await act(async () => finish('Renewed'));
    expect(screen.getByText('Renewed')).toBeVisible();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'View created enrollment' }));
    expect(screen.queryByRole('heading', { name: 'Previous enrollment' })).not.toBeInTheDocument();
  });

  it('opens a first-enrollment draft in one pane without an empty enrollment detail', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const close = vi.fn();
    const first = { ...row(), origin: 'draft' as const, draft_id: 'first-draft', enrollment_ids: [], current_enrollments: [], action_url: '/billing/preview?student_id=4&draft_id=first-draft' };
    render(<BillingRenewalWorkspace row={first} trigger={createRef()} onClose={close} onChanged={vi.fn()} />);
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('first-draft');
    expect(screen.queryByText('No enrollment is available to open.')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(mocks.modal.mock.lastCall![0].title).toBe('New enrollment');
    expect(screen.getByRole('link', { name: 'Payment journey' })).toHaveAttribute('href', first.action_url);
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('opens the existing detail first and expands the focused renewal beside it', () => {
    show();
    expect(screen.getByText('Enrollment 7')).toBeInTheDocument();
    expect(screen.queryByLabelText('Renewal form')).not.toBeInTheDocument();
    expect(mocks.detail).toHaveBeenLastCalledWith(expect.objectContaining({ standalone: false, compact: false, hideCloseButton: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('Next enrollment');
    expect(mocks.detail).toHaveBeenLastCalledWith(expect.objectContaining({ compact: true }));
    expect(screen.getByRole('link', { name: 'Payment journey' })).toHaveAttribute('href', '/billing/students/4');
  });

  it('keeps separate twice-weekly enrollment details and a single renewal panel', () => {
    show(row(), { kind: 'renew' });
    fireEvent.change(screen.getByLabelText('Enrollment details'), { target: { value: '8' } });
    expect(screen.getByText('Enrollment 8')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Renewal form')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'View created enrollment' }));
    expect(screen.getByText('Enrollment 22')).toBeInTheDocument();
  });

  it('updates the pane title after saving and removes Renew after confirmation', () => {
    show(row(), { kind: 'renew' });
    fireEvent.click(screen.getByRole('button', { name: 'Save reviewed draft' }));
    expect(screen.getByRole('heading', { name: 'Saved draft' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reviewed enrollment' }));
    expect(screen.getByRole('heading', { name: 'New enrollment' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Enrollment created.');
    expect(screen.getByRole('status')).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Previous enrollment' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close renewal panel' }));
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
  });

  it.each(['payment', 'legacy'] as const)('opens renewal from an unpaid %s enrollment without replacing its payment action', origin => {
    show({ ...row(), origin, stage: 'awaiting_payment', renewal_available: true, payment_id: origin === 'payment' ? 'pending-1' : null });
    expect(screen.getByRole('button', { name: 'Renew' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('exact-payment');
    fireEvent.click(screen.getByRole('tab', { name: 'Enrollment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('Next enrollment');
    expect(screen.getByRole('heading', { name: 'New enrollment' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Renew' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('exact-payment');
    expect(mocks.detail).toHaveBeenLastCalledWith(expect.objectContaining({ showRenewalActions: origin === 'legacy' }));
  });

  it.each(['payment', 'legacy'] as const)('keeps %s debt follow-up without Renew when no current regular renewal is available', origin => {
    show({ ...row(), origin, stage: 'awaiting_payment', renewal_available: false,
      payment_id: origin === 'payment' ? 'historical-payment' : null });
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('exact-payment');
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
  });

  it('does not offer Renew after the teaching year is fully covered', () => {
    show({ ...row(), stage: 'no_payment', first_lesson_date: null });
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
  });

  it('holds the workspace open while a mutation is in flight', () => {
    show(row(), { kind: 'renew' });
    fireEvent.click(screen.getByRole('button', { name: 'Start saving' }));
    expect(mocks.modal).toHaveBeenLastCalledWith(expect.objectContaining({ persistent: true }));
    expect(screen.queryByRole('button', { name: 'Close renewal panel' })).toBeNull();
    expect(screen.getByLabelText('Enrollment details')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Open existing payment' }));
    expect(screen.getByLabelText('Renewal form')).toHaveTextContent('Next enrollment');
    fireEvent.click(screen.getByRole('button', { name: 'Finish saving' }));
    expect(screen.getByLabelText('Enrollment details')).toBeEnabled();
  });

  it('uses Current and New enrollment tabs on a phone and preserves the other pane', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    show(row(), { kind: 'renew' });
    expect(screen.getByRole('tab', { name: 'New enrollment' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Enrollment 7')).not.toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Current' }));
    expect(screen.getByText('Enrollment 7')).toBeVisible();
    expect(screen.getByLabelText('Renewal form')).not.toBeVisible();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Current' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'New enrollment' })).toHaveFocus();
    expect(within(screen.getByRole('tabpanel')).getByText('Next enrollment')).toBeVisible();
  });
});


it.each(['projection', 'draft'] as const)('keeps %s record review out of creation actions when preparation is unavailable', origin => {
  const value={...row(), stage:'attention' as const, origin, draft_id: origin==='draft'?'blocked-draft':null};
  render(<BillingRenewalWorkspace row={value} allowPreparation={false} initialAction={{kind:'renew'}} trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} />);
  expect(screen.getByText('Enrollment 7')).toBeVisible();
  expect(screen.queryByLabelText('Renewal form')).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Renew'})).not.toBeInTheDocument();
  expect(mocks.detail.mock.lastCall![0].onCreateBillingRenewal).toBeUndefined();
  expect(mocks.detail.mock.lastCall![0].onOpenBillingPayment).toBeUndefined();
  expect(mocks.modal.mock.lastCall![0].title).toBe('Enrollment review');
});


it('starts attention on the affected record while retaining the existing guarded renewal review for authorised staff', async () => {
  render(<BillingRenewalWorkspace row={{...row(),stage:'attention'}} allowPreparation trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} />);
  expect(screen.getByText('Enrollment 7')).toBeVisible();
  expect(screen.queryByLabelText('Renewal form')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Renew'}));
  await waitFor(() => expect(screen.getByLabelText('Renewal form')).toBeVisible());
});

it('keeps unsaved renewal changes when cancelling navigation to Payment journey', () => {
  render(<BillingRenewalWorkspace row={row()} initialAction={{ kind: 'renew' }} trigger={createRef()} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Renewal note'), { target: { value: 'Changed timetable' } });
  fireEvent.click(screen.getByRole('link', { name: 'Payment journey' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText('Renewal note')).toHaveValue('Changed timetable');
});
