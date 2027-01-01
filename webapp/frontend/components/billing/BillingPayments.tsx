'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import useSWR, { useSWRConfig } from 'swr';
import { ArrowLeft, Ellipsis, History, Mail, ReceiptText, Calendar, Check, Clock3, CreditCard, Undo2, UserRound, XCircle } from 'lucide-react';
import { Badge, Button, IconButton, Field, Input, Textarea } from '@/components/controls';
import { FeeMessageContent } from '@/components/enrollments/FeeMessageContent';
import { shareOrCopy, useCanShare } from '@/lib/share';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { Modal } from '@/components/ui/modal';
import { refreshAutopayViews } from '@/lib/billing-bank-runs';
import { ReceiptUpload, type UploadConfirmation } from './ReceiptUpload';
import { ReceiptMethod, PaymentScopeNotice, BankFileNotice, receiptConfirmation, receiptMethodLabels } from './ReceiptMethod';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { useAuth } from '@/contexts/AuthContext';
import { ReceiptCouponCheck, DuplicateReceiptCheck } from './ReceiptChecks';
import { billingToday } from '@/lib/billing-clock';
import { paymentBatchDateValid } from '@/lib/billing-payment-batch';
import { BillingPaymentStatus, BillingPaymentMessageStatus, billingPaymentStatus } from './BillingPaymentStatus';
import { JourneyPaymentSummary, PaymentSection } from './JourneyPaymentSections';
import styles from './JourneyPaymentSections.module.css';
import { JourneyPaymentList, receivedMethod } from './JourneyPaymentList';
import { BillingChecks } from './BillingChecks';
import { BillingEnrollmentSessions } from './BillingEnrollmentSessions';
import { BillingSupplementaryPayments } from './BillingSupplementaryPayments';
import { billingCheck } from '@/lib/billing-presentation';
import { billingAPI } from '@/lib/billing-api';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import type { BillingConfirmableCheck, BillingPaymentDetail, BillingReceiptMethod, BillingReceiptTask } from '@/types/billing';
import { BillingCopyFeedbackNotice, BillingDraftFocus, BillingDraftSummaryContent, billingDraftAuthScope, billingDraftTutorId, type BillingCopyFeedback } from './BillingDraftReview';

function paymentMessageProof(detail: BillingPaymentDetail, language: 'zh' | 'en', sourceBlocked: boolean) {
  return JSON.stringify([detail.id, detail.version, detail.status, detail.review.source_fingerprint,
    detail.review.review_hash, detail.review.message, detail.saved_message, detail.can_copy, detail.review_issues, language, sourceBlocked]);
}

export type BillingPaymentAction = 'charges' | 'paid' | 'message' | 'cancel' | 'undo';

function localToday() {
  return billingToday();
}

export function BillingPayments({ action, onActionClose, presentation = 'default', initialDetail, studentId, refreshKey, initialPaymentId, onChanged, canWrite = false, inline = false, onOpenEnrollment, onBusyChange, sourceBlocked = false, mode = 'payment', receiptTask, receiptFooter, onReceiptSaved, onNextReceipt, nextReceiptDisabled = true, receiptEndMessage }: { action?: BillingPaymentAction; onActionClose?: () => void; presentation?: 'default' | 'renewal' | 'autopay' | 'journey'; initialDetail?: BillingPaymentDetail; receiptEndMessage?: string; mode?: 'payment' | 'receipt'; receiptTask?: BillingReceiptTask; receiptFooter?: HTMLElement | null; onReceiptSaved?: (detail: BillingPaymentDetail) => void; onNextReceipt?: () => void; nextReceiptDisabled?: boolean; sourceBlocked?: boolean; onBusyChange?: (busy: boolean) => void; onOpenEnrollment?: (id: number) => void; inline?: boolean; canWrite?: boolean; studentId: number; refreshKey?: number; initialPaymentId?: string | null; onChanged: () => void }) {
  const auth = useAuth();
  const tutorId = billingDraftTutorId(auth);
  const { mutate: refreshCache } = useSWRConfig();
  const scope = `${studentId}:${billingDraftAuthScope(auth)}`;
  const list = useSWR(['billing-payments', scope, refreshKey], () => billingAPI.payments(studentId, tutorId), { keepPreviousData: false });
  const [selection, setSelection] = useState<{ scope: string; id: string } | null>(() => initialPaymentId ? { scope, id: initialPaymentId } : null);
  const selected = selection?.scope === scope ? selection.id : null;
  // Count actual requests separately from retry states, which must remain dismissible.
  const [writes, setWrites] = useState(0);
  const trackWrite = (started: boolean) => setWrites(count => count + (started ? 1 : -1));
  const initialScope = useRef(scope);
  const fallbackDetail = initialScope.current === scope && initialDetail?.student_id === studentId && initialDetail.id === selected ? initialDetail : undefined;
  const details = useSWR(selected ? ['billing-payment', scope, selected] : null, () => billingAPI.payment(selected!, tutorId), { keepPreviousData: false, fallbackData: fallbackDetail });
  const detail = details.data?.student_id === studentId && details.data?.id === selected ? details.data : null;
  const trigger = useRef<HTMLButtonElement | null>(null);

  const content = <>{details.error ? <div role="alert" className="space-y-2 text-sm"><p>Could not load this payment.</p><Button onClick={() => details.mutate()}>Retry payment</Button></div> : !detail ? <p role="status" className="text-sm text-ink-subtle">Loading payment…</p> : <PaymentContent onWrite={inline ? undefined : trackWrite} action={action} onActionClose={onActionClose} presentation={presentation} key={`${scope}:${detail.id}:${canWrite}:${action ?? 'summary'}`} detail={detail} receiptTask={receiptTask} mode={mode} receiptFooter={receiptFooter} onReceiptSaved={onReceiptSaved} onNextReceipt={onNextReceipt} nextReceiptDisabled={nextReceiptDisabled} receiptEndMessage={receiptEndMessage} sourceBlocked={sourceBlocked} canWrite={canWrite} onBusyChange={onBusyChange} onOpenEnrollment={onOpenEnrollment} onUpdate={async (next, changed) => { await details.mutate(next, false); if (changed) { void list.mutate().catch(() => {}); void refreshCache(key => Array.isArray(key) && ['billing-receipts', 'billing-receipts-count', 'billing-coupons', 'billing-autopay', 'billing-unfinished-bank-runs', 'billing-renewal-queue', 'renewal-queue-counts'].includes(key[0])).catch(() => {}); onChanged(); } else { await list.mutate(); } }} />}</>;

  return <section className="space-y-3" aria-label="Student payments">
    {!inline && <>{list.error && <div role="alert" className="flex flex-wrap gap-2 text-sm"><p>Could not load payments.</p><Button size="sm" onClick={() => list.mutate()}>Retry</Button></div>}
    {!list.data && !list.error && <p role="status" className="text-sm text-ink-subtle">Loading payments…</p>}
    {!list.error && list.data && <JourneyPaymentList items={list.data} studentId={studentId} onChanged={onChanged}
      onOpen={(id, button) => { trigger.current = button; setSelection({ scope, id }); }} />}
    </>}
    {inline ? content : <Modal key={scope} isOpen={!!selected} closeDisabled={writes > 0} onClose={() => setSelection(null)} title={presentation === 'journey' && detail ? 'Payment / ' + detail.review.student.student_name : 'Payment'} size="xl" className={presentation === 'journey' ? 'min-w-0 ' + styles.modal : 'min-w-0'}><BillingDraftFocus trigger={trigger}>{content}</BillingDraftFocus></Modal>}
  </section>;
}

