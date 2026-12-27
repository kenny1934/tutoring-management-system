'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Copy, Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { useAuth } from '@/contexts/AuthContext';
import { invalidateCaches } from '@/lib/hooks';
import type { BankSelection } from '@/types/billing';
import { billingAPI } from '@/lib/billing-api';
import { checkBankExportPreview, readBankExport } from '@/lib/billing-bank-export';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { downloadBlob } from '@/lib/geometry-utils';
import type { BillingAutopayBankFile, BillingAutopayExportPreview, BillingBankBranch, BillingBankRunDetail } from '@/types/billing';
import { BillingDraftFocus, billingDraftAuthScope } from './BillingDraftReview';
import { BillingBankRuns, type SavedBankRun } from './BillingBankRuns';
import { checkBankRun, refreshAutopayViews } from '@/lib/billing-bank-runs';
import { BillingBankSelection, type ManualReceipt, type PaidFee } from './BillingBankSelection';
import { BankRunFooter, BankRunFooterContext, type BankPaymentTarget } from './BankRunFooter';

const bankBranch = (value: string): value is BillingBankBranch => value === 'MSA' || value === 'MSB';

export function BillingAutopayExport({ collectionMonth, defaultBranch, disabled = false }: { collectionMonth: string; defaultBranch: string; disabled?: boolean }) {
  const auth = useAuth();
  const scope = JSON.stringify([billingDraftAuthScope(auth), collectionMonth, defaultBranch]);
  const [open, setOpen] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setOpen(previous => previous === scope ? previous : null); }, [scope]);
  if (!auth.isAdmin || auth.isReadOnly) return null;
  return <><Button ref={trigger} size="sm" variant="primary" icon={FileSpreadsheet} disabled={disabled} onClick={() => setOpen(scope)}>Bank file</Button>
    {open === scope && <BillingBankFileDialog key={scope} collectionMonth={collectionMonth} defaultBranch={defaultBranch} trigger={trigger} onClose={() => setOpen(null)} />}
  </>;
}

