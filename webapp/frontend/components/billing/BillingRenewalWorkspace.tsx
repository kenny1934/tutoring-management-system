'use client';

import { EnrollmentFooter } from './EnrollmentFooter';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import Link from 'next/link';
import { useSWRConfig } from 'swr';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, CreditCard, FilePenLine, RefreshCw, Route, X } from 'lucide-react';
import { Button, Field, Select, buttonClasses } from '@/components/controls';
import { EnrollmentDetailModal } from '@/components/enrollments/EnrollmentDetailModal';
import { Modal } from '@/components/ui/modal';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useOverlayLayer } from '@/hooks/useOverlayLayer';
import { cn } from '@/lib/utils';
import type { BillingPaymentDetail, BillingQueueRow } from '@/types/billing';
import { BillingDraftFocus } from './BillingDraftReview';
import { BillingRenewalPanel, type BillingRenewalAction } from './BillingRenewalPanel';

export function BillingRenewalWorkspace({ row, initialAction, trigger, onClose, onChanged, onNext, nextAvailable = false, navigating = false, navigationError, position, worklistSize, allowPreparation = true }: {
  allowPreparation?: boolean;
  onNext?: () => void;
  nextAvailable?: boolean;
  navigating?: boolean;
  navigationError?: string;
  position?: number;
  worklistSize?: number;
  row: BillingQueueRow;
  initialAction?: BillingRenewalAction;
  trigger: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const enrollments = row.current_enrollments ?? [];
  const intakeOnly = allowPreparation && row.origin === 'draft' && !!row.draft_id && !row.enrollment_ids.length && !enrollments.length;
  const firstAction = !allowPreparation ? null : initialAction ?? (intakeOnly ? { kind: 'draft' as const, id: row.draft_id! } : null);
  const [enrollmentId, setEnrollmentId] = useState<number | null>(enrollments[0]?.enrollment_id ?? row.enrollment_ids[0] ?? null);
  const choseEnrollment = useRef(false);
  const [action, setAction] = useState<BillingRenewalAction | null>(firstAction);
  const [panelAction, setPanelAction] = useState<BillingRenewalAction | null>(firstAction);
  const [tab, setTab] = useState<'details' | 'renewal'>(firstAction ? 'renewal' : 'details');
  const [wide, setWide] = useState(false);
  const id = useId();
  const layer = useOverlayLayer(true, { lockScroll: true });
  const heading = useRef<HTMLHeadingElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const journeyLink = useRef<HTMLAnchorElement>(null);
  const allowLeave = useRef(false);
  const [confirmJourney, setConfirmJourney] = useState(false);
  const [replacement, setReplacement] = useState<BillingRenewalAction | null>(null);
  const [leave, setLeave] = useState<'next' | 'close' | 'panel' | null>(null);
  function dismiss(panel = false) {
    if (busy || navigating) return;
    if (dirty) setLeave(panel ? 'panel' : 'close');
    else if (panel) closePanel();
    else onClose();
  }
  function nextStudent() {
    if (busy || navigating || !nextAvailable) return;
    if (dirty) setLeave('next');
    else onNext?.();
  }
  const [createdPaymentId, setCreatedPaymentId] = useState<string | null>(null);
  const created = createdPaymentId !== null;
  const [createdIds, setCreatedIds] = useState<number[]>([]);
  const [showSuccess, setShowSuccess] = useState(false);
  const [multipleCreated, setMultipleCreated] = useState(false);
  const success = useRef<HTMLDivElement>(null);
  const { mutate } = useSWRConfig();
  const previousStage = useRef(panelAction?.kind);
  const [studentKey, setStudentKey] = useState(row.key);
  // Reset student content before React commits, preserving the modal and its
  // mobile sheet so navigation does not replay the entrance animation.
  if (studentKey !== row.key) {
    setStudentKey(row.key);
    setEnrollmentId(enrollments[0]?.enrollment_id ?? row.enrollment_ids[0] ?? null);
    setAction(firstAction); setPanelAction(firstAction);
    setTab(firstAction ? 'renewal' : 'details');
    setBusy(false); setDirty(false); setLeave(null); setReplacement(null); setConfirmJourney(false);
    setCreatedPaymentId(null); setCreatedIds([]); setShowSuccess(false); setMultipleCreated(false);
  }
  useLayoutEffect(() => {
    (heading.current ?? details.current)?.focus({ preventScroll: true });
  }, [row.key]);
  useLayoutEffect(() => {
    if (panelAction?.kind !== previousStage.current && action && !created) heading.current?.focus();
    if (panelAction?.kind !== previousStage.current && panelAction?.kind !== 'renew') setDirty(false);
    previousStage.current = panelAction?.kind;
  }, [panelAction?.kind, action, created]);
  useLayoutEffect(() => { if (showSuccess) success.current?.focus(); }, [showSuccess]);
  useEffect(() => {
    const resize = () => setWide(window.innerWidth >= 1024);
    resize(); window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  function open(next: BillingRenewalAction, discard = false) {
    if (busy || navigating) return;
    if (action && next.kind === 'payment' && panelAction?.kind === 'payment' && next.id === panelAction.id) {
      setTab('renewal');
      return;
    }
    if (dirty && !discard) { setReplacement(next); return; }
    setDirty(false); setShowSuccess(false);
    setAction(next); setPanelAction(next); setTab('renewal');
  }
  function renew(id?: number) {
    if (busy) return;
    if (created) return;
    if (action && (panelAction?.kind === 'renew' || panelAction?.kind === 'draft')) { setTab('renewal'); return; }
    open(row.origin === 'draft' && row.draft_id ? { kind: 'draft', id: row.draft_id } : { kind: 'renew', enrollmentId: choseEnrollment.current ? id : undefined });
  }
  function closePanel() {
    if (busy) return;
    setAction(null); setPanelAction(null); setTab('details');
    requestAnimationFrame(() => {
      const controls = [...(details.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      (controls.find(button => button.textContent?.trim() === 'Renew') ?? controls.find(button => button.textContent?.includes('Open payment')) ?? details.current)?.focus();
    });
  }
  function openEnrollment(next: number) { if (busy) return; setEnrollmentId(next); setTab('details'); }
  function enrollmentCreated(payment: BillingPaymentDetail) {
    setCreatedPaymentId(payment.id);
    setDirty(false);
    setShowSuccess(true);
    setCreatedIds(payment.lines.map(line => line.enrollment_id));
    setMultipleCreated(payment.lines?.length > 1);
    const previousIds = new Set([...row.enrollment_ids, ...enrollments.map(item => item.enrollment_id)]);
    if (enrollmentId) previousIds.add(enrollmentId);
    void mutate(key => Array.isArray(key) && ['enrollment-detail', 'enrollment', 'enrollment-sessions'].includes(key[0]) && previousIds.has(key[1]));
  }
  function changed() { setShowSuccess(false); if (panelAction?.kind === 'payment') setDirty(false); onChanged(); }
  function changeTab(event: KeyboardEvent<HTMLButtonElement>) {
    if (busy || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'details' : event.key === 'End' ? 'renewal' : tab === 'details' ? 'renewal' : 'details';
    setTab(next); document.getElementById(`${id}-${next}-tab`)?.focus();
  }
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const preparing = !!action && panelAction?.kind === 'renew' && !created;
  const payment = panelAction?.kind === 'payment' && panelAction.id !== createdPaymentId;
  const split = wide && !intakeOnly && !!action && !payment;
  const tabbed = !!action && !intakeOnly && !split;
  const showForm = preparing && (!tabbed || tab === 'renewal');
  const checking = !action && row.stage === 'prepare' && row.needs_checking;
  const reason = checking && (row.issues[0]?.message || row.note);
  const panelTitle = panelAction?.kind === 'draft' ? 'Saved draft' : payment ? 'Payment' :
    created && multipleCreated ? 'New enrollments' : 'New enrollment';
  const title = checking ? 'Check enrollment' : intakeOnly ? 'New enrollment' : tabbed ? row.student.student_name :
    preparing ? 'Renew enrollment' : row.stage === 'attention' && !firstAction ? 'Enrollment review' :
    action ? 'Enrollment renewal' : 'Enrollment details';
  const TaskIcon = payment ? CreditCard : panelAction?.kind === 'draft' ? FilePenLine : RefreshCw;
  const canRenew = allowPreparation && !created && ((row.origin !== 'payment' && row.origin !== 'legacy') || row.renewal_available === true)
    && !(row.stage === 'no_payment' && row.first_lesson_date === null);
  const knownIds = enrollments.map(item => item.enrollment_id);
  const previousIds = new Set([...knownIds, ...row.enrollment_ids]);
  const ids = [...new Set([...previousIds, ...createdIds, ...(enrollmentId ? [enrollmentId] : [])])];
  const detailTitle = created && enrollmentId ? createdIds.includes(enrollmentId) ? 'New enrollment' : previousIds.has(enrollmentId) ? 'Previous enrollment' : 'Enrollment details' : null;

  return <Modal isOpen persistent={busy || navigating} closeDisabled={busy || navigating} onClose={() => dismiss()}
    layer={layer} title={title} size="2xl" className={cn('h-[min(89dvh,54rem)] motion-safe:transition-[max-width] duration-200', split ? '!max-w-[60rem]' : '!max-w-[36rem]')}
    headerEnd={onNext && worklistSize !== 1 && <div className="ml-auto flex shrink-0 items-center gap-2 pl-2 sm:pr-2">
      {position && worklistSize && <span className="hidden min-[375px]:inline text-xs text-ink-subtle">{position} of {worklistSize}</span>}
      <Button size="sm" aria-label="Next student" loading={navigating} disabled={busy || navigating || !nextAvailable} onClick={nextStudent}>
        {wide ? 'Next student' : 'Next'} <ArrowRight size={14} aria-hidden />
      </Button>
    </div>}
    footer={(showForm || navigationError) && <div>
      {navigationError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{navigationError}</p>}
      {showForm && <fieldset disabled={busy || navigating} className="min-w-0"><div ref={setFooter} /></fieldset>}
    </div>}>
    <BillingDraftFocus fill trigger={trigger} suspended={!layer.isTopmost}>
      {reason && <div className="mb-3 flex max-h-[25%] shrink-0 items-start gap-2 overflow-y-auto rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
        <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0" />{reason}
      </div>}
      {showSuccess && <div ref={success} role="status" tabIndex={-1} className="mb-3 flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm font-medium text-green-800 outline-none dark:border-green-800 dark:bg-green-950 dark:text-green-200"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />{multipleCreated ? 'Enrollments created.' : 'Enrollment created.'}</div>}
      {tabbed && <div role="tablist" aria-label="Renewal workspace" className="mb-3 flex shrink-0 gap-1 rounded-lg border border-line bg-tint p-1">
        {([{ value: 'details', label: preparing ? 'Current' : 'Enrollment', icon: CalendarDays },
          { value: 'renewal', label: panelTitle, icon: TaskIcon }] as const).map(item =>
          <button type="button" role="tab" id={`${id}-${item.value}-tab`} aria-controls={`${id}-${item.value}-panel`}
            aria-selected={tab === item.value} disabled={busy || navigating} tabIndex={tab === item.value ? 0 : -1}
            key={item.value} onKeyDown={changeTab} onClick={() => setTab(item.value)}
            className={cn('flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md text-[13px] font-semibold motion-safe:transition-colors sm:text-sm',
              tab === item.value ? 'bg-accent-ink text-paper' : 'text-ink-subtle hover:bg-paper')}>
            <item.icon size={16} className="hidden min-[360px]:block" aria-hidden />{item.label}
          </button>)}
      </div>}
      <div key={row.key} className="flex min-h-0 flex-1 gap-4">
        {!intakeOnly && <div ref={details} tabIndex={-1} id={`${id}-details-panel`} role={tabbed ? 'tabpanel' : undefined}
          aria-labelledby={tabbed ? `${id}-details-tab` : undefined} hidden={tabbed && tab !== 'details'}
          className={cn('min-w-0 flex-1 flex-col outline-none', split && 'w-[22rem] flex-none', (!tabbed || tab === 'details') && 'flex')}>
          {detailTitle && <h3 className="mb-2 text-sm font-semibold">{detailTitle}</h3>}
          {ids.length > 1 && <Field label="Enrollment details" id={`${id}-enrollment`} className="mb-2"><Select value={enrollmentId ?? ''} disabled={busy} onChange={event => { choseEnrollment.current = true; setEnrollmentId(Number(event.target.value)); }}>{ids.map(value => {
            const item = enrollments.find(enrollment => enrollment.enrollment_id === value);
            return <option key={value} value={value}>{item ? `${item.weekday ?? 'Day to confirm'} ${item.time_slot ?? ''} @ ${item.location ?? ''}` : `Enrollment #${value}`}</option>;
          })}</Select></Field>}
          <div className="min-h-0 flex-1">
            {enrollmentId ? <EnrollmentDetailModal isOpen standalone={false} hideCloseButton renewalWorkspace
              headerLabel={split && !detailTitle ? "Current enrollment" : undefined}
              activePaymentId={panelAction?.kind === 'payment' ? panelAction.id : undefined}
              enrollmentId={enrollmentId} compact={split} onClose={() => dismiss()}
              showRenewalActions={row.origin === 'legacy'} onStatusChange={changed}
              onCreateBillingRenewal={canRenew && !preparing ? renew : undefined} onOpenBillingPayment={!allowPreparation ? undefined : paymentId => open({ kind: 'payment', id: paymentId })} />
              : <div className="space-y-3 rounded border border-line p-4"><p className="text-sm">No enrollment is available to open.</p>{canRenew && !preparing && <Button onClick={() => renew()}>Review renewal</Button>}</div>}
          </div>
        </div>}
        <AnimatePresence initial={false}>
          {action && <motion.section key="renewal-panel" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }}
            id={`${id}-renewal-panel`} role={tabbed ? 'tabpanel' : undefined} aria-labelledby={tabbed ? `${id}-renewal-tab` : `${id}-renewal-heading`}
            hidden={tabbed && tab !== 'renewal'} className={cn('min-h-0 min-w-0 flex-1 flex-col', split && 'rounded-lg border border-line bg-paper',
              (!tabbed || tab === 'renewal') && 'flex')}>
            <div className={split ? 'flex items-center justify-between gap-2 border-b border-line px-4 py-3' : 'sr-only'}>
              <h3 ref={heading} tabIndex={-1} id={`${id}-renewal-heading`} className="font-semibold outline-none">{panelTitle}</h3>
              {split && !preparing && <Button variant="quiet" size="sm" aria-label="Close renewal panel" disabled={busy || navigating} onClick={() => dismiss(true)}><X size={16} aria-hidden /></Button>}
            </div>
            <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', split && 'p-4')} onChangeCapture={event => {
              const target = event.target as HTMLInputElement;
              if (!target.readOnly && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) setDirty(true);
            }}><EnrollmentFooter.Provider value={showForm ? footer : null}><BillingRenewalPanel key={action.kind === 'renew' ? 'renew' : `${action.kind}:${action.id}`} row={row} initialAction={action} onChanged={changed} onCreated={enrollmentCreated} onOpenEnrollment={openEnrollment} onActionChange={setPanelAction} onBusyChange={setBusy} /></EnrollmentFooter.Provider></div>
          </motion.section>}
        </AnimatePresence>
      </div>
      <div className="mt-2 flex shrink-0 justify-end border-t border-line pt-1">
        <Link ref={journeyLink} aria-disabled={busy || navigating} tabIndex={busy || navigating ? -1 : undefined} onClick={event => {
          if (busy || navigating) event.preventDefault();
          else if (dirty && !allowLeave.current && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            setConfirmJourney(true);
          }
        }} href={intakeOnly ? row.action_url : `/billing/students/${row.student.id}`} className={buttonClasses({ size: 'sm', variant: 'quiet' })}><Route className="h-4 w-4" aria-hidden="true" />Payment journey</Link>
      </div>
      <ConfirmDialog isOpen={!!replacement} title="Leave these changes?" message="Switching tasks will discard your unsaved changes."
        confirmText="Discard and continue" cancelText="Keep editing" onCancel={() => setReplacement(null)}
        onConfirm={() => { if (replacement) open(replacement, true); setReplacement(null); }} />
      <ConfirmDialog isOpen={confirmJourney} title="Leave these changes?" message="Opening Payment journey will discard unsaved changes to this renewal."
        confirmText="Discard and continue" cancelText="Keep editing" onCancel={() => setConfirmJourney(false)}
        onConfirm={() => {
          setConfirmJourney(false);
          allowLeave.current = true;
          journeyLink.current?.click();
          allowLeave.current = false;
        }} />
      <ConfirmDialog isOpen={!!leave} title="Leave these changes?"
        message={leave === 'next' ? 'Your unsaved changes will be discarded when you open the next student.' : 'Closing will discard your unsaved changes.'}
        confirmText="Discard and continue" cancelText="Keep editing" onCancel={() => setLeave(null)}
        onConfirm={() => {
          setLeave(null);
          if (busy || navigating) return;
          if (leave === 'next') onNext?.();
          else if (leave === 'panel') { setDirty(false); closePanel(); }
          else onClose();
        }} />
    </BillingDraftFocus>
  </Modal>;
}
