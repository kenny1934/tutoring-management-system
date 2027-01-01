'use client';

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, Download, RefreshCw } from 'lucide-react';
import { Badge, Button, Field, IconButton, Input, Textarea } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { billingAPI } from '@/lib/billing-api';
import { readBankExport } from '@/lib/billing-bank-export';
import { bankRunStatus, checkBankRun, refreshAutopayViews } from '@/lib/billing-bank-runs';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { downloadBlob } from '@/lib/geometry-utils';
import type { BillingAutopayExportScope, BillingBankRunDetail } from '@/types/billing';
import type { BankFileMetadata, SavedBankRun } from './BillingBankRuns';
import { BillingPayments } from './BillingPayments';
import { BankRunFooterContext } from './BankRunFooter';
import { BillingBankReconciliation } from './BillingBankReconciliation';
import { BillingBankResults } from './BillingBankResults';
import { BillingDraftFocus } from './BillingDraftReview';

export function BillingBankRunDetails({ back, id, scope, initial, followTask, canWrite, onBusyChange, onChanged }: {
  followTask?: boolean;
  back: React.ReactNode; id: string; scope: BillingAutopayExportScope; initial?: SavedBankRun; canWrite: boolean;
  onBusyChange: (busy: boolean) => void; onChanged: (run: BillingBankRunDetail) => void;
}) {
  const focus = useContext(BankRunFooterContext);
  const [run, setRun] = useState<BillingBankRunDetail | null>(() => initial ? checkBankRun(initial.run, id, scope) : null);
  const [tab, setTab] = useState<'collection' | 'reports' | 'activity'>('collection');
  const [reportId, setReportId] = useState<string>();
  const [importResults, setImportResults] = useState(false);
  const [recordedCount, setRecordedCount] = useState(0);
  const receiptFocus = useRef<HTMLDivElement>(null);
  const afterRecord = useRef(0);
  const firstLoad = useRef(!!followTask);
  const [generation, setGeneration] = useState(0);
  const [loading, setLoading] = useState(!initial);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [childBusy, setChildBusy] = useState(false);
  const childBusyNow = useRef(false);
  const reportChildBusy = useCallback((value: boolean) => { childBusyNow.current = value; setChildBusy(value); onBusyChange(value); }, [onBusyChange]);
  const [failure, setFailure] = useState<string | null>(initial?.error ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const detailsFocus = useRef<HTMLElement | null>(null);
  const noticeFocus = useRef<HTMLParagraphElement | null>(null);
  const focusNotice = useRef(false);
  const [downloaded, setDownloaded] = useState<BankFileMetadata | null>(initial?.downloaded ?? null);
  const [form, setForm] = useState<'submit' | 'discard' | null>(null);
  const [batch, setBatch] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [payment, setPayment] = useState<{ id: string; studentId: number } | null>(null);
  const paymentTrigger = useRef<HTMLButtonElement | null>(null);
  const running = useRef(false);
  const active = useRef(true);
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<{ content: string; token: string } | null>(null);
  const scopeKey = JSON.stringify(scope);
  const locked = busy || childBusy;
  const safe = !!run && !loading && !sourceError && !stale;
  const updatedFile = run?.status === 'prepared' && !!run.replaces_run_id && !downloaded;
  const hasResults = !!run?.latest_import;
  const submittedFile = !!run?.submitted_at || hasResults;
  const summary = run?.reconciliation;
  const reviewing = !!summary && tab === 'collection';
  const status = summary?.closed ? 'Completed' : summary?.retry_file ? (summary.retry_submitted ? 'Awaiting results' : 'Retry file prepared')
    : summary?.can_close && !summary.rows.some(r => r.needs_verification && !r.verified) ? 'Ready to close'
    : run?.reports?.some(r => r.can_confirm) ? 'Ready to record'
    : summary || run?.latest_import?.review_count ? 'Needs attention' : run ? bankRunStatus[run.status] : 'Loading run';
  const openPayment = (paymentId: string, studentId: number, trigger: HTMLButtonElement) => { paymentTrigger.current = trigger; setPayment({ id: paymentId, studentId }); };
  const formKey = JSON.stringify([id, run?.version, form, batch.trim(), reason.trim()]);

  useLayoutEffect(() => { detailsFocus.current?.focus(); }, []);
  useLayoutEffect(() => { if (notice && focusNotice.current) { focusNotice.current = false; noticeFocus.current?.focus(); } }, [notice]);

  useLayoutEffect(() => { if (recordedCount) receiptFocus.current?.focus(); }, [recordedCount]);

  useEffect(() => { active.current = true; return () => { active.current = false; operation.current?.abort(); onBusyChange(false); }; }, [onBusyChange]);
  useEffect(() => {
    if (initial && generation === 0) return;
    const abort = new AbortController(); setLoading(true); setSourceError(null);
    void billingAPI.bankRun(id, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      const next = checkBankRun(result, id, scope);
      if (next.status === 'discarded') setDownloaded(null);
      setRun(next); onChanged(next); setStale(false);
      // Route once from fresh detail. List hints can change while the dialog opens.
      if (firstLoad.current) {
        firstLoad.current = false;
        const task = next.task;
        if (task?.report_id && next.reports?.some(report => report.id === task.report_id)) {
          setReportId(task.report_id);
          setTab('reports');
        } else if (task?.action === 'import_retry' && next.can_import_results && canWrite) {
          setImportResults(true);
          setTab('reports');
        }
      }
      const count = afterRecord.current;
      afterRecord.current = 0;
      if (count && next.task?.action === 'unpaid') {
        setRecordedCount(count);
        setReportId(undefined);
        setTab('collection');
      }
    })
      .catch(error => { if (!abort.signal.aborted) setSourceError(error instanceof Error ? error.message : 'Could not load this run.'); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
    // The containing workspace remounts this component when its identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, scopeKey, generation]);

  async function act(kind: 'download' | 'copy' | 'submit' | 'discard') {
    if (!run || running.current || childBusyNow.current || (kind !== 'copy' && !safe)
      || (kind === 'download' && !run.can_download) || (kind === 'submit' && (!canWrite || !run.can_submit || confirmed !== formKey))
      || (kind === 'discard' && (!canWrite || !run.can_discard || !reason.trim() || confirmed !== formKey))) return;
    running.current = true; onBusyChange(true); setBusy(true); setFailure(null); setNotice(null);
    const abort = new AbortController(); operation.current = abort;
    try {
      if (kind === 'copy') {
        if (!downloaded) return;
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable. Copy the total shown here.');
        await navigator.clipboard.writeText(downloaded.total_amount);
        if (active.current && !abort.signal.aborted) setNotice('Total copied.');
      } else if (kind === 'download') {
        const response = await billingAPI.bankRunFile(id, abort.signal);
        if (!active.current || abort.signal.aborted) return;
        const file = await readBankExport(response, run.export_preview, abort.signal);
        if (!active.current || abort.signal.aborted) return;
        downloadBlob(file.blob, file.filename);
        setDownloaded({ filename: file.filename, total_amount: file.total_amount, payment_count: file.payment_count, content_hash: file.content_hash });
      } else {
        const content = JSON.stringify([id, run.version, kind, batch.trim(), reason.trim()]);
        if (retry.current?.content !== content) retry.current = { content, token: crypto.randomUUID() };
        const body = { expected_version: run.version, idempotency_key: retry.current.token };
        const next = kind === 'submit' ? await billingAPI.submitBankRun(id, { ...body, bank_batch_no: batch.trim() || null }, abort.signal)
          : await billingAPI.discardBankRun(id, { ...body, reason: reason.trim() }, abort.signal);
        if (!active.current || abort.signal.aborted) return;
        checkBankRun(next, id, scope); setRun(next); onChanged(next); setForm(null); setConfirmed(null);
        focusNotice.current = true; setNotice(kind === 'submit' ? 'Upload confirmed.' : 'Run discarded.'); refreshAutopayViews();
      }
    } catch (error) { if (active.current && !abort.signal.aborted) { setFailure(error instanceof Error ? error.message : 'Could not complete this action. Retry the same action.'); if ((error as { status?: number }).status === 409) setStale(true); } }
    finally { running.current = false; if (active.current) { setBusy(false); onBusyChange(false); } }
  }

  const fileSummary = run && (
    <section aria-label={downloaded ? 'Downloaded bank file' : 'Bank file summary'} className="space-y-2 rounded border border-line p-3">
        <p className="break-all text-xs">{downloaded?.filename ?? run.filename}</p>
        <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{plural(downloaded?.payment_count ?? run.payment_count, 'payment')}</span><strong className="tabular-nums">{formatMOP(Number(downloaded?.total_amount ?? run.total_amount), 2)}</strong></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-ink-subtle">Saved {formatShortDate(run.created_at)} by {run.created_by_name}</p>{downloaded && <Badge tone="success">Downloaded</Badge>}</div>
        {downloaded && <div className="flex items-center justify-end gap-2"><code className="text-sm tabular-nums">{downloaded.total_amount}</code><Button size="sm" icon={Copy} disabled={locked} onClick={() => { void act('copy'); }}>Copy total</Button></div>}
      </section>
  );

  const focused = !!focus?.payment;
  if (focused && (sourceError || !summary || !run)) {
    return <section ref={detailsFocus} tabIndex={-1} className="space-y-3 text-sm outline-none!">
      {loading ? <p role="status">Loading payment…</p> : <>
        <p role="alert">{sourceError || 'This payment is no longer available in this bank file.'}</p>
        <Button onClick={focus.showCollection}>Open bank file</Button>
      </>}
    </section>;
  }

  return <section ref={detailsFocus} tabIndex={-1} className="space-y-3 outline-none!" aria-label="Saved bank run">
    {!focused && <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:flex sm:gap-3">
      <div>{back}</div>
      <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:justify-start">
        <h3 className="text-base font-semibold">{scope.branch} {new Date(scope.collection_month + '-01T00:00:00').toLocaleDateString('en-US', {month:'long', year:'numeric'})}</h3>
        <Badge tone={run?.status === 'needs_attention' ? 'warning' : run?.status === 'processed' ? 'success' : 'neutral'}>{status}</Badge>
      </div>
      <IconButton className="col-start-2 row-start-1 ml-auto" label="Refresh run" icon={RefreshCw} disabled={locked || loading} onClick={() => { setStale(true); setGeneration(value => value + 1); }} /></div>}
    {loading && !focused && <p role="status" className="text-sm text-ink-subtle">Refreshing run details…</p>}
    {(sourceError || failure) && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{sourceError || failure}</p>}
    {stale && !focused && <p className="text-xs text-amber-800 dark:text-amber-300">Refresh the run before continuing.</p>}
    {run && <>
      {summary && !focused && <nav aria-label="Collection views" className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 border-b border-line sm:flex sm:gap-x-5">
        {(['collection', 'reports', 'activity'] as const).map(key => <button type="button" key={key} aria-pressed={tab === key}
          className="min-h-11 border-b-2 border-transparent py-1 text-balance text-sm max-[370px]:text-xs aria-pressed:border-accent-ink aria-pressed:font-semibold hover:text-accent-ink"
          disabled={locked} onClick={() => { setImportResults(false); setRecordedCount(0); setReportId(undefined); setTab(key); }}>
          {key === 'collection' ? 'Collection' : key === 'reports' ? 'Bank submissions (' + (run.reports?.length ?? 0) + ')' : 'Activity'}
        </button>)}
      </nav>}
      {updatedFile && <p role="status" className="text-sm">A direct payment changed this file. Delete the old download.</p>}
      {downloaded && run.status === 'prepared' && canWrite && <p role="status" className="text-sm">Upload the file in the bank portal first, then return here and select <strong>Mark as uploaded</strong>.</p>}
      {notice && <p ref={noticeFocus} tabIndex={-1} role="status" className="text-sm">{notice}</p>}
      {run.submitted_at && !hasResults && <p className="text-xs text-ink-subtle">Upload confirmed {formatShortDate(run.submitted_at)}{run.bank_batch_no ? ` (Batch ${run.bank_batch_no})` : ''}</p>}
      {run.discard_reason && <p className="text-sm">{run.discard_reason}</p>}
      {!!run.issues.length && <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-300">{run.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>}
      {reviewing && recordedCount > 0 && <div role="status" tabIndex={-1} ref={receiptFocus}
        className="flex items-center gap-2 rounded-lg bg-green-500/10 p-3 text-sm font-semibold text-green-800 dark:text-green-300 motion-safe:animate-in motion-safe:fade-in">
        <Check size={18} aria-hidden />{plural(recordedCount, 'payment')} recorded
      </div>}
      {summary && <div hidden={!reviewing}><BillingBankReconciliation followTask={followTask} advanceToUnpaid={recordedCount > 0} active={reviewing} onReports={(id, startImport = false) => {setImportResults(startImport); setReportId(id); setTab('reports');}} run={run} disabled={locked || !safe}
        writable={canWrite && safe} onBusy={reportChildBusy} onOpen={openPayment}
        reloadReview={async signal => {
          const next = checkBankRun(await billingAPI.bankRun(id, signal), id, scope);
          if (signal.aborted || !active.current || next.version < run.version || !next.reconciliation)
            throw new Error('Refresh the run before reviewing this payment.');
          setRun(next);
          onChanged(next);
          return next.reconciliation;
        }}
        onRefresh={() => { setRecordedCount(0); setStale(true); setGeneration(value => value + 1); }} /></div>}
      {(!summary || tab === 'reports') && <>
      <BillingBankResults initialImport={importResults} initialReport={reportId} onCollection={summary ? () => { setReportId(undefined); setTab('collection'); } : undefined} run={run} disabled={locked || !safe} canWrite={canWrite && safe} onBusyChange={reportChildBusy} onRunRefresh={(count = 0) => { afterRecord.current = count; setImportResults(false); setStale(true); setGeneration(value => value + 1); }} onRunVersion={version => setRun(current => current && ({ ...current, version }))} onReviewChange={review => setRun(current => current && ({ ...current, version: review.run_version, latest_import_id: review.id, latest_import: review }))} onOpenPayment={openPayment} />
      {!submittedFile && fileSummary}
      {(!submittedFile || (canWrite && (run.can_submit || run.can_discard))) && <div className="flex flex-wrap gap-2">{!submittedFile && <Button size="sm" icon={Download} variant={updatedFile ? 'primary' : 'secondary'} disabled={!safe || locked || !run.can_download} onClick={() => { void act('download'); }}>{updatedFile ? 'Download updated file' : 'Download Excel'}</Button>}{canWrite && run.can_submit && <Button size="sm" variant={form === 'submit' || updatedFile ? 'secondary' : 'primary'} disabled={!safe || locked} onClick={() => { setForm(form === 'submit' ? null : 'submit'); setConfirmed(null); }}>Mark as uploaded</Button>}{canWrite && run.can_discard && <Button size="sm" variant="quiet" disabled={!safe || locked} onClick={() => { setForm(form === 'discard' ? null : 'discard'); setConfirmed(null); }}>Discard run</Button>}</div>}
      {form === 'discard' && <p className="text-sm">To revise this file, discard it and prepare a new one. Delete any downloaded copies. They cannot be withdrawn from the bank.</p>}
      {form && <div className="space-y-3 rounded border border-line p-3">{form === 'submit' ? <Field label="Bank batch number (optional)" id="bank-run-batch"><Input maxLength={100} disabled={locked} value={batch} onChange={event => setBatch(event.target.value)} /></Field> : <Field label="Reason" id="bank-run-discard"><Textarea maxLength={1000} disabled={locked} value={reason} onChange={event => setReason(event.target.value)} /></Field>}<label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={locked || !safe} checked={confirmed === formKey} onChange={event => setConfirmed(event.target.checked ? formKey : null)} />{form === 'submit' ? 'I uploaded this file in the bank portal.' : 'I have not uploaded this file to the bank.'}</label><Button size="sm" variant={form === 'submit' ? 'primary' : 'danger'} disabled={!safe || locked || confirmed !== formKey || (form === 'discard' && !reason.trim())} onClick={() => { void act(form); }}>{form === 'submit' ? 'Save upload confirmation' : 'Confirm discard'}</Button></div>}
      {!hasResults && <section className="border-t border-line pt-3"><h4 className="text-sm font-semibold">Payments in this file</h4><div className="mt-3 divide-y divide-line rounded border border-line">{run.export_preview.rows.map(row => <div key={row.payment_id} className="space-y-1 p-3"><StudentInfoBadges nameHref={`/students/${row.student.id}`} student={{ student_name: row.student.student_name, school_student_id: row.student.school_student_id ?? undefined }} /><div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span className="font-mono">{row.contract_no} <strong className="ml-2">{formatMOP(Number(row.amount), 2)}</strong></span><Button size="sm" variant="quiet" disabled={locked} onClick={event => { openPayment(row.payment_id, row.student.id, event.currentTarget); }}>Payment details</Button></div></div>)}</div></section>}
      </>}
      {submittedFile && (!summary || tab === 'activity') && <section aria-label="File details" className="grid items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 text-sm"><strong className="[overflow-wrap:anywhere]">{run.filename}</strong>
          <p>{plural(run.payment_count, 'payment')} <strong className="ml-2">{formatMOP(Number(run.total_amount), 2)}</strong></p>
          <p>Saved {formatShortDate(run.created_at)} by {run.created_by_name}</p>
        </div>
        <Button size="sm" icon={Download} disabled={!safe || locked || !run.can_download} onClick={() => { void act('download'); }}>Download Excel</Button>
      </section>}
      {(!summary || tab === 'activity') && !!run.history.length && <section aria-label="Activity">
        {!summary && <h3 className="text-sm font-semibold">Activity</h3>}
        <ul className="divide-y divide-line text-sm">{[...run.history].reverse().map((event, index) => <li key={index} className="space-y-2 py-3 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><span><strong>{({ verify: 'Verified', record_manual: 'Manual payment recorded', prepared: 'File saved', submitted: 'Upload confirmed', discarded: 'Run discarded', results_uploaded: 'Results imported', results_recorded: 'Payments recorded', prepare_retry: 'Retry prepared', submit_retry: 'Retry uploaded', discard_retry: 'Retry discarded', closed: 'Collection closed' } as Record<string, string>)[event.kind] || 'Run updated'}</strong> by {event.actor_name}</span><time className="text-ink-subtle" dateTime={event.created_at}>{formatShortDate(event.created_at)}</time></div>
          {event.note && <p className="break-words">{event.note}</p>}
          {!!event.payment_ids?.length && <ul className="flex flex-wrap gap-1">{event.payment_ids.map(id => {
              const entry = run.export_preview.rows.find(row => row.payment_id === id);
              return <li key={id} className="rounded bg-wash px-2 py-1">{entry?.student.student_name} ({entry?.contract_no})</li>;
            })}</ul>}
        </li>)}</ul></section>}
    </>}
    {payment && <Modal isOpen title="Payment" size="xl" persistent={childBusy} onClose={() => { if (!childBusyNow.current) setPayment(null); }}><BillingDraftFocus trigger={paymentTrigger}><BillingPayments inline studentId={payment.studentId} initialPaymentId={payment.id} canWrite={false} onChanged={() => {}} onBusyChange={reportChildBusy} /></BillingDraftFocus></Modal>}
  </section>;
}
