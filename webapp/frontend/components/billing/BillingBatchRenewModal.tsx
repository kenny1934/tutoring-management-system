'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { BatchGroup } from './BillingBatchGroup';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, CalendarDays, Loader2 } from 'lucide-react';
import { Badge, Button, buttonClasses } from '@/components/controls';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { Modal } from '@/components/ui/modal';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { useAuth } from '@/contexts/AuthContext';
import { useOverlayLayer } from '@/hooks/useOverlayLayer';
import { BillingBatchRunner, billingBatchReady, emptyBillingBatchItem, loadBillingBatch, loadBillingBatchItem, type BillingBatchAction, type BillingBatchItem } from '@/lib/billing-batch';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import type { BillingDraftDetail, BillingDraftReview, BillingOptions, BillingQueueRow } from '@/types/billing';
import { BillingDraftFocus, BillingDraftSummaryContent, billingDraftAuthScope, billingDraftTutorId } from './BillingDraftReview';
import { BillingRenewalPanel, type BillingRenewalAction } from './BillingRenewalPanel';

interface BillingBatchRenewModalProps {
  rows: BillingQueueRow[];
  options: BillingOptions;
  trigger: RefObject<HTMLButtonElement | null>;
  onClose: (items?: BillingBatchItem[]) => void;
  onChanged: () => void;
}

function studentOrder(a: BillingQueueRow, b: BillingQueueRow) {
  const first = a.student.school_student_id?.trim() ?? '';
  const second = b.student.school_student_id?.trim() ?? '';
  const firstNumeric = /^\d+$/.test(first); const secondNumeric = /^\d+$/.test(second);
  if (firstNumeric !== secondNumeric) return firstNumeric ? -1 : 1;
  return (firstNumeric ? Number(first) - Number(second) : first.localeCompare(second))
    || a.student.id - b.student.id;
}

export function BillingBatchRenewModal(props: BillingBatchRenewModalProps) {
  const auth = useAuth();
  const scope = JSON.stringify([billingDraftAuthScope(auth), auth.isReadOnly, props.rows.map(row => row.student.id).sort((a, b) => a - b),
    props.options.draft_storage_available, props.options.workflow_available, props.options.workflow_writes_available]);
  return <BatchRenewContent key={scope} {...props} auth={auth} />;
}

