import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SWRConfig } from 'swr';
import { BillingPayments } from './BillingPayments';
import type { PaymentBatchTarget } from '@/lib/billing-payment-batch';
import type { BillingPaymentDetail } from '@/types/billing';
const mocks=vi.hoisted(()=>({payment:vi.fn(),payments:vi.fn(),recordPayment:vi.fn(),auth:vi.fn(),changed:vi.fn()}));
vi.mock('@/lib/billing-api',()=>({billingAPI:mocks}));
vi.mock('@/contexts/AuthContext',()=>({useAuth:mocks.auth}));
vi.mock('@/lib/share',()=>({useCanShare:()=>false}));
vi.mock('./BillingEnrollmentSessions',()=>({BillingEnrollmentSessions:()=>null}));
vi.mock('@/lib/billing-clock',()=>({billingToday:()=> '2026-11-25'}));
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

function show(value=payment(1),action?:'paid') {
 return render(<SWRConfig value={{provider:()=>new Map(),shouldRetryOnError:false,revalidateOnFocus:false}}><BillingPayments inline action={action} initialDetail={value} initialPaymentId={value.id} studentId={1} canWrite onChanged={mocks.changed} /></SWRConfig>);
}
async function open() {fireEvent.click(await screen.findByRole('button',{name:'Record payment'}));}
function confirm() {fireEvent.click(screen.getByRole('button',{name:'Confirm payment'}));}
beforeEach(()=>{
 vi.resetAllMocks();
 mocks.auth.mockReturnValue({user:{id:1},effectiveRole:'Admin',isAdmin:true,isReadOnly:false});
 mocks.payment.mockResolvedValue(payment(1));mocks.payments.mockResolvedValue([payment(1)]);
 mocks.recordPayment.mockImplementation(async (_id,body)=>({...payment(1),version:3,status:'Paid',payment_date:body.payment_date,received_method:body.method}));
});
it.each([undefined,'paid'] as const)('withholds bank-claimed collection controls for action %s without an outbound collection link',async action=>{
 const value=payment(1);value.batch_action_issue='Open this payment in the Autopay list.';value.review.period.collection.method='autopay';value.review.period.collection.debit_from='2026-11-20';mocks.payment.mockResolvedValue(value);mocks.payments.mockResolvedValue([value]);
 show(value,action);
 await screen.findByText(value.batch_action_issue);
 expect(screen.queryByRole('link',{name:'Open Autopay list'})).not.toBeInTheDocument();
 if(!action)expect(screen.getByRole('button',{name:'Record payment'})).toBeDisabled();
 expect(screen.queryByRole('button',{name:'Confirm payment'})).not.toBeInTheDocument();
 expect(mocks.recordPayment).not.toHaveBeenCalled();
});
it.each([undefined,408,429,500])('replays the exact individual request after uncertain status %s, despite field changes',async status=>{
 mocks.recordPayment.mockRejectedValueOnce(Object.assign(new Error('Response lost.'),status?{status}:{}));
 show();await open();confirm();await screen.findByText('Response lost.');
 const first=mocks.recordPayment.mock.calls[0][1];
 expect(screen.getByLabelText('Payment date')).toBeDisabled();
 fireEvent.change(screen.getByLabelText('Payment date'),{target:{value:'2026-11-24'}});
 expect(screen.getByRole('button', { name: 'Cash' })).toBeDisabled();
 fireEvent.click(screen.getByRole('button', { name: 'Cash' }));
 fireEvent.click(screen.getByRole('button',{name:'Retry payment'}));
 await waitFor(()=>expect(mocks.changed).toHaveBeenCalledOnce());
 expect(mocks.recordPayment.mock.calls[1][1]).toBe(first);
});
it('holds an invalid Paid response for exact replay',async()=>{
 mocks.recordPayment.mockResolvedValueOnce(payment(1));show();await open();confirm();
 await screen.findByText('Could not verify this payment. Refresh before continuing.');
 expect(mocks.changed).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Retry payment'}));
 await waitFor(()=>expect(mocks.changed).toHaveBeenCalledOnce());
 expect(mocks.recordPayment.mock.calls[1][1]).toBe(mocks.recordPayment.mock.calls[0][1]);
});
it('does not retain a replay for a definitive rejection',async()=>{
 mocks.recordPayment.mockRejectedValueOnce(Object.assign(new Error('Payment changed.'),{status:409}));show();await open();confirm();
 await screen.findByText('Payment changed.');
 expect(screen.queryByRole('button',{name:'Retry payment'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Refresh payment'})).toBeEnabled();
});

it.each(['','2999-01-01'])('withholds direct confirmation for invalid payment date %s',async paymentDate=>{
 show();await open();fireEvent.change(screen.getByLabelText('Payment date'),{target:{value:paymentDate}});
 expect(screen.queryByRole('checkbox',{name:'The full payment has been received.'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Confirm payment'})).toBeDisabled();expect(mocks.recordPayment).not.toHaveBeenCalled();
});
