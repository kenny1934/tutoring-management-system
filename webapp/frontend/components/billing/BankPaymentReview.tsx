'use client';

import { useEffect, useId, useState } from 'react';
import { CircleCheckBig, Download, FileSpreadsheet, ReceiptText, RotateCcw, Users } from 'lucide-react';
import { Badge, Button } from '@/components/controls';
import { formatMOP, formatShortDate } from '@/lib/formatters';
import type { BillingBankRunDetail } from '@/types/billing';
import { BankRunFooter, type BankPaymentTarget } from './BankRunFooter';
import { BillingBankPaymentNotes } from './BillingBankPaymentNotes';
import { RejectedPaymentForm } from './RejectedPaymentForm';
import { receiptMethodLabels } from './ReceiptMethod';

type Props = {
  run: BillingBankRunDetail;
  target: BankPaymentTarget;
  writable: boolean;
  disabled: boolean;
  failure: string;
  onBusy: (busy: boolean) => void;
  onRetryStep?: (retry: boolean) => void;
  onAll: () => void;
  selected: string[];
  onSelect: (ids: string[]) => void;
  confirmed: boolean;
  onConfirm: (checked: boolean) => void;
  onAction: (action: 'prepare_retry' | 'download' | 'discard_retry' | 'submit_retry') => void;
  onSaved: () => void;
};