export function BillingBankFileDialog({ collectionMonth, defaultBranch, trigger, onClose, initialRunId, initialPayment, followTask }: { collectionMonth: string; defaultBranch: string; trigger: React.RefObject<HTMLButtonElement | null>; onClose: () => void; initialRunId?: string; followTask?: boolean; initialPayment?: BankPaymentTarget }) {
  const [branch, setBranch] = useState<BillingBankBranch | ''>(bankBranch(defaultBranch) ? defaultBranch : '');
  const [initialRun, setInitialRun] = useState(initialRunId);
  const [busy, setBusy] = useState(false);
  const [footerActive, setFooterActive] = useState(false);
  const [footerTarget, setFooterTarget] = useState<HTMLDivElement | null>(null);
  const [payment, setPayment] = useState(initialPayment);
  const [retryStep, setRetryStep] = useState(false);
  const footerContext = useMemo(() => ({
    target: footerTarget, onActiveChange: setFooterActive, payment, onRetryStep: setRetryStep,
    showCollection: () => setPayment(undefined),
  }), [footerTarget, payment]);
  const title = payment ? (retryStep ? 'Retry with bank' : 'Review payment') : 'Bank file & results';
  const busyNow = useRef(false);
  const changeBusy = useCallback((value: boolean) => { busyNow.current = value; setBusy(value); }, []);
  const id = useId();
  const month = new Date(`${collectionMonth}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const scopeControls = <div className="flex flex-wrap items-end gap-x-3 gap-y-1"><Field label="Home branch" id={`${id}-branch`} className="w-32"><Select value={branch} disabled={busy} onChange={event => { if (!busyNow.current) { setInitialRun(undefined); setBranch(event.target.value as BillingBankBranch | ''); } }}><option value="">Choose branch</option><option value="MSA">MSA</option><option value="MSB">MSB</option></Select></Field><p className="flex min-h-8 items-center text-base font-semibold">{month}</p></div>;
  return <BankRunFooterContext.Provider value={footerContext}><Modal isOpen title={title} size={payment ? "md" : "xl"} className="[&>div:has([data-bank-run-footer])]:shrink-0" persistent={busy} footer={footerActive ? <div ref={setFooterTarget} data-bank-run-footer /> : undefined} onClose={() => { if (!busyNow.current) onClose(); }}>
    <BillingDraftFocus trigger={trigger}><div className="mx-auto max-w-7xl space-y-4">
      {branch ? <BillingBankRuns scopeControls={scopeControls} key={`${collectionMonth}:${branch}`} collectionMonth={collectionMonth} branch={branch} followTask={followTask} initialRunId={initialRun} onBusyChange={changeBusy} renderPrepare={(capabilities, onSaved, onHistory, reportBusy) => <ExportContent collectionMonth={collectionMonth} branch={branch} onBusyChange={reportBusy} runMode={{ ...capabilities, onSaved, onHistory }} />} /> : <>{scopeControls}<p className="text-sm">Choose a branch to preview the bank file.</p></>}
    </div></BillingDraftFocus>
  </Modal></BankRunFooterContext.Provider>;
}

function ExportContent({ collectionMonth, branch, onBusyChange, runMode }: { collectionMonth: string; branch: BillingBankBranch; onBusyChange: (busy: boolean) => void; runMode: { storage_available: boolean; writes_available: boolean; onSaved: (value: SavedBankRun) => void; onHistory: () => void } }) {
  const [selection, setSelection] = useState<BankSelection>({});
  const [informed, setInformed] = useState(false);
  const [manual, setManual] = useState<ManualReceipt | null>(null);
  const [paid, setPaid] = useState<PaidFee[]>([]);
  const manualTrigger = useRef<HTMLButtonElement | null>(null);
  const [method, setMethod] = useState<'bank_transfer' | 'cash'>('bank_transfer');
  const [date, setDate] = useState('');
  const [generation, setGeneration] = useState(0);
  const [review, setReview] = useState<{ generation: number; value: BillingAutopayExportPreview } | null>(null);
  const [checking, setChecking] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const [downloaded, setDownloaded] = useState<Omit<BillingAutopayBankFile, 'blob'> | null>(null);
  const operation = useRef<AbortController | null>(null);
  const saveRetry = useRef<{ hash: string; token: string } | null>(null);
  const running = useRef(false);
  const active = useRef(true);
  const latestGeneration = useRef(generation); latestGeneration.current = generation;
  const preview = review?.generation === generation ? review.value : null;
  const busy = checking || downloading || copying;
  useEffect(() => { active.current = true; return () => { active.current = false; operation.current?.abort(); onBusyChange(false); }; }, [onBusyChange]);
  useEffect(() => {
    const abort = new AbortController();
    onBusyChange(true); setChecking(true); setFailure(null);
    void billingAPI.autopayExportPreview({ ...selection, collection_month: collectionMonth, branch }, abort.signal).then(result => {
      if (!abort.signal.aborted && active.current) setReview({ generation, value: checkBankExportPreview(result, { collection_month: collectionMonth, branch }) });
    }).catch(error => { if (!abort.signal.aborted && active.current) setFailure(error instanceof Error ? error.message : 'Could not load the bank preview.'); })
      .finally(() => { if (!abort.signal.aborted && active.current) { setChecking(false); onBusyChange(false); } });
    return () => abort.abort();
  }, [collectionMonth, branch, generation, onBusyChange, selection]);

  const display = preview ?? review?.value;
  const manualChoice = manual?.choice;
  const periods = manualChoice ? [...manualChoice.earlier, manualChoice.current] : [];
  const needsNotice = !!selection.combine_ids?.length && !informed;
  function revise(next: BankSelection) {
    setSelection(next);
    setInformed(false);
    setManual(null);
    setGeneration(value => value + 1);
    setChecking(true);
  }

  async function recordTransfer() {
    if (!manual?.part || busy || running.current || !date) return;
    const {choice, part} = manual;
    const student = choice.student.id;
    setFailure(null);
    running.current = true;
    setDownloading(true);
    onBusyChange(true);
    const abort = new AbortController();
    operation.current = abort;
    try {
      await billingAPI.recordAutopayTransfer(student, part.payment_id, {
        expected_version: part.payment_version, method, payment_date: date,
        amount: Number(part.amount), idempotency_key: crypto.randomUUID(),
      }, abort.signal);
      if (!active.current) return;
      invalidateCaches('enrollments', {studentId: student});
      invalidateCaches('sessions', {studentId: student});
      refreshAutopayViews();
      setPaid(previous => [...previous, {name: choice.student.student_name, number: choice.student.school_student_id, part}]);
      revise({...selection, combine_ids: selection.combine_ids?.filter(id => id !== choice?.current.payment_id)});
    } catch (error) {
      if (active.current) setFailure(error instanceof Error ? error.message : 'Check the payment before trying again.');
    } finally {
      running.current = false;
      if (active.current) { setDownloading(false); onBusyChange(false); }
    }
  }

  async function download() {
    if (!preview?.can_download || needsNotice || manual || busy || running.current || (runMode.storage_available && !runMode.writes_available)) return;
    running.current = true; onBusyChange(true); setDownloading(true); setFailure(null);
    const abort = new AbortController(); operation.current = abort;
    let savedRun: BillingBankRunDetail | null = null;
    try {
      let response: Response;
      if (runMode.storage_available) {
        if (saveRetry.current?.hash !== preview.content_hash) saveRetry.current = { hash: preview.content_hash, token: crypto.randomUUID() };
        const saved = await billingAPI.saveBankRun({ ...selection, ...(informed ? {family_informed: true} : {}), collection_month: collectionMonth, branch, expected_content_hash: preview.content_hash, idempotency_key: saveRetry.current.token }, abort.signal);
        if (abort.signal.aborted || !active.current) return;
        const checked = checkBankRun(saved, null, { collection_month: collectionMonth, branch });
        if (checked.content_hash !== preview.content_hash) throw new Error('Could not verify the saved file against this preview. Refresh the preview.');
        savedRun = checked;
        response = await billingAPI.bankRunFile(savedRun.id, abort.signal);
      } else response = await billingAPI.autopayExport({ collection_month: collectionMonth, branch, expected_content_hash: preview.content_hash }, abort.signal);
      if (abort.signal.aborted || !active.current || latestGeneration.current !== generation) return;
      const file = await readBankExport(response, savedRun?.export_preview ?? preview, abort.signal);
      if (abort.signal.aborted || !active.current || latestGeneration.current !== generation) return;
      downloadBlob(file.blob, file.filename);
      const metadata = { filename: file.filename, total_amount: file.total_amount, payment_count: file.payment_count, content_hash: file.content_hash };
      if (savedRun) { refreshAutopayViews(); onBusyChange(false); runMode.onSaved({ run: savedRun, downloaded: metadata }); }
      else setDownloaded(metadata);
      setCopyFeedback(null);
    } catch (error) {
      if (!abort.signal.aborted && active.current) {
        const message = (error as { status?: number }).status === 409 ? 'Ready payments changed. Refresh the preview.' : error instanceof Error ? error.message : 'Could not download the bank file. Refresh the preview.';
        if (savedRun) { refreshAutopayViews(); onBusyChange(false); runMode.onSaved({ run: savedRun, error: message }); }
        else { if (!runMode.storage_available || (error as { status?: number }).status === 409) setReview(null); setFailure(message); }
      }
    } finally { running.current = false; if (active.current) { setDownloading(false); onBusyChange(false); } }
  }

  async function copyTotal() {
    if (!downloaded || busy || running.current) return;
    running.current = true; onBusyChange(true); setCopying(true); setCopyFeedback(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable. Copy the total shown here.');
      await navigator.clipboard.writeText(downloaded.total_amount);
      if (active.current) setCopyFeedback({ text: 'Total copied.' });
    } catch (error) { if (active.current) setCopyFeedback({ text: error instanceof Error ? error.message : 'Could not copy the total.', error: true }); }
    finally { running.current = false; if (active.current) { setCopying(false); onBusyChange(false); } }
  }

  return <div className="space-y-4">
    {downloaded && <section aria-label="Downloaded bank file" className="space-y-2 rounded border border-line bg-tint p-3">
      <p className="text-sm font-semibold">Downloaded file</p><p className="break-all text-xs">{downloaded.filename}</p>
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm">{plural(downloaded.payment_count, 'payment')} <strong className="ml-2">{formatMOP(Number(downloaded.total_amount), 2)}</strong></p><div className="flex items-center gap-2"><code className="text-sm tabular-nums">{downloaded.total_amount}</code><Button size="sm" icon={Copy} disabled={busy} onClick={copyTotal}>Copy total</Button></div></div>
      {copyFeedback && <p role={copyFeedback.error ? 'alert' : 'status'} className="text-xs">{copyFeedback.text}</p>}
    </section>}
    {!display?.choices?.length && !paid.length && <p className="text-sm">All Ready payments at this branch are selected by default.</p>}
    {checking && <p role="status" className="text-sm text-ink-subtle">Checking all Ready payments…</p>}
    {failure && !manual && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{failure}</p>}
    {display && <>
      {!!display.excluded_claimed_count && <div className="flex flex-wrap items-center gap-2 text-xs text-ink-subtle"><span>{plural(display.excluded_claimed_count, 'payment')} in saved runs</span><Button size="sm" variant="quiet" disabled={busy} onClick={runMode.onHistory}>View run history</Button></div>}
      {!!display.issues.length && <ul aria-label="Bank file issues" className="space-y-2 rounded border border-amber-300 p-3 text-sm dark:border-amber-800">{display.issues.map((issue, index) => <li key={`${issue.code}:${index}`}>{issue.message}{issue.student_id && <Link href={`/students/${issue.student_id}`} className="ml-2 text-xs text-accent-ink hover:underline">Open student</Link>}</li>)}</ul>}
      {runMode.writes_available && (!!display.choices?.length || !!paid.length) && <section className="space-y-3">
        <BillingBankSelection preview={display} selection={selection} disabled={busy || !!failure} revise={revise} paid={paid}
          onReceipt={(receipt, button) => {manualTrigger.current = button; setManual(receipt); setDate(''); setMethod('bank_transfer'); setFailure(null);}} />
      </section>}
      {(!runMode.writes_available || !display.choices?.length) && !!display.rows.length && <div className="rounded border border-line"><div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3 border-b border-line bg-tint px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle"><span>Contract number</span><span className="text-right">Amount</span></div>{display.rows.map((row, index) => <div key={`${row.payment_id}:${index}`} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3 border-b border-line p-3 last:border-b-0"><div className="min-w-0 space-y-1"><p className="break-all font-mono text-sm">{row.contract_no || 'Contract number to confirm'}</p><StudentInfoBadges compact nameHref={`/students/${row.student.id}`} student={{ student_name: row.student.student_name, school_student_id: row.student.school_student_id ?? undefined }} /></div><p className="text-right text-sm tabular-nums">{row.amount == null ? 'To confirm' : formatMOP(Number(row.amount), 2)}</p></div>)}</div>}
    </>}
    {manual && <Modal isOpen title="Record manual payment" persistent={busy} onClose={() => { if (!busy) {setManual(null); setFailure(null);} }}>
      <BillingDraftFocus trigger={manualTrigger}>
        <div className="space-y-4 text-sm">
          <div className="space-y-2 rounded-lg bg-wash p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
              <span>{manualChoice?.student.student_name}</span>
              {manual.part && <span className="tabular-nums">{formatMOP(Number(manual.part.amount),2)}</span>}
            </div>
            {periods.length > 1 ? <label className="grid gap-1">Payment period
              <Select disabled={busy} value={manual.part?.payment_id ?? ''} onChange={event => {
                setManual({...manual, part: periods.find(part => part.payment_id === event.target.value)});
                setFailure(null);
              }}>
                <option value="">Choose period</option>
                {periods.map(part => <option key={part.payment_id} value={part.payment_id}>
                  {formatShortDate(part.coverage_from)} to {formatShortDate(part.coverage_through)}
                </option>)}
              </Select>
            </label> : manual.part && <p>{formatShortDate(manual.part.coverage_from)} to {formatShortDate(manual.part.coverage_through)}</p>}
          </div>
          <label className="grid gap-1">Payment method<Select disabled={busy} value={method} onChange={e => setMethod(e.target.value === 'cash' ? 'cash' : 'bank_transfer')}>
            <option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option>
          </Select></label>
          <label className="grid gap-1">Payment date<Input type="date" disabled={busy} value={date} onChange={e => setDate(e.target.value)} /></label>
          <div className="space-y-1 rounded-lg border border-line p-3">
            <p className="font-semibold">Only record money already received.</p>
            <p>{manual.part && display?.rows.some(row => row.payment_id === manual.part?.payment_id ||
              row.allocations?.some(part => part.payment_id === manual.part?.payment_id)) &&
              'This fee will be removed from the bank file. '}Future Autopay stays unchanged.</p>
          </div>
          {failure && <p role="alert" className="text-red-700 dark:text-red-300">{failure}</p>}
          <div className="flex justify-end gap-2"><Button disabled={busy} onClick={() => {setManual(null);setFailure(null);}}>Cancel</Button>
          <Button variant="primary" disabled={busy || !manual.part || !date} onClick={recordTransfer}>Mark as paid</Button></div>
        </div>
      </BillingDraftFocus>
    </Modal>}
    <BankRunFooter><div className="mx-auto max-w-7xl space-y-2">
      {runMode.storage_available && !runMode.writes_available && <p className="text-sm">Saving bank runs is not available yet.</p>}
        {!!selection.combine_ids?.length && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={informed} disabled={busy} onChange={e => setInformed(e.target.checked)} />
          I verified bank authorisation and informed each family of the combined deduction.
        </label>}
    <div className="flex flex-wrap items-center justify-end gap-2">
      {preview && <div className="mr-auto flex flex-wrap items-center gap-3 text-sm"><span>{plural(preview.payment_count, 'payment')}</span><strong className="text-sm font-semibold tabular-nums">{preview.total_amount == null ? 'Total to confirm' : formatMOP(Number(preview.total_amount),2)}</strong></div>}<Button size="sm" icon={RefreshCw} disabled={busy} onClick={() => { if (!busy && !running.current) { onBusyChange(true); setChecking(true); setInformed(false); setGeneration(value => value + 1); } }}>Refresh preview</Button><Button size="sm" variant="primary" icon={Download} loading={downloading} disabled={busy || needsNotice || !!manual || !preview?.can_download || (runMode.storage_available && !runMode.writes_available)} onClick={download}>{runMode.storage_available ? 'Save and download' : 'Download Excel'}</Button></div></div></BankRunFooter>
  </div>;
}
