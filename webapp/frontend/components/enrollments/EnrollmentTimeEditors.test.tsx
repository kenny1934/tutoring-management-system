import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { Enrollment } from '@/types';
import EnrollmentDetailPage from '@/app/enrollments/[id]/page';
import { EnrollmentDetailPopover } from './EnrollmentDetailPopover';

const data = vi.hoisted(() => ({
  linkedPaymentId: null as string | null, paymentContent: vi.fn(), invalidate: vi.fn(),
  enrollment: { id: 31, student_id: 1, student_name: 'Synthetic Student', tutor_id: 2,
    tutor_name: 'Synthetic Tutor', assigned_day: 'Wed', assigned_time: '18:00-19:30',
    location: 'MSA', enrollment_type: 'Regular', payment_status: 'Paid', lessons_paid: 6,
    first_lesson_date: '2026-11-04' },
  tutors: [{ id: 2, tutor_name: 'Synthetic Tutor', default_location: 'MSA', is_active_tutor: true },
    { id: 3, tutor_name: 'Second Tutor', default_location: 'MSB', is_active_tutor: true }],
  empty: [], update: vi.fn(), cancel: vi.fn(),
  admin: true, readOnly: false, sessions: [] as {session_status: string; session_date: string}[],
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: '31' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/LocationContext', () => ({ useLocation: () => ({ selectedLocation: 'MSA' }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ effectiveRole: 'Admin', isAdmin: data.admin, isReadOnly: data.readOnly, canViewAdminPages: true }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/lib/hooks', () => ({
  invalidateCaches: data.invalidate,
  useEnrollment: () => ({ data: { ...data.enrollment, billing_payment_id: data.linkedPaymentId }, mutate: vi.fn() }),
  useEnrollmentSessions: () => ({ data: data.sessions }), useLocations: () => ({ data: ['MSA', 'MSB'] }),
  useTutors: () => ({ data: data.tutors }), usePageTitle: vi.fn(), useHolidays: () => ({ data: data.empty }),
  useHideSupersededSessions: () => [false, vi.fn()], useSummerApplication: () => ({}),
}));
vi.mock('swr', () => ({ default: () => ({ data: data.empty }), mutate: vi.fn() }));
vi.mock('@/lib/api', () => ({ tutorsAPI: { getAll: () => Promise.resolve(data.tutors) },
  discountsAPI: { getAll: vi.fn() }, enrollmentsAPI: { update: data.update, cancel: data.cancel }, summerAPI: {} }));
vi.mock('@/hooks/usePopoverSheet', () => ({
  useAsSheet: () => false, usePopoverSheet: () => ({}), fitToScreen: () => null,
  PopoverShell: ({ header, children }: { header: ReactNode; children: ReactNode }) => <div>{header}{children}</div>,
}));
vi.mock('@/components/billing/BillingEnrollmentPaymentCard', () => ({ BillingEnrollmentPaymentCard: (props: unknown) => { data.paymentContent(props); return <p>Linked payment actions</p>; } }));
vi.mock('@/components/sessions/SessionDetailPopover', () => ({ SessionDetailPopover: () => null }));
vi.mock('@/components/ui/confirm-dialog', () => ({
  ConfirmDialog: ({ isOpen, onConfirm }: { isOpen: boolean; onConfirm: () => void }) =>
    isOpen ? <button onClick={onConfirm}>Proceed</button> : null,
}));
vi.mock('@/components/billing/EnrollmentReceiptModal', () => ({
  EnrollmentReceiptModal: ({ paymentId, onCancel }: { paymentId: string; onCancel: () => void }) =>
    <button onClick={onCancel}>Back from {paymentId}</button>,
}));
vi.mock('@/components/tutors/TutorLink', () => ({ TutorLink: () => <span>Synthetic Tutor</span> }));
vi.mock('./ScheduleChangeReviewModal', () => ({
  ScheduleChangeReviewModal: ({ isOpen, newSchedule }: { isOpen: boolean; newSchedule: { time: string; location: string; tutorId: number; tutorName: string } }) => isOpen ? <div data-testid="schedule-review">{newSchedule.time} {newSchedule.location} {newSchedule.tutorId} {newSchedule.tutorName}</div> : null,
}));

beforeEach(() => {
  data.admin = true;
  data.readOnly = false;
  data.sessions = [];
  data.cancel.mockReset();
  data.linkedPaymentId = null;
  data.enrollment.payment_status = 'Paid';
  data.paymentContent.mockReset();
  data.invalidate.mockReset();
  data.enrollment.assigned_time = '18:00-19:30';
  data.update.mockReset().mockResolvedValue(data.enrollment);
});

for (const surface of ['page', 'popover'] as const) {
  describe(`enrollment ${surface} time editing`, () => {
    async function open() {
      await act(async () => { render(surface === 'page' ? <EnrollmentDetailPage /> : <EnrollmentDetailPopover
        enrollment={data.enrollment as Enrollment} isOpen onClose={vi.fn()} clickPosition={{ x: 20, y: 20 }} />); });
      fireEvent.click(screen.getByRole('button', { name: 'Edit schedule' }));
    }
    it('requires a new tutor after a location change and reviews only the selected tutor', async () => {
      await open();
      const save = screen.getByRole('button', { name: surface === 'page' ? 'Save' : 'Review changes' });
      const tutor = screen.getByLabelText('Tutor');
      fireEvent.change(screen.getByLabelText(surface === 'page' ? 'Location' : 'Branch'), { target: { value: 'MSB' } });
      expect(tutor).toHaveValue('');
      expect(screen.queryByRole('option', { name: 'Synthetic Tutor' })).not.toBeInTheDocument();
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(screen.queryByTestId('schedule-review')).not.toBeInTheDocument();
      fireEvent.change(tutor, { target: { value: '3' } });
      expect(save).toBeEnabled();
      fireEvent.change(tutor, { target: { value: '' } });
      expect(save).toBeDisabled();
      fireEvent.change(tutor, { target: { value: '3' } });
      fireEvent.click(save);
      expect(screen.getByTestId('schedule-review')).toHaveTextContent('MSB 3 Second Tutor');
      expect(data.update).not.toHaveBeenCalled();
    });
    it('opens unspaced custom times in clocks and reviews a formatted valid change', async () => {
      await open();
      expect(screen.getByLabelText('Start time')).toHaveValue('18:00');
      expect(screen.getByLabelText('End time')).toHaveValue('19:30');
      const save = screen.getByRole('button', { name: surface === 'page' ? 'Save' : 'Review changes' });
      fireEvent.change(screen.getByLabelText('End time'), { target: { value: '17:30' } });
      expect(save).toBeDisabled();
      expect(screen.queryByTestId('schedule-review')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('End time'), { target: { value: '19:45' } });
      expect(save).toBeEnabled();
      fireEvent.click(save);
      expect(screen.getByTestId('schedule-review')).toHaveTextContent('18:00 - 19:45');
      expect(data.update).not.toHaveBeenCalled();
    });
    it('recognises an unspaced preset and still offers structured custom entry', async () => {
      data.enrollment.assigned_time = '16:45-18:15';
      await open();
      const time = screen.getByLabelText('Time');
      expect(time).toHaveValue('16:45 - 18:15');
      fireEvent.change(time, { target: { value: '__custom__' } });
      expect(screen.getByLabelText('Start time')).toHaveAttribute('type', 'time');
      expect(screen.getByLabelText('End time')).toHaveAttribute('type', 'time');
      expect(screen.getByRole('button', { name: surface === 'page' ? 'Save' : 'Review changes' })).toBeDisabled();
    });
  });
}


it('renders linked payment actions directly and refreshes the enrollment after a change', async () => {
  data.linkedPaymentId = 'linked-payment'; data.enrollment.payment_status = 'Pending Payment';
  await act(async () => { render(<EnrollmentDetailPage />); });
  expect(screen.getByText('Linked payment actions')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Edit payment' })).not.toBeInTheDocument();
  expect(data.paymentContent).toHaveBeenCalledWith(expect.objectContaining({ enrollment: expect.objectContaining({ billing_payment_id: 'linked-payment' }) }));
  await act(async () => { (data.paymentContent.mock.lastCall![0] as { onChanged: () => void }).onChanged(); });
  expect(data.invalidate).toHaveBeenCalledWith('enrollments', { studentId: 1 });
  const history = screen.getByRole('heading', { name: /^Session History/ }).parentElement!.parentElement!;
  expect(screen.queryByText('Session progress')).not.toBeInTheDocument();
  expect(history).toContainElement(screen.getByText('Attended'));
  expect(history).toContainElement(screen.getByText('Scheduled'));
});

it('uses the linked summary for paid enrollments without showing the legacy editor', async () => {
  data.linkedPaymentId = 'linked-payment';
  await act(async () => { render(<EnrollmentDetailPage />); });
  expect(screen.getByText('Linked payment actions')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Edit payment' })).not.toBeInTheDocument();
});

describe('enrollment popover actions', () => {
  function show(changes: Partial<Enrollment> = {}) {
    const close = vi.fn();
    const enrollment = { ...data.enrollment, payment_status: 'Pending Payment', ...changes };
    render(<EnrollmentDetailPopover enrollment={enrollment} isOpen onClose={close} clickPosition={{ x: 20, y: 20 }} />);
    return close;
  }

  it('restores the saved custom time after cancelling an edit and hides competing payment actions', () => {
    show();
    const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Edit schedule' }));
    edit();
    expect(screen.getByRole('button', { name: 'Review changes' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).toBeNull();
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '19:45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    edit();
    expect(screen.getByLabelText('End time')).toHaveValue('19:30');
    expect(screen.getByRole('button', { name: 'Review changes' })).toBeDisabled();
  });

  it('uses the linked receipt and returns to the same enrollment without marking it paid', () => {
    const close = show({ billing_payment_id: 'payment-31', billing_payment_method: 'autopay',
      payment_due_date: '2099-01-07', total_fee: 1200 });
    expect(screen.getByText('Debit window ends')).toBeVisible();
    expect(screen.getByText('MOP 1,200')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel enrollment' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back from payment-31' }));
    expect(screen.getByText('Unpaid')).toBeVisible();
    expect(close).not.toHaveBeenCalled();
    expect(data.update).not.toHaveBeenCalled();
  });

  it.each([[false, false], [true, true]])('hides writes for admin=%s, read-only=%s', (admin, readOnly) => {
    data.admin = admin;
    data.readOnly = readOnly;
    show({ billing_payment_id: 'payment-31' });
    expect(screen.queryByRole('button', { name: /Edit schedule|Record payment|Confirm payment|Cancel enrollment/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open payment' })).toHaveAttribute('href', '/billing/students/1?view=payments&payment=payment-31');
    expect(screen.getByRole('link', { name: 'View enrollment' })).toHaveAttribute('href', '/enrollments/31');
  });

  it.each(['Confirm payment', 'Cancel enrollment'])('keeps the enrollment open if %s fails', async name => {
    const action = name === 'Confirm payment' ? data.update : data.cancel;
    action.mockRejectedValueOnce(new Error('Refresh the enrollment.'));
    const close = show();
    fireEvent.click(screen.getByRole('button', { name }));
    expect(action).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Proceed' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Refresh the enrollment.');
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(close).not.toHaveBeenCalled();
  });

  it('does not offer cancellation after an attended lesson', () => {
    data.sessions = [{ session_status: 'Attended', session_date: '2020-01-01' }];
    show();
    expect(screen.queryByRole('button', { name: 'Cancel enrollment' })).toBeNull();
  });
});
