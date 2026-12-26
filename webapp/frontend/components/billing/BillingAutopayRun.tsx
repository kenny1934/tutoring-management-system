'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useJourneySource } from './journey-navigation';
import { useSearchParams } from 'next/navigation';
import useSWR, { useSWRConfig } from 'swr';
import { autoUpdate, flip, FloatingPortal, offset, shift, useClick, useDismiss, useFloating, useFocus, useHover, useInteractions, useRole } from '@floating-ui/react';
import { AlertCircle, CheckCircle2, ChevronRight, ClipboardList, FilePenLine, FileSpreadsheet, Info, Landmark, ReceiptText, RefreshCw, SkipForward, XCircle } from 'lucide-react';
import { Badge, Button, Field, IconButton, Input, PageHeader, Select, buttonClasses } from '@/components/controls';
import { PageSurface } from '@/components/layout/PageSurface';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { Modal } from '@/components/ui/modal';
import { useAuth } from '@/contexts/AuthContext';
import { useLocation } from '@/contexts/LocationContext';
import { billingToday } from '@/lib/billing-clock';
import { bankRunStatus } from '@/lib/billing-bank-runs';
import { billingAPI } from '@/lib/billing-api';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { useDebouncedValue, usePageTitle, useVisibilityAwareInterval } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import type { BillingAutopayRow, BillingAutopayStage, BillingBankRunSummary, BillingQueueRow } from '@/types/billing';
import { BillingDraftFocus, billingDraftAuthScope } from './BillingDraftReview';
import { BillingPayments } from './BillingPayments';
import { BillingChecks } from './BillingChecks';
import { BillingRenewalWorkspace } from './BillingRenewalWorkspace';
import type { BillingRenewalAction } from './BillingRenewalPanel';
import { BillingPaymentSettings } from './BillingPaymentSettings';
import type { BankPaymentTarget } from './BankRunFooter';
import { BillingBankFileDialog } from './BillingAutopayExport';

const STAGES = [
  { value: 'ready', label: 'Ready', icon: CheckCircle2, colour: 'text-green-700 dark:text-green-400', help: 'Enrollments are confirmed and bank authorisation is ready. Suggested notice and debit dates do not prevent collection.' },
  { value: 'attention', label: 'Needs attention', icon: AlertCircle, colour: 'text-amber-700 dark:text-amber-400', help: 'A payment or enrollment needs checking. See the reason on each row.' },
  { value: 'prepare', label: 'To prepare', icon: ClipboardList, colour: 'text-blue-700 dark:text-blue-400', help: 'Review and create enrollments here. Saved drafts stay here until confirmed.' },
  { value: 'skipped', label: 'Skipped', icon: SkipForward, colour: 'text-ink-subtle', help: 'Skipped payments are excluded from Autopay. Check unpaid manual payments.' },
] as const;

function AutopayStageTab({ item, selected, count, id, onSelect, onKeyDown }: {
  item: typeof STAGES[number]; selected: boolean; count?: number; id: string;
  onSelect: () => void; onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open, onOpenChange: setOpen, placement: 'top', strategy: 'fixed', whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip(), shift({ padding: 8 })],
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, { delay: { open: 250, close: 100 } }),
    useFocus(context), useClick(context, { ignoreMouse: true }), useDismiss(context), useRole(context, { role: 'tooltip' }),
  ]);
  return <>
    <button ref={refs.setReference} {...getReferenceProps({ onClick: onSelect, onKeyDown })} id={`${id}-${item.value}-tab`} type="button" role="tab" aria-controls={`${id}-panel`} aria-selected={selected} tabIndex={selected ? 0 : -1}
      className={cn('flex min-h-11 min-w-0 items-center gap-1.5 border-b-2 px-2 py-2 text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-3', selected ? 'border-accent-ink bg-accent-ink/10 font-semibold text-accent-ink' : 'border-transparent hover:bg-tint')}>
      <item.icon className={cn('hidden size-4 shrink-0 sm:block', item.colour)} aria-hidden="true" />
      {item.label}{' '}
      {count !== undefined && <span className="ml-auto font-semibold tabular-nums">{count}</span>}
    </button>
    {open && <FloatingPortal><div ref={refs.setFloating} {...getFloatingProps()} style={floatingStyles}
      className="z-[100] w-max max-w-[220px] rounded-md bg-[#3d3628] px-3 py-1.5 text-left text-xs font-normal leading-relaxed text-white shadow-lg dark:bg-[#fef9f3] dark:text-[#3d3628]">{item.help}</div></FloatingPortal>}
  </>;
}

const EMPTY: Record<BillingAutopayStage, string> = {
  ready: 'No payments are ready for this collection.',
  attention: 'No autopay payments need attention.',
  prepare: 'No autopay enrollments need preparing.',
  skipped: 'No students are skipped for this collection.',
};

