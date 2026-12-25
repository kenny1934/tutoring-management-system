'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Check, CreditCard, Loader2, Copy, CalendarDays, ChevronDown, AlertTriangle, Mail, CheckCheck, ArrowUpRight, Share2 } from 'lucide-react';
import { useSWRConfig } from 'swr';
import { Badge, Button, buttonClasses, Input, Select } from '@/components/controls';
import Link from 'next/link';
import { shareOrCopy, useCanShare } from '@/lib/share';
import { ReceiptMethod, PaymentScopeNotice } from './ReceiptMethod';
import { BatchGroup } from './BillingBatchGroup';
import { Modal } from '@/components/ui/modal';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { useAuth } from '@/contexts/AuthContext';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import { invalidateRenewalQueueCache } from '@/lib/renewal-queue';
import { loadPaymentBatchItem, recheckPayment, localPaymentDate, paymentBatchDateValid, PaymentBatchRunner, type PaymentBatchAction, type PaymentBatchInput, type PaymentBatchItem, type PaymentBatchTarget } from '@/lib/billing-payment-batch';
import { BillingDraftFocus, billingDraftAuthScope, billingDraftTutorId } from './BillingDraftReview';

interface Props {
  targets: PaymentBatchTarget[];
  action: PaymentBatchAction;
  writesAvailable: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  onClose: (completedIds: string[]) => void;
  onChanged: () => void;
}

export function BillingPaymentBatchModal(props: Props) {
  const auth = useAuth();
  const scope = JSON.stringify([billingDraftAuthScope(auth), auth.isReadOnly, props.writesAvailable, props.action,
    props.targets.map(target => [target.paymentId, target.student.id, target.collectionMethod])]);
  return <PaymentBatchContent key={scope} {...props} auth={auth} />;
}

