import { billingToday } from './billing-clock';

type Payment = {
  payment_status?: string | null;
  payment_due_date?: string | null;
  first_lesson_date?: string | null;
  payment_deadline?: string | null;
  enrollment_type?: string | null;
};

// Calendar dates are ISO local days. A fee is still on time throughout its due date.
// Display only. Keep the API status for permissions, payment actions and bank results.
export function getDisplayPaymentStatus(payment: Payment, today?: string): string {
  const status = payment.payment_status;
  if (status === 'Partially Paid') return 'Partially paid';
  if (status !== 'Pending Payment' && status !== 'Unpaid') return status || '';
  let due = payment.payment_due_date ?? payment.first_lesson_date;
  if (!payment.payment_due_date && payment.enrollment_type === 'Summer' && payment.payment_deadline) {
    if (!due || payment.payment_deadline < due) due = payment.payment_deadline;
  }
  return due && due < (today ?? billingToday()) ? 'Overdue' : 'Unpaid';
}

/**
 * Get styling configuration for a payment status.
 */
export function getPaymentStatusConfig(status: string) {
  switch (status) {
    case 'Paid':
      return { bgClass: 'bg-green-500', bgTint: 'bg-green-50 dark:bg-green-900/20' };
    case 'Overdue':
      return { bgClass: 'bg-red-500', bgTint: 'bg-red-50 dark:bg-red-900/20' };
    case 'Partially paid':
    case 'Partially Paid':
    case 'Unpaid':
    case 'Pending Payment':
      return { bgClass: 'bg-amber-500', bgTint: 'bg-amber-50 dark:bg-amber-900/20' };
    default:
      return { bgClass: 'bg-gray-400', bgTint: 'bg-gray-50 dark:bg-gray-800/50' };
  }
}
