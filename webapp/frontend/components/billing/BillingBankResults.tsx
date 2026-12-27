'use client';

import { type ReactNode, useId, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, ChevronRight, CircleCheck, CircleHelp, CircleX, ReceiptText, TriangleAlert, Upload } from 'lucide-react';
import { Badge, Button, Field, Input, Segmented } from '@/components/controls';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { billingAPI } from '@/lib/billing-api';
import { checkBankResult, refreshAutopayViews } from '@/lib/billing-bank-runs';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { invalidateCaches } from '@/lib/hooks';
import { changeLabel } from './BillingBankChanges';
import { BillingBankPaymentNotes } from './BillingBankPaymentNotes';
import { BankRunFooter } from './BankRunFooter';
import type { BillingBankResultReview, BillingBankResultRow, BillingBankRunDetail } from '@/types/billing';

export function BillingBankResults({ initialImport, initialReport, onCollection, run, canWrite, disabled, onBusyChange, onRunVersion, onRunRefresh, onReviewChange, onOpenPayment }: {
  onCollection?: () => void;
  initialImport?: boolean;
  initialReport?: string; run: BillingBankRunDetail; canWrite: boolean; disabled: boolean; onBusyChange: (busy: boolean) => void;
  onRunVersion: (version: number) => void; onRunRefresh: (recorded?: number) => void;
  onReviewChange?: (review: BillingBankResultReview) => void;
  onOpenPayment?: (paymentId: string, studentId: number, trigger: HTMLButtonElement) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const sectionFocus = useRef<HTMLElement | null>(null);
  const importTrigger = useRef<HTMLButtonElement | null>(null);
  const focusAfterImportChange = useRef<'input' | 'review' | 'trigger' | null>(null);
  const [picked, setPicked] = useState(initialReport);
  const [review, setReview] = useState<BillingBankResultReview | null>(() => run.reports?.find(r => r.id === initialReport) ?? run.latest_import);
  const [view, setView] = useState<ResultGroup>('ready');
  const [importerOpen, setImporterOpen] = useState(!run.latest_import || !!initialImport);
  useLayoutEffect(() => {
    const target = focusAfterImportChange.current;
    if (!target) return;
    focusAfterImportChange.current = null;
    (target === 'input' ? input.current : target === 'review' ? sectionFocus.current : importTrigger.current)?.focus();
  }, [importerOpen]);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeFocus = useRef<HTMLParagraphElement | null>(null);
  const focusNotice = useRef(false);
  useLayoutEffect(() => { if (notice && focusNotice.current) { focusNotice.current = false; noticeFocus.current?.focus(); } }, [notice]);
  const running = useRef(false);
  const active = useRef(true);
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<{ hash: string; token: string } | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; operation.current?.abort(); onBusyChange(false); }; }, [onBusyChange]);
  useEffect(() => { if (run.latest_import) { setReview(run.reports?.find(item => item.id === picked) ?? run.latest_import); setConfirmed(null); setStale(false); } }, [run.latest_import, run.reports, picked]);
  const locked = disabled || busy;

  async function perform(kind: 'upload' | 'confirm' | 'refresh') {
    if (running.current || disabled || (kind === 'upload' && (!canWrite || !run.can_import_results || !file))
      || (kind === 'confirm' && (!canWrite || !review?.can_confirm || !review.ready_count || stale || importerOpen || confirmed !== review.review_hash))
      || (kind === 'refresh' && !review)) return;
    running.current = true; onBusyChange(true); setBusy(true); setFailure(null); setNotice(null);
    const abort = new AbortController(); operation.current = abort;
    try {
      let next: BillingBankResultReview;
      if (kind === 'upload') next = await billingAPI.previewBankResult(run.id, file!, run.version, abort.signal);
      else if (kind === 'refresh') next = await billingAPI.bankResult(run.id, review!.id, abort.signal);
      else {
        if (retry.current?.hash !== review!.review_hash) retry.current = { hash: review!.review_hash, token: crypto.randomUUID() };
        next = await billingAPI.confirmBankResult(run.id, review!.id, { expected_review_hash: review!.review_hash, idempotency_key: retry.current.token }, abort.signal);
      }
      if (!active.current || abort.signal.aborted) return;
      checkBankResult(next, run);
      if (kind !== 'upload' && next.id !== review!.id) throw new Error('The bank result changed. Refresh the run before continuing.');
      if (kind === 'upload') setPicked(next.id);
      setReview(next); onReviewChange?.(next); onRunVersion(next.run_version); setConfirmed(null); setStale(false);
      if (kind === 'upload') {
        focusAfterImportChange.current = 'review'; setImporterOpen(false); setFile(null);
        if (input.current) input.current.value = '';
        refreshAutopayViews(); onRunRefresh();
      }
      if (kind === 'confirm') {
        focusNotice.current = true; setNotice('Payments recorded.');
        for (const row of next.rows) if (row.student) { invalidateCaches('enrollments', { studentId: row.student.id }); invalidateCaches('sessions', { studentId: row.student.id }); }
        refreshAutopayViews(); onRunRefresh(review!.ready_count);
      } else if (next.recorded_count > 0 && !next.ready_count) setNotice(next.rows.every(row => row.record_status === 'recorded') ? 'These results are already recorded.' : 'No new payments to record.');
    } catch (error) {
      if (!active.current || abort.signal.aborted) return;
      setFailure(error instanceof Error ? error.message : 'Could not review the bank results. Retry this action.');
      if ((error as { status?: number }).status === 409) { setStale(true); setConfirmed(null); if (kind === 'upload') onRunRefresh(); }
    } finally { running.current = false; if (active.current) { setBusy(false); onBusyChange(false); } }
  }

  const entries = new Map(run.export_preview.rows.map(entry => [entry.payment_id, entry]));
  const reconciled = new Map(run.reconciliation?.rows.map(entry => [entry.payment_id, entry]));
  const groups = [
    { value: 'ready', label: 'Ready to record' }, { value: 'recorded', label: 'Recorded' },
    { value: 'unpaid', label: 'Not collected' }, { value: 'review', label: 'Needs review' },
  ] as const;
  const counts = Object.fromEntries(groups.map(group => [group.value, review?.rows.filter(row => inGroup(row, group.value)).length ?? 0]));
  const nonempty = groups.filter(group => counts[group.value]);
  const activeGroup = counts[view] ? view :
    (['ready', 'review', 'unpaid', 'recorded'] as const).find(group => counts[group]) ?? 'ready';
  const rows = review?.rows.filter(row => inGroup(row, activeGroup)) ?? [];
  const reports = run.reports ?? [];
  const dateCheck = (row: BillingBankResultRow) => {
    const payment = row.payment_id ? reconciled.get(row.payment_id) : undefined;
    if (!review?.debit_date || review.issues.length || row.record_status !== 'review' || row.outcome !== 'collected'
      || payment?.group !== 'dates' || payment.payment_status !== 'Paid' || !payment.payment_date
      || payment.debit_dates.length !== 1 || payment.debit_dates[0] !== review.debit_date
      || entries.get(payment.payment_id)?.amount !== row.amount) return;
    return payment;
  };
  // A rejection in this report can have a successful debit in a later report.
  // Keep the original outcome and never infer a retry from a CSM receipt.
  type Section = {
    key: string;
    outcome: BillingBankResultRow['outcome'];
    comparison: ReturnType<typeof dateCheck>;
    laterDebit?: string;
    items: BillingBankResultRow[];
  };
  const byOutcome = new Map<string, Section>();
  for (const row of rows) {
    const comparison = dateCheck(row);
    const payment = row.payment_id ? reconciled.get(row.payment_id) : undefined;
    const laterDebit = row.outcome === 'rejected' && review?.debit_date && !review.issues.length &&
      payment?.debit_dates.length === 1 && payment.debit_dates[0] > review.debit_date &&
      entries.get(payment.payment_id)?.amount === row.amount ? payment.debit_dates[0] : undefined;
    const key = [row.outcome, laterDebit, comparison?.payment_date, !!comparison?.verified].join('/');
    const section = byOutcome.get(key);
    if (section) section.items.push(row);
    else byOutcome.set(key, {key, outcome:row.outcome, comparison, laterDebit, items:[row]});
  }
  const priority = (section: Section) => {
    if (section.comparison?.verified) return 6;
    if (section.laterDebit) return 3;
    if (section.comparison) return 5;
    return {rejected:0, conflict:1, unknown:2, collected:4}[section.outcome];
  };
  const sections = [...byOutcome.values()].sort((a,b) => priority(a) - priority(b) ||
    (a.comparison?.payment_date ?? a.laterDebit ?? '').localeCompare(b.comparison?.payment_date ?? b.laterDebit ?? ''));
  const number = (row: BillingBankResultRow) => row.student?.school_student_id || row.contract_no;
  for (const section of sections) {
    section.items.sort((a,b) => number(a).localeCompare(number(b), 'en', {numeric:true}));
  }
  const overview = reports.length > 0 && !reports.some(report => report.id === picked);
  const urgent = reports.find(r => r.issues.length) ?? reports.find(r => r.ready_count > 0);
  const pending = run.reconciliation?.rows.some(row => !row.verified && (row.needs_verification || row.group === 'check' || row.retryable));
  const openReport = (report?: BillingBankResultReview) => {
    setPicked(report?.id);
    setReview(report ?? run.latest_import);
    setConfirmed(null);
    setFailure(null);
    setNotice(null);
    setStale(false);
    setView('ready');
    sectionFocus.current?.focus();
  };
  if (!run.submitted_at && !review) return null;
  return <section ref={sectionFocus} tabIndex={-1} aria-label="Bank result review" className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {overview ? <h3 className="font-semibold">Debit history</h3> : reports.length ?
        <Button size="sm" variant="quiet" icon={ArrowLeft} disabled={locked} onClick={() => openReport()}>All submissions</Button>
        : <h3 className="font-semibold">Bank results</h3>}
      {review && canWrite && run.can_import_results && !importerOpen && (overview || !reports.length) &&
        <Button ref={importTrigger} icon={Upload} variant="secondary" className="min-h-9 border-accent-ink" disabled={locked} onClick={() => {
          focusAfterImportChange.current = 'input'; setImporterOpen(true); setConfirmed(null);
        }}>Import another file</Button>}
    </div>
    {canWrite && run.can_import_results && importerOpen && <div className="space-y-2 rounded border border-line p-3"><Field label="Bank result file" id="bank-result-file"><Input ref={input} type="file" accept=".xls,.txt" disabled={locked} onChange={event => { setFile(event.target.files?.[0] ?? null); setConfirmed(null); setFailure(null); }} /></Field><div className="flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={locked || !file} loading={busy} onClick={() => { void perform('upload'); }}>Import bank results</Button>{review && <Button size="sm" variant="quiet" disabled={locked} onClick={() => { focusAfterImportChange.current = 'trigger'; setImporterOpen(false); setFile(null); setConfirmed(null); setFailure(null); }}>Cancel import</Button>}</div></div>}
    {failure && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{failure}</p>}
    {notice && <p ref={noticeFocus} tabIndex={-1} role="status" className="text-sm">{notice}</p>}
    {stale && <p className="text-sm text-amber-800 dark:text-amber-300">Refresh the results before recording payments.</p>}
    {overview && !importerOpen && <>
      <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
        <div className="hidden grid-cols-[1.4fr_1fr_1fr_1fr_1.6fr_1rem] items-center gap-2 bg-wash px-3 py-2 font-medium sm:grid">
          <span>Debit date</span><span>Batch</span><span className="text-right">Submitted</span>
          <span className="text-right">Collected</span><span className="text-right">Amount collected</span>
        </div>
        {reports.map(report => <button key={report.id} type="button" disabled={locked}
          aria-label={'Batch ' + report.bank_batch_no + ', ' + formatShortDate(report.debit_date) + ', ' + report.success_count + ' of ' + report.payment_count + ' collected'}
          className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_1rem] max-[360px]:grid-cols-[minmax(0,1fr)_1rem] items-center gap-2 px-3 py-3 text-left [overflow-wrap:anywhere] hover:bg-wash sm:grid-cols-[1.4fr_1fr_1fr_1fr_1.6fr_1rem]"
          onClick={() => openReport(report)}>
          <strong>{formatShortDate(report.debit_date)}</strong>
          <span className="col-start-1 row-start-2 font-mono sm:col-auto sm:row-auto"><span className="sm:hidden">Batch </span>{report.bank_batch_no}</span>
          <span className="hidden text-right tabular-nums sm:block">{report.payment_count}</span>
          <span className="col-start-2 row-start-2 text-right tabular-nums max-[360px]:col-start-1 max-[360px]:row-start-4 max-[360px]:text-left sm:col-auto sm:row-auto">{report.success_count}<span className="sm:hidden"> of {report.payment_count} collected</span></span>
          <strong className="col-start-2 row-start-1 text-right tabular-nums max-[360px]:col-start-1 max-[360px]:row-start-3 max-[360px]:text-left sm:col-auto sm:row-auto">{resultAmount(report.successful_amount)}</strong>
          <ChevronRight aria-hidden className="col-start-3 row-start-1 row-span-2 size-4 max-[360px]:col-start-2 max-[360px]:row-span-4 sm:col-auto sm:row-auto sm:row-span-1" />
        </button>)}
      </div>
      {urgent ? <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Batch {urgent.bank_batch_no}</span>
        <Button variant="primary" disabled={locked} onClick={() => openReport(urgent)}>
          {urgent.issues.length ? 'Check bank results' : 'Review ' + plural(urgent.ready_count, 'payment')}
        </Button>
      </div> : pending && onCollection ? <div className="grid items-center gap-3 rounded-lg bg-wash p-3 sm:flex sm:justify-between">
        <p className="font-medium">No new payments to record.</p>
        <Button variant="primary" className="max-[380px]:w-full" disabled={locked} onClick={onCollection}>Review in Collection</Button>
      </div> : <p className="font-medium">No new payments to record.</p>}
    </>}
    {!overview && review && <>
      <div className="grid gap-2 rounded-lg bg-wash p-3 lg:flex lg:items-end lg:justify-between lg:gap-4">
        <div className="grid gap-y-1 sm:flex sm:items-baseline sm:justify-between lg:block">
          <h3 className="font-semibold">Batch <span>{review.bank_batch_no || 'To confirm'}</span></h3>
          <p><span>Actual debit date</span> <strong className="inline-block">{review.debit_date ? formatShortDate(review.debit_date) : 'Check debit date'}</strong></p>
        </div>
        <div className="grid gap-1 border-t border-line pt-2 tabular-nums lg:flex lg:gap-5 lg:border-0 lg:pt-0">
          <div className="grid gap-x-2 min-[360px]:flex min-[360px]:justify-between lg:block lg:text-right">
            <p>{review.success_count} of {review.payment_count} collected</p><strong>{resultAmount(review.successful_amount)}</strong>
          </div>
          {!!review.failed_count && <div className="grid gap-x-2 min-[360px]:flex min-[360px]:justify-between lg:block lg:text-right">
            <p>{review.failed_count} not collected</p><strong>{resultAmount(review.failed_amount)}</strong>
          </div>}
          {(!reports.length || review.total_amount !== review.successful_amount || !review.total_amount) &&
            <div className="grid gap-x-2 min-[360px]:flex min-[360px]:justify-between lg:block lg:text-right">
              <p>Submitted</p><strong>{resultAmount(review.total_amount)}</strong>
            </div>}
        </div>
      </div>
      {!!review.issues.length && <ul className="space-y-1 rounded border border-amber-300 p-3 text-sm dark:border-amber-800">{review.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {reports.length > 0 && nonempty.length === 1 ?
          <h4 className="font-semibold">{nonempty[0].label} ({rows.length})</h4> :
          !!nonempty.length && <Segmented className="max-w-full flex-wrap" label="Bank result outcomes" value={activeGroup} onChange={setView}
            options={nonempty.map(group => ({ ...group, label: group.label + ' (' + counts[group.value] + ')' }))} />}
        {!review.issues.length && !review.ready_count && pending && onCollection &&
          <Button variant="primary" className="max-[380px]:w-full" disabled={locked} onClick={onCollection}>Review in Collection</Button>}
      </div>
      {sections.length ? sections.map(({key, outcome, comparison, laterDebit, items}) => {
        const sharedReason = reports.length && items.length > 1 && !comparison && items.every(row => row.reason === items[0].reason)
          ? items[0].reason : '';
        const status = bankOutcomes[outcome];
        const paidWithoutDebit = !review.issues.length && (outcome === 'rejected' || outcome === 'unknown') &&
          items.every(row => {
            const payment = row.payment_id ? reconciled.get(row.payment_id) : undefined;
            return payment?.payment_status === 'Paid' && payment.group === 'check' &&
              !payment.debit_dates.length && !payment.verified && entries.get(payment.payment_id)?.amount === row.amount;
          });
        const showReason = (reason: string) => !!reason && !((paidWithoutDebit || laterDebit) &&
          reason === 'The payment changed. Review it before recording the bank result');
        return <OutcomeGroup key={[review.review_hash, activeGroup, key].join(':')}
          initiallyOpen={sections.length === 1 || activeGroup === 'ready' || !!review.issues.length}
          label={status.label + (laterDebit ? ', collected later' : '')}
          count={items.length}
          title={<>
            <status.icon aria-hidden className={`size-5 shrink-0 ${laterDebit ? 'text-ink-subtle' : status.color}`} />
            <span>{status.label}</span>
            {comparison && <span className="text-sm font-medium">{formatShortDate(review.debit_date)}</span>}
          </>}
          detail={<>
            {paidWithoutDebit && <>
              <Badge tone="success"><CircleCheck aria-hidden className="size-3" />Paid in CSM</Badge>
              <Badge tone="warning"><ReceiptText aria-hidden className="size-3" />Check receipt</Badge>
            </>}
            {laterDebit && <Badge tone="success"><CircleCheck aria-hidden className="size-3" />Collected {formatShortDate(laterDebit)}</Badge>}
            {comparison && <>
              <span className="inline-flex items-center gap-1"><Badge tone="success"><CircleCheck aria-hidden className="size-3" />Paid</Badge>{formatShortDate(comparison.payment_date)}</span>
              {comparison.verified ? <Badge tone="success"><CircleCheck aria-hidden className="size-3" />Verified</Badge> :
                <Badge tone="warning"><CalendarDays aria-hidden className="size-3" />Check dates</Badge>}
            </>}
          </>}>
          {showReason(sharedReason) && <p className="px-3 py-2">{sharedReason}</p>}
          {items.map((row,index) => {
            const payment = row.payment_id ? reconciled.get(row.payment_id) : undefined;
            return <article key={row.contract_no + index} className="space-y-2 px-3 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0 flex-1 basis-32 [overflow-wrap:anywhere]">{row.student ? <StudentInfoBadges nameHref={`/students/${row.student.id}`} student={{ student_name: row.student.student_name, school_student_id: row.student.school_student_id ?? undefined, home_location: row.student.home_location ?? undefined, grade: row.student.grade ?? undefined, lang_stream: row.student.lang_stream ?? undefined, school: row.student.school ?? undefined }} /> : <span className="break-all font-mono">{row.contract_no || 'Unknown contract number'}</span>}</div><strong className="ml-auto font-semibold tabular-nums">{resultAmount(row.amount)}</strong></div>
              <div className="flex flex-wrap items-center justify-between gap-2 empty:hidden">
                {payment?.changed && <Badge tone="warning">{changeLabel(payment)}</Badge>}
                {!comparison && !sharedReason && showReason(row.reason) && <span className="min-w-0 flex-1 break-words">{row.reason}</span>}
                {row.payment_id && row.student && onOpenPayment && (!onCollection || !!review.ready_count || !!review.issues.length) && <Button size="sm" variant="quiet" disabled={locked} onClick={event => onOpenPayment(row.payment_id!, row.student!.id, event.currentTarget)}>Payment details</Button>}</div>
              {row.allocations?.map(part => <p key={part.payment_id}>{formatShortDate(part.coverage_from)} to {formatShortDate(part.coverage_through)} <strong className="ml-2">{formatMOP(Number(part.amount), 2)}</strong></p>)}
              {(!reports.length || row.reject_code || row.outcome !== 'collected' || !row.student || review.issues.length > 0) && <div aria-label="Bank status and code" className="flex flex-wrap items-center gap-2 break-all">
                {row.student && row.contract_no && <span>{row.contract_no}</span>}
                {row.raw_status && row.raw_status !== row.reason && <span className="rounded bg-wash px-2 py-1 font-medium">{row.raw_status}</span>}
                {row.reject_code && <code>{row.reject_code}</code>}
              </div>}
              {row.payment_id && <BillingBankPaymentNotes entry={entries.get(row.payment_id)} notes={payment?.payment_notes} />}
            </article>;
          })}
        </OutcomeGroup>;
      }) : <p className="p-3 text-sm text-ink-subtle">No payments in this group.</p>}
      {(!reports.length || stale || !!review.ready_count) && <div className="flex justify-end"><Button size="sm" variant="quiet" disabled={locked} onClick={() => { void perform('refresh'); }}>Refresh results</Button></div>}
      {review.ready_count > 0 && <BankRunFooter><section aria-label="Record reviewed payments" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="font-medium">{plural(review.ready_count, 'payment')} to record</span><strong className="tabular-nums">{resultAmount(review.ready_amount)}</strong></div>
        {review.ready_count > 0 && review.recorded_count > 0 && <p className="text-sm text-ink-subtle">Recorded ({review.recorded_count}) <strong className="ml-2">{resultAmount(review.recorded_amount)}</strong></p>}
        {canWrite && review.ready_count > 0 && <><label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={locked || stale || importerOpen || !review.can_confirm} checked={confirmed === review.review_hash} onChange={event => setConfirmed(event.target.checked ? review.review_hash : null)} />I checked the collected payments and debit date.</label><Button size="sm" variant="primary" className="w-full sm:w-auto" disabled={locked || stale || importerOpen || !review.can_confirm || confirmed !== review.review_hash} onClick={() => { void perform('confirm'); }}>Record {plural(review.ready_count, 'payment')}</Button></>}
      </section></BankRunFooter>}
    </>}
  </section>;
}

function OutcomeGroup({label, count, title, detail, initiallyOpen, children}: {
  label: string; count: number; title: ReactNode; detail: ReactNode; initiallyOpen: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = useId();
  return <section aria-label={label + ' (' + count + ')'} className="overflow-hidden rounded-lg border border-line">
    <h5>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}
        className="grid min-h-12 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 bg-wash lg:grid-cols-[16rem_minmax(0,1fr)_auto_auto] p-3 text-left hover:bg-line/50 focus-visible:outline-2 focus-visible:-outline-offset-2">
        <span className="col-start-1 row-start-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">{title}</span>
        <span className="col-span-full row-start-2 flex flex-wrap items-center gap-2 empty:hidden lg:col-span-1 lg:col-start-2 lg:row-start-1">{detail}</span>
        <span className="col-start-2 row-start-1 min-w-7 rounded-full border border-line bg-surface px-2 text-center lg:col-start-3 text-sm font-semibold tabular-nums">
          {count}<span className="sr-only">{count === 1 ? ' payment' : ' payments'}</span>
        </span>
        <ChevronRight aria-hidden className={`col-start-3 row-start-1 size-5 shrink-0 lg:col-start-4 ${open ? 'rotate-90' : ''}`} />
      </button>
    </h5>
    <div id={id} hidden={!open} className="divide-y divide-line border-t border-line">{children}</div>
  </section>;
}

const bankOutcomes = {
  rejected: {label:'Rejected', color:'text-red-700 dark:text-red-400', icon:CircleX},
  unknown: {label:'Unconfirmed', color:'text-amber-700 dark:text-amber-400', icon:CircleHelp},
  conflict: {label:'Check result', color:'text-amber-700 dark:text-amber-400', icon:TriangleAlert},
  collected: {label:'Collected', color:'text-green-700 dark:text-green-400', icon:CircleCheck},
} as const;

type ResultGroup = 'ready' | 'recorded' | 'unpaid' | 'review';
function inGroup(row: BillingBankResultRow, group: ResultGroup) { return row.record_status === group; }
function resultAmount(amount: string | null) {
  return amount != null && /^\d+\.\d{2}$/.test(amount) ? formatMOP(Number(amount), 2) : 'Amount to confirm';
}