export function BankPaymentReview({ run, target, writable, disabled, failure, onBusy, onRetryStep,
  onAll, selected, onSelect, confirmed, onConfirm, onAction, onSaved }: Props) {
  const id = useId();
  const [editor, setEditor] = useState<string>();
  const [saved, setSaved] = useState(false);
  const summary = run.reconciliation!;
  const scope = JSON.stringify([run.id, run.version, summary.summary_hash]);
  // A combined bank row may also contain the requested fee as a secondary allocation.
  const entries = run.export_preview.rows.filter(r => r.payment_id === target.paymentId ||
    r.allocations?.some(part => part.payment_id === target.paymentId));
  const entry = entries.length === 1 && entries[0].student.id === target.studentId && run.id === target.runId
    ? entries[0] : undefined;
  const row = summary.rows.find(r => r.payment_id === entry?.payment_id);
  const reports = run.reports ?? [];
  const attempts = reports.flatMap(report => report.rows.filter(item => item.payment_id === entry?.payment_id)
    .map(item => ({report, item})));
  const latest = attempts.at(-1);
  const retry = summary.retry_file;
  const retryEntry = retry?.rows[0];
  const retryHere = row?.group === 'retry' && retry?.payment_count === 1 && retry.rows.length === 1 &&
    retryEntry?.payment_id === target.paymentId && retryEntry.student.id === target.studentId &&
    retryEntry.amount === entry?.amount && retryEntry.payment_version === entry?.payment_version;
  const preparing = selected.length === 1 && selected[0] === target.paymentId;
  const editing = editor === scope;
  const retryStep = preparing || retryHere;
  useEffect(() => { onRetryStep?.(retryStep); }, [retryStep, onRetryStep]);

  const all = <Button size="sm" variant="quiet" icon={Users} disabled={disabled} onClick={onAll}>
    All students ({summary.rows.length})
  </Button>;
  function fallback(reason: string) {
    return <div className="space-y-3 text-sm"><p role="status">{reason}</p>
      <Button disabled={disabled} onClick={onAll}>Review collection</Button></div>;
  }
  if (!entry || !row) return fallback('This payment could not be matched to the bank file.');
  if (entry.allocations?.length) return fallback('The bank file combines several fees for this student.');
  if (!latest || run.issues.length || reports.some(r => r.issues.length) || row.changed || row.debit_dates.length ||
      attempts.some(({item}) => item.outcome !== 'rejected' || item.amount !== entry.amount || item.contract_no !== entry.contract_no)) {
    return fallback('The bank result or payment has changed.');
  }
  const paid = row.payment_status === 'Paid';
  // For a settled fee the report reason describes a changed CSM record, not the rejection.
  const reason = latest.item.reject_code === 'AT0311' ? 'Insufficient funds' : paid ? latest.item.reject_code : latest.item.reason;
  if (!paid && (row.payment_status !== 'Pending Payment' || (row.group !== 'unpaid' && !retryHere))) {
    return fallback('Check the latest payment and bank results together.');
  }
  if (retry && !retryHere && !paid) return fallback('A retry file is already in progress for this collection.');

  const canWrite = writable && !summary.closed;
  const canRetry = canWrite && !paid && !retry && row.retryable && row.group === 'unpaid' &&
    attempts.every(({item}) => item.record_status === 'unpaid');
  const canRecord = canRetry && row.manual_payment_version != null && row.manual_payment_version === entry.payment_version;
  const month = new Date(run.collection_month + '-01T00:00:00').toLocaleDateString('en-US', {month:'long', year:'numeric'});
  const method = row.method === 'cash' || row.method === 'bank_transfer' || row.method === 'autopay'
    ? receiptMethodLabels[row.method] : '';
  function restore(button: string) {
    requestAnimationFrame(() => document.getElementById(id + button)?.focus());
  }

  return <article className="space-y-4 text-sm">
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-1">
      <span className="font-medium text-ink-subtle">{run.branch} / {month}</span>
      {!editing && !preparing && all}
    </div>
    <div className="grid grid-cols-[1fr_auto] items-start gap-3">
      <div className="min-w-0"><strong className="text-base font-semibold [overflow-wrap:anywhere]">{entry.student.student_name}</strong>
        <p className="font-mono text-[13px] text-ink-subtle">{entry.student.school_student_id}</p></div>
      <div className="text-right"><strong className="block whitespace-nowrap text-base font-semibold tabular-nums">{formatMOP(Number(entry.amount),2)}</strong>
        <Badge tone={paid ? 'success' : 'neutral'}>{paid ? 'Paid' : 'Unpaid'}</Badge></div>
    </div>
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 max-sm:text-[13px]">
      <Badge tone="warning">Rejected</Badge>{reason}
      <span className="text-[13px] text-ink-subtle sm:ml-auto">{formatShortDate(latest.report.debit_date)}</span>
    </div>
    <BillingBankPaymentNotes notes={row.payment_notes} entry={entry} />
    {failure && <p role="alert" className="text-red-700 dark:text-red-300">{failure}</p>}
    {paid ? <div role="status" className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
      <CircleCheckBig size={17} /><strong>{saved ? 'Payment recorded' : 'Already paid'}</strong>
      {method}{row.payment_date && <span className="ml-auto">{formatShortDate(row.payment_date)}</span>}
    </div> : retryHere ? <section className="space-y-3 rounded-lg border border-line bg-wash p-3">
      <strong role="status" className="flex items-center gap-2"><CircleCheckBig size={18} />
        {summary.retry_submitted ? 'Awaiting bank results' : 'Retry file prepared'}</strong>
      {!summary.retry_submitted && canWrite && <>
        <div className="flex flex-wrap items-center gap-2">
          <Button className="max-sm:w-full" size="sm" variant={confirmed ? 'secondary' : 'primary'} icon={Download}
            disabled={disabled} onClick={() => onAction('download')}>Download retry Excel</Button>
          <Button className="max-sm:w-full" size="sm" variant="quiet" disabled={disabled || confirmed}
            onClick={() => onAction('discard_retry')}>Discard unsubmitted retry</Button>
        </div>
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" className="size-4 shrink-0" disabled={disabled} checked={confirmed}
            onChange={event => onConfirm(event.target.checked)} />I uploaded this file to the bank.
        </label>
        <BankRunFooter><div className="flex justify-end">
          <Button className="max-sm:w-full" variant="primary" disabled={disabled || !confirmed}
            onClick={() => onAction('submit_retry')}>Mark retry as uploaded</Button>
        </div></BankRunFooter>
      </>}
    </section> : preparing && canRetry ? <>
      <section role="status" className="flex items-start gap-3 rounded-lg border border-line bg-wash p-3 motion-safe:animate-[fadeIn_180ms_ease-out]">
        <FileSpreadsheet size={22} className="shrink-0 text-accent-ink" />
        <div><strong>Prepare a file for this payment only?</strong>
          <p className="mt-1 text-ink-subtle">Download the Excel file and upload it to the bank separately.</p></div>
      </section>
      <BankRunFooter><div className="flex flex-wrap justify-end gap-2">
        <Button disabled={disabled} onClick={() => {onSelect([]); restore('retry');}}>Back</Button>
        <Button className="max-sm:flex-1" variant="primary" disabled={disabled} onClick={() => onAction('prepare_retry')}>Prepare retry file</Button>
      </div></BankRunFooter>
    </> : editing && canRecord ? <RejectedPaymentForm run={run} entry={entry} coupon={Number(row.coupon_value) > 0}
      disabled={disabled} onBusy={onBusy} onCancel={() => {setEditor(undefined); restore('record');}}
      onSaved={() => {setEditor(undefined); setSaved(true); onSaved();}} /> : canRetry && <BankRunFooter>
      <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:min-h-10 max-sm:[&>button]:flex-1 max-sm:[&>button]:px-1 max-sm:[&>button]:text-[13px] max-[370px]:[&_svg]:hidden">
        <Button id={id+'retry'} icon={RotateCcw} disabled={disabled} variant={canRecord ? 'secondary' : 'primary'}
          onClick={() => onSelect([row.payment_id])}>Retry with bank</Button>
        {canRecord && <Button id={id+'record'} icon={ReceiptText} disabled={disabled} variant="primary"
          onClick={() => setEditor(scope)}>Record payment</Button>}
      </div>
    </BankRunFooter>}
  </article>;
}