function PaymentContent({ onWrite, action, onActionClose, presentation, detail, onUpdate, canWrite, onOpenEnrollment, onBusyChange, sourceBlocked, mode, receiptTask, receiptFooter, onReceiptSaved, onNextReceipt, nextReceiptDisabled, receiptEndMessage }: { onWrite?: (started: boolean) => void; action?: BillingPaymentAction; onActionClose?: () => void; presentation: 'default' | 'renewal' | 'autopay' | 'journey'; receiptEndMessage?: string; mode: 'payment' | 'receipt'; receiptTask?: BillingReceiptTask; receiptFooter?: HTMLElement | null; onReceiptSaved?: (detail: BillingPaymentDetail) => void; onNextReceipt?: () => void; nextReceiptDisabled: boolean; sourceBlocked: boolean; onBusyChange?: (busy: boolean) => void; onOpenEnrollment?: (id: number) => void; canWrite: boolean; detail: BillingPaymentDetail; onUpdate: (next: BillingPaymentDetail, changed?: boolean) => Promise<void> }) {
  const auth = useAuth();
  const tutorId = billingDraftTutorId(auth);
  const identity = JSON.stringify([detail.id, billingDraftAuthScope(auth)]);
  const current = useRef(identity); current.current = identity;
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<{ content: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingPaid = useRef<
    | { manualAutopay: true; body: Parameters<typeof billingAPI.recordAutopayTransfer>[2] }
    | { manualAutopay: false; body: Parameters<typeof billingAPI.recordPayment>[1] }
    | null
  >(null);
  const [paymentRetry, setPaymentRetry] = useState(false);
  const running = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; onBusyChange?.(running.current); return () => { active.current = false; onBusyChange?.(false); }; }, [onBusyChange]);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; value: BillingCopyFeedback } | null>(null);
  const resultNotice = useRef<HTMLParagraphElement>(null);
  const [unverified, setUnverified] = useState(false);
  const [language, setLanguage] = useState<'zh' | 'en'>('zh');
  const canShare = useCanShare();
  const [messageEditable, setMessageEditable] = useState(false);
  const [messageEdit, setMessageEdit] = useState<{ key: string; text: string } | null>(null);
  const journey = presentation === 'journey';
  const [receiptExpanded, setReceiptExpanded] = useState<boolean | null>(null);
  const [messageOpen, setMessageOpen] = useState(action === 'message');
  const messageRegionId = useId();
  const [collecting, setCollecting] = useState(action === 'paid');
  const [cancelling, setCancelling] = useState(action === 'cancel');
  const [cancelReason, setCancelReason] = useState('');
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const cancelRegionId = useId();
  const undoId = useId();
  const [undoVersion, setUndoVersion] = useState<number | null>(action === 'undo' ? detail.version : null);
  const [undoReason, setUndoReason] = useState('');
  const undoOpen = undoVersion === detail.version && detail.status === 'Paid';
  const undoReady = undoOpen && detail.undo_payment_issue === null && !!undoReason.trim();
  const [editingCharges, setEditingCharges] = useState(action === 'charges');
  const [chargeMaterials, setChargeMaterials] = useState(action === 'charges' && (detail.review.period.materials_fee ?? 0) > 0);
  const [keepDeduction, setKeepDeduction] = useState(true);
  const [chargeReason, setChargeReason] = useState('');
  const [chargeVersion, setChargeVersion] = useState(detail.version);
  const chargeRegionId = useId();
  const chargeOptions = useSWR(editingCharges ? ['billing-charge-options', identity] : null, () => billingAPI.options(), { keepPreviousData: false, shouldRetryOnError: false });
  const existingMaterials = detail.review.period.materials_fee ?? 0;
  const chargeAmount = existingMaterials || chargeOptions.data?.standard_materials_fee;
  const hasDeduction = detail.review.period.deductions.length > 0;
  const canEditMaterials = ['new_student', 'returning_student'].includes(detail.review.scenario.mode) && detail.review.period.number === 1;
  const newChargeTotal = detail.review.period.gross_tuition
    - (keepDeduction ? detail.review.period.deductions.reduce((sum, deduction) => sum + deduction.amount, 0) : 0)
    + (chargeMaterials ? chargeAmount ?? 0 : 0);
  const chargesChanged = chargeMaterials !== (existingMaterials > 0) || (hasDeduction && !keepDeduction);
  const chargesReady = chargesChanged && !!chargeReason.trim() && (!chargeMaterials || chargeAmount !== undefined)
    && detail.version === chargeVersion && newChargeTotal > 0 && !detail.batch_action_issue;
  const [date, setDate] = useState(localToday);
  const autopay = detail.review.period.collection.method === 'autopay';
  const bankFile = autopay && detail.batch_action_issue ? detail.receipt_bank_file : undefined;
  const receiptHeld = !!detail.batch_action_issue && !bankFile;
  const receiptScope = JSON.stringify([detail.version, autopay, bankFile]);
  const [choice, setChoice] = useState<{ scope: string; method: BillingReceiptMethod; upload?: boolean } | null>(null);
  const method = choice?.scope === receiptScope
    ? choice.method : autopay ? 'autopay' : 'bank_transfer';
  const setMethod = (method: BillingReceiptMethod) => setChoice({ scope: receiptScope, method });
  const confirmingUpload = choice?.scope === receiptScope && !!choice.upload;
  const receiptFormId = useId();
  const receiptInput = useRef<HTMLInputElement | null>(null);
  const [receipt, setReceipt] = useState('');
  const [couponSelected, setCouponSelected] = useState(false);
  const [couponUsedOn, setCouponUsedOn] = useState('');
  const [duplicateReceipt, setDuplicateReceipt] = useState(false);
  const [duplicateAcknowledged, setDuplicateAcknowledged] = useState(false);
  const couponReceipt = detail.coupon_status !== 'none' || detail.review.period.deductions.some(value => value.kind !== 'trial');
  const receiptProof = receipt.trim() ? { ...(couponReceipt && couponSelected ? { coupon_selected: true } : {}), ...(couponReceipt && couponUsedOn ? { coupon_used_on: couponUsedOn } : {}), ...(duplicateReceipt && duplicateAcknowledged ? { acknowledge_duplicate_receipt: true } : {}) } : {};
  const receiptReady = !receipt.trim() || ((!couponReceipt || couponSelected) && (!duplicateReceipt || duplicateAcknowledged));
  const changeReceipt = (value: string) => { setReceipt(value); setCouponSelected(false); setCouponUsedOn(''); setDuplicateReceipt(false); setDuplicateAcknowledged(false); };
  const [note, setNote] = useState('');
  useEffect(() => () => operation.current?.abort(), [identity]);
  useEffect(() => {
    // A completed action can remove the form that held keyboard focus.
    if (notice && document.activeElement === document.body) resultNotice.current?.focus();
  }, [notice]);
  const safe = !detail.review_issues.length && !unverified && !sourceBlocked;
  const canCopy = safe && detail.can_copy;
  useLayoutEffect(() => {
    if (mode !== 'receipt' || detail.receipt_reference || !canWrite) return;
    const frame = requestAnimationFrame(() => receiptInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [mode, detail.id, canWrite, detail.receipt_reference]);
  const review = canCopy ? detail.review : { ...detail.review, message: { ...detail.review.message, zh: null, en: null, blocked_reasons: detail.review_issues.length ? detail.review_issues : detail.review.message.blocked_reasons.length ? detail.review.message.blocked_reasons : ['Refresh this payment before using the fee message.'] } };

  const messageKey = JSON.stringify([identity, detail.version, review.review_hash, language]);
  const originalMessage = review.message[language] || '';
  const message = messageEdit?.key === messageKey ? messageEdit.text : originalMessage;
  const messageBlocks = review.message.blocked_reasons;
  const messageProof = paymentMessageProof(detail, language, sourceBlocked);
  const currentCopyFeedback = copyFeedback?.key === messageProof ? copyFeedback.value : null;
  useEffect(() => { setCopyFeedback(current => current?.key === messageProof ? current : null); }, [messageProof]);

  async function run(kind: 'copy' | 'copy_saved' | 'sent' | 'paid' | 'refresh' | 'receipt' | 'undo' | 'cancel' | 'charges' | 'upload', copyLanguage = language, copyText?: string, upload?: UploadConfirmation) {
    const reading = kind === 'copy' || kind === 'copy_saved' || kind === 'refresh';
    const replayPaid = kind === 'paid' && !!pendingPaid.current;
    if ((sourceBlocked && !reading && !replayPaid) || running.current || busy || (!reading && (!auth.isAdmin || !canWrite))) return;
    const abort = new AbortController(); operation.current = abort; running.current = true; onBusyChange?.(true); setBusy(true); setNotice(null); setCopyFeedback(null);
    if (!reading) onWrite?.(true);
    let checkedPayment = detail;
    let writingPaid = false;
    try {
      if (kind === 'upload') {
        if (!confirmingUpload || !safe || paymentRetry || !upload || !bankFile ||
          (bankFile.stage !== 'prepared' && bankFile.stage !== 'retry')) return;
        const request = { expected_version: bankFile.version, idempotency_key: crypto.randomUUID() };
        if (bankFile.stage === 'retry') {
          if (!upload.summary) return;
          await billingAPI.bankFollowUp(bankFile.run_id, { ...request, action: 'submit_retry',
            expected_summary: upload.summary, payment_ids: [], reason: '' }, abort.signal);
        } else {
          await billingAPI.submitBankRun(bankFile.run_id, { ...request, bank_batch_no: upload.batch || null }, abort.signal);
        }
        refreshAutopayViews();
      }
      if (reading || kind === 'upload') {
        const fresh = await billingAPI.payment(detail.id, tutorId, abort.signal);
        if (abort.signal.aborted || current.current !== identity) return;
        if (fresh.id !== detail.id || fresh.student_id !== detail.student_id) throw new Error('Could not verify this payment. Refresh before continuing.');
        if (kind === 'upload') {
          const next = fresh.receipt_bank_file;
          if (fresh.version !== detail.version || !next || next.run_id !== bankFile?.run_id ||
            next.stage !== 'submitted' || next.version <= bankFile.version) {
            throw new Error('Upload saved. Refresh the payment to check its status.');
          }
          setChoice({ scope: JSON.stringify([fresh.version, true, next]), method });
        }
        checkedPayment = fresh;
        await onUpdate(fresh);
        if (abort.signal.aborted || current.current !== identity) return;
        setUnverified(false);
        if (kind === 'copy' || kind === 'copy_saved') {
          const saved = kind === 'copy_saved';
          const text = saved ? fresh.saved_message?.[copyLanguage] : fresh.review.message[copyLanguage];
          const eligible = saved
            ? fresh.status !== 'Pending Payment' && fresh.status === detail.status && !sourceBlocked && JSON.stringify(fresh.saved_message) === JSON.stringify(detail.saved_message)
            : fresh.can_copy;
          if (!eligible || fresh.review_issues.length || fresh.version !== detail.version || fresh.review.review_hash !== detail.review.review_hash || !text) {
            setCopyFeedback({ key: paymentMessageProof(fresh, copyLanguage, sourceBlocked), value: { kind: 'info', message: 'This payment changed. Check its details before copying.' } }); return;
          }
          if (abort.signal.aborted || current.current !== identity) return;
          const result = await shareOrCopy(saved ? text : copyText ?? text);
          if (result === 'cancelled') return;
          if (!abort.signal.aborted && current.current === identity) setCopyFeedback({ key: paymentMessageProof(fresh, copyLanguage, sourceBlocked), value: { kind: 'success', message: result === 'copied' ? 'Message copied.' : 'Message shared.' } });
        }
        return;
      }
      if (!replayPaid && (!safe || detail.status === 'Cancelled' || (kind === 'sent' && !canCopy) || (detail.status === 'Paid' && kind !== 'receipt' && kind !== 'undo'))) return;
      if (kind === 'paid' && !replayPaid && (confirmingUpload || receiptHeld || (bankFile && method === 'autopay'))) return;
      const chargeBody = { charge_materials: chargeMaterials, keep_deduction: keepDeduction, expected_total: newChargeTotal, reason: chargeReason.trim(), expected_version: chargeVersion };
      if (kind === 'undo' && !undoReady) return;
      const undoBody = { reason: undoReason.trim(), expected_version: detail.version };
      const body = kind === 'undo' ? undoBody : kind === 'charges' ? chargeBody : kind === 'cancel' ? { reason: cancelReason.trim(), expected_version: detail.version } : kind === 'receipt' ? { receipt_reference: receipt.trim(), ...receiptProof, expected_version: detail.version } : kind === 'sent' ? { language, expected_version: detail.version } : { payment_date: date, amount: detail.review.period.total_fee!, method, receipt_reference: receipt.trim() || null, note: note.trim() || null, ...receiptProof, expected_version: detail.version };
      if ((kind === 'receipt' || (kind === 'paid' && !replayPaid)) && !receiptReady) return;
      if (kind === 'receipt' && !receipt.trim()) return;
      if (kind === 'cancel' && (!cancelConfirmed || !cancelReason.trim())) return;
      if (kind === 'paid' && !replayPaid && !paymentBatchDateValid(date)) return;
      if (kind === 'charges' && !chargesReady) return;
      const content = JSON.stringify([identity, kind, body, kind === 'paid' ? bankFile : undefined]);
      if (retry.current?.content !== content) retry.current = { content, token: crypto.randomUUID() };
      const token = retry.current.token;
      if (kind === 'paid') {
        // Freeze the route and receipt together so a lost response replays the same request.
        const receiptData = {
          payment_date: date, amount: detail.review.period.total_fee!, receipt_reference: receipt.trim() || null,
          note: note.trim() || null, ...receiptProof, expected_version: detail.version, idempotency_key: token,
        };
        pendingPaid.current ??= autopay && method !== 'autopay'
          ? { manualAutopay: true, body: { ...receiptData, method, ...(bankFile && { bank_file: bankFile }) } }
          : { manualAutopay: false, body: { ...receiptData, method } };
        writingPaid = true;
      }
      const result = kind === 'undo'
        ? await billingAPI.undoPayment(detail.id, { ...undoBody, idempotency_key: token }, abort.signal)
        : kind === 'charges' ? await billingAPI.editCharges(detail.id, { ...chargeBody, idempotency_key: token }, abort.signal) : kind === 'cancel' ? await billingAPI.cancelPayment(detail.id, { reason: cancelReason.trim(), expected_version: detail.version, idempotency_key: token }, abort.signal) : kind === 'receipt' ? await billingAPI.recordReceipt(detail.id, { receipt_reference: receipt.trim(), ...receiptProof, expected_version: detail.version, idempotency_key: token }, abort.signal) : kind === 'sent'
        ? await billingAPI.markPaymentSent(detail.id, { language, expected_version: detail.version, idempotency_key: token }, abort.signal)
        : pendingPaid.current!.manualAutopay
          ? await billingAPI.recordAutopayTransfer(detail.student_id, detail.id, pendingPaid.current!.body, abort.signal)
          : await billingAPI.recordPayment(detail.id, pendingPaid.current!.body, abort.signal);
      if (abort.signal.aborted || current.current !== identity) return;
      if (result.id !== detail.id || result.student_id !== detail.student_id || (kind === 'receipt' && (result.status !== 'Paid' || !result.receipt_reference?.trim())) || (kind === 'paid' && (result.status !== 'Paid' || result.payment_date !== pendingPaid.current!.body.payment_date || result.received_method !== pendingPaid.current!.body.method || result.review.period.total_fee !== pendingPaid.current!.body.amount))) throw new Error('Could not verify this payment. Refresh before continuing.');
      if (kind === 'undo' && (result.status !== 'Pending Payment' || result.version !== detail.version + 1)) {
        throw new Error('Could not verify the correction. Refresh the payment.');
      }
      await onUpdate(result, true);
      if (kind === 'undo') {
        setUndoVersion(null); setUndoReason(''); setNote(''); changeReceipt('');
      }
      retry.current = null;
      if (kind === 'paid') { pendingPaid.current = null; setPaymentRetry(false); }
      if (abort.signal.aborted || current.current !== identity || !active.current) return;
      if (kind === 'receipt' && result.receipt_reference?.trim()) onReceiptSaved?.(result);
      setCollecting(false); setCancelling(false); setEditingCharges(false); setReceiptExpanded(null);
      setNotice({ text: kind === 'undo' ? (journey ? 'Marked Unpaid. Attendance and schedules are unchanged.' : 'Payment returned to Pending Payment. Attendance and schedules are unchanged.') : kind === 'charges' ? (detail.sent_at ? 'Charges updated. Send the revised fee message to the parent.' : 'Charges and fee message updated.') : kind === 'cancel' ? 'The linked enrollments have been cancelled.' : kind === 'receipt' ? 'KMS receipt reference saved.' : kind === 'sent' ? 'Fee message marked sent.' : receiptConfirmation(bankFile) });
    } catch (failure) {
      if (!abort.signal.aborted && current.current === identity) {
        if (kind === 'upload') {
          setChoice(null);
          setUnverified(true);
        }
        if (writingPaid) {
          const status = (failure as { status?: number })?.status;
          const uncertain = status === undefined || status >= 500 || status === 408 || status === 429;
          if (!uncertain) pendingPaid.current = null;
          setPaymentRetry(uncertain);
        }
        const duplicate = (failure as { status?: number }).status === 409 && failure instanceof Error && failure.message.startsWith('This student already has this receipt number.');
        if (duplicate) { setDuplicateReceipt(true); setDuplicateAcknowledged(false); }
        else if (kind === 'copy' || kind === 'copy_saved' || (failure as { status?: number }).status === 409) setUnverified(true);
        if (kind === 'copy' || kind === 'copy_saved') setCopyFeedback({ key: paymentMessageProof(checkedPayment, copyLanguage, sourceBlocked), value: { kind: 'error', message: failure instanceof Error ? failure.message : 'Could not copy this message.' } });
        else setNotice({ text: failure instanceof Error ? failure.message : 'Could not update this payment. Try again.', error: true });
      }
    } finally { if (!reading) onWrite?.(false); running.current = false; if (active.current && current.current === identity) { setBusy(false); onBusyChange?.(false); } }
  }

  if (mode === 'receipt') {
    const task = receiptTask?.payment_id === detail.id && receiptTask.student.id === detail.student_id ? receiptTask : null;
    const student = task?.student ?? detail.review.student;
    const saved = !!detail.receipt_reference?.trim();
    const controls = <div className="flex flex-wrap items-center justify-between gap-2" data-receipt-actions>
      {saved ? <><span className="min-w-0 break-words text-xs text-ink-subtle">Receipt {detail.receipt_reference}</span>{receiptEndMessage ? <span className="text-xs text-ink-subtle">{receiptEndMessage}</span> : <Button size="sm" variant="primary" disabled={busy || sourceBlocked || nextReceiptDisabled} onClick={onNextReceipt}>Next receipt</Button>}</> : <><span className="text-xs text-ink-subtle">{couponReceipt ? 'One receipt covers all linked enrollments.' : 'Enter the issued KMS receipt number.'}</span>{auth.isAdmin && canWrite && <Button type="submit" form={receiptFormId} variant="primary" loading={busy} disabled={busy || !safe || !receipt.trim() || !receiptReady}>Record KMS receipt</Button>}</>}
    </div>;
    return <div className="space-y-4" data-receipt-entry>
      <section aria-label="Receipt payment" className="space-y-3 rounded-lg border border-line bg-wash p-3">
        <div className="flex flex-wrap items-center gap-2"><StudentInfoBadges showLocationPrefix nameHref={`/students/${student.id}`} student={{ ...student, school_student_id: student.school_student_id ?? undefined, home_location: student.home_location ?? undefined, grade: student.grade ?? undefined, school: student.school ?? undefined, lang_stream: student.lang_stream ?? undefined }} />{task?.coupon_value != null && task.coupon_value > 0 && <Badge>Coupon {formatMOP(task.coupon_value, 0)}</Badge>}</div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong>{task?.received_amount != null ? formatMOP(task.received_amount, 0) : 'Amount to check'}</strong><span className="text-ink-subtle">{task?.received_method ? receiptMethodLabels[task.received_method] + ' on' : 'Received'} {formatShortDate(task?.payment_date ?? detail.payment_date)}</span><Badge tone="success">Paid</Badge></div>
      </section>
      {!!detail.review_issues.length && <div role="alert" className="text-sm text-amber-800 dark:text-amber-300">{detail.review_issues.join(' ')}</div>}
      {saved ? <div className="space-y-1 rounded border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950/30"><p ref={resultNotice} tabIndex={-1} role="status" className="text-sm font-medium outline-none">KMS receipt reference saved.</p><p className="break-words text-sm">{student.student_name} <span className="ml-2 font-mono">{detail.receipt_reference}</span></p></div> : auth.isAdmin && canWrite ? <form id={receiptFormId} aria-label="Record KMS receipt" className="space-y-3" onSubmit={event => { event.preventDefault(); void run('receipt'); }}>
        <Field label="Issued KMS receipt reference" id="issued-kms-receipt"><Input ref={receiptInput} id="issued-kms-receipt" required value={receipt} maxLength={100} disabled={busy} onChange={event => changeReceipt(event.target.value)} /></Field>
        {couponReceipt && <ReceiptCouponCheck selected={couponSelected} onSelect={setCouponSelected} usedOn={couponUsedOn} onDate={setCouponUsedOn} busy={busy} />}
        {duplicateReceipt && <DuplicateReceiptCheck checked={duplicateAcknowledged} onChange={setDuplicateAcknowledged} busy={busy} />}
      </form> : <p className="text-sm text-ink-subtle">KMS receipt not recorded.</p>}
      {notice?.error && <p ref={resultNotice} tabIndex={-1} role="alert" className="text-sm text-red-700 dark:text-red-300">{notice.text}</p>}
      {unverified && <Button size="sm" disabled={busy} onClick={() => { void run('refresh'); }}>Refresh payment</Button>}
      <details className="rounded border border-line p-3"><summary className="cursor-pointer text-sm font-medium">Enrollment details</summary><div className="mt-3 space-y-4"><BillingDraftSummaryContent review={detail.review} /><section aria-label="Linked enrollments" className="space-y-2">{detail.lines.map(line => <Link key={line.enrollment_id} href={`/enrollments/${line.enrollment_id}`} className="flex flex-wrap justify-between gap-2 rounded border border-line p-3 text-xs"><span>Enrollment #{line.enrollment_id} {line.tutor_name}</span><span>{plural(line.lesson_count, 'session')}</span></Link>)}</section></div></details>
      {receiptFooter ? createPortal(controls, receiptFooter) : controls}
    </div>;
  }

  const chargeEditor = auth.isAdmin && canWrite && detail.status === 'Pending Payment' && editingCharges && <section id={chargeRegionId} className="space-y-3 border-t border-line pt-3">
      <form aria-label="Edit enrollment charges" className="space-y-3" onSubmit={event => { event.preventDefault(); void run('charges'); }}>
        {!action && <p className="text-sm text-ink-subtle">Changes apply to every enrollment in this payment. The student’s new-student status is preserved.</p>}
        {canEditMaterials && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={chargeMaterials} disabled={busy || chargeAmount === undefined} onChange={event => setChargeMaterials(event.target.checked)} />Charge materials fee{chargeAmount !== undefined ? ` (${formatMOP(chargeAmount, 0)})` : ''}</label>}
        {chargeOptions.error && !existingMaterials && <p role="alert" className="text-sm">Could not load the standard materials fee. <Button size="sm" onClick={() => { void chargeOptions.mutate(); }}>Retry settings</Button></p>}
        {hasDeduction && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={keepDeduction} disabled={busy} onChange={event => setKeepDeduction(event.target.checked)} />Keep existing deduction ({formatMOP(detail.review.period.deductions.reduce((sum, item) => sum + item.amount, 0), 0)})</label>}
        <Field label="Reason for change" id={`${chargeRegionId}-reason`}><Textarea id={`${chargeRegionId}-reason`} required maxLength={500} value={chargeReason} disabled={busy} onChange={event => setChargeReason(event.target.value)} /></Field>
        <p className="text-sm">Total: {formatMOP(detail.review.period.total_fee ?? 0, 0)} → {formatMOP(newChargeTotal, 0)}</p>
        {detail.sent_at && <p className="text-sm text-amber-800 dark:text-amber-300">The fee message was already marked sent. Send the revised message after saving.</p>}
        {chargeVersion !== detail.version && <p role="alert" className="text-sm">This payment changed. Close and reopen the charge editor before saving.</p>}
        <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => action ? onActionClose?.() : setEditingCharges(false)}>Cancel changes</Button><Button type="submit" variant="primary" disabled={busy || !safe || !chargesReady}>Save charges</Button></div>
      </form>
    </section>;
  const cancellationForm = auth.isAdmin && canWrite && detail.status === 'Pending Payment' && cancelling && <section id={cancelRegionId} className="space-y-3 border-t border-line pt-3">
      <form className="space-y-3" aria-label="Cancel linked enrollments" onSubmit={event => { event.preventDefault(); void run('cancel'); }}>
        <Field label="Reason for cancellation" id="payment-cancellation-reason"><Textarea id="payment-cancellation-reason" required maxLength={500} value={cancelReason} disabled={busy} onChange={event => setCancelReason(event.target.value)} /></Field>
        {detail.sent_at && <p className="text-xs text-ink-subtle">Contact the parent separately about the cancelled fee message.</p>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={cancelConfirmed} disabled={busy} onChange={event => setCancelConfirmed(event.target.checked)} />Cancel every linked enrollment and its scheduled sessions.</label>
        <Button type="submit" variant="danger" disabled={busy || !safe || !cancelConfirmed || !cancelReason.trim()}>Confirm cancellation</Button>
        {journey && <Button className="ml-2" type="button" disabled={busy} onClick={() => { setCancelConfirmed(false); setCancelling(false); }}>Keep {detail.lines.length > 1 ? 'enrollments' : 'enrollment'}</Button>}
      </form>
    </section>;
  const messagePanel = detail.status === 'Pending Payment' ? <div id={messageRegionId} hidden={!messageOpen} inert={!messageOpen} className="space-y-3">
      <FeeMessageContent embedded={journey} language={language} onLanguageChange={value => { setLanguage(value); setCopyFeedback(null); setMessageEditable(false); }}
        lessons={detail.review.period.lesson_count} message={message} originalMessage={originalMessage}
        editable={messageEditable} onEditableChange={setMessageEditable}
        onMessageChange={value => { setMessageEdit({ key: messageKey, text: value }); setCopyFeedback(null); }}
        onReset={() => { setMessageEdit(null); setMessageEditable(false); setCopyFeedback(null); }}
        busy={busy} canCopy={canCopy && !!message.trim()} copied={currentCopyFeedback?.kind === 'success' && currentCopyFeedback.message === 'Message copied.'} canShare={canShare}
        onCopy={() => { void run('copy', language, message); }} onClose={() => action ? onActionClose?.() : setMessageOpen(false)} closeLabel="Close fee message"
        onMarkSent={auth.isAdmin && canWrite && !detail.sent_at ? () => { void run('sent'); } : undefined}
        error={messageBlocks.length ? <>{currentCopyFeedback?.kind === 'error' && <p>{currentCopyFeedback.message}</p>}<ul>{messageBlocks.map(reason => <li key={reason}>{reason}</li>)}</ul>{unverified && <Button size="sm" disabled={busy} onClick={() => { void run('refresh'); }}>Refresh payment</Button>}</> : undefined}
        feedback={currentCopyFeedback && !(messageBlocks.length && currentCopyFeedback.kind === 'error') && <BillingCopyFeedbackNotice feedback={currentCopyFeedback} />} />
    </div> : <div id={messageRegionId} hidden={!messageOpen} inert={!messageOpen} className="space-y-3">
      <p className="text-xs text-ink-subtle">Saved fee message for reference. {detail.status === 'Paid' ? 'This payment has already been recorded.' : 'These enrollments were cancelled.'}</p>
      <FeeMessageContent embedded={journey} language={language} onLanguageChange={setLanguage} lessons={detail.review.period.lesson_count}
        message={detail.saved_message?.[language] ?? ''} canCopy={safe && !!detail.saved_message?.[language]?.trim()} onCopy={() => { void run('copy_saved'); }} busy={busy}
        canShare={canShare} copied={currentCopyFeedback?.kind === 'success' && currentCopyFeedback.message === 'Message copied.'}
        feedback={currentCopyFeedback && <BillingCopyFeedbackNotice feedback={currentCopyFeedback} />}
        onClose={() => action ? onActionClose?.() : setMessageOpen(false)} closeLabel="Close fee message"
        error={!detail.saved_message?.[language] ? 'The saved fee message is unavailable for this payment.' : undefined} />
    </div>;
  const collectionHold = !paymentRetry && receiptHeld && <p role="status" className="text-sm text-ink-subtle">{detail.batch_action_issue}</p>;
  const collectionForm = collecting && auth.isAdmin && canWrite && (detail.status === 'Pending Payment' || paymentRetry) && (!receiptHeld || paymentRetry) && <form aria-label="Record received payment" className={journey || presentation === 'default' ? "space-y-4" : "space-y-4 rounded-lg border border-line bg-wash p-4"} onSubmit={event => { event.preventDefault(); void run('paid'); }}>
      <fieldset disabled={paymentRetry} className={bankFile ? 'space-y-3 sm:space-y-4' : 'space-y-4'}>
      {!action && presentation === 'renewal' && <h3 className="font-semibold">Record received payment</h3>}
      {!journey && <p className="text-sm">${detail.review.period.total_fee?.toLocaleString('en-US')} covers all {plural(detail.review.period.lesson_count, 'session')}.</p>}
      <div>
        <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Field label="Payment date" id="received-payment-date">
            <Input id="received-payment-date" type="date" className="dark:[color-scheme:dark]" required value={date} max={localToday()} disabled={busy} onChange={event => setDate(event.target.value)} />
          </Field>
          {autopay ? (
            <ReceiptMethod autopay value={method} disabled={busy || paymentRetry || confirmingUpload || !safe} onChange={setMethod} />
          ) : (
            <ReceiptMethod autopay={false} value={method === 'cash' ? 'cash' : 'bank_transfer'} disabled={busy || paymentRetry || confirmingUpload || !safe} onChange={setMethod} />
          )}
        </div>
        {bankFile && confirmingUpload ? <ReceiptUpload key={receiptScope} file={bankFile} paymentId={detail.id}
          busy={busy} onBack={() => setMethod(method)}
          onConfirm={upload => { void run('upload', language, undefined, upload); }} />
          : bankFile ? <BankFileNotice file={bankFile} method={method} amount={detail.review.period.total_fee}
            disabled={busy || paymentRetry || !safe}
            onUpload={() => setChoice({ scope: receiptScope, method, upload: true })} /> :
          <PaymentScopeNotice manualAutopay={autopay && method !== 'autopay'} />}
      </div>
      <Field label="KMS receipt reference (optional)" id="payment-receipt"><Input id="payment-receipt" value={receipt} maxLength={100} disabled={busy} onChange={event => changeReceipt(event.target.value)} /></Field>
      <p className="text-xs text-ink-subtle">Enter a reference only after the receipt has been issued in KMS.</p>
      <Field label="Payment note (optional)" id="payment-note"><Textarea id="payment-note" value={note} maxLength={5000} disabled={busy} onChange={event => setNote(event.target.value)} /></Field>
      {receipt.trim() && couponReceipt && <ReceiptCouponCheck selected={couponSelected} onSelect={setCouponSelected} usedOn={couponUsedOn} onDate={setCouponUsedOn} busy={busy} />}{duplicateReceipt && <DuplicateReceiptCheck checked={duplicateAcknowledged} onChange={setDuplicateAcknowledged} busy={busy} />}
      <div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={() => action ? onActionClose?.() : setCollecting(false)}>Cancel</Button><Button type="submit" icon={Check} variant="primary" loading={busy && !confirmingUpload} disabled={busy || confirmingUpload || !safe || (!!bankFile && method === 'autopay') || !paymentBatchDateValid(date) || !receiptReady}>{(journey || bankFile) && detail.review.period.total_fee != null ? 'Record ' + formatMOP(detail.review.period.total_fee, 0) : 'Confirm payment'}</Button></div>
      </fieldset>
      {paymentRetry && <div className="space-y-2"><p className="text-sm">The payment result is unconfirmed. Retry the original payment before changing its details.</p><Button type="button" disabled={busy} onClick={() => { void run('paid'); }}>Retry payment</Button></div>}
    </form>;

  const undoForm = (
    <form aria-label="Undo payment" className="space-y-3 rounded-lg border border-line bg-wash p-4"
      onSubmit={event => { event.preventDefault(); void run('undo'); }}>
      <h3 className="font-semibold">Undo payment of {formatMOP(detail.review.period.total_fee ?? 0, 0)}?</h3>
      <p className="text-sm">{journey ? `This marks ${plural(detail.lines.length, 'enrollment')} as Unpaid.` : `This returns ${plural(detail.lines.length, 'enrolment')} to Pending Payment.`}
        {' '}Attendance and schedules stay unchanged. No money will be refunded.</p>
      <Field label="Reason for undoing payment" id={undoId}>
        <Textarea id={undoId} required maxLength={500} value={undoReason} disabled={busy}
          onChange={event => setUndoReason(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" disabled={busy || !safe || !undoReady}>Confirm undo</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => action === 'undo' ? onActionClose?.() : setUndoVersion(null)}>Keep payment</Button>
      </div>
    </form>
  );

  if (action) {
    const canEdit = auth.isAdmin && canWrite && safe;
    const hasEditableCharges = canEditMaterials || hasDeduction;
    return <div className="space-y-3">
      {action !== 'message' && <div className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {action === 'paid' && <strong className="text-base">{detail.review.student.student_name}</strong>}
          <BillingPaymentStatus detail={detail} />
        </div>
        <p className="text-ink-subtle">{detail.lines.length > 1 ? `This action applies to all ${detail.lines.length} enrollments in this payment.` : `Enrollment #${detail.lines[0]?.enrollment_id}`}</p>
        {detail.lines.length > 1 && <ul className="space-y-1 text-xs text-ink-subtle">{detail.lines.map(line => <li key={line.enrollment_id}>#{line.enrollment_id} {line.tutor_name} ({plural(line.lesson_count, 'session')})</li>)}</ul>}
      </div>}
      {!!detail.review_issues.length && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{detail.review_issues.join(' ')}</p>}
      {action !== 'message' && !canEdit && <p role="status" className="text-sm text-ink-subtle">Payment changes are unavailable. Refresh the payment or check your access.</p>}
      {action === 'charges' && canEdit && !hasEditableCharges && <p className="text-sm">This payment has no materials charge or deduction to edit.</p>}
      {action === 'charges' && canEdit && detail.batch_action_issue && <p role="alert" className="text-sm">{detail.batch_action_issue}</p>}
      {action === 'charges' && canEdit && hasEditableCharges && !detail.batch_action_issue && chargeEditor}
      {action === 'paid' && <>{collectionHold}{(canEdit || paymentRetry) && collectionForm}</>}
      {action === 'cancel' && canEdit && <>{cancellationForm}<Button disabled={busy} onClick={onActionClose}>Keep enrollment</Button></>}
      {action === 'undo' && canEdit && (undoOpen && detail.undo_payment_issue === null
        ? <>
            <p className="text-sm text-ink-subtle">{formatShortDate(detail.payment_date)} ({detail.received_method === 'cash' ? 'Cash' : 'Bank transfer'})</p>
            {undoForm}
          </>
        : <p role="alert" className="text-sm">{detail.undo_payment_issue || 'This payment changed. Close and reopen it to review the latest details.'}</p>)}
      {action === 'message' && messagePanel}
      {notice && <p ref={resultNotice} tabIndex={-1} role={notice.error ? 'alert' : 'status'} className="text-sm">{notice.text}</p>}
      {unverified && <Button size="sm" disabled={busy} onClick={() => { void run('refresh'); }}>Refresh payment</Button>}
    </div>;
  }

  const receiptEntryForm = auth.isAdmin && canWrite && <form className="space-y-3" onSubmit={event => { event.preventDefault(); void run('receipt'); }}><Field label="Issued KMS receipt reference" id="issued-kms-receipt"><Input id="issued-kms-receipt" required value={receipt} maxLength={100} disabled={busy} onChange={event => changeReceipt(event.target.value)} /></Field>{couponReceipt && <ReceiptCouponCheck selected={couponSelected} onSelect={setCouponSelected} usedOn={couponUsedOn} onDate={setCouponUsedOn} busy={busy} />}{duplicateReceipt && <DuplicateReceiptCheck checked={duplicateAcknowledged} onChange={setDuplicateAcknowledged} busy={busy} />}<Button type="submit" variant={journey ? 'primary' : 'secondary'} disabled={busy || !safe || !receipt.trim() || !receiptReady}>Record KMS receipt</Button></form>;
  const renewalChecks = paymentReviewChecks(detail);
  const renewalWarnings = renewalChecks.filter(issue => billingCheck(issue.code).severity !== 'info');
  const renewalNotes = renewalChecks.filter(issue => billingCheck(issue.code).severity === 'info');
  if (presentation === 'default' && ((detail.status === 'Pending Payment' && (collecting || editingCharges || cancelling)) || messageOpen)) {
    return <div className="space-y-4">
      <div className="flex items-center gap-2">
        <IconButton label="Back to payment" icon={ArrowLeft} size="sm" disabled={busy || paymentRetry} onClick={() => { setCollecting(false); setEditingCharges(false); setCancelling(false); setMessageOpen(false); }} />
        <h3 className="min-w-0 flex-1 font-semibold">{collecting ? 'Record payment' : editingCharges ? 'Edit charges' : cancelling ? (detail.lines.length > 1 ? 'Cancel enrollments' : 'Cancel enrollment') : 'Fee message'}</h3><BillingPaymentStatus detail={detail} /></div>
      <p className="text-xs text-ink-subtle">{detail.lines.length > 1 ? `This payment covers all ${detail.lines.length} enrollments.` : `Enrollment #${detail.lines[0]?.enrollment_id}`}</p>
      {!!detail.review_issues.length && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{detail.review_issues.join(' ')}</p>}
      {chargeEditor}{cancellationForm}{messagePanel}{collectionHold}{collectionForm}
      {notice && <p ref={resultNotice} tabIndex={-1} role={notice.error ? 'alert' : 'status'} className="text-sm">{notice.text}</p>}
      {unverified && <Button size="sm" disabled={busy} onClick={() => { void run('refresh'); }}>Refresh payment</Button>}
    </div>;
  }
  const warnings = <>
    {detail.review_issues.length > 0 && <ul role="alert" className="list-inside list-disc text-sm text-amber-800 dark:text-amber-300">{detail.review_issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
    <BillingChecks issues={renewalWarnings} compact />

    {detail.message_needs_resend && <p role="status" className="text-sm text-amber-800 dark:text-amber-300">Charges changed after the fee message was sent. Send the revised message to the parent.</p>}
  </>;
  const supplements = <BillingSupplementaryPayments onWrite={onWrite} detail={detail} canWrite={canWrite && auth.isAdmin && !sourceBlocked && !unverified} onUpdate={onUpdate} onBusyChange={onBusyChange} />;
  const sessions = <section aria-label="Enrollment sessions" className={journey ? "space-y-3" : "space-y-3 border-t border-line pt-3"}>
      {presentation !== 'renewal' ? <section aria-label="Linked enrollments" className="space-y-4">
        {presentation === 'default' && <p className="text-xs text-ink-subtle">Coverage: {formatShortDate(detail.review.period.first_lesson_date)} to {formatShortDate(detail.review.period.last_lesson_date)}</p>}
        {detail.lines.map(line => <div key={line.enrollment_id} className="space-y-2">
          <div className={presentation === 'autopay' ? 'flex flex-wrap items-center justify-between gap-2 text-sm' : 'flex flex-wrap items-center justify-between gap-2 text-xs'}>
            {onOpenEnrollment ? <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => onOpenEnrollment(line.enrollment_id)}>Enrollment #{line.enrollment_id}</button> : <Link className="font-medium text-accent-ink hover:underline" href={`/enrollments/${line.enrollment_id}`}>Enrollment #{line.enrollment_id}</Link>}
            <span className="text-ink-subtle">{line.tutor_name}</span>
          </div>
          {presentation === 'autopay' && <AutopaySchedule detail={detail} slotIndex={line.slot_index} count={line.lesson_count} />}
          <BillingEnrollmentSessions enrollmentId={line.enrollment_id} studentId={detail.student_id} />
        </div>)}
      </section> : detail.lines.map(line => <div key={line.enrollment_id} className="space-y-2">{detail.lines.length > 1 && <h4 className="text-sm font-medium">Enrollment #{line.enrollment_id}</h4>}<BillingEnrollmentSessions enrollmentId={line.enrollment_id} studentId={detail.student_id} /></div>)}
    </section>;
  const history = <ol className={journey ? "space-y-2 text-sm" : "mt-3 space-y-2 text-xs"}>{(journey ? [...detail.history].reverse() : detail.history).map((event, index) => <li key={index}>{({ schedule_adjusted: 'Enrollment schedule updated', supplement_paid: 'Additional tuition received', charges: 'Charges updated', confirmed: 'Enrollment created', sent: 'Message marked sent', paid: 'Payment recorded', payment_undone: 'Payment undone', receipt: 'KMS receipt recorded', kms_receipt: 'KMS receipt linked automatically', cancelled: 'Enrollment cancelled', cancel: 'Enrollment cancelled' } as Record<string, string>)[event.kind] ?? event.kind} by {event.actor_name} on {formatShortDate(event.created_at)}
        {event.kind === 'paid' && event.total != null && <p className="mt-1">
          {formatMOP(event.total, 0)} via {event.received_method === 'bank_transfer' ? 'Bank transfer' : event.received_method === 'autopay' ? 'Autopay' : 'Cash'}
          {event.payment_date && ` on ${formatShortDate(event.payment_date)}`}
        </p>}
        {event.reason && <p className="mt-1 whitespace-pre-wrap break-words">{event.reason}
          {event.previous_total != null && event.total != null && ` (${formatMOP(event.previous_total, 0)} → ${formatMOP(event.total, 0)})`}
        </p>}
      </li>)}</ol>;
  const feedback = <>
    {notice && <p ref={resultNotice} tabIndex={-1} role={notice.error ? 'alert' : 'status'} className="text-sm">{notice.text}</p>}
    {unverified && <Button size="sm" disabled={busy} onClick={() => { void run('refresh'); }}>Refresh payment</Button>}
  </>;
  if (journey) {
    const pending = detail.status === 'Pending Payment';
    const paid = detail.status === 'Paid';
    const edit = auth.isAdmin && canWrite;
    const hold = !!detail.batch_action_issue;
    const receiptVisible = paid && edit && !detail.receipt_reference;
    const addingReceipt = receiptVisible && (receiptExpanded ?? couponReceipt);
    const correcting = pending && (editingCharges || cancelling);
    const canCorrect = edit && (pending || (paid && detail.undo_payment_issue !== undefined));
    const sent = detail.sent_at ? 'Sent ' + formatShortDate(detail.sent_at) + (detail.sent_language === 'zh' ? ' (中文)' : detail.sent_language === 'en' ? ' (English)' : '') : 'Not sent';
    return <div className={styles.review}>
      <PaymentSummary detail={detail} journey />
      {warnings}
      {collectionHold}
      {feedback}
      {edit && (pending || paymentRetry) && <PaymentSection label="Record payment" icon={CreditCard} tone="primary"
        disabled={busy || paymentRetry || ((!safe || receiptHeld || correcting) && !collecting)} open={collecting} onToggle={setCollecting}>
        {collectionForm}
      </PaymentSection>}
      {receiptVisible && <PaymentSection label={couponReceipt ? 'Coupon receipt' : 'Add KMS receipt'} icon={ReceiptText}
        value={couponReceipt ? undefined : 'Optional'} open={addingReceipt} onToggle={setReceiptExpanded}
        disabled={busy || undoOpen} tone={couponReceipt ? 'primary' : undefined}>
        {receiptEntryForm}
      </PaymentSection>}
      {supplements}
      <div className={styles.group}>
        <PaymentSection icon={Mail} label="Fee message" value={sent} open={messageOpen} onToggle={setMessageOpen} disabled={busy}>
          {messagePanel}
        </PaymentSection>
        <PaymentSection icon={Calendar} label="Sessions" value={detail.lines.map(line => '#' + line.enrollment_id + ' / ' + line.tutor_name).join(', ')}>
          {sessions}
        </PaymentSection>
        <PaymentSection icon={History} label="Payment history" value={plural(detail.history.length,'entry','entries')}>
          {history}
        </PaymentSection>
      </div>
      {canCorrect && <PaymentSection label="More actions" icon={Ellipsis} disabled={busy || correcting || undoOpen}>
        {pending && (canEditMaterials || hasDeduction) && <PaymentSection label="Edit charges" icon={ReceiptText} open={editingCharges}
          disabled={busy || (!editingCharges && (!safe || hold || collecting || cancelling))}
          onToggle={next => {
            if (next) {
              setChargeMaterials(existingMaterials > 0); setKeepDeduction(true);
              setChargeReason(''); setChargeVersion(detail.version);
            }
            setEditingCharges(next);
          }}>
          {chargeEditor}
        </PaymentSection>}
        {pending && <PaymentSection label={detail.lines.length > 1 ? 'Cancel enrollments' : 'Cancel enrollment'} icon={XCircle} tone="danger"
          disabled={busy || (!cancelling && (!safe || collecting || editingCharges))} open={cancelling}
          onToggle={next => { setCancelConfirmed(false); setCancelling(next); }}>
          {cancellationForm}
        </PaymentSection>}
        {paid && (detail.undo_payment_issue ? <p>Undo payment is unavailable. {detail.undo_payment_issue}</p> :
          <PaymentSection label="Undo payment" icon={Undo2} tone="danger" open={undoOpen}
            disabled={busy || (!undoOpen && (!safe || addingReceipt))}
            onToggle={next => { setUndoReason(''); setUndoVersion(next ? detail.version : null); }}>
            {undoForm}
          </PaymentSection>)}
      </PaymentSection>}
      <BillingChecks issues={renewalNotes} presentation="renewal" />
    </div>;
  }
  return <div className="space-y-4">
    <PaymentSummary detail={detail} onOpenEnrollment={onOpenEnrollment} flat={presentation === 'default'} autopay={presentation === 'autopay'} />
    {warnings}
    {detail.status === 'Pending Payment' && presentation !== 'autopay' && <div className="flex flex-wrap gap-2">
      {auth.isAdmin && canWrite && <Button size="sm" icon={CreditCard} variant="primary" disabled={!safe || busy || receiptHeld} onClick={() => { setCollecting(value => !value); setCancelling(false); setEditingCharges(false); }}>Record payment</Button>}
      {auth.isAdmin && canWrite && (canEditMaterials || hasDeduction) && <Button size="sm" variant="secondary" disabled={busy || !safe || !!detail.batch_action_issue} title={detail.batch_action_issue || undefined} aria-expanded={editingCharges} aria-controls={chargeRegionId} onClick={() => {
        setEditingCharges(value => !value); setChargeMaterials(existingMaterials > 0); setKeepDeduction(true);
        setChargeReason(''); setChargeVersion(detail.version); setCollecting(false); setCancelling(false);
      }}>Edit charges</Button>}
      {auth.isAdmin && canWrite && <Button size="sm" variant="secondary" icon={XCircle} iconClassName="text-red-600 dark:text-red-400" disabled={busy || !safe} aria-expanded={cancelling} aria-controls={cancelRegionId} onClick={() => { setCancelling(value => !value); setCollecting(false); setEditingCharges(false); }}>Cancel {detail.lines.length > 1 ? 'enrollments' : 'enrollment'}</Button>}
    </div>}
    {chargeEditor}
    {cancellationForm}
    {messagePanel}
    {collectionHold}{collectionForm}
    {presentation !== 'autopay' && detail.status === 'Paid' && <section aria-label="Received payment" className="space-y-3 border-t border-line pt-3"><h3 className="text-sm font-semibold">Received payment</h3><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm"><dt className="text-ink-subtle">Payment date</dt><dd>{formatShortDate(detail.payment_date)}</dd><dt className="text-ink-subtle">Received by</dt><dd>{receivedMethod(detail)}</dd>{detail.receipt_reference && <><dt className="text-ink-subtle">KMS receipt</dt><dd className="min-w-0 [overflow-wrap:anywhere]">{detail.receipt_reference}</dd></>}{detail.note && <><dt className="text-ink-subtle">Payment note</dt><dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{detail.note}</dd></>}</dl></section>}
    <BillingPaymentMessageStatus detail={detail} disabled={busy} expanded={messageOpen} controls={messageRegionId} onOpen={() => setMessageOpen(value => !value)} />
    {detail.status === 'Cancelled' && detail.note && <section className="space-y-1 border-t border-line pt-3"><h3 className="text-sm font-semibold">Reason for cancellation</h3><p className="min-w-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{detail.note}</p></section>}
    {auth.isAdmin && canWrite && detail.status === 'Paid' && detail.undo_payment_issue !== undefined && (
      detail.undo_payment_issue
        ? <p className="text-sm text-ink-subtle">Undo payment is unavailable. {detail.undo_payment_issue}</p>
        : undoOpen
          ? undoForm
          : <Button size="sm" variant="secondary" icon={Undo2} disabled={busy || !safe}
              onClick={() => { setUndoReason(''); setUndoVersion(detail.version); }}>Undo payment</Button>
    )}
    {detail.status === 'Paid' && !undoOpen && !detail.receipt_reference && (couponReceipt
      ? <section className="space-y-3 rounded border border-line p-3"><h3 className="text-sm font-semibold">Coupon receipt</h3>{receiptEntryForm}</section>
      : auth.isAdmin && canWrite && <details className="rounded border border-line p-3"><summary className="cursor-pointer text-sm">Add KMS receipt (optional)</summary><div className="mt-3">{receiptEntryForm}</div></details>)}

    {supplements}
    {sessions}
    <BillingChecks issues={renewalNotes} presentation="renewal" />
    <details className="border-t border-line pt-3"><summary className="cursor-pointer text-sm">Payment history</summary>{history}</details>
    {feedback}
  </div>;
}

function paymentReviewChecks(detail: BillingPaymentDetail) {
  const period = detail.review.period;
  return detail.review.issues.filter(issue => (issue.period === null || issue.period === period.number)
    && !detail.review.confirmed_checks.includes(issue.code as BillingConfirmableCheck)
    && !(issue.code === 'MANDATE_NOT_READY' && period.collection.method === 'manual'));
}

function AutopaySchedule({ detail, slotIndex, count }: { detail: BillingPaymentDetail; slotIndex: number; count: number }) {
  const slot = detail.review.scenario.slots[slotIndex];
  const schedule = [slot?.weekday, slot?.time_slot, slot?.location].filter(Boolean).join(', ');
  return <div className="flex flex-wrap justify-between gap-1 text-sm">
    {schedule && <span>{schedule}</span>}
    {detail.lines.length > 1 && <span className="text-ink-subtle">{count} billed</span>}
  </div>;
}

function PaymentSummary({ journey, detail, onOpenEnrollment, flat = false, autopay = false }: { journey?: boolean; flat?: boolean; autopay?: boolean; detail: BillingPaymentDetail; onOpenEnrollment?: (id: number) => void }) {
  const period = detail.review.period;
  const multiple = detail.lines.length > 1;
  const breakdown = period.deductions.length > 0 || period.materials_fee !== 0;
  const status = billingPaymentStatus(detail);
  const feeDetails = breakdown && <dl aria-label="Fee breakdown" className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm">
      <dt className="text-ink-subtle">Tuition</dt><dd>{formatMOP(period.gross_tuition, 0)}</dd>
      {period.deductions.map((deduction, index) => <div key={index} className="contents"><dt className="text-ink-subtle">{deduction.kind === 'trial' ? 'Trial deduction' : deduction.kind === 'staff' ? 'Staff voucher' : 'Coupon'}</dt><dd>−{formatMOP(deduction.amount, 0)}</dd></div>)}
      {period.materials_fee !== 0 && <><dt className="text-ink-subtle">Materials fee</dt><dd>{period.materials_fee === null ? 'To confirm' : formatMOP(period.materials_fee, 0)}</dd></>}
    </dl>;
  if (journey) return <JourneyPaymentSummary detail={detail} breakdown={feeDetails} />;
  if (flat) return <section aria-label="Enrollment fee" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-xs font-medium text-ink-subtle">{multiple ? 'Combined payment total' : 'Payment total'}</h3><p className="text-2xl font-semibold tabular-nums">{period.total_fee === null ? 'To confirm' : formatMOP(period.total_fee, 0)}</p></div>
      <BillingPaymentStatus detail={detail} />
    </div>
    {feeDetails}
    {detail.status === 'Pending Payment' && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-line pt-3 text-xs">
      <dt className="text-ink-subtle">Collection</dt><dd className="text-right"><PaymentMethodBadge method={period.collection.method} /></dd>
      <dt className="text-ink-subtle">{period.collection.method === 'manual' ? 'Pay before' : 'Debit dates'}</dt><dd className="text-right">{period.collection.method === 'manual' ? formatShortDate(period.collection.due_before_lesson) : `${formatShortDate(period.collection.debit_from)} to ${formatShortDate(period.collection.debit_to)}`}</dd>
    </dl>}
  </section>;
  const fees = breakdown && <dl aria-label="Fee breakdown" className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-line pt-2 text-xs">
    <dt>Tuition</dt><dd>{formatMOP(period.gross_tuition, 0)}</dd>
    {period.deductions.map((deduction, index) => <div key={index} className="contents"><dt>{deduction.kind === 'trial' ? 'Trial deduction' : deduction.kind === 'staff' ? 'Staff voucher' : 'Coupon'}</dt><dd>−{formatMOP(deduction.amount, 0)}</dd></div>)}
    {period.materials_fee !== 0 && <><dt>Materials</dt><dd>{period.materials_fee === null ? 'To confirm' : formatMOP(period.materials_fee, 0)}</dd></>}
  </dl>;
  if (autopay) {
    const collection = period.collection;
    const windowPassed = collection.method === 'autopay' && status === 'Overdue';
    return <section aria-label="Enrollment fee" className="space-y-3">
      <div className="space-y-3 rounded-lg border border-line bg-wash p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-lg font-semibold tabular-nums">{period.total_fee === null ? 'To confirm' : formatMOP(period.total_fee, 0)}</strong>
          {windowPassed ? <Badge tone="warning">Unpaid</Badge> : <BillingPaymentStatus detail={detail} />}
        </div>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-ink-subtle">Lessons ({period.lesson_count})</dt>
            <dd>{formatShortDate(period.first_lesson_date)} to {formatShortDate(period.last_lesson_date)}</dd></div>
          {detail.status === 'Pending Payment' ? <div>
            <dt className="flex flex-wrap items-center gap-2 text-ink-subtle">{collection.method === 'manual' ? 'Pay before' : 'Debit dates'}<PaymentMethodBadge method={collection.method} /></dt>
            <dd>{collection.method === 'manual' ? formatShortDate(collection.due_before_lesson) : `${formatShortDate(collection.debit_from)} to ${formatShortDate(collection.debit_to)}`}</dd>
            {windowPassed && <dd className="mt-1 flex items-center gap-1.5 text-sm font-medium text-amber-800 dark:text-amber-300">
              <Clock3 className="size-4 shrink-0" aria-hidden />Debit window passed
            </dd>}
          </div> : <div className="flex items-center gap-2 sm:block"><dt className="text-ink-subtle">Payment plan</dt><dd><PaymentMethodBadge method={collection.method} /></dd></div>}
        </dl>
        {fees}
      </div>
      {detail.status === 'Paid' && <section aria-label="Received payment" className="space-y-3 text-sm">
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <div><dt className="text-ink-subtle">Received by</dt><dd className="font-semibold">{receivedMethod(detail)}</dd></div>
          <div><dt className="text-ink-subtle">Payment date</dt><dd>{formatShortDate(detail.payment_date)}</dd></div>
          {detail.receipt_reference && <div className="min-w-0"><dt className="text-ink-subtle">KMS receipt</dt><dd className="[overflow-wrap:anywhere]">{detail.receipt_reference}</dd></div>}
        </dl>
        {detail.note && <div className="rounded-lg border border-line p-3">
          <h3 className="mb-1 font-semibold">Payment note</h3>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{detail.note}</p>
        </div>}
      </section>}
    </section>;
  }
  return <section aria-label="Enrollment fee" className="overflow-hidden rounded-lg border border-line">
    <section aria-label="Linked enrollments" className="divide-y divide-line px-3">
      {detail.lines.map((line, index) => {
        const slot = detail.review.scenario.slots[line.slot_index];
        const enrollment = `Enrollment #${line.enrollment_id}`;
        return <div key={line.enrollment_id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {onOpenEnrollment ? <button type="button" className="text-sm font-semibold text-accent-ink hover:underline" onClick={() => onOpenEnrollment(line.enrollment_id)}>{enrollment}</button> : <Link className="text-sm font-semibold text-accent-ink hover:underline" href={`/enrollments/${line.enrollment_id}`}>{enrollment}</Link>}
            {index === 0 && <Badge tone={status === 'Cancelled' ? 'neutral' : status === 'Paid' ? 'success' : status === 'Overdue' ? 'danger' : 'warning'}>{status}</Badge>}
          </div>
          <p className="flex items-center gap-2 text-sm"><UserRound className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />{line.tutor_name}{multiple && <span className="ml-auto text-xs text-ink-subtle">{plural(line.lesson_count, 'session')}</span>}</p>
          {slot && <p className="flex items-center gap-2 text-xs text-ink-subtle"><Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{[slot.weekday, slot.time_slot, slot.location].filter(Boolean).join(', ')}</span></p>}
        </div>;
      })}
    </section>
    <div className="space-y-3 border-t border-line bg-wash p-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
        <dt className="text-ink-subtle">Dates</dt><dd className="text-right">{formatShortDate(period.first_lesson_date)} to {formatShortDate(period.last_lesson_date)}</dd>
        {detail.status === 'Pending Payment' && <><dt className="text-ink-subtle">{period.collection.method === 'manual' ? 'Pay before' : 'Debit dates'}</dt><dd className="text-right">{period.collection.method === 'manual' ? formatShortDate(period.collection.due_before_lesson) : `${formatShortDate(period.collection.debit_from)} to ${formatShortDate(period.collection.debit_to)}`}</dd></>}
      </dl>
      <div className="flex flex-wrap items-end justify-between gap-2 border-t border-line pt-3"><div><strong className="text-lg">{period.total_fee === null ? 'To confirm' : formatMOP(period.total_fee, 0)}</strong><p className="mt-0.5 text-xs text-ink-subtle">{plural(period.lesson_count, 'session')}</p></div><PaymentMethodBadge method={period.collection.method} /></div>
      {fees}
    </div>
  </section>;
}
