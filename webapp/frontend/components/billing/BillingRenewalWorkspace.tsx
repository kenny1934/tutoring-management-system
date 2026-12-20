'use client';

import { EnrollmentFooter } from './EnrollmentFooter';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import Link from 'next/link';
import { useSWRConfig } from 'swr';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CheckCircle2, Route, X } from 'lucide-react';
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
  const [confirmNext, setConfirmNext] = useState(false);
  function nextStudent() {
    if (busy || navigating || !nextAvailable) return;
    if (dirty) setConfirmNext(true);
    else onNext?.();
  }
  const [created, setCreated] = useState(false);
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
    setBusy(false); setDirty(false); setConfirmNext(false);
    setCreated(false); setCreatedIds([]); setShowSuccess(false); setMultipleCreated(false);
  }
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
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

  function open(next: BillingRenewalAction) { if (busy) return; setAction(next); setPanelAction(next); setTab('renewal'); }
  function renew() {
    if (busy) return;
    if (created) return;
    if (action?.kind === 'renew' || action?.kind === 'draft') { setTab('renewal'); return; }
    open(row.origin === 'draft' && row.draft_id ? { kind: 'draft', id: row.draft_id } : { kind: 'renew' });
  }
  function closePanel() {
    if (busy) return;
    setAction(null); setTab('details');
    requestAnimationFrame(() => {
      const controls = [...(details.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      (controls.find(button => button.textContent?.trim() === 'Renew') ?? controls.find(button => button.textContent?.includes('Open payment')) ?? details.current)?.focus();
    });
  }
  function openEnrollment(next: number) { if (busy) return; setEnrollmentId(next); setTab('details'); }
  function enrollmentCreated(payment: BillingPaymentDetail) {
    setCreated(true);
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
  const showForm = preparing && (wide || intakeOnly || tab === 'renewal');
  const panelTitle = panelAction?.kind === 'payment' ? created ? multipleCreated ? 'New enrollments' : 'New enrollment' : 'Payment' : panelAction?.kind === 'draft' ? 'Saved draft' : wide ? 'New enrollment' : 'Renew enrollment';
  const canRenew = allowPreparation && !created && ((row.origin !== 'payment' && row.origin !== 'legacy') || row.renewal_available === true)
    && !(row.stage === 'no_payment' && row.first_lesson_date === null);
  const knownIds = enrollments.map(item => item.enrollment_id);
  const previousIds = new Set([...knownIds, ...row.enrollment_ids]);
  const ids = [...new Set([...previousIds, ...createdIds, ...(enrollmentId ? [enrollmentId] : [])])];
  const detailTitle = created && enrollmentId ? createdIds.includes(enrollmentId) ? 'New enrollment' : previousIds.has(enrollmentId) ? 'Previous enrollment' : 'Enrollment details' : null;

  return <Modal isOpen persistent={busy || navigating} onClose={() => { if (!busy && !navigating) onClose(); }} layer={layer} headerEnd={preparing && onNext && <div className="ml-auto flex shrink-0 items-center gap-2">
      <span className="text-xs text-ink-subtle">{position} of {worklistSize}</span>
      <Button size="sm" aria-label="Next student" loading={navigating} disabled={busy || navigating || !nextAvailable} onClick={nextStudent}>
        {wide ? 'Next student' : 'Next'} <ArrowRight size={14} aria-hidden />
      </Button>
    </div>}
    title={preparing && !intakeOnly ? wide ? 'Renew enrollment' : row.student.student_name : row.stage === 'attention' && !firstAction ? 'Enrollment review' : intakeOnly ? 'New enrollment' : 'Enrollment renewal'} size={action && !intakeOnly ? '2xl' : 'lg'} className={cn('transition-[max-width] duration-200', preparing && 'h-[min(92dvh,64rem)]', action && !intakeOnly ? 'lg:!max-w-[60rem]' : '!max-w-[36rem]')}
    footer={preparing ? (showForm || navigationError) && <div>
      {navigationError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{navigationError}</p>}
      <fieldset disabled={busy || navigating} className="min-w-0" hidden={!showForm}><div ref={setFooter} /></fieldset>
    </div> : onNext && <div className="w-full space-y-2">
      {navigationError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{navigationError}</p>}
      <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{row.student.student_name}</p><p className="text-xs text-ink-subtle">Student {position} of {worklistSize}</p></div>
        <Button size="sm" className="shrink-0" icon={ArrowRight} loading={navigating} disabled={busy || navigating || !nextAvailable} onClick={nextStudent}>Next student</Button>
      </div>
    </div>}>
    <BillingDraftFocus fill={preparing} trigger={trigger} suspended={!layer.isTopmost}>
      {showSuccess && <div ref={success} role="status" tabIndex={-1} className="mb-3 flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm font-medium text-green-800 outline-none dark:border-green-800 dark:bg-green-950 dark:text-green-200"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />{multipleCreated ? 'Enrollments created.' : 'Enrollment created.'}</div>}
      {action && !wide && !intakeOnly && <div role="tablist" aria-label="Renewal workspace" className="mb-3 flex gap-4 border-b border-line">
        {([{ value: 'details', label: 'Details' }, { value: 'renewal', label: panelTitle }] as const).map(item => <button type="button" role="tab" id={`${id}-${item.value}-tab`} aria-controls={`${id}-${item.value}-panel`} aria-selected={tab === item.value} disabled={busy} tabIndex={tab === item.value ? 0 : -1} key={item.value} onKeyDown={changeTab} onClick={() => setTab(item.value)} className={cn('border-b-2 pb-2 text-sm font-medium', tab === item.value ? 'border-primary text-accent-ink' : 'border-transparent text-ink-subtle')}>{item.label}</button>)}
      </div>}
      <div key={row.key} className={cn("flex min-h-0 gap-4", preparing ? "flex-1" : "h-[min(70dvh,52rem)]")}>
        {!intakeOnly && <div ref={details} tabIndex={-1} id={`${id}-details-panel`} role={!wide && action ? 'tabpanel' : undefined} aria-labelledby={!wide && action ? `${id}-details-tab` : undefined} hidden={!!action && !wide && tab !== 'details'} className={cn('min-w-0 flex-1 flex-col outline-none', wide && action && 'lg:w-[22rem] lg:flex-none', (!action || wide || tab === 'details') && 'flex')}>
          {detailTitle && <h3 className="mb-2 text-sm font-semibold">{detailTitle}</h3>}
          {ids.length > 1 && <Field label="Enrollment details" id={`${id}-enrollment`} className="mb-2"><Select value={enrollmentId ?? ''} disabled={busy} onChange={event => setEnrollmentId(Number(event.target.value))}>{ids.map(value => {
            const item = enrollments.find(enrollment => enrollment.enrollment_id === value);
            return <option key={value} value={value}>{item ? `${item.weekday ?? 'Day to confirm'} ${item.time_slot ?? ''} @ ${item.location ?? ''}` : `Enrollment #${value}`}</option>;
          })}</Select></Field>}
          <div className="min-h-0 flex-1">
            {enrollmentId ? <EnrollmentDetailModal isOpen standalone={false} hideCloseButton headerLabel={preparing && wide ? "Current enrollment" : undefined} enrollmentId={enrollmentId} compact={wide && !!action} onClose={onClose}
              showRenewalActions={row.origin === 'legacy'} onStatusChange={changed}
              onCreateBillingRenewal={canRenew && !preparing ? renew : undefined} onOpenBillingPayment={!allowPreparation ? undefined : paymentId => open({ kind: 'payment', id: paymentId })} />
              : <div className="space-y-3 rounded border border-line p-4"><p className="text-sm">No enrollment is available to open.</p>{canRenew && !preparing && <Button onClick={renew}>Review renewal</Button>}</div>}
          </div>
        </div>}
        <AnimatePresence initial={false}>
          {action && <motion.section key="renewal-panel" initial={{ opacity: 0, x: wide ? 24 : 0 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: wide ? 24 : 0 }} transition={{ duration: 0.18 }} id={`${id}-renewal-panel`} role={!wide && !intakeOnly ? 'tabpanel' : undefined} aria-labelledby={!wide && !intakeOnly ? `${id}-renewal-tab` : `${id}-renewal-heading`} hidden={!wide && !intakeOnly && tab !== 'renewal'} className={cn('min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-line bg-paper lg:max-w-[34rem]', (intakeOnly || wide || tab === 'renewal') && 'flex')}>
            <div className={preparing && (!wide || intakeOnly) ? "sr-only" : "flex items-center justify-between gap-2 border-b border-line px-3 py-2"}><h3 ref={heading} tabIndex={-1} id={`${id}-renewal-heading`} className="font-semibold outline-none!">{panelTitle}</h3>{!preparing && <Button variant="quiet" size="sm" aria-label="Close renewal panel" disabled={busy} onClick={intakeOnly ? onClose : closePanel}><X className="h-4 w-4" aria-hidden="true" /></Button>}</div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4" onChangeCapture={event => {
              const target = event.target as HTMLInputElement;
              if (!target.readOnly && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) setDirty(true);
            }}><EnrollmentFooter.Provider value={showForm ? footer : null}><BillingRenewalPanel key={action.kind === 'renew' ? 'renew' : `${action.kind}:${action.id}`} row={row} initialAction={action} onChanged={changed} onCreated={enrollmentCreated} onOpenEnrollment={openEnrollment} onActionChange={setPanelAction} onBusyChange={setBusy} /></EnrollmentFooter.Provider></div>
          </motion.section>}
        </AnimatePresence>
      </div>
      <div className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        {action && !preparing && !wide && !intakeOnly ? <Button size="sm" variant="quiet" icon={ArrowLeft} disabled={busy} onClick={() => setTab(tab === 'details' ? 'renewal' : 'details')}>{tab === 'details' ? panelTitle : 'Enrollment details'}</Button> : <span />}
        <Link ref={journeyLink} aria-disabled={busy || navigating} tabIndex={busy || navigating ? -1 : undefined} onClick={event => {
          if (busy || navigating) event.preventDefault();
          else if (dirty && !allowLeave.current && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            setConfirmJourney(true);
          }
        }} href={intakeOnly ? row.action_url : `/billing/students/${row.student.id}`} className={buttonClasses({ size: 'sm', variant: 'quiet' })}><Route className="h-4 w-4" aria-hidden="true" />Payment journey</Link>
      </div>
      <ConfirmDialog isOpen={confirmJourney} title="Leave these changes?" message="Opening Payment journey will discard unsaved changes to this renewal."
        confirmText="Discard and continue" cancelText="Keep editing" onCancel={() => setConfirmJourney(false)}
        onConfirm={() => {
          setConfirmJourney(false);
          allowLeave.current = true;
          journeyLink.current?.click();
          allowLeave.current = false;
        }} />
      <ConfirmDialog isOpen={confirmNext} title="Leave these changes?" message="Your unsaved changes will be discarded when you open the next student." confirmText="Discard and continue" cancelText="Keep editing" onCancel={() => setConfirmNext(false)} onConfirm={() => { setConfirmNext(false); onNext?.(); }} />
    </BillingDraftFocus>
  </Modal>;
}
