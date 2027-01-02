import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDisplayPaymentStatus, getPaymentStatusConfig } from './enrollment-utils';
import type { Enrollment } from '@/types';

// Helper to create minimal enrollment for testing
const createEnrollment = (overrides: Partial<Enrollment> = {}): Enrollment => ({
  id: 1,
  student_id: 1,
  student_name: 'Test Student',
  payment_status: 'Paid',
  ...overrides,
} as Enrollment);

describe('getDisplayPaymentStatus', () => {
  beforeEach(() => {
    // Mock current date to 2024-06-15
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns Paid for paid enrollments', () => {
    const enrollment = createEnrollment({ payment_status: 'Paid' });
    expect(getDisplayPaymentStatus(enrollment)).toBe('Paid');
  });

  it('returns Unpaid for future first lesson', () => {
    const enrollment = createEnrollment({
      payment_status: 'Pending Payment',
      first_lesson_date: '2024-06-20', // Future date
    });
    expect(getDisplayPaymentStatus(enrollment)).toBe('Unpaid');
  });

  it('returns Overdue when first lesson date has passed', () => {
    const enrollment = createEnrollment({
      payment_status: 'Pending Payment',
      first_lesson_date: '2024-06-10', // Past date
    });
    expect(getDisplayPaymentStatus(enrollment)).toBe('Overdue');
  });

  it('returns Unpaid when first lesson is today', () => {
    const enrollment = createEnrollment({
      payment_status: 'Pending Payment',
      first_lesson_date: '2024-06-15', // Today
    });
    expect(getDisplayPaymentStatus(enrollment)).toBe('Unpaid');
  });

  it('returns Unpaid when no first lesson date', () => {
    const enrollment = createEnrollment({
      payment_status: 'Pending Payment',
      first_lesson_date: undefined,
    });
    expect(getDisplayPaymentStatus(enrollment)).toBe('Unpaid');
  });

  it('uses the collection deadline even after classes start', () => {
    const fee = { payment_status: 'Pending Payment', first_lesson_date: '2024-06-01', payment_due_date: '2024-06-15' };
    expect(getDisplayPaymentStatus(fee, '2024-06-14')).toBe('Unpaid');
    expect(getDisplayPaymentStatus(fee, '2024-06-15')).toBe('Unpaid');
    expect(getDisplayPaymentStatus(fee, '2024-06-16')).toBe('Overdue');
    for (const status of ['Paid', 'Waived', 'Cancelled', 'Partially paid']) {
      expect(getDisplayPaymentStatus({ ...fee, payment_status: status }, '2024-06-16')).toBe(status);
    }
  });

  it('uses the earlier summer deadline and respects a refreshed live deadline', () => {
    const fee = { payment_status: 'Pending Payment', enrollment_type: 'Summer', payment_deadline: '2024-06-10', first_lesson_date: '2024-06-20' };
    expect(getDisplayPaymentStatus(fee)).toBe('Overdue');
    expect(getDisplayPaymentStatus({ ...fee, payment_due_date: '2024-06-20' })).toBe('Unpaid');
    expect(getDisplayPaymentStatus({ ...fee, payment_deadline: '2024-06-25' }, '2024-06-21')).toBe('Overdue');
  });

  it('returns empty string for null payment status', () => {
    const enrollment = createEnrollment({ payment_status: null as unknown as string });
    expect(getDisplayPaymentStatus(enrollment)).toBe('');
  });
});

describe('getPaymentStatusConfig', () => {
  it('returns green config for Paid status', () => {
    const config = getPaymentStatusConfig('Paid');
    expect(config.bgClass).toBe('bg-green-500');
    expect(config.bgTint).toContain('green');
  });

  it('returns red config for Overdue status', () => {
    const config = getPaymentStatusConfig('Overdue');
    expect(config.bgClass).toBe('bg-red-500');
    expect(config.bgTint).toContain('red');
  });

  it('returns amber config for Pending Payment status', () => {
    const config = getPaymentStatusConfig('Pending Payment');
    expect(config.bgClass).toBe('bg-amber-500');
    expect(config.bgTint).toContain('amber');
  });

  it('returns gray config for unknown status', () => {
    const config = getPaymentStatusConfig('Unknown');
    expect(config.bgClass).toBe('bg-gray-400');
    expect(config.bgTint).toContain('gray');
  });
});
