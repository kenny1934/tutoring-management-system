'use client';
import draftStyles from './BillingSavedDrafts.module.css';
import { CalendarPlus, FileClock, Pencil, Trash2, History, NotebookPen, Ellipsis, Mail, CheckCircle, AlertTriangle, ChevronRight } from 'lucide-react';
import { PaymentSection } from './JourneyPaymentSections';
import styles from './JourneyPaymentSections.module.css';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { Badge, Button, buttonClasses } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { useAuth } from '@/contexts/AuthContext';
import { billingAPI } from '@/lib/billing-api';
import { invalidateRenewalQueueCache } from '@/lib/renewal-queue';
import { formatMOP, plural, formatShortDate } from '@/lib/formatters';
import {
  BillingCopyFeedbackNotice,
  BillingDraftFocus,
  BillingDraftMessage,
  BillingDraftSummaryContent,
  billingDraftAuthScope,
  billingDraftTutorId,
  type BillingCopyFeedback,
} from './BillingDraftReview';
import type { BillingDraftSummary, BillingDraftDetail, BillingPaymentDetail } from '@/types/billing';
import { BillingConfirmDraft } from './BillingConfirmDraft';

export function BillingSavedDrafts({ studentId, scope, refreshKey, initialDraftId, savedRevision, onDraftClosed, onDiscarded, onRevise, workflowAvailable = false, workflowWritesAvailable = false, onConfirmed, onOpenPayment, inline = false, onBusyChange }: {
  studentId: number;
  inline?: boolean;
  onBusyChange?: (busy: boolean) => void;
  scope: string;
  refreshKey?: string | number;
  initialDraftId?: string | null;
  savedRevision?: number;
  onDraftClosed?: () => void;
  onDiscarded?: (id: string) => void;
  onRevise?: (detail: BillingDraftDetail) => void;
  workflowAvailable?: boolean;
  workflowWritesAvailable?: boolean;
  onConfirmed?: (payment: BillingPaymentDetail) => void;
  onOpenPayment?: (id: string) => void;
}) {
  const auth = useAuth();
  const canManage = auth.isAdmin && !auth.isReadOnly;
  const tutorId = billingDraftTutorId(auth);
  const identity = JSON.stringify([studentId, scope, billingDraftAuthScope(auth), refreshKey]);
  const initialToken = JSON.stringify([studentId, scope, billingDraftAuthScope(auth), initialDraftId, savedRevision]);
  const [dismissedInitial, setDismissedInitial] = useState<string | null>(null);
  const [selection, setSelection] = useState<{
    identity: string;
    id: string;
    revision?: number;
    history?: BillingDraftDetail['history'];
  } | null>(null);
  const selected =
    selection?.identity === identity
      ? selection
      : initialDraftId && dismissedInitial !== initialToken
        ? { identity, id: initialDraftId, revision: undefined, history: undefined }
        : null;
  const list = useSWR(['billing-saved-drafts', identity, true], () => billingAPI.studentDrafts(studentId, undefined, tutorId, true), {
    keepPreviousData: false,
  });
  const detailKey = selected ? JSON.stringify([identity, selected.id, selected.revision]) : null;
  const details = useSWR(
    detailKey ? ['billing-draft-detail', detailKey] : null,
    () => billingAPI.draft(selected!.id, selected!.revision, undefined, tutorId),
    { keepPreviousData: false },
  );
  const detail = selected && details.data?.student_id === studentId && details.data.id === selected.id ? details.data : null;
  const summary = list.data?.find((item) => item.student_id === studentId && item.id === selected?.id);
  const discarded = detail?.state === 'discarded' || summary?.state === 'discarded';
  const paymentId = detail?.confirmed_payment_id || summary?.confirmed_payment_id;
  const currentRevision = Math.max(detail?.current_revision ?? 0, summary?.current_revision ?? 0);
  const viewedRevision = detail?.revision ?? selected?.revision;
  // Keep the revision buttons mounted and focused while loading, never the previous fee message.
  const history = detail?.history ?? selected?.history;
  const trigger = useRef<HTMLButtonElement | null>(null);
  const section = useRef<HTMLElement>(null);
  const listNotice = useRef<HTMLParagraphElement>(null);
  const operation = useRef<AbortController | null>(null);
  const current = useRef(detailKey); current.current = detailKey;
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; value: BillingCopyFeedback } | null>(null);
  useEffect(() => { setCopyFeedback(null); }, [detailKey]);
  const [listStatus, setListStatus] = useState<{ identity: string; text: string } | null>(null);
  const [copyingKey, setCopyingKey] = useState<string | null>(null);
  const [unverifiedKey, setUnverifiedKey] = useState<string | null>(null);
  const [discardTarget, setDiscardTarget] = useState<{ identity: string; id: string; revision: number } | null>(null);
  const target = discardTarget?.identity === identity ? discardTarget : null;
  const [discardingKey, setDiscardingKey] = useState<string | null>(null);
  const discarding = discardingKey === identity;
  const [discardError, setDiscardError] = useState<string | null>(null);
  const discardRetry = useRef<{ content: string; token: string } | null>(null);
  const copying = !!detailKey && copyingKey === detailKey;
  const [confirming, setConfirming] = useState(false);
  const busy = copying || discarding || confirming;
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  useEffect(() => () => operation.current?.abort(), [detailKey, identity]);
  useEffect(() => { if (!initialDraftId) setDismissedInitial(null); }, [initialDraftId]);
  const close = (restoreFocus = true) => {
    if (discarding) return;
    operation.current?.abort(); setCopyFeedback(null); setSelection(null); setDismissedInitial(initialToken); onDraftClosed?.();
    if (restoreFocus && initialDraftId && !trigger.current) requestAnimationFrame(() => {
      const tabId = section.current?.closest('[role="tabpanel"]')?.getAttribute('aria-labelledby');
      if (tabId) document.getElementById(tabId)?.focus();
    });
  };

  function askDiscard(id: string, revision: number) {
    if (!canManage || discarding || copying) return;
    setDiscardTarget({ identity, id, revision }); setDiscardError(null);
  }

  async function discard() {
    if (!target || !canManage || discarding) return;
    const content = JSON.stringify(target);
    if (discardRetry.current?.content !== content) discardRetry.current = { content, token: crypto.randomUUID() };
    const abort = new AbortController(); operation.current = abort; setDiscardingKey(identity); setDiscardError(null);
    try {
      const result = await billingAPI.discardDraft(target.id, { expected_revision: target.revision, idempotency_key: discardRetry.current.token }, abort.signal);
      if (abort.signal.aborted || currentIdentity.current !== identity) return;
      if (selected?.id === target.id && selected.revision === undefined) await details.mutate(result, false);
      if (abort.signal.aborted || currentIdentity.current !== identity) return;
      await list.mutate(
        (items) =>
          items?.map((item) =>
            item.id !== target.id ? item : { ...item, state: 'discarded' as const, current_revision: result.current_revision },
          ),
        false,
      );
      if (abort.signal.aborted || currentIdentity.current !== identity) return;
      discardRetry.current = null;
      setDiscardTarget(null); setSelection(null); setDismissedInitial(initialToken);
      setListStatus({ identity, text: 'Draft discarded.' });
      requestAnimationFrame(() => listNotice.current?.focus());
      onDraftClosed?.(); onDiscarded?.(target.id);
      void invalidateRenewalQueueCache();
      void list.mutate();
    } catch (error) {
      if (!abort.signal.aborted && currentIdentity.current === identity) {
        setDiscardError(error instanceof Error ? error.message : 'Could not discard this draft. Try again.');
        if ((error as { status?: number }).status === 409) { void list.mutate(); if (selected) void details.mutate(); }
      }
    } finally { setDiscardingKey(value => value === identity ? null : value); }
  }

  async function copy(language: 'zh' | 'en') {
    if (!detail || !canCopy || !detailKey || current.current !== detailKey || busy) return;
    const key = detailKey;
    const abort = new AbortController(); operation.current = abort; setCopyingKey(key); setCopyFeedback(null);
    try {
      const fresh = await billingAPI.draft(detail.id, detail.revision, abort.signal, tutorId);
      if (abort.signal.aborted || current.current !== key) return;
      if (fresh.state === 'discarded' || fresh.confirmed_payment_id || !fresh.can_copy || fresh.stale_reasons.length || fresh.revision !== fresh.current_revision || fresh.review.review_hash !== detail.review.review_hash || fresh.review.message.blocked_reasons.length || !fresh.review.message[language]) {
        await details.mutate(fresh, false);
        if (abort.signal.aborted || current.current !== key) return;
        setCopyFeedback({ key, value: { kind: 'info', message: 'This draft changed. Review the latest payment before copying.' } }); return;
      }
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable in this browser.');
      await navigator.clipboard.writeText(fresh.review.message[language]);
      if (!abort.signal.aborted && current.current === key) setCopyFeedback({ key, value: { kind: 'success', message: 'Message copied.' } });
    } catch (error) {
      if (!abort.signal.aborted && current.current === key) {
        setUnverifiedKey(key);
        setCopyFeedback({ key, value: { kind: 'error', message: error instanceof Error ? error.message : 'Could not copy this message.' } });
      }
    } finally { if (current.current === key) setCopyingKey(null); }
  }

  const currentUnconfirmed = !!detail && !discarded && !paymentId && detail.revision === currentRevision;
  const reasons = [...new Set([...(detail?.stale_reasons ?? []), ...(detail?.review.message.blocked_reasons ?? [])])];
  const stale = currentUnconfirmed && (!detail.can_copy || reasons.length > 0);
  const canCopy = currentUnconfirmed && !stale && unverifiedKey !== detailKey;
  const messageReview = detail && unverifiedKey === detailKey
    ? { ...detail.review, message: { ...detail.review.message, zh: null, en: null, blocked_reasons: ['Retry this revision to confirm its payment details.'] } }
    : detail?.review;
  const visibleDrafts = list.data?.filter((draft) => draft.student_id === studentId);
  const activeCopyFeedback = copyFeedback?.key === detailKey ? copyFeedback.value : null;

  const active = (visibleDrafts ?? []).filter((d) => d.state !== 'discarded' && !d.confirmed_payment_id);
  const past = (visibleDrafts ?? []).filter((d) => d.state === 'discarded' || d.confirmed_payment_id);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  function openPayment(id: string, fromModal = false) {
    if (!onOpenPayment)
      return (
        <Link
          className={buttonClasses({ size: 'sm' })}
          href={`/billing/students/${studentId}?view=payments&payment=${encodeURIComponent(id)}`}
        >
          Open payment
        </Link>
      );
    return (
      <Button
        size={fromModal ? undefined : 'sm'}
        variant={fromModal ? 'primary' : 'secondary'}
        onClick={() => {
          if (fromModal) close(false);
          onOpenPayment(id);
        }}
      >
        Open payment
        <ChevronRight size={15} />
      </Button>
    );
  }
  const row = (draft: BillingDraftSummary, history: boolean) => {
    const done = !!draft.confirmed_payment_id;
    const inspect = (event: React.MouseEvent<HTMLButtonElement>) => {
      trigger.current = event.currentTarget;
      setSelection({ identity, id: draft.id });
    };
    return (
      <article key={draft.id} className={draftStyles.row}>
        <div className={draftStyles.pair}>
          <b>
            {formatShortDate(draft.coverage_from)} – {formatShortDate(draft.coverage_through)}
          </b>
          <strong>{draft.total_fee == null ? 'Fee to confirm' : formatMOP(draft.total_fee, 0)}</strong>
        </div>
        <div className={draftStyles.facts}>
          <PaymentMethodBadge method={draft.payment_method} />
          <span>{plural(draft.lesson_count, 'session')}</span>
          {history && <Badge tone={done ? 'success' : 'neutral'}>{done ? 'Enrollment created' : 'Discarded'}</Badge>}
        </div>
        <div className={draftStyles.pair}>
          <span className={draftStyles.facts}>Updated {formatShortDate(draft.updated_at)}</span>
          <div className={draftStyles.links}>
            <Button
              size="sm"
              variant={history && done ? 'quiet' : active.length === 1 && !history ? 'primary' : 'secondary'}
              onClick={inspect}
            >
              {history || !canManage ? 'View draft' : 'Review draft'}
              {!history && <ChevronRight size={15} />}
            </Button>
            {draft.confirmed_payment_id && openPayment(draft.confirmed_payment_id)}
          </div>
        </div>
      </article>
    );
  };
  const changeRevision = (revision: number) => {
    if (!busy && selected) setSelection({ identity, id: selected.id, revision, history });
  };
  const older = viewedRevision !== undefined && viewedRevision < currentRevision;
  const status = discarded
    ? 'Discarded'
    : older
      ? 'Earlier revision'
      : paymentId
        ? 'Enrollment created'
        : stale
          ? 'Needs review'
          : 'Draft';
  const revise = () => {
    if (detail && onRevise && !busy) {
      close(false);
      onRevise(detail);
    }
  };
  const detailBody = (
    <div className={styles.review} key={JSON.stringify([identity, selected?.id])}>
      {details.error && (
        <div role="alert" className="space-y-2 text-sm text-red-700 dark:text-red-300">
          <p>Could not load this revision.</p>
          <Button size="sm" onClick={() => details.mutate()}>
            Retry revision
          </Button>
        </div>
      )}
      {!detail && !details.error && (
        <p role="status" className="text-sm text-ink-subtle">
          Loading revision…
        </p>
      )}
      {detail && !details.error && (
        <>
          {initialDraftId === detail.id && savedRevision === detail.revision && !discarded && (
            <p role="status" className="text-sm">
              Draft saved. Revision {detail.revision}.
            </p>
          )}
          <section className={styles.bill}>
            <div className={draftStyles.pair}>
              <strong>
                {detail.review.period.total_fee == null ? 'Fee to confirm' : formatMOP(detail.review.period.total_fee, 0)}
              </strong>
              <Badge tone={discarded || older ? 'neutral' : paymentId ? 'success' : stale ? 'warning' : 'info'}>{status}</Badge>
            </div>
            <div className={draftStyles.pair}>
              <b>
                {formatShortDate(detail.review.period.first_lesson_date)} – {formatShortDate(detail.review.period.last_lesson_date)}
              </b>
              <span>{plural(detail.review.period.lesson_count, 'session')}</span>
            </div>
            <div className={draftStyles.pair}>
              <PaymentMethodBadge method={detail.review.period.collection.method} />
              <span>Revision {detail.revision}</span>
            </div>
            {detail.note && (
              <div className={draftStyles.note}>
                <NotebookPen size={16} />
                {detail.note}
              </div>
            )}
          </section>
          {older && (
            <Button icon={History} onClick={() => changeRevision(currentRevision)}>
              View latest revision
            </Button>
          )}
          {paymentId && !older && openPayment(paymentId, true)}
          {stale && (
            <div className={draftStyles.warn}>
              <div className={draftStyles.facts}>
                <AlertTriangle size={17} />
                {reasons.join(' ').replace(' Review this draft again.', '') || 'Check the current enrollment and fee.'}
              </div>
              {canManage && onRevise && (
                <Button variant="primary" icon={Pencil} onClick={revise}>
                  Revise draft
                </Button>
              )}
            </div>
          )}
          <BillingDraftSummaryContent review={detail.review} compact presentation="renewal" />
          {currentUnconfirmed &&
            !stale &&
            canManage &&
            (workflowAvailable && workflowWritesAvailable && onConfirmed ? (
              <BillingConfirmDraft
                canWrite
                onBusyChange={setConfirming}
                draft={detail}
                onConfirmed={(payment) => {
                  close(false);
                  onConfirmed(payment);
                }}
              />
            ) : (
              <div>
                <Button icon={CalendarPlus} disabled>
                  Create enrollment
                </Button>
                <p className="mt-1 text-sm text-ink-subtle">Enrollment creation is not enabled yet.</p>
              </div>
            ))}
          {currentUnconfirmed && !stale && messageReview ? (
            <PaymentSection label="Fee message" icon={Mail}>
              <BillingDraftMessage
                review={messageReview}
                canCopy={canCopy}
                onCopy={copy}
                busy={busy}
                feedback={activeCopyFeedback}
                onLanguageChange={() => setCopyFeedback(null)}
              />
              {unverifiedKey === detailKey && (
                <Button
                  size="sm"
                  onClick={async () => {
                    const key = detailKey;
                    try {
                      await details.mutate();
                      if (current.current === key) {
                        setUnverifiedKey(null);
                        setCopyFeedback(null);
                      }
                    } catch {
                      /* SWR exposes the revision error above. */
                    }
                  }}
                >
                  Retry revision
                </Button>
              )}
            </PaymentSection>
          ) : (
            activeCopyFeedback && <BillingCopyFeedbackNotice feedback={activeCopyFeedback} />
          )}
        </>
      )}
      {history && (
        <PaymentSection label="Revision history" icon={History} value={plural(history.length, 'entry', 'entries')}>
          <div className={draftStyles.versions}>
            {history.map((item) => (
              <button
                type="button"
                key={item.revision}
                aria-label={item.action === 'discarded' ? 'Discarded' : `Revision ${item.revision}`}
                aria-current={item.revision === viewedRevision}
                aria-disabled={busy || item.revision === viewedRevision}
                onClick={() => {
                  if (item.revision !== viewedRevision) changeRevision(item.revision);
                }}
              >
                <span className={draftStyles.pair}>
                  <b>{item.action === 'discarded' ? 'Discarded' : 'Revision ' + item.revision}</b>
                  {item.revision === viewedRevision ? <CheckCircle size={16} /> : <ChevronRight size={16} />}
                </span>
                <span className={draftStyles.pair}>
                  {item.created_by_name}
                  <span>{formatShortDate(item.created_at)}</span>
                </span>
                {item.note && <span>{item.note}</span>}
              </button>
            ))}
          </div>
        </PaymentSection>
      )}
      {!details.error && currentUnconfirmed && canManage && (
        <PaymentSection label="More actions" icon={Ellipsis}>
          <div className={draftStyles.links}>
            {!stale && onRevise && (
              <Button size="sm" icon={Pencil} disabled={busy} onClick={revise}>
                Revise draft
              </Button>
            )}
            <Button size="sm" icon={Trash2} disabled={busy} onClick={() => askDiscard(detail.id, detail.current_revision)}>
              Discard draft
            </Button>
          </div>
        </PaymentSection>
      )}
    </div>
  );

  return (
    <section ref={section} aria-label="Saved payment drafts" className="space-y-3">
      {!inline && (
        <>
          {listStatus?.identity === identity && (
            <p ref={listNotice} role="status" tabIndex={-1} className="text-sm outline-none">
              {listStatus.text}
            </p>
          )}
          {list.error && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-300">
              <span>Could not load saved drafts.</span>
              <Button size="sm" onClick={() => list.mutate()}>
                Retry
              </Button>
            </div>
          )}
          {!list.data && !list.error && (
            <p role="status" className="text-sm text-ink-subtle">
              Loading drafts…
            </p>
          )}
          {visibleDrafts && !list.error && (
            <div className={styles.review}>
              {active.length > 0 && (
                <section className={draftStyles.group}>
                  <h2>
                    <FileClock size={17} />
                    Saved drafts<Badge>{active.length}</Badge>
                  </h2>
                  {active.map((d) => row(d, false))}
                </section>
              )}
              {!active.length && (
                <div className={draftStyles.empty}>
                  <CheckCircle size={18} />
                  {past.length ? 'No drafts to review' : 'No saved drafts'}
                </div>
              )}
              {!!past.length && (
                <PaymentSection
                  label="Draft history"
                  icon={History}
                  value={plural(past.length, 'record')}
                  open={expanded ?? !active.length}
                  onToggle={setExpanded}
                >
                  <div className={draftStyles.past}>{past.map((d) => row(d, true))}</div>
                </PaymentSection>
              )}
            </div>
          )}
        </>
      )}
      {inline && listStatus?.identity === identity && (
        <p ref={listNotice} role="status" tabIndex={-1} className="text-sm outline-none">
          {listStatus.text}
        </p>
      )}
      {inline ? (
        selected && detailBody
      ) : (
        <Modal
          key={identity}
          isOpen={!!selected}
          closeDisabled={confirming || discarding}
          onClose={() => close()}
          title={
            detail
              ? (older ? 'Revision ' + detail.revision : 'Draft') + ' / ' + detail.review.student.student_name
              : 'Saved payment draft'
          }
          size="xl"
          className={styles.modal}
        >
          <BillingDraftFocus trigger={trigger} suspended={!!target}>
            {detailBody}
          </BillingDraftFocus>
        </Modal>
      )}
      <ConfirmDialog
        isOpen={!!target}
        title="Discard draft?"
        message={
          <>
            <p>The draft will move to Draft history.</p>
            {discardError && (
              <p role="alert" className="mt-2 text-red-700 dark:text-red-300">
                {discardError}
              </p>
            )}
          </>
        }
        confirmText="Discard draft"
        cancelText="Keep draft"
        variant="danger"
        loading={discarding}
        onConfirm={() => {
          void discard();
        }}
        onCancel={() => setDiscardTarget(null)}
      />
    </section>
  );
}
