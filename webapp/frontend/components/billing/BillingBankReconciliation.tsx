'use client';

import { Modal } from '@/components/ui/modal';
import { BillingDraftFocus } from './BillingDraftReview';
import { useContext, useEffect, useRef, useState } from 'react';
import { BillingBankChanges, changeLabel } from './BillingBankChanges';
import { BillingBankPaymentNotes } from './BillingBankPaymentNotes';
import { Upload, Check, CircleCheckBig, CalendarDays, CircleX, Users, ReceiptText, RotateCcw, CircleCheck, Banknote } from 'lucide-react';
import { Badge, Button, Input } from '@/components/controls';
import { billingAPI } from '@/lib/billing-api';
import { checkBankExportPreview, readBankExport } from '@/lib/billing-bank-export';
import { refreshAutopayViews } from '@/lib/billing-bank-runs';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { downloadBlob } from '@/lib/geometry-utils';
import type { BillingBankRunDetail } from '@/types/billing';
import { BankRunFooter, BankRunFooterContext } from './BankRunFooter';
import { BankPaymentReview } from './BankPaymentReview';
import { RejectedPaymentForm } from './RejectedPaymentForm';

type Action = Exclude<Parameters<typeof billingAPI.bankFollowUp>[1]['action'], 'record_manual'>;
type Row = NonNullable<BillingBankRunDetail['reconciliation']>['rows'][number];
const filters = {
  check: 'Check payment', ready: 'Ready to record', unpaid: 'Unpaid', dates: 'Check dates',
  retry: 'Retry', cancelled: 'Cancelled', recorded: 'Recorded',
};
const filterIcons = {
  check: ReceiptText, dates: CalendarDays, cancelled: CircleX, all: Users,
  ready: CircleCheck, retry: RotateCcw, unpaid: Banknote, recorded: Check,
};
type Group = keyof typeof filters | 'all';
const groupOf = (row: Row) => row.group ?? 'check';
const dates = (row: Row) => row.debit_dates[0] && row.payment_date
  ? formatShortDate(row.debit_dates[0]) + ' → ' + formatShortDate(row.payment_date) : '';
const paymentStatus = (value: string) => value === 'Pending Payment' ? 'Unpaid'
  : value === 'Missing' || value === 'Mixed' ? 'Check payment' : value;
const method = (value?: string | null) => value === 'autopay' ? 'Autopay' : value === 'bank_transfer' ? 'Bank transfer' : value === 'cash' ? 'Cash' : '';
const manualAndDebited = (row: Row) => row.payment_status === 'Paid' && row.debit_dates.length > 0 &&
  (row.method === 'cash' || row.method === 'bank_transfer');
const outcomes = {collected: 'Collected', rejected: 'Rejected', unknown: 'Unconfirmed', conflict: 'Check result'};

