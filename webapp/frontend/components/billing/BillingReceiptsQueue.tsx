'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown } from 'lucide-react';
import useSWR, { useSWRConfig } from 'swr';
import { Badge, Button } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { useAuth } from '@/contexts/AuthContext';
import { billingAPI } from '@/lib/billing-api';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { useVisibilityAwareInterval } from '@/lib/hooks';
import type { BillingReceiptTask, BillingPaymentDetail } from '@/types/billing';
import { BatchGroup } from './BillingBatchGroup';
import { BillingDraftFocus, billingDraftAuthScope } from './BillingDraftReview';
import { receiptMethodLabels } from './ReceiptMethod';
import { BillingPayments } from './BillingPayments';

export function BillingReceiptsQueue({ location, tutorId, search, searchPending }: { location?: string; tutorId?: number; search: string; searchPending: boolean }) {
  const auth = useAuth();
  const scope = JSON.stringify([billingDraftAuthScope(auth), location, tutorId, search]);
  const [page, setPage] = useState({ scope: '', offset: 0 });
  const offset = page.scope === scope ? page.offset : 0;
  const refreshInterval = useVisibilityAwareInterval(60000);
  const state = useSWR(['billing-receipts', scope, offset], () => billingAPI.receipts({ location, tutor_id: tutorId, search: search || undefined, offset, limit: 25 }), { keepPreviousData: false, refreshInterval });
  const { mutate } = useSWRConfig();
  const current = !state.error && !searchPending ? state.data : undefined;
  const [selected, setSelected] = useState<{ scope: string; row: BillingReceiptTask; canWrite: boolean } | null>(null);
  const [receiptFooter, setReceiptFooter] = useState<HTMLDivElement | null>(null);
  const [completed, setCompleted] = useState<{ scope: string; id: string } | null>(null);
  const justCompleted = completed?.scope === scope ? completed.id : null;
  const next = current?.rows.find(row => !row.needs_checking && row.payment_id !== justCompleted);
  const nextReady = !!justCompleted && !!current?.storage_available && current.writes_available && !state.isValidating && !state.error && !searchPending && !current.rows.some(row => row.payment_id === justCompleted);
  useEffect(() => {
    if (justCompleted && current && !state.isValidating && !current.rows.length && current.total > 0 && offset > 0) {
      setPage({ scope, offset: Math.floor((current.total - 1) / 25) * 25 });
    }
  }, [justCompleted, current, state.isValidating, offset, scope]);
  const receiptSaved = (detail: BillingPaymentDetail) => {
    if (detail.id === selected?.row.payment_id && detail.student_id === selected.row.student.id && detail.receipt_reference?.trim()) setCompleted({ scope, id: detail.id });
  };
  const panel = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  const reportBusy = useCallback((value: boolean) => { busyNow.current = value; setBusy(value); }, []);
  const changed = () => { void state.mutate().catch(() => {}); void mutate(key => Array.isArray(key) && ['billing-receipts-count', 'renewal-queue-counts', 'billing-renewal-queue'].includes(key[0])).catch(() => {}); };
  const recording = !!selected?.canWrite && auth.isAdmin && !auth.isReadOnly;
  const stale = recording && !justCompleted && current && (!current.writes_available || !current.storage_available ||
    !current.rows.some(row => row.payment_id === selected.row.payment_id && row.student.id === selected.row.student.id && !row.needs_checking));
  const endMessage = nextReady && !next && current && (current.rows.length || !current.total)
    ? (current.total ? 'No more ready receipts on this page.' : 'No receipts left in this list.')
    : undefined;
  return <div ref={panel} tabIndex={-1} className="space-y-3">
    {(state.isLoading || searchPending) && <p role="status" className="py-6 text-sm text-ink-subtle">Loading KMS receipts…</p>}
    {state.error && !searchPending && <div role="alert" className="space-y-2 rounded border border-red-300 p-4 text-sm"><p>Could not load KMS receipts.</p><Button size="sm" onClick={() => { void state.mutate(); }}>Retry receipts</Button></div>}
    {current && (!current.storage_available ? <p className="rounded border border-line p-5 text-sm">KMS receipt follow-up is not available yet.</p> : <>
      {current.total > current.limit && <p className="text-sm text-ink-subtle">On this page</p>}
      {[true, false].map(check => {
        const rows = current.rows.filter(row => row.needs_checking === check);
        const title = check ? 'Needs review' : 'Ready to record';
        return rows.length > 0 && <BatchGroup key={JSON.stringify([scope, offset, check])} title={title} label={title} count={rows.length} warning={check}>
          {rows.map(row => <ReceiptRow key={row.payment_id} row={row} showLocation={!location}
            canRecord={auth.isAdmin && !auth.isReadOnly && current.writes_available}
            onOpen={button => {
              trigger.current = button;
              setCompleted(null);
              setSelected({ scope, row, canWrite: current.writes_available && !row.needs_checking });
            }} />)}
        </BatchGroup>;
      })}
      {!current.rows.length && <p className="rounded border border-line p-5 text-sm">{search ? 'No students match this search.' : 'No receipts to record.'}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm"><p className="text-ink-subtle">{current.total ? `${offset + 1}–${Math.min(offset + current.rows.length, current.total)} of ${current.total}` : '0 receipts'}</p><div className="flex gap-2"><Button size="sm" disabled={!offset} onClick={() => setPage({ scope, offset: Math.max(0, offset - 25) })}>Previous</Button><Button size="sm" disabled={offset + 25 >= current.total} onClick={() => setPage({ scope, offset: offset + 25 })}>Next</Button></div></div>
    </>)}
    {selected?.scope === scope && <Modal isOpen title={recording ? 'Record receipt' : 'Payment'} size="xl"
      className="[&>div:has([data-receipt-footer])]:shrink-0"
      footer={recording ? <div ref={setReceiptFooter} data-receipt-footer /> : undefined}
      persistent={busy} onClose={() => {
        if (busyNow.current) return;
        setSelected(null);
        requestAnimationFrame(() => {
          if (trigger.current?.isConnected) trigger.current.focus();
          else panel.current?.focus();
        });
      }}>
      <BillingDraftFocus trigger={trigger}>
        {stale && <p role="alert" className="mb-3 text-sm text-amber-800 dark:text-amber-300">This payment changed. Close and check the receipt list.</p>}
        <BillingPayments key={`${scope}:${selected.row.payment_id}`} inline mode={recording ? 'receipt' : 'payment'}
          receiptTask={selected.row} receiptFooter={receiptFooter} onReceiptSaved={receiptSaved}
          onNextReceipt={() => {
            if (!nextReady || !next || busyNow.current) return;
            setCompleted(null);
            setSelected({ scope, row: next, canWrite: true });
          }}
          receiptEndMessage={endMessage} nextReceiptDisabled={!nextReady || !next}
          studentId={selected.row.student.id} initialPaymentId={selected.row.payment_id}
          sourceBlocked={state.isValidating || !!state.error || searchPending || !!stale}
          canWrite={recording && !!current?.writes_available} onChanged={changed} onBusyChange={reportBusy} />
      </BillingDraftFocus>
    </Modal>}
  </div>;
}

function ReceiptRow({ row, showLocation, canRecord, onOpen }: {
  row: BillingReceiptTask;
  showLocation: boolean;
  canRecord: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const { student, received_amount: received, total_amount: fee } = row;
  const difference = received != null && fee != null && received !== fee ? Math.abs(received - fee) : null;
  const review = row.needs_checking && canRecord;
  const journey = `/billing/students/${student.id}?view=payments&payment=${encodeURIComponent(row.payment_id)}`;
  return <article aria-label={`${student.student_name} KMS receipt`} className="border-t border-line bg-paper p-3 sm:p-4">
    <div className="grid items-center gap-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
      <div className="min-w-0 space-y-1">
        <StudentInfoBadges nameHref={`/students/${student.id}`} showLocationPrefix={showLocation}
          student={{ ...student, school_student_id: student.school_student_id ?? undefined, home_location: student.home_location ?? undefined,
            grade: student.grade ?? undefined, school: student.school ?? undefined, lang_stream: student.lang_stream ?? undefined }} />
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-subtle">
          <span>{row.first_lesson_date && row.last_lesson_date ? `${formatShortDate(row.first_lesson_date)} to ${formatShortDate(row.last_lesson_date)}` : 'Check enrollment dates'}</span>
          {row.lesson_count != null && <span>{plural(row.lesson_count, 'session')}</span>}
        </div>
      </div>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="whitespace-nowrap tabular-nums">{received == null ? 'Amount to confirm' : formatMOP(received, 0)}</strong>
          {!!row.coupon_value && <Badge>Coupon {formatMOP(row.coupon_value, 0)}</Badge>}
        </div>
        <div className="flex flex-wrap gap-x-3 text-xs text-ink-subtle">
          <span>{row.received_method ? receiptMethodLabels[row.received_method] : 'Check payment method'}</span>
          <span>{row.payment_date ? formatShortDate(row.payment_date) : 'Check payment date'}</span>
        </div>
        {row.needs_checking && <div className="space-y-1 font-medium text-amber-800 dark:text-amber-300">
          {fee != null && difference != null && <Badge tone="warning">Enrollment fee {formatMOP(fee, 0)}</Badge>}
          {row.issues.map(issue => issue.code === 'RECEIPT_AMOUNT_REVIEW' && difference != null ? null : <p key={issue.code}>{issue.message}</p>)}
        </div>}
      </div>
      {review && difference == null ? <Link href={journey}
        className="inline-flex min-h-9 items-center justify-center gap-2 rounded border border-amber-600 bg-amber-500/10 font-semibold text-amber-900 md:min-w-40 dark:text-amber-200">
        Check payment <ArrowRight aria-hidden size={16} />
      </Link> : review ? <Button size="sm" aria-expanded={expanded} aria-controls={id}
        className="min-h-9 gap-2 border-amber-600 bg-amber-500/10 font-semibold text-amber-900 md:min-w-40 dark:text-amber-200"
        onClick={() => setExpanded(!expanded)}>
        Check payment <ChevronDown aria-hidden size={16} className={`motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </Button> : <Button size="sm" className="min-h-9 font-semibold md:min-w-40" onClick={event => onOpen(event.currentTarget)}>
        {canRecord ? 'Record receipt' : 'View payment'}
      </Button>}
    </div>
    {review && difference != null && <div id={id} aria-hidden={!expanded} inert={!expanded} className={`grid motion-safe:transition-[grid-template-rows] ${expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
      <div className="overflow-hidden">
        {received != null && fee != null && <dl className="mt-3 grid gap-2 sm:grid-cols-3">
          {([['Received', received], ['Enrollment fee', fee], ['Difference', difference]] as const).map(([label, amount]) =>
            <div key={label} className={`flex flex-wrap justify-between gap-1 rounded-lg border border-line p-3 sm:block ${label === 'Difference' ? 'bg-amber-500/10' : ''}`}>
              <dt>{label}</dt><dd className="font-semibold tabular-nums">{formatMOP(amount, 0)}</dd>
            </div>)}
        </dl>}
        <Link className="mt-3 inline-flex items-center gap-1 font-semibold text-accent-ink underline underline-offset-2"
          href={journey}>
          Open payment journey <ArrowRight aria-hidden size={16} />
        </Link>
      </div>
    </div>}
  </article>;
}
