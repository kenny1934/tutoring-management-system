import { useEffect, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OverduePaymentsPage from './page';
import type { OverdueEnrollment } from '@/types';
import type { PaymentBatchTarget } from '@/lib/billing-payment-batch';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), location: vi.fn(), overdue: vi.fn(), batch: vi.fn(), unmount: vi.fn(), batchMarkPaid: vi.fn(), update: vi.fn(), toast: vi.fn(), revalidate: vi.fn(), options: vi.fn(), params: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: mocks.auth }));
vi.mock('@/contexts/LocationContext', () => ({ useLocation: mocks.location }));
vi.mock('@/contexts/RoleContext', () => ({ useRole: () => ({ viewMode: 'center-view' }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('next/navigation', () => ({ useSearchParams: mocks.params }));
vi.mock('@/lib/hooks', async original => ({ ...await original<typeof import('@/lib/hooks')>(), usePageTitle: vi.fn(), useTutors: () => ({ data: [] }), useOverdueEnrollments: mocks.overdue }));
vi.mock('@/lib/api', () => ({ enrollmentsAPI: { batchMarkPaid: mocks.batchMarkPaid, update: mocks.update } }));
vi.mock('@/lib/billing-api', () => ({ billingAPI: { options: mocks.options } }));
vi.mock('@/lib/design-system', () => ({ PageTransition: ({ children }: { children: ReactNode }) => <div>{children}</div>, StickyNote: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/auth/AdminPageGuard', () => ({ AdminPageGuard: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/components/selectors/TutorSelector', () => ({ TutorSelector: () => null, ALL_TUTORS: 'all' }));
vi.mock('@/components/enrollments/EnrollmentDetailPopover', () => ({ EnrollmentDetailPopover: () => null }));
vi.mock('@/components/wecom/SendToWecomModal', () => ({ default: () => null }));

interface BatchProps {
  targets: PaymentBatchTarget[];
  action: string;
  writesAvailable: boolean;
  onClose: (completed: string[]) => void;
  onChanged: () => void;
}
vi.mock('@/components/billing/BillingPaymentBatchModal', () => ({ BillingPaymentBatchModal: function Batch(props: BatchProps) {
  mocks.batch(props);
  useEffect(() => () => mocks.unmount(), []);
  return <div role="dialog" aria-label="Combined payments"><button onClick={() => props.onClose([props.targets[0].paymentId])}>Complete first payment</button><button onClick={props.onChanged}>Payments changed</button></div>;
} }));

function row(id = 7, overrides: Partial<OverdueEnrollment> = {}): OverdueEnrollment {
  return { id, student_id: id, student_name: `Student ${id}`, school_student_id: String(id), location: 'MSA', grade: 'F1', assigned_day: 'Friday', assigned_time: '16:00', first_lesson_date: '2026-12-04', lessons_paid: 4, days_overdue: 3, total_fee: 1600, ...overrides };
}
function combined(id = 7, overrides: Partial<OverdueEnrollment> = {}): OverdueEnrollment {
  return row(id, { billing_managed: true, billing_payment_id: `payment-${id}`, billing_payment_method: 'manual', billing_payment_line_count: 2, billing_payment_lesson_count: 8, billing_payment_total_fee: 3200, ...overrides });
}
function Wrapper({ children }: { children: ReactNode }) {
  return <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, revalidateOnFocus: false, shouldRetryOnError: false }}>{children}</SWRConfig>;
}
function show(rows: OverdueEnrollment[]) {
  mocks.overdue.mockReturnValue({ data: rows, isLoading: false, mutate: mocks.revalidate });
  return render(<OverduePaymentsPage />, { wrapper: Wrapper });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReturnValue({ user: { id: 1 }, isAdmin: true, isReadOnly: false, effectiveRole: 'Admin', canViewAdminPages: true });
  mocks.location.mockReturnValue({ selectedLocation: 'MSA' });
  mocks.params.mockReturnValue(new URLSearchParams());
  mocks.options.mockResolvedValue({ workflow_writes_available: true });
  mocks.batchMarkPaid.mockResolvedValue({ count: 2 });
  mocks.revalidate.mockResolvedValue(undefined);
});

describe('overdue combined-payment batch entry', () => {
  it('keeps the old batch API for selected legacy and Summer enrollments', async () => {
    show([row(), row(8, { enrollment_type: 'Summer Course', locked_discount_code: 'early_bird', locked_discount_amount: 100 })]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 8' }));
    await act(async () => fireEvent.click(within(screen.getByText('2 selected').parentElement!).getByRole('button', { name: 'Confirm payment' })));
    expect(mocks.batchMarkPaid).toHaveBeenCalledExactlyOnceWith([7, 8]);
    expect(mocks.batch).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('opens the shared Paid dialog for a linked combined payment without calling the legacy API', async () => {
    show([combined()]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }));
    await waitFor(() => expect(mocks.batch.mock.lastCall![0].writesAvailable).toBe(true));
    expect(mocks.batch.mock.lastCall![0]).toMatchObject({ action: 'paid', targets: [{ paymentId: 'payment-7', student: { id: 7 } }] });
    expect(mocks.batchMarkPaid).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('keeps legacy selections separate while allowing manual and autopay together', async () => {
    show([combined(), row(8), combined(9, { billing_payment_method: 'autopay' }), row(10, { billing_managed: true })]);
    await act(async () => {});
    expect(screen.getByRole('checkbox', { name: 'Select Student 9' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Select Student 10' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    expect(screen.getByRole('checkbox', { name: 'Select Student 8' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 8' }));
    expect(screen.getByRole('checkbox', { name: 'Select Student 7' })).toBeDisabled();
    expect(within(screen.getByText('1 selected').parentElement!).getByRole('button', { name: 'Confirm payment' })).toBeEnabled();
  });

  it('restricts the existing section checkbox to the selected payment family', async () => {
    show([combined(), combined(8), row(9), combined(10, { billing_payment_method: 'autopay' })]);
    await act(async () => {});
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select every enrollment in 1-7 days overdue' }));
    expect(screen.getByRole('checkbox', { name: 'Select Student 8' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Student 9' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Student 10' })).toBeChecked();
    expect(screen.getByText('3 selected')).toBeInTheDocument();
  });

  it('removes all selected enrollment rows of a completed payment while retaining other payments', async () => {
    show([combined(), combined(8, { billing_payment_id: 'payment-7', student_id: 7 }), combined(9)]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select every enrollment in 1-7 days overdue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Payments changed' })));
    expect(mocks.revalidate).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Complete first payment' }));
    expect(screen.getByRole('checkbox', { name: 'Select Student 7' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Student 8' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Student 9' })).toBeChecked();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(mocks.batchMarkPaid).not.toHaveBeenCalled();
  });

  it('accumulates payments across searches, reviews hidden students and retains unfinished payments', async () => {
    show([combined(7, { student_name: 'Alice' }), combined(8, { student_name: 'Beatrice' }), combined(9, { student_name: 'Caroline' })]);
    const search = screen.getByRole('textbox', { name: 'Search overdue enrollments' });
    fireEvent.change(search, { target: { value: 'Alice' } });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select Beatrice' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alice' }));
    fireEvent.change(search, { target: { value: 'Beatrice' } });
    await screen.findByRole('checkbox', { name: 'Select Beatrice' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Beatrice' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    expect(screen.getByText('1 outside current results')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'zzzzzz' } });
    await screen.findByText('No results found');
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review selection' }));
    const review = await screen.findByRole('dialog', { name: 'Selected students' });
    expect(within(review).getByText('Alice')).toBeInTheDocument();
    fireEvent.click(within(review).getByRole('button', { name: 'Remove Beatrice from selection' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.change(search, { target: { value: '' } });
    await screen.findByRole('checkbox', { name: 'Select Alice' });
    expect(screen.getByRole('checkbox', { name: 'Select Alice' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Beatrice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }));
    expect(mocks.batch.mock.lastCall![0].targets.map((target: PaymentBatchTarget) => target.paymentId)).toEqual(['payment-7', 'payment-8']);
    fireEvent.click(screen.getByRole('button', { name: 'Complete first payment' }));
    expect(screen.getByRole('checkbox', { name: 'Select Alice' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Beatrice' })).toBeChecked();
  });

  it('selects only displayed eligible rows, retaining selections outside the search', async () => {
    show(Array.from({ length: 15 }, (_, i) => combined(i + 1)));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 1' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select every enrollment in 1-7 days overdue' }));
    expect(screen.getByText('10 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }));
    expect(mocks.batch.mock.lastCall![0].targets).toHaveLength(10);
    await act(async () => {});
  });

  it.each(['branch', 'read-only', 'user', 'urgency'] as const)('unmounts the dialog and clears checked IDs when %s changes', async kind => {
    const view = show([combined()]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    if (kind === 'branch') mocks.location.mockReturnValue({ selectedLocation: 'MSB' });
    if (kind === 'read-only') mocks.auth.mockReturnValue({ ...mocks.auth(), isReadOnly: true });
    if (kind === 'user') mocks.auth.mockReturnValue({ ...mocks.auth(), user: { id: 2 } });
    if (kind === 'urgency') mocks.params.mockReturnValue(new URLSearchParams('urgency=new'));
    view.rerender(<OverduePaymentsPage />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
    expect(mocks.unmount).toHaveBeenCalledTimes(1);
    expect(mocks.batchMarkPaid).not.toHaveBeenCalled();
  });

  it.each(['combined', 'orphaned', 'autopay'] as const)('drops an old selection when a list refresh changes its payment family to %s', async kind => {
    const view = show([row()]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    const fresh = kind === 'combined' ? combined() : kind === 'orphaned' ? row(7, { billing_managed: true }) : combined(7, { billing_payment_method: 'autopay' });
    mocks.overdue.mockReturnValue({ data: [fresh], isLoading: false, mutate: mocks.revalidate });
    await act(async () => view.rerender(<OverduePaymentsPage />));
    await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Select Student 7' })).not.toBeChecked();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.batchMarkPaid).not.toHaveBeenCalled();
  });

  it('does not switch a selected combined payment into the legacy workflow after a refresh', async () => {
    const view = show([combined()]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
    mocks.overdue.mockReturnValue({ data: [row()], isLoading: false, mutate: mocks.revalidate });
    await act(async () => view.rerender(<OverduePaymentsPage />));
    await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Select Student 7' })).not.toBeChecked();
    expect(mocks.batchMarkPaid).not.toHaveBeenCalled();
  });
});


it('offers direct supplementary collection and excludes it from whole-bill batch selection', async () => {
  show([combined(7, { payment_status: 'Partially Paid', billing_supplement_amount: 800, billing_payment_total_fee: 800 })]);
  await act(async () => {});
  expect(screen.getByRole('checkbox', { name: 'Select Student 7' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Record payment' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Open payment' })).not.toBeInTheDocument();
});


it('selects overdue autopay with manual and opens the reviewed payment flow', async () => {
  show([combined(7, { billing_payment_method: 'autopay', days_overdue: 19 }), combined(8), row(9)]);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 7' }));
  expect(screen.getByRole('checkbox', { name: 'Select Student 8' })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: 'Select Student 9' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Student 8' }));
  fireEvent.click(screen.getByRole('button', { name: 'Record payments' }));
  expect(mocks.batch.mock.lastCall![0].targets).toEqual([expect.objectContaining({ paymentId: 'payment-7', collectionMethod: 'autopay' }), expect.objectContaining({ paymentId: 'payment-8', collectionMethod: 'manual' })]);
  expect(mocks.batchMarkPaid).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Complete first payment' }));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select Student 7' })).not.toBeChecked());
});

it.each(['manual','autopay'] as const)('opens direct confirmation for a %s overdue payment',async method=>{
 show([combined(7,{billing_payment_method:method})]);
 const studentRow=screen.getByRole('checkbox',{name:'Select Student 7'}).closest('tr')!;
 fireEvent.click(within(studentRow).getByRole('button',{name:'Confirm payment'}));
 await waitFor(()=>expect(mocks.batch.mock.lastCall![0].writesAvailable).toBe(true));
 expect(mocks.batch.mock.lastCall![0].targets).toEqual([expect.objectContaining({paymentId:'payment-7',collectionMethod:method})]);
 expect(mocks.batchMarkPaid).not.toHaveBeenCalled();expect(mocks.update).not.toHaveBeenCalled();
 expect(within(studentRow).queryByRole('link',{name:'Open payment'})).not.toBeInTheDocument();
});

it('returns focus to search after direct confirmation even before the completed row disappears',async()=>{
 show([combined()]);const studentRow=screen.getByRole('checkbox',{name:'Select Student 7'}).closest('tr')!;
 fireEvent.click(within(studentRow).getByRole('button',{name:'Confirm payment'}));
 fireEvent.click(screen.getByRole('button',{name:'Complete first payment'}));
 await waitFor(()=>expect(screen.getByRole('textbox',{name:'Search overdue enrollments'})).toHaveFocus());
});
