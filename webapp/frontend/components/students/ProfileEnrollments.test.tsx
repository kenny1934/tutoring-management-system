import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Enrollment } from '@/types';
import { loadStudentRecords } from '@/lib/student-record-pages';
import { groupProfileEnrollments, ProfileEnrollments } from './ProfileEnrollments';

vi.mock('@/components/billing/StudentRenewalButton', () => ({ StudentRenewalButton: () => <button>Renew</button> }));
vi.mock('@/lib/billing-clock', () => ({ billingToday: () => '2026-12-29' }));

const record = (id: number, end?: string, status = 'Paid'): Enrollment => ({
  id, student_id: 1, payment_status: status, enrollment_type: 'Regular', assigned_day: 'Tue',
  first_lesson_date: '2026-12-01', effective_end_date: end,
});
const props = {
  studentId: 1, readOnly: false, isAdmin: true, loading: false,
  onNewTrial: vi.fn(), onNewEnrollment: vi.fn(), onSelect: vi.fn(),
};

describe('student profile enrollments', () => {
  it('keeps today, future, unknown dates and unresolved payments visible', () => {
    const past = '2026-12-28', today = '2026-12-29', future = '2027-01-01';
    const rows = [record(1, future), record(2, today), record(3, past), record(4),
      record(5, past, 'Pending Payment'), record(6, past, 'Partially Paid'), record(7, future, 'Cancelled')];
    const group = groupProfileEnrollments(rows, today);
    expect(group.visible.map(item => item.id)).toEqual([4, 5, 6, 2, 1]);
    expect(group.history.map(item => item.id)).toEqual([3, 7]);
    expect(groupProfileEnrollments(rows, '2026-12-30').history.map(item => item.id)).toEqual([2, 3, 7]);
    expect(rows[0].id).toBe(1);
  });

  it('opens the exact enrollment from history and retains the original type', () => {
    const item = { ...record(2, '2026-12-22'), enrollment_type: 'One-Time' };
    render(<ProfileEnrollments {...props} enrollments={[item]} />);
    expect(screen.queryByText('Renew')).toBeNull();
    expect(screen.queryByText('One-Time')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Enrollment history (1)' }));
    fireEvent.click(screen.getByText('One-Time'));
    expect(props.onSelect).toHaveBeenCalledWith(item, expect.anything());
  });

  it('shows overdue and upcoming unpaid rows without expanding history, including in read-only mode', () => {
    const rows = [record(1, '2026-12-28', 'Pending Payment'),
      { ...record(2, '2027-01-19', 'Pending Payment'), first_lesson_date: '2027-01-05' }];
    render(<ProfileEnrollments {...props} readOnly enrollments={rows} />);
    expect(screen.getByText('Overdue')).toBeVisible();
    expect(screen.getByText('Unpaid')).toBeVisible();
    expect(screen.queryByText('Renew')).toBeNull();
    expect(screen.queryByText('New')).toBeNull();
  });

  it('keeps trial access separate from creating a regular enrollment and never treats a failed load as empty', () => {
    const retry = vi.fn();
    const { rerender } = render(<ProfileEnrollments {...props} enrollments={[]} retry={retry} />);
    expect(screen.queryByText('New trial')).toBeNull();
    fireEvent.click(screen.getByText('Retry'));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<ProfileEnrollments {...props} enrollments={[]} isAdmin={false} />);
    expect(screen.getByText('New trial')).toBeVisible();
    expect(screen.queryByText('New enrollment')).toBeNull();
  });

  it('loads a past unpaid enrollment beyond the default first 100, without duplicating overlapping entries', async () => {
    const page = Array.from({ length: 100 }, (_, index) => record(index, '2026-12-01'));
    const fetchPage = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([page[99], record(101, '2026-11-01', 'Pending Payment')]);
    const rows = await loadStudentRecords<Enrollment>(1, fetchPage);
    expect(fetchPage).toHaveBeenLastCalledWith({ student_id: 1, offset: 100, limit: 100 });
    expect(rows).toHaveLength(101);
    expect(groupProfileEnrollments(rows, '2026-12-29').visible[0].id).toEqual(101);
  });
});