function PaymentBatchContent({ targets, action, writesAvailable, trigger, onClose, onChanged, auth }: Props & { auth: ReturnType<typeof useAuth> }) {
  const { mutate } = useSWRConfig();
  const [initial] = useState(() => [...new Map(targets.map(target => [target.paymentId, target])).values()].sort((a, b) =>
    (a.student.school_student_id ?? '').localeCompare(b.student.school_student_id ?? '', undefined, { numeric: true }) || a.student.id - b.student.id));
  const [items, setItems] = useState<PaymentBatchItem[]>(() => initial.map(target => ({ target, payment: null, issues: [] })));
  const [inputs, setInputs] = useState<Record<string, PaymentBatchInput>>(() => Object.fromEntries(initial.map(target => [target.paymentId, { language: 'zh', paymentDate: localPaymentDate(), method: 'bank_transfer' }])));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [runner] = useState(() => new PaymentBatchRunner());
  const active = useRef(true);
  const running = useRef(false);
  const operations = useRef(new Set<AbortController>());
  const changedMethod = useRef<HTMLElement | null>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const changedRef = useRef(onChanged); changedRef.current = onChanged;
  const tutorId = billingDraftTutorId(auth);
  const writable = auth.isAdmin && !auth.isReadOnly && writesAvailable;
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copying, setCopying] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [copies, setCopies] = useState<Record<string, string>>({});
  const canShare = useCanShare();
  const busy = !!copying || checking || !!workingId;
  const replace = useCallback((item: PaymentBatchItem) => setItems(previous => previous.map(value => value.target.paymentId === item.target.paymentId ? item : value)), []);

  useEffect(() => {
    active.current = true;
    const controller = new AbortController(); const pending = operations.current; pending.add(controller);
    let next = 0;
    async function worker() {
      while (next < initial.length && !controller.signal.aborted) {
        const target = initial[next++];
        const item = await loadPaymentBatchItem(target, action, tutorId, controller.signal);
        if (!active.current || controller.signal.aborted) return;
        replace(item);
        if (item.payment?.review.period.collection.method === 'autopay') setInputs(previous => ({ ...previous, [target.paymentId]: { ...previous[target.paymentId], method: 'autopay' } }));
        if (!item.issues.length && item.payment) setSelected(previous => new Set(previous).add(target.paymentId));
      }
    }
    if (auth.isAdmin && !auth.isReadOnly) {
      void Promise.all(Array.from({ length: Math.min(3, initial.length) }, worker)).catch(error => {
        if (active.current && !controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Could not check these payments.');
      }).finally(() => {
        pending.delete(controller);
        if (active.current && !controller.signal.aborted) setChecking(false);
      });
    } else setChecking(false);
    return () => { active.current = false; for (const operation of pending) operation.abort(); pending.clear(); };
  }, [action, initial, tutorId, auth.isAdmin, auth.isReadOnly, replace]);

  const ready = (item: PaymentBatchItem) => !!item.payment && !item.issues.length && !item.outcome;
  const chosen = items.filter(item => selected.has(item.target.paymentId) && ready(item));
  const total = chosen.reduce((sum, item) => sum + (item.payment!.review.period.total_fee ?? 0), 0);
  const completed = items.filter(item => item.outcome?.kind === 'done');
  function sharedValue(field: keyof PaymentBatchInput, rows = chosen) {
    const value = rows.length ? inputs[rows[0].target.paymentId][field] : '';
    return rows.every(item => inputs[item.target.paymentId][field] === value) ? value : '';
  }
  const sharedDate = sharedValue('paymentDate');
  const datesVary = chosen.some(item => inputs[item.target.paymentId].paymentDate !== inputs[chosen[0].target.paymentId].paymentDate);
  const sharedLanguage = sharedValue('language');

  function changeInput(id: string, value: Partial<PaymentBatchInput>) {
    setInputs(previous => ({ ...previous, [id]: { ...previous[id], ...value } }));
    setAcknowledged(false);
  }
  function toggle(id: string) {
    setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    setAcknowledged(false);
  }
  function updateSelected(value: Partial<PaymentBatchInput>) {
    if (busy || running.current || !writable || !chosen.length) return;
    setInputs(previous => ({ ...previous, ...Object.fromEntries(chosen.map(item => {
      const id = item.target.paymentId;
      const method = item.payment!.review.period.collection.method === 'autopay' ? 'autopay' : value.method === 'autopay' ? previous[id].method : value.method ?? previous[id].method;
      return [id, { ...previous[id], ...value, method }];
    })) }));
    setAcknowledged(false);
  }

  const recording = action === 'paid';
  const invalidDates = recording && chosen.some(item => !paymentBatchDateValid(inputs[item.target.paymentId].paymentDate));
  const missingLanguage = action === 'sent' && chosen.some(({ payment, target }) => !payment?.review.message[inputs[target.paymentId].language]);

  async function run(retry?: PaymentBatchItem) {
    if (busy || running.current || !writable || (!retry && (invalidDates || missingLanguage || (action === 'sent' && !acknowledged) || !chosen.length)) || (retry && !retry.outcome?.retryable)) return;
    running.current = true; setAcknowledged(false); setFailure(null);
    const controller = new AbortController(); operations.current.add(controller);
    let attempted = false;
    try {
      for (const item of retry ? [retry] : chosen) {
        if (!active.current || controller.signal.aborted) break;
        setWorkingId(item.target.paymentId);
        attempted = true;
        const result = await runner.run(item, action, inputs[item.target.paymentId], tutorId, controller.signal);
        if (!active.current || controller.signal.aborted) break;
        replace(result);
        setSelected(previous => { const next = new Set(previous); next.delete(item.target.paymentId); return next; });
      }
    } catch (error) {
      if (active.current && !controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Could not finish these payments.');
    } finally {
      operations.current.delete(controller); running.current = false;
      // A lost response can follow a successful write, so refresh after attempts too.
      if (attempted) {
        void invalidateRenewalQueueCache().catch(() => {});
        void mutate(key => Array.isArray(key) && ['overdue-enrollments', 'dashboard-stats', 'billing-receipts', 'billing-receipts-count', 'billing-coupons', 'billing-payment', 'billing-payments', 'billing-autopay'].includes(key[0])).catch(() => {});
        changedRef.current();
      }
      if (active.current && !controller.signal.aborted) { setWorkingId(null); resultHeading.current?.focus(); }
    }
  }

  async function copyMessage(item: PaymentBatchItem) {
    if (busy || running.current || !writable || !ready(item)) return;
    const id = item.target.paymentId;
    const controller = new AbortController();
    const { signal } = controller;
    operations.current.add(controller);
    running.current = true;
    setCopying(id);
    setCopyError(null);
    setFailure(null);
    try {
      const fresh = await recheckPayment(item, 'sent', tutorId, signal);
      if (signal.aborted) return;
      if (!fresh.payment || fresh.issues.length || fresh.outcome) {
        replace(fresh);
        setAcknowledged(false);
        setSelected(previous => { const next = new Set(previous); next.delete(id); return next; });
        changedRef.current();
        return;
      }
      const language = inputs[id].language;
      const text = fresh.payment.review.message[language];
      if (!text) return;
      const result = await shareOrCopy(text);
      if (!signal.aborted && result === 'copied') setCopies(previous => ({ ...previous, [id]: language }));
    } catch {
      if (!signal.aborted) setCopyError(id);
    } finally {
      operations.current.delete(controller);
      running.current = false;
      if (!signal.aborted) setCopying(null);
    }
  }

  const eligible = items.filter(ready);
  const blocked = items.filter((item) => item.issues.length || item.outcome?.kind === 'error');
  const close = () => {
    if (!workingId) onClose(completed.map((i) => i.target.paymentId));
  };

  const saving = !!workingId && !blocked.some(item => item.target.paymentId === workingId);
  const paidTotal = completed.reduce((sum, item) => sum + (item.payment?.review.period.total_fee ?? 0), 0);

  function renderItem(item: PaymentBatchItem) {
    const { target, payment, outcome } = item;
    const { student, paymentId: id } = target;
    const period = payment?.review.period;
    const done = outcome?.kind === 'done';
    const isReady = ready(item);
    const showDetails = isReady || done || outcome?.retryable;
    const showAutopayBadge = !recording || !showDetails || (done && !!inputs[id].autopayReceipt);
    const open = opened.has(id);
    const { language: lang, paymentDate, method, autopayReceipt } = inputs[id];
    const received = autopayReceipt ?? method;
    const copied = copies[id] === lang;
    const text = payment?.review.message[lang];
    return (
      <article key={id} aria-label={'Payment for ' + student.student_name} className="border-t border-line p-3 sm:px-4">
        <div className="flex items-start gap-2 sm:items-center">
          {isReady && (
            <input
              className="size-4 shrink-0 cursor-pointer accent-primary"
              type="checkbox"
              checked={selected.has(id)}
              disabled={busy || !writable}
              aria-label={'Select ' + student.student_name}
              onChange={() => toggle(id)}
            />
          )}
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <StudentInfoBadges
              student={{
                student_id: student.id,
                student_name: student.student_name,
                school_student_id: student.school_student_id ?? undefined,
                grade: student.grade ?? undefined,
                school: student.school ?? undefined,
                lang_stream: student.lang_stream ?? undefined,
                home_location: student.home_location ?? undefined,
              }}
              nameHref={busy ? undefined : '/students/' + student.id}
            />
          </div>
          {workingId === id && <Loader2 className="animate-spin" size={16} />}
          {period && (
            <strong className="whitespace-nowrap tabular-nums sm:text-base">
              {period.total_fee == null ? 'To check' : formatMOP(period.total_fee, 0)}
            </strong>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5">
          {period && (
            <>
              <span>
                <CalendarDays size={15} />
                {formatShortDate(period.first_lesson_date)} – {formatShortDate(period.coverage_through)}
              </span>
              <span>{plural(period.lesson_count, 'session')}</span>
              {payment!.lines.length > 1 && <span>{plural(payment!.lines.length, 'weekly class', 'weekly classes')}</span>}
              {(showAutopayBadge || period.collection.method !== 'autopay') &&
                <PaymentMethodBadge method={period.collection.method} />}
            </>
          )}
          {!recording && showDetails && <span>{lang === 'zh' ? 'Chinese' : 'English'}</span>}
          {!recording && isReady && !text && <Badge tone="warning">Language unavailable</Badge>}
          {!recording && isReady && copied && <Badge tone="info">Copied</Badge>}
          {!recording && done && (
            <span className="ml-auto">
              <Badge tone="success">Sent</Badge>
            </span>
          )}
          {!recording && isReady && (
            <Button
              size="sm"
              className="ml-auto"
              disabled={busy || !writable}
              aria-expanded={open}
              icon={Mail}
              onClick={() =>
                setOpened((previous) => {
                  const next = new Set(previous);
                  if (open) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            >
              Fee message
              <ChevronDown size={15} className={open ? 'motion-safe:transition-transform rotate-180' : 'motion-safe:transition-transform'} />
            </Button>
          )}
        </div>
        {recording && isReady && (
          <PaymentFields name={student.student_name} input={inputs[id]} disabled={busy || !writable}
            onChange={value => changeInput(id, value)} />
        )}
        {recording && (done || outcome?.retryable) && (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <strong>{formatShortDate(paymentDate)}</strong>
            <span>{received === 'autopay' ? 'Autopay' : received === 'cash' ? 'Cash' : 'Bank transfer'}</span>
            {done && <span className="ml-auto"><Badge tone="success">Paid</Badge></span>}
          </div>
        )}
        {!isReady && !done && (
          <div className="mt-2 flex flex-wrap items-center gap-2 [&>span]:min-w-[60%] [&>span]:flex-1 [&>a]:ml-auto [&>button]:ml-auto">
            <AlertTriangle className="text-amber-700 dark:text-amber-400" size={16} />
            <span role="alert">{outcome?.text || item.issues[0]}</span>
            {outcome?.retryable ? (
              <Button size="sm" disabled={busy || !writable} onClick={() => run(item)}>
                Retry
              </Button>
            ) : (
              <Link
                className={buttonClasses({ size: 'sm' })}
                href={`/billing/students/${student.id}?view=payments&payment=${encodeURIComponent(id)}`}
                target="_blank"
                rel="noopener"
                aria-disabled={busy}
                tabIndex={busy ? -1 : undefined}
                onClick={(e) => {
                  if (busy) e.preventDefault();
                }}
              >
                Open payment
                <ArrowUpRight size={14} />
              </Link>
            )}
          </div>
        )}
        {!recording && isReady && open && (
          <div className="mt-3 rounded-lg border border-line bg-paper p-2 sm:p-3 motion-safe:animate-fade-in">
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]" lang={lang === 'zh' ? 'zh-Hant' : 'en'}>
              {text || 'This language is not available.'}
            </p>
            {copyError === id && <p role="alert" className="mt-2 text-red-700 dark:text-red-300">Couldn’t copy. Select the text to copy it manually.</p>}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Select
                size="sm"
                aria-label={'Message language for ' + student.student_name}
                value={lang}
                disabled={busy || !writable}
                onChange={(e) => changeInput(id, { language: e.target.value as PaymentBatchInput['language'] })}
              >
                <option value="zh">Chinese</option>
                <option value="en">English</option>
              </Select>
              <Button
                size="sm"
                icon={canShare ? Share2 : copied ? Check : Copy}
                loading={copying === id}
                disabled={busy || !writable || !text}
                onClick={() => void copyMessage(item)}
              >
                {canShare ? 'Share message' : copied ? 'Copy again' : 'Copy message'}
              </Button>
            </div>
          </div>
        )}
      </article>
    );
  }
  return (
    <Modal
      isOpen
      title={recording ? 'Review payments' : 'Review messages'}
      onClose={close}
      closeDisabled={!!workingId}
      size="xl"
      className="min-h-0 [&>div.flex-1]:min-h-0 [&>div:last-child]:shrink-0"
      footer={recording ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {eligible.length > 0 && !checking ? (
            <div className="w-full">
              <PaymentScopeNotice footer bulk={initial.length > 1}
                manualAutopay={chosen.some(item => !!inputs[item.target.paymentId].autopayReceipt)}
                onShown={() => {
                  // The expanded footer can cover the method just tapped at the bottom of the sheet.
                  changedMethod.current?.scrollIntoView?.({ block: 'nearest' });
                  changedMethod.current = null;
                }} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div aria-live="polite" className="grid gap-0.5 sm:flex sm:items-center sm:gap-3">
                  <span>{chosen.length} selected</span>
                  <strong className="text-base tabular-nums">{formatMOP(total, 0)}</strong>
                </div>
                <Button variant="primary" icon={CreditCard} className="ml-auto" loading={saving}
                  disabled={!writable || busy || !chosen.length || invalidDates} onClick={() => void run()}>
                  {chosen.length ? 'Record ' + plural(chosen.length, 'payment') : 'Record payments'}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {completed.length > 0 && <span>{completed.length} paid <strong className="ml-2">{formatMOP(paidTotal, 0)}</strong></span>}
              <Button className="ml-auto" disabled={!!workingId} onClick={close}>Done</Button>
            </>
          )}
        </div>
      ) : (
        <div className="grid min-w-0 gap-4 text-sm">
          {missingLanguage && <span role="alert">Choose an available language for each selected message.</span>}
          {eligible.length > 0 && !checking ? (
            <>
              <label className="flex items-center gap-2">
                <input
                  className="size-4 shrink-0 cursor-pointer accent-primary"
                  type="checkbox"
                  checked={acknowledged}
                  disabled={busy || !chosen.length || !writable}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                />
                I’ve sent the selected fee messages.
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 [&>button]:ml-auto">
                <b aria-live="polite">{chosen.length} selected</b>
                <Button
                  variant="primary"
                  icon={CheckCheck}
                  disabled={!writable || busy || !chosen.length || missingLanguage || !acknowledged}
                  loading={saving}
                  onClick={() => run()}
                >
                  {chosen.length ? 'Mark ' + plural(chosen.length, 'message') + ' as sent' : 'Mark as sent'}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 [&>button]:ml-auto">
              <Button className="ml-auto" disabled={!!workingId} onClick={close}>
                Done
              </Button>
            </div>
          )}
        </div>
      )}
    >
      <BillingDraftFocus trigger={trigger}>
        <div className="grid min-w-0 grid-cols-1 gap-4 text-sm"
          onClickCapture={event => {
            changedMethod.current = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="group"]') : null;
          }}>
          <h3 className="sr-only" tabIndex={-1} ref={resultHeading}>
            {recording ? plural(initial.length, 'payment') + ', ' + completed.length + ' paid' : 'Fee messages'}
          </h3>
          {checking && <p role="status">Checking payments…</p>}
          {!writable && <p role="status">{auth.isReadOnly || !auth.isAdmin ? 'Read-only access.' : 'Payment recording is not enabled yet.'}</p>}
          {failure && <p role="alert">{failure}</p>}
          {eligible.length > 0 && (
            <BatchGroup
              title="Ready"
              label={recording ? 'Ready payments' : 'Ready messages'}
              count={eligible.length}
              action={
                <label className="flex items-center gap-2">
                  <input
                    className="size-4 shrink-0 cursor-pointer accent-primary"
                    type="checkbox"
                    checked={eligible.length === chosen.length}
                    ref={(e) => {
                      if (e) e.indeterminate = !!chosen.length && chosen.length < eligible.length;
                    }}
                    disabled={busy || !writable}
                    onChange={(e) => {
                      setAcknowledged(false);
                      setSelected(new Set(e.target.checked ? eligible.map((i) => i.target.paymentId) : []));
                    }}
                  />
                  Select all
                </label>
              }
            >
              {recording && eligible.length > 1 && (
                <div className="flex items-center justify-between gap-2 border-t border-line bg-paper px-3 py-2 sm:px-4">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <label htmlFor="batch-payment-date">Date for selected payments</label>
                    {datesVary && <Badge>Mixed dates</Badge>}
                  </div>
                  <Input type="date" size="sm" id="batch-payment-date" className="max-w-36 shrink-0 dark:[color-scheme:dark]"
                    max={localPaymentDate()} value={sharedDate} disabled={busy || !writable || !chosen.length}
                    onChange={event => updateSelected({ paymentDate: event.target.value })} />
                </div>
              )}
              {!recording && eligible.length > 1 && (
                <div className="flex items-center justify-between gap-2 border-t border-line bg-paper px-3 py-2 sm:px-4">
                  <label htmlFor="batch-message-language">Language for selected messages</label>
                  <Select
                    id="batch-message-language"
                    size="sm"
                    disabled={busy || !writable || !chosen.length}
                    value={sharedLanguage}
                    onChange={(e) => updateSelected({ language: e.target.value as PaymentBatchInput['language'] })}
                  >
                    <option disabled value="">
                      {chosen.length ? 'Mixed' : 'Select messages'}
                    </option>
                    <option value="zh">Chinese</option>
                    <option value="en">English</option>
                  </Select>
                </div>
              )}
              {eligible.map(renderItem)}
            </BatchGroup>
          )}
          {blocked.length > 0 && (
            <BatchGroup
              key={blocked.map((i) => i.target.paymentId).join(',')}
              title="Needs review"
              label={recording ? 'Payments needing review' : 'Messages needing review'}
              count={blocked.length}
              warning
            >
              {blocked.map(renderItem)}
            </BatchGroup>
          )}
          {completed.length > 0 && (
            <BatchGroup title={recording ? 'Paid' : 'Sent'} label={recording ? 'Recorded payments' : 'Sent messages'} count={completed.length}>
              {completed.map(renderItem)}
            </BatchGroup>
          )}
        </div>
      </BillingDraftFocus>
    </Modal>
  );
}

function PaymentFields({ name, input, disabled, onChange }: {
  name: string;
  input: PaymentBatchInput;
  disabled: boolean;
  onChange: (value: Partial<PaymentBatchInput>) => void;
}) {
  const { paymentDate, method, autopayReceipt } = input;
  const invalid = !paymentBatchDateValid(paymentDate);
  return <>
    <div className="mt-3 grid max-w-[33rem] grid-cols-1 gap-2 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-3">
      <label className="grid min-w-0 content-start gap-1 text-[13px] font-medium">
        Payment date
        <Input type="date" className="min-w-0 text-[13px] sm:text-sm dark:[color-scheme:dark]"
          aria-label={`Payment date for ${name}`} max={localPaymentDate()} value={paymentDate}
          disabled={disabled} aria-invalid={invalid} onChange={event => onChange({ paymentDate: event.target.value })} />
      </label>
      {method === 'autopay' ? (
        <ReceiptMethod autopay student={name} value={autopayReceipt ?? 'autopay'} disabled={disabled}
          onChange={value => onChange({ autopayReceipt: value === 'autopay' ? undefined : value })} />
      ) : (
        <ReceiptMethod autopay={false} student={name} value={method} disabled={disabled}
          onChange={value => onChange({ method: value })} />
      )}
    </div>
    {invalid && <p role="alert" className="mt-1 text-red-700 dark:text-red-300">
      {paymentDate ? 'Choose today or an earlier date.' : 'Enter the payment date.'}
    </p>}
  </>;
}
