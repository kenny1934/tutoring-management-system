'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { mutate } from 'swr';
import { Button, Field, Input } from '@/components/controls';
import { billingAPI } from '@/lib/billing-api';
import { billingToday } from '@/lib/billing-clock';
import { formatMOP } from '@/lib/formatters';
import type { BillingBankRunDetail } from '@/types/billing';
import { BankRunFooter } from './BankRunFooter';
import { ReceiptMethod, PaymentScopeNotice, receiptMethodLabels } from './ReceiptMethod';
import { ReceiptCouponCheck, DuplicateReceiptCheck } from './ReceiptChecks';

type Request = Extract<Parameters<typeof billingAPI.bankFollowUp>[1], { action: 'record_manual' }>;
type Entry = BillingBankRunDetail['export_preview']['rows'][number];

export function RejectedPaymentForm({ run, entry, coupon, disabled, onBusy, onCancel, onSaved }: {
  run: BillingBankRunDetail; entry: Entry; coupon: boolean; disabled: boolean;
  onBusy: (busy: boolean) => void; onCancel: () => void; onSaved: (method: string) => void;
}) {
  const id = useId();
  const [date, setDate] = useState(billingToday);
  const [method, setMethod] = useState<'bank_transfer' | 'cash'>('bank_transfer');
  const [receipt, setReceipt] = useState('');
  const [note, setNote] = useState('');
  const [checked, setChecked] = useState(false);
  const [couponSelected, selectCoupon] = useState(false);
  const [usedOn, setUsedOn] = useState('');
  const [duplicate, setDuplicate] = useState(false);
  const [acknowledged, acknowledge] = useState(false);
  const [failure, setFailure] = useState('');
  const [retry, setRetry] = useState<Request>();
  const operation = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const error = useRef<HTMLParagraphElement>(null);
  const amount = Number(entry.amount);
  const couponReceipt = coupon && !!receipt.trim();
  const ready = checked && date && date <= billingToday() && (!couponReceipt || couponSelected) && (!duplicate || acknowledged);

  useEffect(() => {
    form.current?.querySelector('input')?.focus({ preventScroll: true });
    form.current?.closest('article')?.scrollIntoView?.({ block: 'nearest' });
    return () => operation.current?.abort();
  }, []);
  useEffect(() => { if (failure) error.current?.focus(); }, [failure]);

  async function submit() {
    if (operation.current || disabled || !ready || !run.reconciliation) return;
    const key = retry?.idempotency_key ?? crypto.randomUUID();
    const body: Request = retry ?? {
      action: 'record_manual', payment_ids: [entry.payment_id], expected_version: run.version,
      expected_summary: run.reconciliation.summary_hash, idempotency_key: key, reason: '',
      payment: {
        confirmed_received: true, expected_version: entry.payment_version, idempotency_key: key,
        method, amount, payment_date: date, note: note.trim() || null, receipt_reference: receipt.trim() || null,
        ...(couponReceipt && { coupon_selected: true, coupon_used_on: usedOn || undefined }),
        ...(duplicate && { acknowledge_duplicate_receipt: true }),
      },
    };
    const abort = new AbortController();
    operation.current = abort;
    setFailure('');
    onBusy(true);
    try {
      const saved = await billingAPI.bankFollowUp(run.id, body, abort.signal);
      if (abort.signal.aborted) return;
      const row = saved.reconciliation?.rows.find(item => item.payment_id === entry.payment_id);
      if (saved.id !== run.id || !(saved.version > run.version) || row?.payment_status !== 'Paid' ||
          row.method !== method || row.payment_date !== date || row.retryable) throw new Error('Unconfirmed payment');
      void mutate(k => Array.isArray(k) && ['billing-payment', 'billing-payments', 'billing-coupons', 'billing-receipts',
        'billing-receipts-count', 'billing-students', 'overdue-enrollments', 'dashboard-stats'].includes(k[0])).catch(() => {});
      onSaved(receiptMethodLabels[method]);
    } catch (cause) {
      if (abort.signal.aborted) return;
      const status = (cause as { status?: number })?.status;
      if (!status || status >= 500 || status === 408 || status === 429) {
        setRetry(body);
        setFailure('Save unconfirmed. Retry the same payment or refresh the run to check it.');
      } else {
        setRetry(undefined);
        setChecked(false);
        const message = cause instanceof Error ? cause.message : 'Refresh the run and check the payment.';
        if (status === 409 && message.startsWith('This student already has this receipt number.')) {
          setDuplicate(true);
          acknowledge(false);
        }
        setFailure(message);
      }
    } finally {
      operation.current = null;
      if (!abort.signal.aborted) onBusy(false);
    }
  }

  return <form id={id} ref={form} className="col-span-full rounded-lg border border-line bg-wash p-3"
    onSubmit={event => { event.preventDefault(); void submit(); }}>
    <fieldset disabled={disabled || !!retry} className="min-w-0 space-y-3">
      <legend className="mb-3 font-semibold">Record payment</legend>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_1.4fr]">
        <Field label="Payment date" id={id + '-date'}>
          <Input type="date" required max={billingToday()} value={date} onChange={event => setDate(event.target.value)} />
        </Field>
        <ReceiptMethod disabled={disabled || !!retry} autopay={false} value={method} onChange={setMethod} />
      </div>
      <PaymentScopeNotice manualAutopay />
      <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
        <Field label="KMS receipt (optional)" id={id + '-ref'}>
          <Input maxLength={100} value={receipt} onChange={event => {
            setReceipt(event.target.value); selectCoupon(false); setUsedOn(''); setDuplicate(false); acknowledge(false);
          }} />
        </Field>
        <Field label="Payment note (optional)" id={id + '-note'}>
          <Input maxLength={5000} value={note} onChange={event => setNote(event.target.value)} />
        </Field>
      </div>
      {couponReceipt && <ReceiptCouponCheck selected={couponSelected} onSelect={selectCoupon} usedOn={usedOn} onDate={setUsedOn} busy={disabled} />}
      {duplicate && <DuplicateReceiptCheck checked={acknowledged} onChange={acknowledge} busy={disabled} />}
      <label className="flex min-h-10 items-center gap-2 font-medium">
        <input type="checkbox" className="size-4 shrink-0" checked={checked} onChange={event => setChecked(event.target.checked)} />
        I checked the bank result and received the full amount.
      </label>
    </fieldset>
    {failure && <p ref={error} role="alert" tabIndex={-1} className="mt-2 text-red-700 dark:text-red-300">{failure}</p>}
    <BankRunFooter>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" disabled={disabled} onClick={onCancel}>{retry ? 'Close' : 'Cancel'}</Button>
        <Button type="submit" form={id} variant="primary" disabled={!ready || disabled}>
          {retry ? 'Retry save' : 'Record ' + formatMOP(amount, 0)}
        </Button>
      </div>
    </BankRunFooter>
  </form>;
}