function BatchRenewContent({ rows, options, trigger, onClose, onChanged, auth }: BillingBatchRenewModalProps & { auth: ReturnType<typeof useAuth> }) {
  const router = useRouter();
  const layer = useOverlayLayer(true, { lockScroll: true });
  // Queue refreshes must not replace an in-flight student's exact retry state.
  const [initialRows] = useState(() => [...rows].sort(studentOrder));
  const [items, setItems] = useState(() => initialRows.map(emptyBillingBatchItem));
  const itemsRef = useRef(items); itemsRef.current = items;
  const [loaded, setLoaded] = useState<Set<number>>(new Set());
  const [expanded, setExpanded] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [checking, setChecking] = useState(true);
  const [rechecking, setRechecking] = useState<Set<number>>(new Set());
  const [processing, setProcessing] = useState<BillingBatchAction | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [editorBusy, setEditorBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ id: number; mode: 'summary' | 'edit' } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const previousDetail = useRef<typeof detail>(null);
  const active = useRef(true);
  const running = useRef(false);
  const reloads = useRef(new Map<number, AbortController>());
  const operations = useRef(new Set<AbortController>());
  const [runner] = useState(() => new BillingBatchRunner({
    draftStorageAvailable: auth.isAdmin && !auth.isReadOnly && !!options.draft_storage_available,
    workflowWritesAvailable: auth.isAdmin && !auth.isReadOnly && !!options.workflow_writes_available,
  }));
  const tutorId = billingDraftTutorId(auth);
  const working = !!processing || editorBusy;
  const busy = working || checking || rechecking.size > 0;
  const onChangedRef = useRef(onChanged); onChangedRef.current = onChanged;

  const replace = useCallback((item: BillingBatchItem) => {
    setItems(current => current.map(value => value.row.student.id === item.row.student.id ? item : value));
  }, []);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController(); operations.current.add(controller);
    if (!auth.isAdmin) { setChecking(false); return () => { active.current = false; controller.abort(); }; }
    loadBillingBatch(initialRows, { workflowAvailable: !!options.workflow_available, tutorId, signal: controller.signal }, item => {
      if (!active.current || controller.signal.aborted) return;
      replace(item);
      setLoaded(current => new Set(current).add(item.row.student.id));
      if (billingBatchReady(item)) setSelected(current => new Set(current).add(item.row.student.id));
    }).catch(error => {
      if (active.current && !controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Could not check these renewals.');
    }).finally(() => {
      operations.current.delete(controller);
      if (active.current && !controller.signal.aborted) setChecking(false);
    });
    const pending = operations.current;
    return () => { active.current = false; for (const operation of pending) operation.abort(); pending.clear(); };
  }, [initialRows, options.workflow_available, tutorId, auth.isAdmin, replace]);

  useLayoutEffect(() => {
    if (detail) heading.current?.focus();
    else if (previousDetail.current) {
      (document.querySelector<HTMLButtonElement>(`[data-batch-details="${previousDetail.current.id}"]`) ?? listHeading.current)?.focus();
    }
    previousDetail.current = detail;
  }, [detail]);

  const reload = useCallback(async (item: BillingBatchItem, draft?: BillingDraftDetail) => {
    if (item.outcome?.retryable || !active.current) return;
    const id = item.row.student.id;
    reloads.current.get(id)?.abort();
    const controller = new AbortController(); operations.current.add(controller);
    reloads.current.set(id, controller);
    setRechecking(current => new Set(current).add(id));
    setSelected(current => { const next = new Set(current); next.delete(id); return next; });
    setAcknowledged(null);
    try {
      const row = item.draft ? { ...item.row, draft_id: item.draft.id } : item.row;
      const fresh = await loadBillingBatchItem(row, { workflowAvailable: !!options.workflow_available, tutorId, draft, signal: controller.signal });
      if (!active.current || controller.signal.aborted) return;
      replace(fresh); setLoaded(current => new Set(current).add(id));
    } catch (error) {
      if (active.current && !controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Could not refresh this renewal.');
    } finally {
      operations.current.delete(controller);
      if (active.current && !controller.signal.aborted) setRechecking(current => { const next = new Set(current); next.delete(id); return next; });
      if (reloads.current.get(id) === controller) reloads.current.delete(id);
    }
  }, [options.workflow_available, tutorId, replace]);

  const ready = items.filter(billingBatchReady);
  const needsReview = items.filter(item => loaded.has(item.row.student.id) && !billingBatchReady(item) && item.outcome?.kind !== 'created');
  // Remount a folded review group when a new failed write needs attention.
  const errorKey = needsReview.filter(item => item.outcome?.kind === 'error').map(item => item.row.student.id).join(',');
  const completed = items.filter(item => item.outcome?.kind === 'created');
  const chosen = ready.filter(item => selected.has(item.row.student.id));
  const reviewKey = JSON.stringify(chosen.map(item => [item.row.student.id, item.review?.review_hash, item.draft?.id, item.draft?.revision, item.preferences?.version]));
  const creationBlocked = chosen.some(item => item.creationReasons.length > 0);
  const canSave = auth.isAdmin && !auth.isReadOnly && !!options.draft_storage_available && chosen.length > 0 && !busy;
  const canCreate = canSave && !!options.workflow_writes_available && !creationBlocked && acknowledged === reviewKey;
  const shown = detail ? items.find(item => item.row.student.id === detail.id) : undefined;

  async function run(action: BillingBatchAction, retryItem?: BillingBatchItem) {
    if (!active.current || running.current || busy || !auth.isAdmin || auth.isReadOnly || !options.draft_storage_available) return;
    if (action === 'create' && !options.workflow_writes_available) return;
    const targets = retryItem ? [retryItem] : chosen;
    if (!targets.length || (retryItem ? !retryItem.outcome?.retryable || retryItem.outcome.action !== action : action === 'create' && !canCreate)) return;
    running.current = true;
    const controller = new AbortController(); operations.current.add(controller);
    setProcessing(action); setAcknowledged(null); setFailure(null);
    let changed = false;
    try {
      for (const item of targets) {
        if (controller.signal.aborted || !active.current) break;
        setProcessingId(item.row.student.id);
        const result = await runner.run(item, action, controller.signal);
        if (controller.signal.aborted || !active.current) break;
        replace(result); changed = true;
        if (result.outcome?.kind === 'created' || result.outcome?.kind === 'error') setSelected(current => { const next = new Set(current); next.delete(item.row.student.id); return next; });
      }
    } catch (error) {
      if (active.current && !controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Could not finish this batch.');
    } finally {
      operations.current.delete(controller);
      running.current = false;
      if (active.current && !controller.signal.aborted) {
        setProcessing(null); setProcessingId(null);
        if (changed) onChangedRef.current();
        listHeading.current?.focus();
      }
    }
  }

  const panelChanged = useCallback(() => {
    onChangedRef.current();
    const current = itemsRef.current.find(item => item.row.student.id === detail?.id);
    if (current) void reload(current);
  }, [detail?.id, reload]);
  const panelAction = useCallback((action: BillingRenewalAction) => {
    if (action.kind !== 'payment') return;
    const current = itemsRef.current.find(item => item.row.student.id === detail?.id);
    if (current) { setDetail({ id: current.row.student.id, mode: 'summary' }); void reload(current); }
  }, [detail?.id, reload]);
  const draftSaved = useCallback((draft: BillingDraftDetail) => {
    const current = itemsRef.current.find(item => item.row.student.id === draft.student_id);
    if (!current) return;
    setDetail({ id: draft.student_id, mode: 'summary' }); void reload(current, draft); onChangedRef.current();
  }, [reload]);

  function toggle(id: number) {
    if (busy) return;
    setAcknowledged(null);
    setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function close() { if (!working && !running.current) onClose(itemsRef.current); }

  function resultActions(item: BillingBatchItem) {
    const paymentId = item.outcome?.payment?.id ?? item.draft?.confirmed_payment_id;
    if (paymentId) return <Link className={buttonClasses({ size: 'sm', variant: 'quiet' })} tabIndex={busy ? -1 : undefined} aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }} href={`/billing/students/${item.row.student.id}?view=payments&payment=${encodeURIComponent(paymentId)}`}>Open payment</Link>;
    if (item.outcome?.retryable) return <Button size="sm" disabled={busy || auth.isReadOnly || !options.draft_storage_available || (item.outcome.action === 'create' && !options.workflow_writes_available)} onClick={() => void run(item.outcome!.action, item)}>Retry {item.outcome.action === 'create' ? 'creation' : 'save'}</Button>;
    return <Button size="sm" variant="quiet" disabled={busy} onClick={() => void reload(item)}>Recheck</Button>;
  }

  const total = chosen.reduce((sum, item) => sum + (item.review?.period.total_fee ?? 0), 0);
  // Each non-empty timetable slot creates an enrollment on the student's payment.
  const enrollmentCount = chosen.reduce((sum, item) => sum + (item.review ? classCount(item.review) : 0), 0);

  function comparisonRow(item: BillingBatchItem) {
    const { row, review, draft, outcome } = item;
    const id = row.student.id;
    const period = review?.period;
    const isReady = billingBatchReady(item);
    const created = outcome?.kind === 'created';
    const pending = processingId === id || rechecking.has(id);
    const settings = isReady && options.workflow_writes_available ? item.creationReasons : [];
    const showDates = isReady && !settings.length;
    const open = expanded === id && showDates;
    const reasons = [...item.reasons, ...settings];
    const hasPayment = !!draft?.confirmed_payment_id || created;
    const showSummary = () => setDetail({ id, mode: 'summary' });

    return <article key={id} aria-label={`Renewal for ${row.student.student_name}`}
      className="space-y-2 border-t border-line px-3 py-3 text-sm sm:px-4">
      <div className="flex items-start gap-2 sm:items-center sm:gap-3">
        {isReady && <input aria-label={`Select ${row.student.student_name}`} type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary sm:mt-0" checked={selected.has(id)}
          disabled={busy} onChange={() => toggle(id)} />}
        <div className="min-w-0 flex-1 break-words"><BatchStudent row={row} /></div>
        {pending && <Loader2 aria-label="Working" className="size-4 shrink-0 animate-spin text-ink-subtle" />}
        {period && <strong className="shrink-0 tabular-nums sm:text-base">
          {period.total_fee == null ? 'Fee to confirm' : formatMOP(period.total_fee, 0)}
        </strong>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {review && <BatchComparison review={review} />}
        {created && outcome.payment && <Badge tone={outcome.payment.status === 'Paid' ? 'success' : 'warning'}>
          {outcome.payment.status === 'Pending Payment' ? 'Unpaid' : outcome.payment.status}
        </Badge>}
        {draft && draft.state !== 'discarded' && !hasPayment && outcome?.kind !== 'error' && <Badge>Draft saved</Badge>}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {showDates ? <Button size="sm" disabled={busy} aria-expanded={open}
            onClick={() => setExpanded(open ? null : id)}>{open ? 'Hide dates' : 'Session dates'}</Button>
            : !hasPayment && <Button data-batch-details={id} size="sm" disabled={busy} onClick={showSummary}>
              {outcome?.kind === 'error' ? 'Details' : 'Review'}
            </Button>}
          {(hasPayment || outcome?.kind === 'error') && resultActions(item)}
        </div>
      </div>
      {reasons.length > 0 && <div className="flex items-start gap-2">
        <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
        <span>{reasons[0].startsWith('No upcoming regular lessons are recorded this teaching year.')
          ? 'No upcoming lessons. Check if the student is continuing.' : reasons[0]}</span>
        {reasons.length > 1 && <Badge tone="warning">+{reasons.length - 1} {reasons.length === 2 ? 'check' : 'checks'}</Badge>}
      </div>}
      {outcome?.kind === 'error' && <p role="alert" className="text-red-700 dark:text-red-300">{outcome.text}</p>}
      {open && period && <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 motion-safe:animate-fade-in">
        {period.lessons.map((lesson, index) => <span key={index} className="rounded-md border border-line bg-paper px-2 py-1">
          {formatShortDate(lesson.date)}
          {classCount(review) > 1 && <span className="ml-2 text-ink-subtle">{lesson.time_slot}</span>}
          {lesson.holiday_exception && <Badge tone="warning">Holiday</Badge>}
        </span>)}
        <Button size="sm" data-batch-details={id} disabled={busy} onClick={showSummary}>Details</Button>
      </div>}
    </article>;
  }

  const footer = !detail && auth.isAdmin ? <div className="space-y-3 text-sm">
    {auth.isReadOnly && <p>You have read-only access.</p>}
    {!options.workflow_writes_available && <p>Enrollment creation is not enabled yet.</p>}
    {!options.draft_storage_available && <p>Saving drafts is not available yet.</p>}
    {!auth.isReadOnly && options.workflow_writes_available && chosen.length > 0 && (creationBlocked
      ? <p className="text-amber-800 dark:text-amber-300">Check the payment settings for the selected students before creating enrollments.</p>
      : <label className="flex items-start gap-2">
        <input type="checkbox" checked={acknowledged === reviewKey} disabled={busy}
          onChange={event => setAcknowledged(event.target.checked ? reviewKey : null)} className="mt-0.5 size-4 shrink-0 accent-primary" />
        I checked the session dates and fees.
      </label>)}
    <div className="flex flex-wrap items-center justify-between gap-2">
      {ready.length > 0 ? <>
        <div aria-live="polite" className="flex w-full items-center justify-between gap-3 sm:w-auto">
          <span>{chosen.length} selected</span><strong className="text-lg tabular-nums">{formatMOP(total, 0)}</strong>
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <Button disabled={!canSave} loading={processing === 'save'} onClick={() => void run('save')}>Save drafts</Button>
          <Button variant="primary" disabled={!canCreate} loading={processing === 'create'} onClick={() => void run('create')}>
            {enrollmentCount ? `Create ${plural(enrollmentCount, 'enrollment')}` : 'Create enrollments'}
          </Button>
        </div>
      </> : !checking && <Button className="ml-auto" disabled={busy} onClick={close}>Done</Button>}
    </div>
  </div> : undefined;

  return <Modal isOpen title="Review renewals" size="xl" closeDisabled={working} layer={layer} onClose={close} footer={footer} className="min-w-0 [&>div:not(.overflow-y-auto)]:shrink-0 [&>div.overflow-y-auto]:min-h-0">
    <BillingDraftFocus trigger={trigger} suspended={!layer.isTopmost}>
      {!auth.isAdmin ? <p className="text-sm">An admin can prepare batch renewals.</p> : <div className="min-w-0 space-y-4">
        {failure && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{failure}</p>}
        {shown ? <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><Button icon={ArrowLeft} size="sm" disabled={busy} onClick={() => setDetail(null)}>Back to renewals</Button>{detail?.mode === 'summary' && !auth.isReadOnly && !shown.outcome?.retryable && !shown.draft?.confirmed_payment_id && shown.outcome?.kind !== 'created' && <Button size="sm" disabled={busy} onClick={() => setDetail({ id: shown.row.student.id, mode: 'edit' })}>Review renewal</Button>}</div>
          <h3 ref={heading} tabIndex={-1} className="font-semibold outline-none">{shown.row.student.student_name}</h3>
          {detail?.mode === 'edit' ? <BillingRenewalPanel
            row={shown.draft ? { ...shown.row, draft_id: shown.draft.id, origin: 'draft' } : shown.row}
            initialAction={shown.draft ? { kind: 'draft', id: shown.draft.id } : { kind: 'renew' }}
            onBusyChange={setEditorBusy} onChanged={panelChanged} onActionChange={panelAction} onBatchDraftSaved={draftSaved}
            onOpenEnrollment={id => { if (!working) router.push(`/enrollments/${id}`); }}
          /> : rechecking.has(shown.row.student.id) ? <p role="status" className="text-sm text-ink-subtle">Refreshing renewal…</p> : <>
            {shown.review && <BillingDraftSummaryContent review={shown.review} />}
            {shown.outcome && <p role={shown.outcome.kind === 'error' ? 'alert' : 'status'} className="text-sm">{shown.outcome.text}</p>}
            {shown.reasons.length > 0 && <ul className="space-y-1 text-sm text-amber-800 dark:text-amber-300">{shown.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
            {!!options.workflow_writes_available && shown.creationReasons.length > 0 && <ul className="space-y-1 text-sm text-amber-800 dark:text-amber-300">{shown.creationReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
            <div className="flex justify-end">{resultActions(shown)}</div>
          </>}
        </div> : <>
          <h3 ref={listHeading} tabIndex={-1} className="sr-only outline-none">Batch renewal results</h3>
          {checking && <p role="status" className="flex items-center gap-2 text-sm text-ink-subtle"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking renewals: {loaded.size} of {items.length}</p>}
          {ready.length > 0 && <BatchGroup title="Ready" label="Ready renewals" count={ready.length}
            action={<label className="flex cursor-pointer items-center gap-2 py-2">
              <input type="checkbox" className="size-4 accent-primary" checked={chosen.length === ready.length}
                ref={el => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < ready.length; }}
                disabled={busy} onChange={event => {
                  setAcknowledged(null);
                  setSelected(new Set(event.target.checked ? ready.map(item => item.row.student.id) : []));
                }} />
              Select all
            </label>}>
            {ready.map(comparisonRow)}
          </BatchGroup>}
          {needsReview.length > 0 && <BatchGroup key={errorKey} title="Needs review" label="Renewals needing review" count={needsReview.length} warning>
            {needsReview.map(comparisonRow)}
          </BatchGroup>}
          {completed.length > 0 && <BatchGroup title="Created" label="Created renewals" count={completed.length}>
            {completed.map(comparisonRow)}
          </BatchGroup>}
          {!items.length && <p className="text-sm text-ink-subtle">No students are selected.</p>}
        </>}
      </div>}
    </BillingDraftFocus>
  </Modal>;
}

function BatchStudent({ row }: { row: BillingQueueRow }) {
  return <StudentInfoBadges student={{
    student_id: row.student.id,
    student_name: row.student.student_name,
    school_student_id: row.student.school_student_id ?? undefined,
    home_location: row.student.home_location ?? undefined,
    grade: row.student.grade ?? undefined,
    school: row.student.school ?? undefined,
    lang_stream: row.student.lang_stream ?? undefined,
  }} showLocationPrefix />;
}

function classCount(review: BillingDraftReview) {
  return review.period.counts_by_slot.filter(count => count > 0).length;
}

function BatchComparison({ review }: { review: BillingDraftReview }) {
  const period = review.period;
  const classes = classCount(review);
  const discounts = period.deductions.reduce((total, deduction) => total + deduction.amount, 0);
  const override = review.scenario.payment_method !== period.collection.method;
  return <>
    <span className="inline-flex items-center gap-2"><CalendarDays size={15} aria-hidden="true" />
      {formatShortDate(period.first_lesson_date)} – {formatShortDate(period.last_lesson_date)}
    </span>
    <span>{plural(period.lesson_count, 'session')}</span>
    {classes > 1 && <span>{plural(classes, 'class', 'classes')}</span>}
    {override && <span className="inline-flex items-center gap-2">Plan <PaymentMethodBadge method={review.scenario.payment_method} /></span>}
    <span className="inline-flex items-center gap-2">{override && <span>This payment</span>}<PaymentMethodBadge method={period.collection.method} /></span>
    {discounts > 0 && <span>Deductions {formatMOP(discounts, 0)}</span>}
    {period.materials_fee !== 0 && <span>Materials {period.materials_fee == null ? 'to confirm' : formatMOP(period.materials_fee, 0)}</span>}
  </>;
}