export function BillingBankReconciliation({run, followTask, advanceToUnpaid, disabled, writable, onBusy, onRefresh, reloadReview, onOpen, onReports, active}: {
  run: BillingBankRunDetail;
  followTask?: boolean;
  advanceToUnpaid?: boolean;
  disabled: boolean;
  writable: boolean;
  active: boolean;
  onReports: (report?: string, startImport?: boolean) => void;
  onBusy: (busy: boolean) => void;
  onRefresh: () => void;
  reloadReview: (signal: AbortSignal) => Promise<NonNullable<BillingBankRunDetail['reconciliation']>>;
  onOpen: (id: string, student: number, trigger: HTMLButtonElement) => void;
}) {
  const focus = useContext(BankRunFooterContext);
  const [selection, setSelection] = useState<{hash: string; ids: string[]}>({hash:'', ids:[]});
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState('');
  const [uploaded, setUploaded] = useState<string>();
  const [editor, setEditor] = useState<{scope: string; id: string}>();
  const [recorded, setRecorded] = useState<string>();
  useEffect(() => { if (!active) setEditor(undefined); }, [active]);
  const [search, setSearch] = useState('');
  const [showPayments, setShowPayments] = useState(false);
  const [filter, setFilter] = useState<Group | undefined>(() => {
    const action = followTask && run.task?.action;
    if (action === 'unpaid' || action === 'dates' || action === 'check' || action === 'cancelled' || action === 'retry') return action;
  });
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [reviewIds, setReviewIds] = useState<string[]>([]);
  useEffect(() => {
    if (advanceToUnpaid) {
      setFilter('unpaid');
      setSearch('');
      setReviewIds([]);
      setSelection({hash: '', ids: []});
    }
  }, [advanceToUnpaid]);
  const [loadingChanges, setLoadingChanges] = useState(false);
  const [reviewHash, setReviewHash] = useState<string>();
  const operation = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const summary = run.reconciliation;
  if (!summary) return null;
  const hash = summary.summary_hash;
  const selected = selection.hash === hash ? selection.ids : [];
  const saved = new Map(run.export_preview.rows.map(row => [row.payment_id, row]));
  const retry = summary.retry_file;
  const scope = JSON.stringify([run.id, run.version, hash]);
  const confirmed = uploaded === scope;
  const total = selected.reduce((sum, id) => sum + Number(saved.get(id)?.amount), 0);
  const exceptions = summary.rows.filter(row => row.needs_verification);
  const verified = exceptions.filter(row => row.verified).map(row => row.payment_id);
  const remaining = exceptions.length - verified.length;
  const pending = summary.rows.filter(row => !row.verified);
  const groups = (Object.keys(filters) as (keyof typeof filters)[]).filter(key => pending.some(row => groupOf(row) === key));
  const current: Group | undefined = filter && (filter === 'all' || groups.includes(filter)) ? filter : groups[0];
  const reports = run.reports ?? [];
  const attempts = (row: Row) => reports.flatMap(report => {
    const item = report.rows.find(item => item.payment_id === row.payment_id);
    return item ? [{item, report}] : [];
  });
  const visible = summary.rows.filter(row => {
    const entry = saved.get(row.payment_id);
    if (!entry || (current !== 'all' && (row.verified || groupOf(row) !== current))) return false;
    return [entry.student.student_name, entry.student.school_student_id, entry.contract_no].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  });
  const pairs = new Map<string, Row[]>();
  const missing = current === 'unpaid' ? visible.filter(row => row.status === 'Missing from reports') : [];
  const individual = visible.filter(row => {
    if (current === 'unpaid' && row.status === 'Missing from reports') return false;
    if (current !== 'dates' || row.changed || !row.needs_verification || !dates(row) || search.trim()) return true;
    const label = dates(row);
    pairs.set(label, [...(pairs.get(label) ?? []), row]);
    return false;
  });
  const review = summary.rows.filter(row => reviewIds.includes(row.payment_id));
  const batch = review.length > 1;
  const first = review[0];
  const closePanel = () => { setReviewIds([]); setFailure(''); };
  const check = async (button: HTMLButtonElement, rows: Row[]) => {
    if (disabled || operation.current) return;
    setReviewHash(hash);
    trigger.current = button;
    setCheckedIds([]);
    setReviewIds(rows.map(row => row.payment_id));
    setFailure('');
    if (rows.length !== 1 || !rows[0].changed || rows[0].schedule_changes != null) return;
    // A run opened before schedule evidence was available can have only the flag.
    const abort = new AbortController();
    operation.current = abort;
    setLoadingChanges(true);
    onBusy(true);
    try {
      const refreshed = await reloadReview(abort.signal);
      if (!abort.signal.aborted) setReviewHash(refreshed.summary_hash);
    } catch {
      if (!abort.signal.aborted) setFailure('Could not refresh this payment. Reopen the review to retry.');
    } finally {
      operation.current = null;
      if (!abort.signal.aborted) {
        setLoadingChanges(false);
        onBusy(false);
      }
    }
  };
  const reviewChanged = !!reviewIds.length && (reviewHash !== hash || review.length !== reviewIds.length);
  const verificationNote = first?.group === 'dates'
    ? 'Verified bank debit and CSM payment dates: ' + dates(first) + (first.changed ? '. Enrolment change reviewed.' : '')
    : 'Reviewed bank results and CSM payment (' + paymentStatus(first?.payment_status ?? '') + ').' + (first?.changed ? ' Enrolment change reviewed.' : '');
  const canVerify = writable && summary.can_close && !summary.closed;
  const canFinish = canVerify && !remaining;
  const showVerification = canVerify && !loadingChanges && !(first?.changed && !first.schedule_changes && failure) && !reviewChanged && !!review.length &&
    review.every(row => row.needs_verification && !row.verified);
  const chosen = batch ? review.filter(row => checkedIds.includes(row.payment_id)) : review;
  const chosenAmount = chosen.reduce((sum,row) => sum + Number(saved.get(row.payment_id)!.amount), 0);
  const allChecked = chosen.length === review.length;
  const blockedReport = reports.find(report => report.issues.length);
  const editing = active && writable && !retry && !blockedReport && !selected.length && editor?.scope === scope ? editor.id : undefined;
  const guideReview = !blockedReport && !retry && !canFinish && !selected.length && !summary.closed &&
    (current === 'check' || current === 'dates' || current === 'cancelled');
  const instruction = current === 'check' && visible.every(row => row.payment_status === 'Paid' && !row.debit_dates.length)
    ? 'Check receipts for payments the bank hasn’t confirmed.'
    : current === 'check' ? 'Compare each payment with the bank result.'
    : current === 'cancelled' ? 'Check that the bank didn’t debit these payments.'
    : pairs.size ? 'Compare the bank and CSM dates for each group.'
    : individual.every(row => row.changed) ? 'Check each schedule change before verifying dates.'
    : 'Compare bank and CSM dates.';

  async function act(action: Action | 'download') {
    if (editing || (action === 'submit_retry' && !confirmed)) return;
    if (!summary || reviewChanged || disabled || operation.current || !writable) return;
    if (action === 'verify' && (!showVerification || !chosen.length)) return;
    const abort = new AbortController();
    operation.current = abort;
    onBusy(true);
    setFailure('');
    try {
      if (action === 'download' && retry) {
        checkBankExportPreview(retry, run);
        const response = await billingAPI.retryBankFile(run.id, run.version, abort.signal);
        const file = await readBankExport(response, retry, abort.signal);
        if (!abort.signal.aborted) downloadBlob(file.blob, file.filename);
      } else if (action !== 'download') {
        await billingAPI.bankFollowUp(run.id, {action, expected_version: run.version, expected_summary: summary.summary_hash,
          payment_ids: action === 'close' ? verified : action === 'verify' ? chosen.map(row => row.payment_id) : selected,
          reason: action === 'verify' ? verificationNote : reason, idempotency_key: crypto.randomUUID()}, abort.signal);
        if (!abort.signal.aborted) {
          closePanel();
          setUploaded(undefined);
          setRecorded(undefined);
          setSelection({hash, ids: []});
          if (action === 'prepare_retry') { setFilter('retry'); setSearch(''); }
          refreshAutopayViews();
          onRefresh();
        }
      }
    } catch (error) {
      if (!abort.signal.aborted) setFailure(error instanceof Error ? error.message : 'Refresh this run and try again.');
    } finally {
      operation.current = null;
      if (!abort.signal.aborted) onBusy(false);
    }
  }

  if (followTask && active && !focus?.payment && !showPayments && (summary.closed || (canFinish && run.task?.action === 'close'))) {
    return <section className="space-y-4 rounded-lg border border-line p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <CircleCheckBig size={20} aria-hidden className="text-green-700 dark:text-green-300" />
        <strong role="status" className="mr-auto">{summary.closed ? 'Collection closed' : 'All payments checked'}</strong>
        <Button size="sm" variant="secondary" onClick={() => { setFilter('all'); setShowPayments(true); }}>View payments ({summary.rows.length})</Button>
      </div>
      {summary.closed ? <p>{summary.note}</p> : <>
        <p>Closing stops further imports.</p>
        <label className="block space-y-1"><span>Closing note</span>
          <Input maxLength={1000} value={reason} disabled={disabled} onChange={event => setReason(event.target.value)} />
        </label>
        {failure && <p role="alert">{failure}</p>}
        <BankRunFooter><div className="flex justify-end">
          <Button variant="primary" disabled={disabled || !reason.trim()} onClick={() => act('close')}>Close collection</Button>
        </div></BankRunFooter>
      </>}
    </section>;
  }

  if (focus?.payment && active) {
    return <BankPaymentReview run={run} target={focus.payment} disabled={disabled} writable={writable}
      failure={failure} onBusy={onBusy} onRetryStep={focus.onRetryStep}
      onAll={() => {
        setSelection({hash,ids:[]});
        setUploaded(undefined);
        setFailure('');
        setFilter('all');
        focus.showCollection?.();
      }}
      selected={selected} onSelect={ids => {setFailure(''); setSelection({hash,ids});}}
      confirmed={confirmed} onConfirm={checked => setUploaded(checked ? scope : undefined)}
      onAction={act} onSaved={() => {setFailure(''); refreshAutopayViews(); onRefresh();}} />;
  }

  return <div className="space-y-4 text-sm">
    {blockedReport && <Button variant="primary" disabled={disabled} onClick={() => onReports(blockedReport.id)}>Check bank results</Button>}
    {failure && !review.length && <p role="alert">{failure}</p>}
    {summary.closed && <p>{summary.note}</p>}
    {recorded && <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-wash p-3">
      <Badge tone="success"><Check className="size-4" />Paid</Badge>
      <strong>{recorded}</strong>
      <Button className="ml-auto" size="sm" variant="quiet" onClick={() => setRecorded(undefined)}>Dismiss</Button>
    </div>}
    {retry && <section className="grid gap-3 rounded-lg border border-line bg-wash p-3">
      <div className="flex flex-wrap items-center gap-2">
        <RotateCcw size={17} /><strong className="mr-auto">{summary.retry_submitted ? 'Awaiting bank results' : 'Retry file prepared'}</strong>
        <Badge>{plural(retry.payment_count,'student')}</Badge><strong>{formatMOP(Number(retry.total_amount),2)}</strong>
      </div>
      <div className="flex flex-wrap gap-2">{retry.rows.map(r => <Badge key={r.payment_id}>{r.student.student_name}</Badge>)}</div>
      {writable && !summary.retry_submitted && <>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={confirmed ? 'secondary' : 'primary'} disabled={disabled} onClick={() => act('download')}>Download retry Excel</Button>
          <Button size="sm" variant="quiet" disabled={disabled || confirmed} onClick={() => act('discard_retry')}>Discard unsubmitted retry</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-10 items-center gap-2"><input type="checkbox" className="size-4" checked={confirmed} disabled={disabled} onChange={e => setUploaded(e.target.checked ? scope : undefined)} />I uploaded this file to the bank.</label>
          <Button size="sm" variant={confirmed ? 'primary' : 'secondary'} disabled={disabled || !confirmed} onClick={() => act('submit_retry')}>Mark retry as uploaded</Button>
        </div>
      </>}
      {summary.retry_submitted && <Button className="justify-self-start" size="sm" onClick={() => onReports()}>Bank submissions</Button>}
    </section>}
    <div role="group" aria-label="Filter students" className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
      {([...groups, 'all'] as Group[]).map(key => {
        const Icon = filterIcons[key];
        const count = key === 'all' ? summary.rows.length : pending.filter(row => groupOf(row) === key).length;
        const label = key === 'all' ? 'All students' : filters[key];
        return <button key={key} type="button" aria-label={label + ' (' + count + ')'}
          disabled={!!editing} aria-pressed={key === current}
          className="flex min-h-12 items-center justify-between gap-1 rounded-lg border border-line px-3 py-2 text-left font-medium hover:bg-wash aria-pressed:border-accent-ink aria-pressed:bg-tint aria-pressed:font-semibold sm:flex-1"
          onClick={() => {setFilter(key); setSearch(''); closePanel();}}>
          <Icon aria-hidden className="mr-1 hidden size-4 shrink-0 lg:block" />
          <span className="flex-1">{label}</span>
          <strong className="text-sm font-semibold tabular-nums">{count}</strong>
        </button>;
      })}
    </div>
    {current && <div className="flex flex-wrap items-center justify-end gap-2">
      {guideReview && !!visible.length && <h4 className="mr-auto flex-1 basis-64 font-semibold">{instruction}</h4>}
      {!!verified.length && !summary.closed && <div className="mr-auto flex items-center gap-2">
        <progress className="w-20 accent-current" value={verified.length} max={exceptions.length} />
        <span>{verified.length} of {exceptions.length} verified</span>
      </div>}
      <Input disabled={!!editing} type="search" className="max-w-full sm:max-w-64" aria-label="Search students" placeholder="Student name or number" value={search}
        onChange={event => setSearch(event.target.value)} />
    </div>}
    {!!missing.length && <section className="overflow-hidden rounded-lg border border-line">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-wash px-3 py-2">
        <Badge tone="warning">No bank result ({missing.length})</Badge>
        {writable && run.can_import_results && !blockedReport && !summary.closed &&
          <Button size="sm" variant="primary" icon={Upload} disabled={disabled || !!editing || !!selected.length}
            onClick={() => onReports(undefined, true)}>Import another file</Button>}
      </header>
      {missing.map(row => {
        const entry = saved.get(row.payment_id)!;
        return <div key={row.payment_id} className="border-t border-line px-3 py-2">
          <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[1fr_auto_auto_auto]">
            <span className="min-w-0 [overflow-wrap:anywhere]"><span className="mr-2 font-mono text-xs text-ink-subtle">{entry.student.school_student_id}</span>
              <strong>{entry.student.student_name}</strong></span>
            <strong className="whitespace-nowrap text-right tabular-nums">{formatMOP(Number(entry.amount), 2)}</strong>
            <span className="text-sm text-ink-subtle [overflow-wrap:anywhere]">Contract {entry.contract_no}</span>
            <Button size="sm" variant="quiet" disabled={disabled || !!editing} aria-label={'Review ' + entry.student.student_name}
              onClick={event => check(event.currentTarget, [row])}>Details</Button>
          </div>
          <BillingBankPaymentNotes notes={row.payment_notes} entry={entry} />
        </div>;
      })}
    </section>}
    {!!pairs.size && <section className="space-y-2">
      <div className="divide-y divide-line rounded-lg border border-line">
        {[...pairs].map(([label, rows]) => <div key={label} className="grid grid-cols-2 items-center gap-3 p-3 md:grid-cols-[1fr_1fr_1fr_12rem]">
          <div><span className="block text-xs text-ink-subtle">Bank debit</span><strong>{formatShortDate(rows[0].debit_dates[0])}</strong></div>
          <div><span className="block text-xs text-ink-subtle">CSM payment</span><strong>{formatShortDate(rows[0].payment_date!)}</strong></div>
          <span className="tabular-nums">{formatMOP(rows.reduce((sum,r) => sum + Number(saved.get(r.payment_id)!.amount),0),2)}</span>
          <Button variant="secondary" className="h-auto min-h-10 w-full whitespace-normal border-accent-ink bg-tint px-1 py-1 text-xs text-ink hover:bg-wash sm:min-h-9 sm:text-sm" disabled={disabled} onClick={e => check(e.currentTarget,rows)}>Review {plural(rows.length,'payment')}</Button>
          {rows.map(row => <BillingBankPaymentNotes key={row.payment_id} notes={row.payment_notes} entry={saved.get(row.payment_id)} showStudent />)}
        </div>)}
      </div>
    </section>}
    {!!pairs.size && !!individual.length && <h4 className="font-semibold">Check separately ({individual.length})</h4>}
    {!current && <p className="rounded bg-wash p-3">No payments left to check.</p>}
    {current && (!visible.length || !!individual.length) && <div>
      <div className="min-w-0">
        {!individual.some(row => row.group === 'unpaid' || row.group === 'retry') && <div className="hidden grid-cols-[1.4fr_1fr_1fr_1fr_6rem] gap-5 border-y border-line bg-wash px-3 py-2 font-medium lg:grid">
          <span>Student</span><span className="text-right">Amount</span><span>Bank result</span><span>CSM payment</span><span />
        </div>}
        {!visible.length && <p className="p-4">No matching students.</p>}
        {individual.map(row => {
          const entry = saved.get(row.payment_id)!;
          const history = attempts(row).filter(({report}) => !report.issues.length);
          const latest = history.find(({item}) => item.outcome === 'collected') ?? history.at(-1);
          const outcome = row.debit_dates.length > 1 || manualAndDebited(row) ? 'Possible double charge' : latest ? outcomes[latest.item.outcome] : 'No bank result';
          const checked = selected.includes(row.payment_id);
          if (row.group === 'unpaid' || row.group === 'retry') {
            const canRetry = writable && !retry && !summary.closed && !blockedReport && row.retryable;
            const eligible = canRetry && !run.issues?.length && !row.changed && !entry.allocations?.length &&
              row.payment_status === 'Pending Payment' && !row.debit_dates.length && latest?.item.outcome === 'rejected' &&
              row.manual_payment_version != null && row.manual_payment_version === entry.payment_version;
            const open = eligible && editing === row.payment_id;
            return <article key={row.payment_id} className="@container space-y-3 border-b border-line py-3">
              <div className="grid grid-cols-[1fr_auto] items-center gap-2 @min-[730px]:grid-cols-[1.2fr_minmax(7.5rem,auto)_1fr_14.5rem_4rem] @min-[730px]:gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="[overflow-wrap:anywhere]"><span className="mr-2 font-mono text-xs text-ink-subtle">{entry.student.school_student_id}</span>
                    <strong>{entry.student.student_name}</strong></div>
                  <Badge>{paymentStatus(row.payment_status)}</Badge>
                  {row.changed && <Badge tone="warning">{changeLabel(row)}</Badge>}
                </div>
                <strong className="whitespace-nowrap text-right tabular-nums">{formatMOP(Number(entry.amount),2)}</strong>
                <div className="col-span-full flex flex-wrap items-center gap-1 text-[13px] @min-[730px]:col-span-1 @min-[730px]:flex-col @min-[730px]:items-start">
                  <Badge tone="warning">{row.group === 'retry' ? (summary.retry_submitted ? 'Awaiting results' : 'Retry prepared') : outcome}</Badge>
                  {latest?.item.reason && <span>{latest.item.reason}</span>}
                  {latest?.report.debit_date && <span className="text-ink-subtle">{formatShortDate(latest.report.debit_date)}</span>}
                </div>
                {!editing && <div className="flex flex-wrap items-center gap-1 @min-[730px]:justify-end">
                  {eligible && !selected.length && <Button size="sm" className="px-2 text-[13px]" icon={ReceiptText} id={'record-' + row.payment_id} disabled={disabled}
                    onClick={() => {
                      setRecorded(undefined);
                      setFailure('');
                      setEditor({scope,id: row.payment_id});
                    }}>Record payment</Button>}
                  <Button size="sm" className="px-2 text-[13px]" variant={eligible ? 'quiet' : 'secondary'} disabled={disabled}
                    aria-label={'Review ' + entry.student.student_name} onClick={e => check(e.currentTarget,[row])}>Details</Button>
                </div>}
                {canRetry && !editing && <label className="flex min-h-10 items-center justify-end gap-2 font-medium">
                  <input type="checkbox" className="size-4" aria-label={'Retry ' + entry.student.student_name} disabled={disabled} checked={checked}
                    onChange={() => setSelection({hash,ids: checked ? selected.filter(id => id !== row.payment_id) : [...selected,row.payment_id]})} />Retry
                </label>}
              </div>
              <BillingBankPaymentNotes notes={row.payment_notes} entry={entry} />
              {open && <RejectedPaymentForm run={run} entry={entry} coupon={Number(row.coupon_value) > 0}
                disabled={disabled} onBusy={onBusy} onCancel={() => {
                  setEditor(undefined);
                  requestAnimationFrame(() => document.getElementById('record-' + row.payment_id)?.focus());
                }} onSaved={label => {
                  setEditor(undefined);
                  setFilter(current);
                  setRecorded([entry.student.student_name, label, formatMOP(Number(entry.amount),2)].join(' / '));
                  refreshAutopayViews();
                  onRefresh();
                }} />}
            </article>;
          }
          return <div key={row.payment_id} className="grid grid-cols-2 items-start gap-x-3 gap-y-3 sm:grid-cols-[1fr_1fr_7rem] lg:items-center lg:gap-x-5 border-b border-line px-3 py-3 lg:grid-cols-[1.4fr_1fr_1fr_1fr_6rem]">
            <div className="flex min-w-0 flex-col items-start gap-1">
              <div className="flex w-full items-baseline gap-2">
                {entry.student.school_student_id && <span className="shrink-0 font-mono text-[11px]">{entry.student.school_student_id}</span>}
                <strong className="min-w-0 font-semibold [overflow-wrap:anywhere]">{entry.student.student_name}</strong>
              </div>
              {row.changed && <Badge tone="warning" className="max-w-full whitespace-normal">{changeLabel(row)}</Badge>}
            </div>
            <span className="font-semibold tabular-nums max-sm:text-right lg:text-right">{formatMOP(Number(entry.amount), 2)}</span>
            <div className="text-xs"><span className="mb-1 block font-semibold lg:hidden">Bank result</span><Badge tone={latest?.item.outcome === 'collected' && row.debit_dates.length === 1 && !manualAndDebited(row) ? 'success' : 'warning'}>{outcome}</Badge>
              {latest?.report.debit_date && <p>{formatShortDate(latest.report.debit_date)}</p>}</div>
            <div className="text-xs"><span className="mb-1 block font-semibold lg:hidden">CSM payment</span><Badge tone={row.payment_status === 'Paid' ? 'success' : 'neutral'}>{paymentStatus(row.payment_status)}</Badge> {method(row.method)}
              {row.payment_date && <p>{formatShortDate(row.payment_date)}</p>}</div>
            <div className="col-span-2 flex flex-wrap items-center justify-end gap-1 max-sm:order-last sm:col-span-1 sm:max-lg:col-start-3 sm:max-lg:row-start-1 sm:max-lg:row-span-2 sm:max-lg:self-center">
              {row.retryable && writable && !editing && <label className="flex min-h-10 items-center gap-2"><input type="checkbox" disabled={disabled} checked={checked}
                onChange={() => setSelection({hash,ids: checked ? selected.filter(id => id !== row.payment_id) : [...selected,row.payment_id]})} />Retry</label>}
              {row.verified && row.needs_verification && <Check aria-label="Verified" className="size-4" />}
              <Button variant="secondary" size="sm" className="min-h-9 px-4 max-lg:flex-1" disabled={disabled || !!editing} onClick={event => check(event.currentTarget,[row])}
                aria-label={'Review ' + entry.student.student_name}>{row.verified ? 'View' : 'Review'}</Button>
            </div>
            <BillingBankPaymentNotes notes={row.payment_notes} entry={entry} />
          </div>;
        })}
      </div>
    </div>}
    {!!reviewIds.length && active && <Modal isOpen size="lg" title={batch ? 'Check dates' : 'Review payment'} persistent={disabled} onClose={closePanel}
      footer={showVerification ? <div className="grid items-center gap-2 text-sm sm:flex sm:justify-between">
        {batch ? <span role="status" className="flex flex-wrap justify-between tabular-nums">
          {chosen.length} of {review.length} selected <strong className="ml-2 whitespace-nowrap">{formatMOP(chosenAmount,2)}</strong>
        </span> : <span>No payment or date will change.</span>}
        <Button variant="primary" disabled={disabled || !chosen.length} onClick={() => act('verify')}>
          {chosen.length ? 'Verify ' + plural(chosen.length,'payment') : 'Verify selected'}
        </Button>
      </div> : undefined}>
      <BillingDraftFocus trigger={trigger}>
        <div className="space-y-4 text-sm">
          {loadingChanges ? <p role="status">Loading enrollment changes…</p> : reviewChanged || !first ? <p role="alert">The collection changed. Reopen this review before verifying.</p> : <>
            {batch && showVerification ? <p className="font-medium">Select the payments you’ve checked. Both dates will stay unchanged.</p> :
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
                <h3 className="text-sm font-semibold">{batch ? plural(review.length,'payment') : <><span className="mr-1.5 font-mono text-[11px] font-normal">{saved.get(first.payment_id)?.student.school_student_id}</span>{saved.get(first.payment_id)?.student.student_name}</>}</h3>
                {!batch && <span className="text-xs text-ink-subtle">Contract {saved.get(first.payment_id)?.contract_no}</span>}
              </div>
              <strong className="text-sm font-semibold tabular-nums">{formatMOP(review.reduce((sum,r) => sum + Number(saved.get(r.payment_id)!.amount),0),2)}</strong>
            </div>}
            {first.changed && <BillingBankChanges key={first.payment_id} row={first} studentId={saved.get(first.payment_id)!.student.id} />}
            <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line min-[360px]:grid-cols-2">
              <section className="min-w-0 space-y-2 bg-wash p-3 [overflow-wrap:anywhere] sm:p-4">
                <h4 className="font-semibold">{batch ? 'Bank debit' : 'Bank result'}</h4>
                {batch ? <strong className="block text-sm font-semibold">{formatShortDate(first.debit_dates[0])}</strong> : <>
                  {!attempts(first).length && <strong>No bank result</strong>}
                  {attempts(first).map(({item, report}) => <div key={report.id} className="space-y-1">
                    <Badge tone={item.outcome === 'collected' && !report.issues.length ? 'success' : 'warning'}>{outcomes[item.outcome]}</Badge>
                    <p className="font-medium">{formatShortDate(report.debit_date)}</p>
                    <p>{formatMOP(Number(item.amount),2)}</p>
                    {item.reject_code && <p className="text-ink-subtle">{item.raw_status} ({item.reject_code})</p>}
                    {!!report.issues.length && <p>Check this report before using the result.</p>}
                  </div>)}
                </>}
              </section>
              <section className="min-w-0 space-y-2 bg-wash p-3 [overflow-wrap:anywhere] sm:p-4">
                <h4 className="font-semibold">CSM payment</h4>
                {batch ? <strong className="block text-sm font-semibold">{formatShortDate(first.payment_date!)}</strong> : <>
                  <Badge tone={first.payment_status === 'Paid' ? 'success' : 'neutral'}>{paymentStatus(first.payment_status)}</Badge>
                  {first.receipts.map((receipt,i) => {
                    const [source, date, amount] = receipt.split(' · ');
                    return <div key={i} className="space-y-1">
                      <p className="font-medium">{date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatShortDate(date) : date}</p>
                      <p>{amount && Number.isFinite(Number(amount)) ? formatMOP(Number(amount),2) : amount}</p>
                      <p>{method(source) || source}</p>
                    </div>;
                  })}
                  {(saved.get(first.payment_id)!.allocations ?? [saved.get(first.payment_id)!]).map(part => <Button size="sm" variant="quiet" className="h-auto min-h-8 max-w-full whitespace-normal px-1" key={part.payment_id} disabled={disabled}
                    onClick={e => onOpen(part.payment_id,saved.get(first.payment_id)!.student.id,e.currentTarget)}>
                    {'coverage_from' in part ? formatShortDate(part.coverage_from) + ' (' + formatMOP(Number(part.amount),2) + ')' : 'Payment details'}
                  </Button>)}
                </>}
              </section>
            </div>
            {!batch && <BillingBankPaymentNotes notes={first.payment_notes} entry={saved.get(first.payment_id)} />}
            {batch && review.map(row => <BillingBankPaymentNotes key={row.payment_id} notes={row.payment_notes} entry={saved.get(row.payment_id)} showStudent />)}
            {batch && <section className="rounded-lg border border-line">
              {showVerification && <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line bg-wash px-3 font-semibold">
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={allChecked} disabled={disabled}
                  ref={el => { if (el) el.indeterminate = !allChecked && !!chosen.length; }}
                  onChange={event => setCheckedIds(event.target.checked ? reviewIds : [])} />
                Select all ({review.length})
              </label>}
              <ul aria-label="Students" tabIndex={showVerification ? undefined : 0} className="max-h-[32dvh] divide-y divide-line overflow-y-auto">
              {review.map(row => {
                const entry = saved.get(row.payment_id)!;
                const checked = checkedIds.includes(row.payment_id);
                return <li key={row.payment_id}>
                  <label className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 has-checked:bg-tint has-[input]:cursor-pointer hover:bg-wash">
                    {showVerification && <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={checked} disabled={disabled}
                      onChange={event => setCheckedIds(event.target.checked
                        ? [...checkedIds, row.payment_id] : checkedIds.filter(id => id !== row.payment_id))} />}
                    <span className="min-w-0 flex-1 basis-28 break-words"><span className="mr-1.5 font-mono text-[11px]">{entry.student.school_student_id}</span>{entry.student.student_name}</span>
                    <span className="ml-auto tabular-nums">{formatMOP(Number(entry.amount),2)}</span>
                  </label>
                </li>;
              })}
              </ul>
            </section>}
            {!batch && !first.verified && first.group === 'dates' && <div className="flex flex-wrap gap-2">
              <Badge tone="success"><CircleCheckBig className="size-3" aria-hidden />Amount matches</Badge>
              <Badge tone="warning"><CalendarDays className="size-3" aria-hidden />Check dates</Badge>
            </div>}
            {!batch && !first.verified && first.group !== 'dates' && <p className="border-l-2 border-line-strong pl-3 font-medium">
              {first.group === 'cancelled' ? 'Confirm the bank did not debit this cancelled payment.'
                : manualAndDebited(first) ? 'Possible double charge. Check the receipt and the bank debit.'
                : first.debit_dates.length > 1 ? 'Possible double charge. Check both debits with the bank.'
                : first.payment_status === 'Paid' && !first.debit_dates.length ? 'Check the receipt. The bank has not confirmed this payment.'
                : first.payment_status === 'Pending Payment' && !first.debit_dates.length ? 'Check with the bank before collecting again.' : first.status}
            </p>}
            {failure && <p role="alert">{failure}</p>}
            {first.group === 'ready' && <Button size="sm" variant="primary" onClick={() => {closePanel(); onReports(attempts(first).find(a => a.item.record_status === 'ready')?.report.id);}}>Review bank results</Button>}
          </>}
        </div>
      </BillingDraftFocus>
    </Modal>}
    {active && !review.length && (canFinish || !!selected.length) && <BankRunFooter>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        {!!selected.length && <><span>{selected.length} selected <strong className="ml-2">{formatMOP(total, 2)}</strong></span>
          <Button className="ml-auto" variant="quiet" disabled={disabled} onClick={() => setSelection({hash,ids:[]})}>Clear</Button>
          <Button variant="primary" disabled={disabled} onClick={() => act('prepare_retry')}>Prepare retry file</Button></>}
        {canFinish && <><div className="min-w-0 flex-1"><p>Closing stops further imports.</p>
          <Input aria-label="Closing note" placeholder="Closing note" maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></div>
          <Button variant="primary" disabled={disabled || !reason.trim()} onClick={() => act('close')}>Close collection</Button></>}
      </div>
    </BankRunFooter>}
  </div>;
}