function validMonth(value: string) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(value); }
function localMonth() {
  return billingToday().slice(0, 7);
}
function monthLabel(value: string) { return new Date(`${value}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }); }
function dates(from?: string | null, through?: string | null) {
  return from && through ? `${formatShortDate(from)} to ${formatShortDate(through)}` : 'Dates to confirm';
}
function amountLabel(row: BillingAutopayRow) {
  if (row.total_fee != null) return formatMOP(row.total_fee, 0);
  return row.stage === 'skipped' ? 'No debit' : 'To confirm';
}

export function BillingAutopayEntry() {
  const params = useSearchParams();
  const month = params.get('collection_month') || '';
  return <BillingAutopayRun key={month || 'default'} initialCollectionMonth={month} />;
}

const AUTOPAY_COLUMNS = 'lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7rem_minmax(0,1.25fr)_11rem]';

function onlyAuthorisation(row: BillingAutopayRow) {
  return row.stage === 'attention' && row.recorded_payment_method === 'autopay' && !row.mandate_ready && row.reasons.length > 0 && row.reasons.every(reason => reason.code === 'MANDATE_NOT_READY');
}

const BANK_FOLLOW_UP = { prepared: 'File saved', awaiting_results: 'Awaiting bank results', rejected: 'Rejected', review: 'Needs review', record_payment: 'Ready to record', recorded: 'Recorded' };

const rowActionStyle = 'min-h-9 bg-accent-ink/10 text-accent-ink hover:bg-accent-ink/20 dark:text-accent-ink';

function renewalLabel(row: BillingAutopayRow) {
  return row.draft_id ? 'Continue renewal' : 'Renew enrollment';
}

function stageStatus(row: BillingAutopayRow) {
  if (row.stage === 'prepare') {
    return row.draft_id
      ? { label: 'Draft', tone: 'info', icon: FilePenLine, codes: ['DRAFT_NOT_CONFIRMED'] } as const
      : { label: 'Not started', tone: 'neutral', icon: ClipboardList, codes: ['ENROLLMENT_NOT_PREPARED', 'CREATE_ENROLLMENT'] } as const;
  }
  if (row.stage !== 'skipped') return null;
  if (row.payment_status === 'Paid') {
    return { label: 'Paid', tone: 'success', icon: CheckCircle2, codes: ['ALREADY_PAID', 'PAID', 'PREPAID'] } as const;
  }
  if (row.payment_status === 'Cancelled') {
    return { label: 'Cancelled', tone: 'neutral', icon: XCircle, codes: ['CANCELLED'] } as const;
  }
  if (row.payment_status === 'Pending Payment' && row.collection?.method === 'manual') {
    return { manualUnpaid: true, label: 'Unpaid', tone: 'warning', icon: AlertCircle, codes: ['MANUAL_COLLECTION'] } as const;
  }
  // Legacy coverage can include waived lessons without a CSM payment.
  if (!row.payment_id && row.reasons.some(reason => reason.code === 'PREPAID')) {
    return { label: 'Lessons covered', tone: 'success', icon: CheckCircle2, codes: ['PREPAID'] } as const;
  }
  return null;
}

function rejectedPayment(row: BillingAutopayRow): BankPaymentTarget | undefined {
  if (row.bank_run?.follow_up === 'rejected' && row.payment_id && row.payment_status === 'Pending Payment') {
    return {runId: row.bank_run.id, paymentId: row.payment_id, studentId: row.student.id};
  }
}

function AutopayRow({ row, onOpen, onOpenRun, onAuthorisation, onPrepare, onReview }: { row: BillingAutopayRow; onOpen: (trigger: HTMLButtonElement) => void; onOpenRun?: (trigger: HTMLButtonElement) => void; onAuthorisation?: (trigger: HTMLButtonElement) => void; onPrepare?: (trigger: HTMLButtonElement) => void; onReview?: (trigger: HTMLButtonElement) => void }) {
  const student = row.student;
  const estimated = row.amount_basis === 'estimate';
  const method = row.collection?.method ?? row.recorded_payment_method ?? null;
  const bank = row.bank_run;
  const bankLabel = bank && BANK_FOLLOW_UP[bank.follow_up];
  const ready = !bank && row.stage === 'ready';
  const status = stageStatus(row);
  const manualUnpaid = status && 'manualUnpaid' in status;
  const manualDue = manualUnpaid ? row.collection?.due_before_lesson : null;
  const checks = new Set<string>();
  if (bank && (bank.follow_up === 'review' || bank.follow_up === 'rejected') && bank.reason && bank.reason !== bankLabel) {
    checks.add(bank.reason);
  }
  for (const reason of row.reasons) {
    if (status?.codes.some(code => code === reason.code)) continue;
    if (row.stage === 'prepare' && reason.code === 'MANUAL_COLLECTION' && method === 'manual') continue;
    if (reason.code === 'READY' && (bank || ready)) continue;
    if (reason.label === bankLabel || (bank && reason.label === bank.reason)) continue;
    if (reason.code === 'MANDATE_NOT_READY' && onAuthorisation) checks.add('Bank authorisation required');
    else if (reason.code === 'OUTSTANDING_PAYMENT' && onOpenRun && !bank) checks.add('Earlier Autopay fee unpaid');
    else checks.add(reason.label);
  }
  if (!bank && !ready && !status && !checks.size) checks.add('Review details');
  // Details already offers enrollment review or preparation before the bank file.
  const action = onAuthorisation && !onReview && !onPrepare ? { label: 'Record authorisation', open: onAuthorisation, icon: Landmark }
    : onOpenRun && rejectedPayment(row) ? { label: 'Review payment', open: onOpenRun, icon: ReceiptText }
    : onOpenRun && (bank || row.stage === 'attention') ? { label: 'Open bank file', open: onOpenRun, icon: Landmark }
    : onReview ? { label: 'Review enrollment', open: onReview, icon: ClipboardList }
    : onPrepare ? { label: renewalLabel(row), open: onPrepare, icon: ClipboardList }
    : null;
  const paymentLink = !action && !bank && manualUnpaid && row.payment_id
    ? `/billing/students/${student.id}?view=payments&payment=${encodeURIComponent(row.payment_id)}` : null;
  const inlineStatus = (ready || status) && !bank && !manualDue && !checks.size;
  const detailsLabel = `Details for ${student.student_name}`;
  return <article aria-label={`${student.student_name} autopay`} className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-3 border-t border-line px-3 py-3 first:border-t-0 sm:px-4 lg:items-center', AUTOPAY_COLUMNS)}>
    <div className="col-span-2 min-w-0 space-y-1.5 lg:col-span-1">
      <StudentInfoBadges nameHref={`/students/${student.id}`} student={{ student_name: student.student_name, school_student_id: student.school_student_id ?? undefined, home_location: student.home_location ?? undefined, grade: student.grade ?? undefined, lang_stream: student.lang_stream ?? undefined, school: student.school ?? undefined }} showLocationPrefix />
      <div className="flex items-center gap-2">
        <PaymentMethodBadge method={method} />
        {(action || paymentLink) && <IconButton size="sm" icon={Info} label={detailsLabel} title="Payment details" onClick={event => onOpen(event.currentTarget)} />}
      </div>
    </div>
    <div className="min-w-0 text-xs"><span className="text-ink-subtle lg:hidden">Lessons: </span><span>{dates(row.coverage_from, row.coverage_through)}</span>{row.lesson_count != null && <p className="mt-1 text-ink-subtle">{plural(row.lesson_count, 'session')}</p>}</div>
    <div className="text-right text-sm font-semibold tabular-nums">{amountLabel(row)}{rejectedPayment(row) && <p className="mt-0.5 text-xs font-medium text-ink-subtle">Unpaid</p>}{row.payment_status === 'Paid' && row.stage !== 'skipped' ? <p className="mt-0.5 text-[11px] font-normal text-green-700 dark:text-green-400">Paid</p> : estimated && <p className="mt-0.5 text-[11px] font-normal text-ink-subtle">{row.origin === 'projection' ? 'Est. tuition' : 'Draft amount'}</p>}</div>
    <div className={inlineStatus ? 'col-span-2 flex flex-wrap items-center justify-between gap-2 lg:contents' : 'contents'}>
      <div className={cn('min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]', inlineStatus ? 'self-center' : 'col-span-2 lg:col-span-1')}>
        {status && <Badge tone={status.tone} className="text-xs"><status.icon className="size-3.5" aria-hidden />{status.label}</Badge>}
        {manualDue && <p>Due before {formatShortDate(manualDue)}</p>}
        {ready && <Badge tone="success"><CheckCircle2 className="size-3.5" aria-hidden />Ready</Badge>}
        {bank && <Badge tone={bank.follow_up === 'review' || bank.follow_up === 'rejected' ? 'warning' : bank.follow_up === 'recorded' ? 'success' : 'neutral'}>{bankLabel}</Badge>}
        {[...checks].map(label => <div key={label} className="flex items-start gap-1.5">
          {row.stage === 'attention' && !bank && <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />}
          <span>{label}</span>
        </div>)}
      </div>
      <div className={cn('flex justify-end', !inlineStatus && 'col-span-2 lg:col-span-1')}>
        {action ? <Button size="sm" variant="quiet" className={rowActionStyle}
          onClick={event => action.open(event.currentTarget)} aria-label={`${action.label} for ${student.student_name}`}>
          <action.icon className={cn("size-4", row.stage === "prepare" && "hidden min-[360px]:block")} aria-hidden />{action.label}
        </Button> : paymentLink ? <Link href={paymentLink} aria-label={`Open payment for ${student.student_name}`}
          className={cn(buttonClasses({ size: 'sm', variant: 'quiet' }), rowActionStyle)}>
          <ReceiptText className="size-4" aria-hidden />Open payment
        </Link> : <Button size="sm" variant="quiet" onClick={event => onOpen(event.currentTarget)} aria-label={detailsLabel}>
          Details<ChevronRight className="size-4" aria-hidden />
        </Button>}
      </div>
    </div>
  </article>;
}

function AutopayDetails({ row, trigger, onClose, checking, checkError, onRetry, authorisationOpen, preferencesAvailable, canEditAuthorisation, onSaved, onOpenRun, onPrepare, onReview, onRecordsChanged }: {
  row: BillingAutopayRow; trigger: React.RefObject<HTMLButtonElement | null>; onClose: () => void;
  checking: boolean; checkError?: string; onRetry: () => void; authorisationOpen?: boolean;
  preferencesAvailable: boolean; canEditAuthorisation: boolean; onSaved: () => void;
  onOpenRun?: (trigger: HTMLButtonElement) => void;
  onPrepare?: (trigger: HTMLButtonElement) => void;
  onReview?: (trigger: HTMLButtonElement) => void;
  onRecordsChanged: () => void;
}) {
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [authorisationBusy, setAuthorisationBusy] = useState(false);
  const [editingAuthorisation, setEditingAuthorisation] = useState(authorisationOpen);
  const busy = paymentBusy || authorisationBusy;
  const hasPayment = row.origin === 'payment' && !!row.payment_id;
  const unverified = checking || !!checkError;
  const draft = row.stage === 'prepare' && !!row.draft_id;
  const reasons = row.reasons.filter(reason =>
    !(draft && reason.code === 'DRAFT_NOT_CONFIRMED') &&
    !(hasPayment && ['READY', 'PAID', 'ALREADY_PAID'].includes(reason.code)) &&
    !(reason.code === 'MANDATE_NOT_READY' && row.recorded_payment_method === 'autopay' && !row.mandate_ready)
  );
  const authorisationBlocked = row.stage === 'attention' && row.recorded_payment_method === 'autopay' &&
    !row.mandate_ready && row.reasons.some(reason => reason.code === 'MANDATE_NOT_READY');
  const next = onReview ? { label: 'Review enrollment', open: onReview }
    : onPrepare ? { label: renewalLabel(row), open: onPrepare }
    : onOpenRun ? { label: rejectedPayment(row) ? 'Review payment' : 'Bank file & results', open: onOpenRun } : null;
  const showPlan = !hasPayment && !onlyAuthorisation(row);
  const footer = !unverified && !(editingAuthorisation && row.recorded_payment_method === 'autopay') &&
    (next || showPlan) && <div className="flex justify-end">
      {next ? <Button size="sm" variant={authorisationBlocked && canEditAuthorisation ? 'secondary' : 'primary'} disabled={busy} onClick={event => next.open(event.currentTarget)}>
        {next.label}<ChevronRight className="size-3.5" aria-hidden />
      </Button> : <Link aria-disabled={busy} tabIndex={busy ? -1 : undefined} onClick={event => { if (busy) event.preventDefault(); }}
        href={row.action_url || `/billing/students/${row.student.id}`} className={buttonClasses({ size: 'sm', variant: 'secondary' })}>
        Payment journey<ChevronRight className="size-3.5" aria-hidden />
      </Link>}
    </div>;
  return <Modal isOpen footer={footer} title={hasPayment ? 'Payment' : 'Autopay details'} size={hasPayment ? 'lg' : 'md'} persistent={busy} onClose={() => { if (!busy) onClose(); }}>
    <BillingDraftFocus trigger={trigger}>
      {unverified && <div className="space-y-2 text-sm" role={checkError ? 'alert' : 'status'}><p>{checkError || 'Checking collection…'}</p>{checkError && <Button size="sm" onClick={onRetry}>Retry collection</Button>}</div>}
      {/* Preserve the viewer during a refresh so an in-flight read or copy can finish. */}
      <div className="space-y-4" hidden={unverified} inert={unverified}>
        <div className="flex flex-wrap items-center justify-between gap-2"><StudentInfoBadges nameHref={`/students/${row.student.id}`} student={{ student_name: row.student.student_name, school_student_id: row.student.school_student_id ?? undefined, home_location: row.student.home_location ?? undefined }} showLocationPrefix />{!hasPayment && <PaymentMethodBadge method={row.collection?.method ?? row.recorded_payment_method ?? null} />}{draft ? <Badge tone="info"><FilePenLine className="size-3.5" aria-hidden />Draft</Badge> : <Badge tone={row.stage === 'ready' ? 'success' : row.stage === 'attention' ? 'warning' : 'neutral'}>{row.stage === 'ready' ? 'Autopay ready' : STAGES.find(stage => stage.value === row.stage)?.label}</Badge>}</div>
        {row.issues?.length ? <BillingChecks issues={row.issues} presentation="attention" studentId={row.student.id} representedByControls={row.recorded_payment_method === 'autopay' && !row.mandate_ready ? ['MANDATE_NOT_READY'] : []} onRecordsChanged={onRecordsChanged} recordsDisabled={busy || unverified} /> : reasons.length > 0 && <ul className="space-y-1 text-sm">{reasons.map((reason, index) => <li key={`${reason.code}:${index}`}>{reason.label}</li>)}</ul>}
        {row.recorded_payment_method === 'autopay' && <BillingPaymentSettings studentId={row.student.id} studentName={row.student.student_name} presentation="authorisation-inline" authorisationBlocked={authorisationBlocked} initialAuthorisationOpen={authorisationOpen} onAuthorisationOpenChange={setEditingAuthorisation} recordedMethod={row.recorded_payment_method} mandateReady={row.mandate_ready} storageAvailable={preferencesAvailable} canWrite={canEditAuthorisation && !unverified} onSaved={onSaved} onBusyChange={setAuthorisationBusy} />}
        {hasPayment ? <BillingPayments key={row.payment_id} inline presentation="autopay" studentId={row.student.id} initialPaymentId={row.payment_id} canWrite={false} onChanged={() => {}} onBusyChange={setPaymentBusy} /> : <>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm"><dt className="text-ink-subtle">Lessons</dt><dd>{dates(row.coverage_from, row.coverage_through)}{row.lesson_count != null && <span className="mt-1 block text-xs">{plural(row.lesson_count, 'session')}</span>}</dd><dt className="text-ink-subtle">{row.amount_basis === 'estimate' ? row.origin === 'projection' ? 'Est. tuition' : 'Draft amount' : 'Amount'}</dt><dd>{amountLabel(row)}</dd></dl>
          {row.amount_basis === 'estimate' && <p className="text-xs text-ink-subtle">Confirm the amount when reviewing the enrollment.</p>}
        </>}
        {row.collection && <dl className={cn("grid gap-2 border-t border-line pt-3 text-xs", !hasPayment && "sm:grid-cols-2")}><div><dt className="text-ink-subtle">Suggested notice</dt><dd className="mt-1">{dates(row.collection.notice_from, row.collection.notice_to)}</dd></div>{!hasPayment && <div><dt className="text-ink-subtle">{row.collection.method === 'autopay' ? 'Suggested bank debit' : 'Manual payment due'}</dt><dd className="mt-1">{row.collection.method === 'autopay' ? dates(row.collection.debit_from, row.collection.debit_to) : formatShortDate(row.collection.due_before_lesson)}</dd></div>}</dl>}
      </div>
    </BillingDraftFocus>
  </Modal>;
}

function nextBankAction(run: BillingBankRunSummary) {
  if (!run.submitted_at) return 'Confirm upload';
  if (!run.latest_import_id) return 'Import results';
  return run.status === 'needs_attention' ? 'Check results' : 'Review payments';
}

export function BillingAutopayRun({ initialCollectionMonth = '' }: { initialCollectionMonth?: string }) {
  usePageTitle('Autopay');
  const auth = useAuth();
  const { mutate: refreshCache } = useSWRConfig();
  const { selectedLocation, setSelectedLocation, locations } = useLocation();
  const branches = [...new Set((locations || []).filter(value => value !== 'Various' && value !== 'All Locations'))];
  const branch = branches.includes(selectedLocation) ? selectedLocation : 'All Locations';
  const location = branch === 'All Locations' ? undefined : branch;
  const enabled = !!auth.user && !auth.isLoading && auth.canViewAdminPages;
  const journey = useJourneySource('auto', JSON.stringify([billingDraftAuthScope(auth), selectedLocation]));
  const [month, setMonth] = useState(journey.saved?.month ?? initialCollectionMonth);
  const [stage, setStage] = useState<BillingAutopayStage>(journey.saved?.stage ?? 'ready');
  const [search, setSearch] = useState(journey.saved?.search ?? '');
  const debouncedSearch = useDebouncedValue(search, 250).trim();
  const searchPending = search.trim() !== debouncedSearch;
  const options = useSWR(enabled ? 'billing-preview-options' : null, billingAPI.options);
  const firstMonth = options.data?.autopay_first_collection_month || '';
  const lastMonth = options.data?.autopay_last_collection_month || '';
  const rangeReady = !!firstMonth && !!lastMonth && validMonth(firstMonth) && validMonth(lastMonth) && firstMonth <= lastMonth;
  const defaultMonth = rangeReady ? [firstMonth, localMonth(), lastMonth].sort()[1] : '';
  const requestedMonth = month || defaultMonth;
  const monthError = rangeReady && (!validMonth(requestedMonth) || requestedMonth < firstMonth || requestedMonth > lastMonth)
    ? `Choose a collection month from ${monthLabel(firstMonth)} to ${monthLabel(lastMonth)}.` : null;
  const scope = JSON.stringify([billingDraftAuthScope(auth), location, requestedMonth, stage, debouncedSearch]);
  const [page, setPage] = useState(journey.saved?.page ?? { scope: '', offset: 0 });
  const offset = page.scope === scope ? page.offset : 0;
  const refreshInterval = useVisibilityAwareInterval(60000);
  const limit = 25;
  const state = useSWR(enabled && rangeReady && !monthError ? ['billing-autopay', scope, offset] : null,
    () => billingAPI.autopay({ collection_month: requestedMonth, stage, location, search: debouncedSearch || undefined, offset, limit }),
    { keepPreviousData: false, refreshInterval });
  const current = enabled && !monthError && !state.error && !state.isValidating && !searchPending && state.data?.collection_month === requestedMonth ? state.data : undefined;
  const selectionScope = JSON.stringify([scope, offset, search.trim()]);
  const [selection, setSelection] = useState<{ scope: string; key: string; authorisation?: boolean } | null>(null);
  const selected = enabled && selection?.scope === selectionScope && state.data?.collection_month === requestedMonth
    ? state.data.rows.find(row => row.key === selection.key) ?? null : null;
  useEffect(() => { setSelection(previous => previous?.scope === selectionScope ? previous : null); }, [selectionScope]);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const renewalTrigger = useRef<HTMLButtonElement | null>(null);
  const [renewal, setRenewal] = useState<{ scope: string; row: BillingQueueRow; action?: BillingRenewalAction; reviewingRecords?: boolean } | null>(null);
  useEffect(() => { setRenewal(previous => previous?.scope === selectionScope ? previous : null); }, [selectionScope]);
  const runTrigger = useRef<HTMLButtonElement | null>(null);
  const runScope = JSON.stringify([billingDraftAuthScope(auth), location, requestedMonth]);
  const [runSelection, setRunSelection] = useState<{ scope: string; payment?: BankPaymentTarget; run: { id?: string; branch: string; collection_month: string } } | null>(null);
  const canOpenRun = auth.isAdmin && !auth.isReadOnly;
  const bankRuns = useSWR(enabled && canOpenRun ? ['billing-unfinished-bank-runs', billingDraftAuthScope(auth)] : null,
    () => billingAPI.bankRuns({ unfinished: true }), { refreshInterval });
  const unfinishedRuns = bankRuns.data?.storage_available
    ? bankRuns.data.runs.filter(run => run.status !== 'processed' && run.status !== 'discarded')
    : [];
  const canPrepare = !!canOpenRun && !options.error && !!options.data?.workflow_writes_available;
  useEffect(() => { if (!canPrepare) setRenewal(previous => previous?.reviewingRecords ? previous : null); }, [canPrepare]);
  function prepareAvailable(row: BillingAutopayRow) {
    return canPrepare && !!current?.preparation_available && row.stage === 'prepare' && row.origin !== 'payment';
  }
  function reviewAvailable(row: BillingAutopayRow) {
    return enabled && !!current && row.stage === 'attention' && row.origin !== 'payment' && row.enrollment_ids.length > 0 && !onlyAuthorisation(row);
  }
  function openRenewal(row: BillingAutopayRow, element: HTMLButtonElement | null, reviewingRecords = false) {
    if (reviewingRecords ? !reviewAvailable(row) : !prepareAvailable(row)) return;
    // The row supplies navigation context. The shared panel refreshes the
    // student's sources and quote before allowing an enrollment to be created.
    const source: BillingQueueRow = {
      key: row.key, student: row.student, stage: reviewingRecords ? 'attention' : 'prepare', origin: row.origin,
      payment_method: row.collection?.method ?? row.recorded_payment_method ?? null,
      recorded_payment_method: row.recorded_payment_method, mandate_ready: row.mandate_ready,
      collection: row.collection ?? null, first_lesson_date: row.coverage_from ?? null,
      coverage_through: row.coverage_through ?? null, lesson_count: null, total_fee: null,
      amount_basis: 'unknown', prepare_on: null, due_date: null, overdue: false, ready_now: false,
      draft_id: row.draft_id ?? null, payment_id: null, enrollment_ids: row.enrollment_ids,
      payment_ids: [], issues: row.issues ?? [], note: row.reasons[0]?.label ?? '', action_url: row.action_url,
    };
    // The details modal is about to unmount, so retain the row's trigger when
    // its footer starts the renewal. Focus can return to the list afterwards.
    if (!selection) renewalTrigger.current = element;
    else renewalTrigger.current = trigger.current;
    setSelection(null); setRunSelection(null);
    setRenewal({ scope: selectionScope, row: source, reviewingRecords, action: reviewingRecords ? undefined : row.draft_id ? { kind: 'draft', id: row.draft_id } : { kind: 'renew' } });
  }
  const resume = useRef(journey.saved);
  useEffect(() => {
    if (!journey.saved || searchPending) resume.current = undefined;
    if (!current || !resume.current || (resume.current.renewal && !options.data && !options.error)) return;
    const { details, renewal } = resume.current;
    resume.current = undefined;
    const row = current.rows.find(item => item.key === (renewal?.key ?? details));
    if (!row) return;
    if (renewal && (renewal.review ? reviewAvailable(row) : prepareAvailable(row))) openRenewal(row, null, renewal.review);
    else setSelection({ scope: selectionScope, key: row.key });
  }, [current, selectionScope, journey.saved, searchPending, options.data, options.error]);
  function renewalChanged() {
    void refreshCache(key => Array.isArray(key) && ['billing-autopay', 'billing-queue', 'billing-queue-counts', 'billing-students', 'billing-student-context'].includes(key[0])).catch(() => {});
  }
  function closeRenewal() {
    setRenewal(null);
    requestAnimationFrame(() => { if (renewalTrigger.current?.isConnected) renewalTrigger.current.focus(); else document.getElementById(`${id}-${stage}-tab`)?.focus(); });
  }
  const preferencesAvailable = !options.error && !!options.data?.workflow_available;
  const canEditAuthorisation = canOpenRun && preferencesAvailable && !!options.data?.preferences_writes_available;
  function bankTarget(row: BillingAutopayRow) {
    if (row.bank_run) return row.bank_run;
    const profileBranch = row.student.home_location;
    const earlierFee = row.stage === 'attention' && row.reasons.length === 1 && row.reasons[0].code === 'OUTSTANDING_PAYMENT';
    if ((row.stage === 'ready' || earlierFee) && (profileBranch === 'MSA' || profileBranch === 'MSB')) return { branch: profileBranch, collection_month: requestedMonth };
    return null;
  }
  function openBank(row: BillingAutopayRow, element: HTMLButtonElement) {
    const target = bankTarget(row);
    if (!canOpenRun || !current || !target) return;
    openBankRun(target, element, rejectedPayment(row));
  }
  function openBankRun(run: { id?: string; branch: string; collection_month: string }, element: HTMLButtonElement, payment?: BankPaymentTarget) {
    runTrigger.current = element; setSelection(null); setRunSelection({ scope: runScope, run, payment });
  }
  function authorisationSaved() {
    closeDetails();
    void refreshCache(key => Array.isArray(key) && ['billing-autopay', 'billing-students', 'billing-student-context'].includes(key[0])).catch(() => {});
  }
  const id = useId();
  const tabBar = useRef<HTMLDivElement>(null);
  const countsReady = current !== undefined;
  useEffect(() => {
    if (selection?.scope !== selectionScope || !current || current.rows.some(row => row.key === selection.key)) return;
    setSelection(null);
    requestAnimationFrame(() => document.getElementById(`${id}-${stage}-tab`)?.focus());
  }, [current, selection, selectionScope, id, stage]);
  useEffect(() => {
    const bar = tabBar.current; const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!bar || !tab) return;
    const bounds = bar.getBoundingClientRect(); const selectedBounds = tab.getBoundingClientRect();
    if (selectedBounds.right > bounds.right) bar.scrollLeft += selectedBounds.right - bounds.right + 12;
    else if (selectedBounds.left < bounds.left) bar.scrollLeft -= bounds.left - selectedBounds.left + 12;
  }, [stage, countsReady]);
  function changeTab(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = STAGES.findIndex(item => item.value === stage);
    const next = event.key === 'Home' ? STAGES[0] : event.key === 'End' ? STAGES[STAGES.length - 1] : STAGES[(index + (event.key === 'ArrowRight' ? 1 : -1) + STAGES.length) % STAGES.length];
    setStage(next.value); document.getElementById(`${id}-${next.value}-tab`)?.focus();
  }
  function closeDetails() {
    setSelection(null);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus();
      else document.getElementById(`${id}-${stage}-tab`)?.focus();
    });
  }
  if (auth.isLoading) return <p className="p-6">Loading staff access…</p>;
  if (!enabled) return <p className="p-6">Admin access is required to review autopay.</p>;
  // The list follows teaching location and search. The file uses the student's home branch.
  const homeBranch = branch === 'MSA' || branch === 'MSB' ? branch : null;
  const showCreate = stage === 'ready' && !search.trim() && !debouncedSearch &&
    rangeReady && !monthError && !state.error && state.data?.collection_month === requestedMonth && !!state.data.counts.ready;
  const bankButton = canOpenRun && <Button size="sm" variant={showCreate ? 'primary' : 'secondary'} icon={FileSpreadsheet}
    className={showCreate ? 'min-h-10 w-full sm:w-auto' : undefined} disabled={!rangeReady || !!monthError}
    onClick={event => openBankRun({ branch, collection_month: requestedMonth }, event.currentTarget)}>
    {showCreate ? 'Create bank file' : 'Bank file'}
  </Button>;
  return <PageSurface><div onClickCapture={journey.capture({ month, stage, search, page, details: selected?.key, renewal: renewal ? { key: renewal.row.key, review: !!renewal.reviewingRecords } : undefined })} className="w-full min-w-0 space-y-4 p-4 sm:p-6 xl:p-8">
    <PageHeader title="Autopay" icon={Landmark} actions={
      <div className="flex flex-wrap items-center gap-2">
        {!showCreate && bankButton}
        <Link href="/admin/renewals" className={buttonClasses({ size: 'sm', variant: 'secondary' })}>
          <ClipboardList className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
          Renewals
        </Link>
        <span aria-hidden="true" className="mx-1 h-4 border-l border-line" />
        <IconButton size="sm" label="Refresh autopay" title="Refresh" icon={RefreshCw} iconClassName={state.isValidating ? 'animate-spin' : undefined} disabled={!rangeReady || !!monthError || state.isValidating || searchPending} onClick={() => { void state.mutate(); void bankRuns.mutate(); }} />
      </div>
    } />
    {(unfinishedRuns.length > 0 || bankRuns.error) && <section aria-labelledby={`${id}-bank-runs`} className="overflow-hidden rounded-lg border border-line bg-paper">
      <h2 id={`${id}-bank-runs`} className="flex flex-wrap items-center justify-between gap-1 border-b border-line bg-wash px-3 py-2 text-sm font-semibold sm:px-4">
        {bankRuns.error ? 'Bank runs to finish' : `${plural(unfinishedRuns.length, 'bank run')} to finish`}
        <span aria-hidden="true" className="text-xs font-normal text-ink-subtle">All branches and months</span>
      </h2>
      {bankRuns.error ? <div role="alert" className="flex flex-wrap items-center gap-2 p-3 text-sm">
        <p>Could not load unfinished bank runs.</p>
        <Button size="sm" variant="quiet" onClick={() => { void bankRuns.mutate(); }}>Retry</Button>
      </div> : <ul className="divide-y divide-line">{unfinishedRuns.map(run => {
        const action = bankRuns.data?.writes_available ? nextBankAction(run) : 'View bank run';
        const label = `${run.branch} ${monthLabel(run.collection_month)}`;
        const savedDate = formatShortDate(run.created_at);
        return <li key={run.id}>
          <button type="button" aria-label={`${action} for ${label}, saved ${savedDate}`} aria-describedby={`${id}-run-${run.id}`}
            onClick={event => openBankRun(run, event.currentTarget)}
            className="group grid w-full items-center gap-x-4 gap-y-2 px-3 py-3 text-left text-sm hover:bg-wash focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4 md:grid-cols-[1fr_auto_10rem]">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className="font-semibold">{label}</strong>
              <Badge id={`${id}-run-${run.id}`} tone={run.status === 'needs_attention' ? 'warning' : 'neutral'}>{bankRunStatus[run.status]}</Badge>
            </span>
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="tabular-nums">{plural(run.payment_count, 'payment')}</span>
              <span className="text-xs text-ink-subtle">Saved {savedDate}</span>
            </span>
            <span className="flex items-center justify-end gap-1 font-semibold text-accent-ink group-hover:underline">{action}<ChevronRight className="size-4" aria-hidden /></span>
          </button>
        </li>;
      })}</ul>}
    </section>}
    <div className="grid grid-cols-1 items-end gap-3 min-[380px]:grid-cols-2 sm:grid-cols-[11rem_10rem_minmax(0,1fr)]"><Field label="Collection month" id={`${id}-month`} error={monthError || undefined}><Input type="month" min={firstMonth} max={lastMonth} disabled={!rangeReady} value={requestedMonth} onChange={event => setMonth(event.target.value)} /></Field><Field label="Teaching branch" id={`${id}-branch`}><Select value={branch} onChange={event => setSelectedLocation(event.target.value)}><option>All Locations</option>{branches.map(value => <option key={value}>{value}</option>)}</Select></Field><Field label="Find a student" id={`${id}-search`} className="col-span-full sm:col-span-1"><Input value={search} placeholder="Name or student number" onChange={event => setSearch(event.target.value)} /></Field></div>
    {options.isLoading && <p role="status" className="text-sm text-ink-subtle">Loading collection dates…</p>}
    {(options.error || (!options.isLoading && !rangeReady)) && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm"><p>{options.error instanceof Error ? options.error.message : 'Autopay collection dates are unavailable.'}</p><Button size="sm" onClick={() => { void options.mutate(); }}>Retry collection dates</Button></div>}
    {rangeReady && !monthError && !state.error && <section aria-label="Collection summary" aria-busy={!current} className="grid gap-3 rounded-lg border border-line bg-paper p-3 sm:p-4 sm:grid-cols-2 sm:items-center lg:grid-cols-[1fr_1fr_auto] lg:gap-5">
      <div className="flex flex-wrap justify-between gap-x-2 text-sm md:block">
        <p className="text-ink-subtle">Suggested notice</p>
        <p className="font-medium">{current ? dates(current.notice_from, current.notice_to) : 'Checking dates…'}</p>
      </div>
      <div className="flex flex-wrap justify-between gap-x-2 text-sm md:block">
        <p className="text-ink-subtle">Suggested bank debit</p>
        <p className="font-medium">{current ? dates(current.debit_from, current.debit_to) : 'Checking dates…'}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 sm:col-span-2 lg:col-span-1 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
        <div className="flex w-full flex-wrap items-center justify-between gap-x-2 sm:block sm:w-auto">
          <p className="text-sm text-ink-subtle">Ready{current ? ` (${plural(current.counts.ready, 'payment')})` : ''}</p>
          <p className="text-lg font-semibold tabular-nums">{current ? formatMOP(current.ready_total, 0) : 'Checking…'}</p>
        </div>
        {showCreate && canOpenRun && <div className="grid w-full gap-1 border-t border-line pt-2 sm:w-auto sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
          <span className="text-sm text-ink-subtle">{homeBranch ? `Home branch: ${homeBranch}` : 'Choose home branch'}</span>
          {bankButton}
        </div>}
      </div>
    </section>}
    {current && !current.confirmed_storage_available && <p className="text-xs text-amber-800 dark:text-amber-300">Confirmed payments are not available yet.</p>}
    <div ref={tabBar} role="tablist" aria-label="Autopay stages" className="grid grid-cols-2 overflow-hidden rounded-lg bg-wash md:grid-cols-4">{STAGES.map(item => <AutopayStageTab key={item.value} item={item} selected={stage === item.value} count={current?.counts[item.value]} id={id} onSelect={() => setStage(item.value)} onKeyDown={changeTab} />)}</div>
    <section role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${stage}-tab`} aria-busy={state.isValidating || searchPending} className="space-y-3">
      {(state.isLoading || state.isValidating || searchPending) && <p role="status" className="py-6 text-sm text-ink-subtle">Loading autopay…</p>}
      {state.error && !searchPending && <div role="alert" className="rounded border border-red-300 p-4 text-sm"><p>{state.error instanceof Error ? state.error.message : 'Could not load autopay.'}</p><Button size="sm" className="mt-2" onClick={() => { void state.mutate(); }}>Retry</Button></div>}
      {current && <>{current.rows.length ? <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-paper"><div aria-hidden="true" className={cn('hidden gap-5 border-b border-line bg-tint px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle lg:grid', AUTOPAY_COLUMNS)}><span>Student</span><span>Lessons covered</span><span className="text-right">Amount</span><span>{stage === 'prepare' ? 'Enrollment' : stage === 'skipped' ? 'Reason' : 'Status'}</span><span className="w-[8.5rem]" /></div>{current.rows.map(row => <AutopayRow key={row.key} row={row} onReview={reviewAvailable(row) ? element => openRenewal(row, element, true) : undefined} onPrepare={prepareAvailable(row) ? element => openRenewal(row, element) : undefined} onOpen={element => { trigger.current = element; setSelection({ scope: selectionScope, key: row.key }); }} onOpenRun={canOpenRun && bankTarget(row) ? element => openBank(row, element) : undefined} onAuthorisation={canEditAuthorisation && row.recorded_payment_method === 'autopay' && !row.mandate_ready && row.reasons.some(reason => reason.code === 'MANDATE_NOT_READY') ? element => { trigger.current = element; setSelection({ scope: selectionScope, key: row.key, authorisation: true }); } : undefined} />)}</div> : <p className="rounded border border-line p-5 text-sm">{debouncedSearch ? 'No students match this search.' : stage === 'prepare' && !current.preparation_available ? 'Enrollment preparation is unavailable.' : EMPTY[stage]}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm"><p className="text-ink-subtle">{current.total ? `${current.offset + 1}–${Math.min(current.offset + current.rows.length, current.total)} of ${current.total}` : '0 entries'}</p><div className="flex gap-2"><Button size="sm" disabled={offset === 0} onClick={() => setPage({ scope, offset: Math.max(0, offset - limit) })}>Previous</Button><Button size="sm" disabled={offset + limit >= current.total} onClick={() => setPage({ scope, offset: offset + limit })}>Next</Button></div></div></>}
    </section>
    {selected && <AutopayDetails key={`${selectionScope}:${selected.key}`} row={selected} onRecordsChanged={renewalChanged} onReview={reviewAvailable(selected) ? element => openRenewal(selected, element, true) : undefined} onPrepare={prepareAvailable(selected) ? element => openRenewal(selected, element) : undefined} trigger={trigger} checking={state.isValidating} checkError={state.error ? state.error instanceof Error ? state.error.message : 'Could not refresh this collection.' : undefined} onRetry={() => { void state.mutate(); }} onClose={closeDetails} authorisationOpen={selection?.authorisation} preferencesAvailable={preferencesAvailable} canEditAuthorisation={canEditAuthorisation} onSaved={authorisationSaved} onOpenRun={canOpenRun && bankTarget(selected) ? element => openBank(selected, element) : undefined} />}
    {enabled && renewal?.scope === selectionScope && (renewal.reviewingRecords || canPrepare) && <BillingRenewalWorkspace key={`${selectionScope}:${renewal.row.key}`} row={renewal.row} initialAction={renewal.action} allowPreparation={canPrepare} trigger={renewalTrigger} onClose={closeRenewal} onChanged={renewalChanged} />}
    {canOpenRun && runSelection?.scope === runScope && <BillingBankFileDialog key={`${runScope}:${runSelection.run.id || 'new'}`} collectionMonth={runSelection.run.collection_month} defaultBranch={runSelection.run.branch} initialRunId={runSelection.run.id} initialPayment={runSelection.payment} trigger={runTrigger} onClose={() => { setRunSelection(null); requestAnimationFrame(() => { if (runTrigger.current?.isConnected) runTrigger.current.focus(); else document.getElementById(`${id}-${stage}-tab`)?.focus(); }); }} />}
  </div></PageSurface>;
}
