'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, NotebookPen, ReceiptText, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/controls';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import type { BillingPaymentDetail } from '@/types/billing';
import { BillingPaymentStatus } from './BillingPaymentStatus';
import { receivedMethod } from './JourneyPaymentList';
import styles from './JourneyPaymentSections.module.css';

interface SectionProps {
  icon: LucideIcon;
  label: string;
  value?: string;
  children: ReactNode;
  open?: boolean;
  onToggle?: (next: boolean) => void;
  disabled?: boolean;
  tone?: 'primary' | 'danger';
}

export function PaymentSection({ icon: Icon, label, value, children, open, onToggle, disabled, tone }: SectionProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const expanded = open ?? localOpen;
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Keep the last open form for the exit transition only. Its inputs become inert immediately.
  const [retained, setRetained] = useState<ReactNode>(null);
  useLayoutEffect(() => {
    if (expanded) setRetained(children);
  }, [expanded, children]);
  useLayoutEffect(() => {
    if (expanded || !retained) return;
    if (panel.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setRetained(null);
      return;
    }
    const timeout = window.setTimeout(() => setRetained(null), 200);
    return () => window.clearTimeout(timeout);
  }, [expanded, retained]);
  return (
    <div className={styles.section}>
      <button
        type="button"
        className={styles.row}
        ref={button}
        data-tone={tone}
        aria-expanded={expanded}
        aria-controls={id}
        aria-label={label}
        aria-describedby={value ? id + '-value' : undefined}
        disabled={disabled}
        onClick={() => (onToggle ?? setLocalOpen)(!expanded)}
      >
        <Icon aria-hidden size={17} />
        <span>{label}</span>
        {value && (
          <span id={id + '-value'} className={styles.value}>
            {value}
          </span>
        )}
        <ChevronDown aria-hidden size={16} />
      </button>
      <div className={styles.reveal} ref={panel} id={id} aria-hidden={!expanded} inert={!expanded}>
        <div className={styles.clip}>
          {(expanded || retained) && <div className={styles.content}>{expanded ? children : retained}</div>}
        </div>
      </div>
    </div>
  );
}

export function JourneyPaymentSummary({ detail, breakdown }: { detail: BillingPaymentDetail; breakdown: ReactNode }) {
  const period = detail.review.period,
    c = period.collection;
  const date = (day: string | null) => (day ? formatShortDate(day) : 'To confirm');
  const mismatch = detail.received_method && (detail.received_method === 'autopay') !== (c.method === 'autopay');
  return (
    <section className={styles.bill} aria-label="Enrollment fee">
      <div className={styles.pair}>
        <strong className="text-xl tabular-nums">
          {period.total_fee == null ? 'To confirm' : formatMOP(period.total_fee, 0)}
        </strong>
        <BillingPaymentStatus detail={detail} />
      </div>
      <div className={styles.pair}>
        <b>
          {date(period.first_lesson_date)} – {date(period.last_lesson_date)}
        </b>
        <span className="text-ink-subtle">{plural(period.lesson_count, 'session')}</span>
      </div>
      {breakdown}
      {detail.status === 'Pending Payment' && (
        <div className={styles.pair + ' border-t border-line pt-2'}>
          <PaymentMethodBadge method={c.method} />
          <b>
            {c.method === 'manual'
              ? c.due_before_lesson
                ? 'Pay before ' + date(c.due_before_lesson)
                : 'Deadline to confirm'
              : c.debit_from && c.debit_to
                ? 'Debit ' + date(c.debit_from) + ' – ' + date(c.debit_to)
                : 'Debit window to confirm'}
          </b>
        </div>
      )}
      {detail.status === 'Paid' && (
        <section aria-label="Received payment" className="space-y-2 border-t border-line pt-2">
          <div className={styles.pair}>
            <b className="inline-flex items-center gap-2">
              <ReceiptText size={16} />
              {receivedMethod(detail)}
            </b>
            {mismatch && <Badge>Planned {c.method === 'autopay' ? 'Autopay' : 'Manual'}</Badge>}
            <span>{date(detail.payment_date)}</span>
          </div>
          {detail.receipt_reference && (
            <div className={styles.pair}>
              <span>KMS receipt</span>
              <b>{detail.receipt_reference}</b>
            </div>
          )}
          {detail.note && (
            <p aria-label="Payment note" className="flex items-start gap-2 whitespace-pre-wrap rounded-md bg-paper p-2">
              <NotebookPen size={16} className="mt-0.5 shrink-0" />
              {detail.note}
            </p>
          )}
        </section>
      )}
      {detail.status === 'Cancelled' && detail.note && (
        <p className="whitespace-pre-wrap">
          <b className="block">Reason for cancellation</b>
          {detail.note}
        </p>
      )}
    </section>
  );
}
