import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BillingSupplementaryPayments } from './BillingSupplementaryPayments';
import type { BillingPaymentDetail } from '@/types/billing';
const mocks = vi.hoisted(() => ({ collect: vi.fn(), copy: vi.fn() }));
vi.mock('@/lib/billing-api', () => ({ billingAPI: { supplementPaid: mocks.collect } }));
vi.mock('@/lib/share', () => ({ shareOrCopy: mocks.copy }));
vi.mock('@/lib/billing-clock', () => ({ billingToday: () => '2026-11-25' }));
function detail() {
  return { id: 'payment', version: 4, status: 'Paid', outstanding_supplement_amount: 800, review_issues: [],
    review: { student: { student_name: 'Invented Student' } }, supplementary_payments: [{ id: 'extra', enrollment_id: 20, amount: 800, status: 'Pending Payment',
      lessons: [{ session_id: 1, date: '2027-01-01', time_slot: '16:00 - 17:30', location: 'MSA' }, { session_id: 2, date: '2027-01-08', time_slot: '16:00 - 17:30', location: 'MSA' }], reason: 'Weekday change' }] } as unknown as BillingPaymentDetail;
}
function paid(body: { payment_date: string; method: string }) {
 const value=detail(); value.outstanding_supplement_amount=0; value.supplementary_payments![0]={...value.supplementary_payments![0],status:'Paid',payment_date:body.payment_date,received_method:body.method};return value;
}
beforeEach(() => { vi.resetAllMocks(); });
it('requires receipt of the exact supplementary amount before recording it', async () => {
  const updated = paid({ payment_date:'2026-11-25', method:'bank_transfer' });
  mocks.collect.mockResolvedValue(updated);
  const onWrite = vi.fn();
  const onUpdate = vi.fn();
  render(<BillingSupplementaryPayments detail={detail()} canWrite onUpdate={onUpdate} onWrite={onWrite} />);
  expect(screen.getByText(/Partially paid/)).toHaveTextContent('800');
  const record = screen.getByRole('button', { name: 'Record payment' });
  expect(record).toBeEnabled();
  fireEvent.click(record);
  await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(updated, true));
  expect(onWrite.mock.calls).toEqual([[true], [false]]);
  expect(mocks.collect).toHaveBeenCalledWith('payment', expect.objectContaining({ amount: 800, enrollment_id: 20, supplement_id: 'extra', expected_version: 4, payment_date: '2026-11-25' }));
});
it('reuses the operation key after an interrupted collection', async () => {
  mocks.collect.mockRejectedValueOnce(new Error('Connection interrupted')).mockResolvedValueOnce(paid({payment_date:'2026-11-25',method:'bank_transfer'}));
  render(<BillingSupplementaryPayments detail={detail()} canWrite onUpdate={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
  await screen.findByText('Connection interrupted');
  expect(screen.getByLabelText('Payment date')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Payment date'),{target:{value:'2026-11-24'}});
  fireEvent.click(screen.getByRole('button', { name: 'Retry payment' }));
  await waitFor(() => expect(mocks.collect).toHaveBeenCalledTimes(2));
  expect(mocks.collect.mock.calls[1][1]).toBe(mocks.collect.mock.calls[0][1]);
});
it('shows history but withholds collection controls for read-only staff', () => {
  render(<BillingSupplementaryPayments detail={detail()} canWrite={false} onUpdate={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
  expect(screen.getByText(/2 additional sessions/)).toBeInTheDocument();
});
it('copies the selected server-prepared language and amount', async () => {
  const value = detail();
  value.supplementary_payments![0].message = { template_version: 'fixture', zh: '新增兩堂，補繳 MOP 800。', en: 'Additional tuition: MOP 800.', blocked_reasons: [] };
  mocks.copy.mockResolvedValue('copied');
  render(<BillingSupplementaryPayments detail={value} canWrite onUpdate={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Copy payment message' }));
  await waitFor(() => expect(mocks.copy).toHaveBeenLastCalledWith('新增兩堂，補繳 MOP 800。'));
  fireEvent.change(screen.getByLabelText('Message language'), { target: { value: 'en' } });
  fireEvent.click(screen.getByRole('button', { name: 'Copy payment message' }));
  await waitFor(() => expect(mocks.copy).toHaveBeenLastCalledWith('Additional tuition: MOP 800.'));
});


it.each(['Payment date','Payment method','KMS receipt (optional)'])('records edited %s directly without acknowledgement',async label=>{
 mocks.collect.mockImplementation(async (_id,body)=>paid(body));
 render(<BillingSupplementaryPayments detail={detail()} canWrite onUpdate={vi.fn()} />);
 fireEvent.change(screen.getByLabelText(label),{target:{value:label==='Payment date'?'2026-11-24':label==='Payment method'?'cash':'KMS-001'}});
 expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Record payment'}));
 await waitFor(()=>expect(mocks.collect).toHaveBeenCalledOnce());
});
it('holds an unverifiable supplementary response for exact replay',async()=>{
 mocks.collect.mockResolvedValueOnce(detail()).mockImplementationOnce(async (_id,body)=>paid(body));
 const onUpdate=vi.fn();render(<BillingSupplementaryPayments detail={detail()} canWrite onUpdate={onUpdate} />);
 fireEvent.click(screen.getByRole('button',{name:'Record payment'}));
 await screen.findByText('Could not verify this payment. Retry the original payment.');
 expect(onUpdate).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Retry payment'}));
 await waitFor(()=>expect(onUpdate).toHaveBeenCalledOnce());
 expect(mocks.collect.mock.calls[1][1]).toBe(mocks.collect.mock.calls[0][1]);
});
it('releases a known rejected request and requires acknowledgement of changed details',async()=>{
 mocks.collect.mockRejectedValueOnce(Object.assign(new Error('Payment changed. Refresh it.'),{status:409}));
 render(<BillingSupplementaryPayments detail={detail()} canWrite onUpdate={vi.fn()} />);
 fireEvent.click(screen.getByRole('button',{name:'Record payment'}));
 await screen.findByText('Payment changed. Refresh it.');
 expect(screen.queryByRole('button',{name:'Retry payment'})).not.toBeInTheDocument();
 expect(screen.getByLabelText('Payment date')).toBeEnabled();
});

it.each(['','2999-01-01'])('withholds supplementary recording for invalid date %s',paymentDate=>{
 render(<BillingSupplementaryPayments detail={detail()} canWrite onUpdate={vi.fn()} />);
 fireEvent.change(screen.getByLabelText('Payment date'),{target:{value:paymentDate}});
 expect(screen.getByRole('button',{name:'Record payment'})).toBeDisabled();expect(mocks.collect).not.toHaveBeenCalled();
});
