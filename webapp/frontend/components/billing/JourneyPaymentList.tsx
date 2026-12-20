'use client';

import { Ban, BookOpenCheck, ChevronRight, CircleCheck, Clock3, NotebookPen, ReceiptText } from 'lucide-react';
import { Badge, buttonClasses } from '@/components/controls';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import type { BillingPaymentDetail } from '@/types/billing';
import { BillingCouponEnrollmentLink } from './BillingCouponEnrollmentLink';
import { BillingPaymentStatus, billingPaymentStatus } from './BillingPaymentStatus';

const groups = { Unpaid: Clock3, Paid: CircleCheck, Cancelled: Ban };
const date = (value: string | null) => (value ? formatShortDate(value) : 'To confirm');
const money = (amount: number) => formatMOP(amount, Number.isInteger(amount) ? 0 : 2);
const facts = 'flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-ink-subtle';

interface Props {
  items: BillingPaymentDetail[];
  studentId: number;
  onOpen: (id: string, button: HTMLButtonElement) => void;
  onChanged: () => void;
}

export function receivedMethod(detail: BillingPaymentDetail) {
  return detail.received_method === 'bank_transfer'
    ? 'Bank transfer'
    : detail.received_method === 'autopay'
      ? 'Autopay'
      : detail.received_method === 'cash'
        ? 'Cash'
        : 'Not recorded';
}

function collectionLabel({ review }: BillingPaymentDetail) {
  const c = review.period.collection;
  if (c.method === 'manual') return c.due_before_lesson ? 'Pay before ' + date(c.due_before_lesson) : 'Deadline to confirm';
  return c.debit_from && c.debit_to ? 'Debit ' + date(c.debit_from) + ' – ' + date(c.debit_to) : 'Debit window to confirm';
}

export function JourneyPaymentList({ items, studentId, onOpen, onChanged }: Props) {
  const rows: Record<keyof typeof groups, BillingPaymentDetail[]> = { Unpaid: [], Paid: [], Cancelled: [] };
  for (const item of items) {
    if (item.student_id !== studentId) continue;
    if (item.status === 'Cancelled') rows.Cancelled.push(item);
    else if (item.status === 'Pending Payment' || (item.outstanding_supplement_amount ?? 0) > 0) rows.Unpaid.push(item);
    else rows.Paid.push(item);
  }
  rows.Unpaid.sort((a, b) =>
    (a.review.period.first_lesson_date ?? '9999').localeCompare(b.review.period.first_lesson_date ?? '9999'),
  );
  if (!rows.Unpaid.length && !rows.Paid.length && !rows.Cancelled.length)
    return (
      <p className="flex items-center gap-2 rounded-lg border border-line p-4 text-sm">
        <BookOpenCheck size={18} />
        No payment records.
      </p>
    );
  return (
    <div className="@container space-y-4 text-sm [overflow-wrap:anywhere]">
      {(Object.keys(groups) as (keyof typeof groups)[]).map((group) => {
        const Icon = groups[group];
        const primary = group === 'Unpaid' && rows[group].length === 1;
        if (!rows[group].length) return null;
        return (
          <section key={group} aria-label={group} className="overflow-hidden rounded-lg border border-line bg-paper">
            <h2 className="flex items-center gap-2 border-b border-line bg-tint px-4 py-2.5 font-semibold">
              <Icon
                size={17}
                aria-hidden
                className={
                  group === 'Paid'
                    ? 'text-green-700 dark:text-green-400'
                    : group === 'Unpaid'
                      ? 'text-amber-700 dark:text-amber-400'
                      : ''
                }
              />
              {group}
              <Badge>{rows[group].length}</Badge>
            </h2>
            {rows[group].map((item) => {
              const period = item.review.period;
              const extra = group === 'Unpaid' ? (item.outstanding_supplement_amount ?? 0) : 0;
              const amount = extra > 0 ? extra : period.total_fee;
              const method = period.collection.method;
              const mismatch = item.received_method && (item.received_method === 'autopay') !== (method === 'autopay');
              const range = date(period.first_lesson_date) + ' – ' + date(period.last_lesson_date);
              const fee = amount == null ? 'Fee to confirm' : money(amount);
              return (
                <article
                  className={
                    'relative space-y-2 border-line px-4 py-3.5 hover:bg-tint [&+article]:border-t ' +
                    (primary ? '' : 'pr-10')
                  }
                  key={item.id}
                >
                  <div className="flex flex-col gap-1 @[450px]:flex-row @[450px]:items-center @[450px]:justify-between">
                    <strong>{range}</strong>
                    <strong className="text-lg tabular-nums">{fee}</strong>
                  </div>
                  <div className={facts}>
                    <span>{plural(period.lesson_count, 'session')}</span>
                    {item.lines.map((line) => (
                      <span key={line.enrollment_id} className="relative z-10">
                        <BillingCouponEnrollmentLink
                          studentId={studentId}
                          enrollmentId={line.enrollment_id}
                          onChanged={onChanged}
                        />
                      </span>
                    ))}
                    {group === 'Unpaid' && billingPaymentStatus(item) !== 'Unpaid' && <BillingPaymentStatus detail={item} />}
                    {extra > 0 && <span>Additional tuition</span>}
                    {item.review_issues.length > 0 && <Badge tone="warning">Check enrollment</Badge>}
                  </div>
                  {group === 'Unpaid' && extra === 0 && (
                    <div className={facts}>
                      <PaymentMethodBadge method={method} />
                      <span>{collectionLabel(item)}</span>
                      <Badge tone={item.sent_at && !item.message_needs_resend ? 'info' : 'warning'}>
                        {item.message_needs_resend
                          ? 'Resend fee message'
                          : item.sent_at
                            ? 'Message sent ' + date(item.sent_at)
                            : 'Message not sent'}
                      </Badge>
                    </div>
                  )}
                  {(group === 'Paid' || extra > 0) && (
                    <div className={facts}>
                      <span className="inline-flex items-center gap-2 font-semibold text-foreground">
                        <ReceiptText size={15} />
                        {receivedMethod(item)}
                      </span>
                      <span>{date(item.payment_date)}</span>
                      {item.receipt_reference && <span>{item.receipt_reference}</span>}
                      {mismatch && <Badge>Planned {method === 'autopay' ? 'Autopay' : 'Manual'}</Badge>}
                    </div>
                  )}
                  {item.note && (
                    <p className="flex items-start gap-2 whitespace-pre-wrap rounded-md bg-tint px-3 py-2">
                      <NotebookPen size={15} aria-label="Payment note" className="mt-0.5 shrink-0" />
                      {item.note}
                    </p>
                  )}
                  {item.batch_action_issue && <p>{item.batch_action_issue}</p>}
                  <button
                    type="button"
                    className={
                      'cursor-pointer after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring ' +
                      (primary ? 'ml-auto flex w-full @[450px]:w-auto' : 'absolute inset-0 !m-0 h-full w-full')
                    }
                    aria-label={`Open payment for ${range}, ${fee}`}
                    onClick={(event) => onOpen(item.id, event.currentTarget)}
                  >
                    {primary ? (
                      <span className={buttonClasses({ variant: 'primary', size: 'sm' }) + ' w-full'}>
                        Open payment <ChevronRight size={16} />
                      </span>
                    ) : (
                      <ChevronRight size={17} className="absolute right-3 top-1/2 -translate-y-1/2 text-accent-ink" />
                    )}
                  </button>
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
