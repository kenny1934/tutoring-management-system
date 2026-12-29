'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { CheckCircle2, AlertCircle, Landmark, Pencil, Settings2 } from 'lucide-react';
import { Badge, Button, Field, Select } from '@/components/controls';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { Modal } from '@/components/ui/modal';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { useAuth } from '@/contexts/AuthContext';
import { billingAPI } from '@/lib/billing-api';
import { invalidateRenewalQueueCache } from '@/lib/renewal-queue';
import type { BillingMethod, BillingPreferences } from '@/types/billing';
import { BillingDraftFocus, billingDraftAuthScope, billingDraftTutorId } from './BillingDraftReview';

interface BillingPaymentSettingsProps {
  studentId: number;
  onSaved: (value: BillingPreferences) => void;
  studentName?: string;
  studentNumber?: string;
  initialAuthorisationOpen?: boolean;
  authorisationBlocked?: boolean;
  onAuthorisationOpenChange?: (open: boolean) => void;
  storageAvailable?: boolean;
  canWrite?: boolean;
  presentation?: 'profile' | 'compact' | 'inline' | 'badge' | 'authorisation' | 'authorisation-inline' | 'authorisation-roster';
  recordedMethod?: BillingMethod | null;
  mandateReady?: boolean | null;
  previewMethod?: BillingMethod | null;
  onPreviewMethod?: (method: BillingMethod | null) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function BillingPaymentSettings(props: BillingPaymentSettingsProps) {
  const auth = useAuth();
  const scope = `${props.studentId}:${billingDraftAuthScope(auth)}`;
  // Changing students or effective roles discards any unsaved form and retry token.
  return <PaymentSettingsContent key={`${scope}:${!!props.storageAvailable}`} {...props} auth={auth} scope={scope} />;
}

function PaymentSettingsContent({ studentId, studentName, studentNumber, initialAuthorisationOpen = false, authorisationBlocked, onAuthorisationOpenChange, onSaved, storageAvailable = false, canWrite = false, presentation = 'compact', recordedMethod, mandateReady, previewMethod, onPreviewMethod, onBusyChange, auth, scope }: BillingPaymentSettingsProps & { auth: ReturnType<typeof useAuth>; scope: string }) {
  const [open, setOpen] = useState(initialAuthorisationOpen && presentation === 'authorisation-inline');
  const roster = presentation === 'authorisation-roster';
  const authorisation = roster || presentation === 'authorisation' || presentation === 'authorisation-inline';
  const inline = presentation === 'inline' || presentation === 'authorisation-inline';
  // A card needs no individual request until staff open its editor.
  const preferences = useSWR(storageAvailable && (open || (inline && !authorisation)) ? ['billing-preferences', scope] : null,
    () => billingAPI.preferences(studentId, billingDraftTutorId(auth)), { keepPreviousData: false });
  const loaded = preferences.data?.student_id === studentId ? preferences.data : null;
  const [editor, setEditor] = useState<BillingPreferences | null>(null);
  const [saved, setSaved] = useState<BillingPreferences | null>(null);
  const stored = storageAvailable ? loaded ?? saved : null;
  const value = editor ?? stored ?? { student_id: studentId, payment_method: recordedMethod ?? null, mandate_ready: mandateReady ?? false, version: 0, updated_at: null };
  const savedMethod = stored ? stored.payment_method : recordedMethod ?? null;
  const savedMandate = stored ? stored.mandate_ready : mandateReady;
  const actionScope = JSON.stringify([scope, storageAvailable, canWrite, auth.isReadOnly, authorisation]);
  const [error, setError] = useState<{ scope: string; text: string; reload?: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const busy = busyScope === actionScope;
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<{ content: string; token: string } | null>(null);
  const current = useRef(actionScope); current.current = actionScope;
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const fieldId = useId();
  const previewBeforeEdit = useRef<{ method: BillingMethod | null } | null>(null);
  const immediatePreview = inline && !authorisation && !!onPreviewMethod;
  const loading = storageAvailable && !loaded && !preferences.error;
  const editable = auth.isAdmin || !!onPreviewMethod;
  const writable = auth.isAdmin && !auth.isReadOnly && storageAvailable && canWrite && !!loaded && !preferences.error
    && (!authorisation || (!preferences.isValidating && loaded.payment_method === 'autopay'));
  const inlineAuthorisation = presentation === 'authorisation-inline';
  const unchanged = (inlineAuthorisation || roster) && value.mandate_ready === loaded?.mandate_ready;
  useLayoutEffect(() => { onAuthorisationOpenChange?.(open); }, [onAuthorisationOpenChange, open]);
  const unavailable = !auth.isAdmin ? 'An admin can save the parent’s payment method.'
    : !storageAvailable || !canWrite ? 'Saving payment methods is not enabled yet.' : null;
  useEffect(() => () => operation.current?.abort(), [actionScope]);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  const activePlan = inline && onPreviewMethod && previewMethod !== undefined ? previewMethod : savedMethod;
  const expanded = authorisation ? open : !inline || open || (!savedMethod && !activePlan);
  const previewDiffers = !!onPreviewMethod && previewMethod !== undefined && previewMethod !== savedMethod;
  useLayoutEffect(() => {
    if (inline && !open && returnFocus.current) {
      if (expanded) document.getElementById(fieldId)?.focus(); else trigger.current?.focus();
      returnFocus.current = false;
    }
  }, [expanded, inline, open, fieldId]);
  const hint = notice ?? ((expanded || !storageAvailable) ? unavailable : null)
    ?? (previewDiffers ? previewMethod ? `${previewMethod === 'manual' ? 'Manual' : 'Autopay'} is used for this preview only.` : 'No payment plan is selected for this preview.' : null);

  function beginEditing() {
    previewBeforeEdit.current = { method: activePlan };
    setEditor(immediatePreview ? { ...value, payment_method: activePlan } : null);
    setError(null); setNotice(null); setOpen(true);
  }

  function change(next: BillingPreferences, methodChanged = false) {
    if (immediatePreview && methodChanged) {
      if (!previewBeforeEdit.current) previewBeforeEdit.current = { method: activePlan };
      setOpen(true);
      onPreviewMethod?.(next.payment_method);
    }
    setEditor(next); setError(null); setNotice(null);
  }

  function closeEditor(keepPreview = false) {
    if (busy) return;
    if (immediatePreview && !keepPreview && previewBeforeEdit.current) onPreviewMethod?.(previewBeforeEdit.current.method);
    previewBeforeEdit.current = null;
    returnFocus.current = true; setOpen(false); setEditor(null); setError(null); setNotice(null);
  }

  const authorisationHint = notice ?? (loaded && loaded.payment_method !== 'autopay' ? 'The saved payment method is no longer Autopay. Update the payment plan first.' : !storageAvailable || !canWrite ? 'Saving bank authorisation is not enabled yet.' : !auth.isAdmin || auth.isReadOnly ? 'An admin can update bank authorisation.' : null);

  async function save() {
    if (!writable || busy || unchanged) return;
    const body = { payment_method: value.payment_method, mandate_ready: value.mandate_ready, expected_version: value.version };
    const content = JSON.stringify([scope, body]);
    if (retry.current?.content !== content) retry.current = { content, token: crypto.randomUUID() };
    const abort = new AbortController(); operation.current = abort; setBusyScope(actionScope); setError(null); setNotice(null);
    try {
      const result = await billingAPI.savePreferences(studentId, { ...body, idempotency_key: retry.current.token }, abort.signal);
      if (abort.signal.aborted || current.current !== actionScope) return;
      await preferences.mutate(result, false);
      if (abort.signal.aborted || current.current !== actionScope) return;
      retry.current = null; previewBeforeEdit.current = null; setSaved(result); setEditor(null); returnFocus.current = true; setOpen(false); setNotice(authorisation ? 'Bank authorisation saved.' : 'Payment method saved.');
      if (result.payment_method) onPreviewMethod?.(result.payment_method);
      onSaved(result);
      void invalidateRenewalQueueCache();
    } catch (failure) {
      if (!abort.signal.aborted && current.current === actionScope) setError({ scope: actionScope, text: failure instanceof Error ? failure.message : authorisation ? 'Could not save bank authorisation.' : 'Could not save the payment method.', reload: (failure as { status?: number }).status === 409 });
    } finally { if (current.current === actionScope) setBusyScope(null); }
  }

  const form = <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
    {roster && studentName && <StudentInfoBadges student={{ student_name: studentName, school_student_id: studentNumber }} />}
    {loading && <p role="status" className="text-xs text-ink-subtle">{authorisation ? 'Loading bank authorisation…' : 'Loading the saved payment method…'}</p>}
    {preferences.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm"><span>{authorisation ? 'Could not load bank authorisation.' : 'Could not load the saved payment method.'}</span><Button size="sm" onClick={() => { setEditor(null); void preferences.mutate(); }}>Retry</Button></div>}
    {!authorisation && <Field label={inline ? "Payment plan" : "Parent’s payment preference"} id={fieldId}><Select id={fieldId} value={value.payment_method ?? ''} disabled={busy || loading || !editable} onChange={event => change({ ...value, payment_method: event.target.value as BillingMethod || null }, true)}><option value="">Not recorded</option><option value="autopay">Autopay</option><option value="manual">Manual</option></Select></Field>}
    {value.payment_method === 'autopay' && <label className={inlineAuthorisation || roster ? 'flex min-h-11 items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm font-medium' : 'flex items-start gap-2 text-sm'}><input type="checkbox" className={inlineAuthorisation ? 'size-4 shrink-0' : 'mt-1'} checked={value.mandate_ready} disabled={busy || !writable} onChange={event => change({ ...value, mandate_ready: event.target.checked })} />Bank authorisation is ready.</label>}
    {error?.scope === actionScope && <div role="alert" className="space-y-2 text-sm text-red-700 dark:text-red-300"><p>{error.text}</p>{error.reload && <Button size="sm" disabled={busy || preferences.isValidating} onClick={async () => {
      try {
        const fresh = await preferences.mutate();
        if (current.current === actionScope && fresh) {
          setEditor(null); setSaved(fresh); setError(null); retry.current = null;
          if (immediatePreview) { previewBeforeEdit.current = { method: fresh.payment_method }; onPreviewMethod?.(fresh.payment_method); }
        }
      } catch { /* The preference read error shows its Retry action above. */ }
    }}>Reload saved choice</Button>}</div>}
    {(authorisation ? authorisationHint : hint) && <p role="status" className="text-xs text-ink-subtle">{authorisation ? authorisationHint : hint}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {(!inline || savedMethod || previewMethod || previewBeforeEdit.current) && <Button size="sm" disabled={busy} onClick={() => closeEditor()}>{inline ? 'Cancel' : 'Close'}</Button>}
      {immediatePreview && <Button size="sm" disabled={busy || loading || (!value.payment_method && !previewBeforeEdit.current)} onClick={() => closeEditor(true)}>Done</Button>}
      {!authorisation && onPreviewMethod && !inline && <Button size="sm" disabled={busy || loading || !value.payment_method} onClick={() => { if (value.payment_method) { onPreviewMethod(value.payment_method); setNotice(`${value.payment_method === 'manual' ? 'Manual' : 'Autopay'} is used for this preview only.`); if (inline) { returnFocus.current = true; setOpen(false); } } }}>Use for this preview</Button>}
      <Button size="sm" type="submit" variant="primary" disabled={!writable || unchanged} loading={busy}>{authorisation ? 'Save authorisation' : 'Save payment method'}</Button>
    </div>
  </form>;

  const settingsModal = <Modal persistent={busy} isOpen={open} onClose={() => { if (!busy) setOpen(false); }} title={authorisation ? "Bank authorisation" : "Payment method"} size="sm"><BillingDraftFocus trigger={trigger}>{form}</BillingDraftFocus></Modal>;
  if (authorisation) {
    const label = savedMandate ? 'Authorisation ready' : 'Authorisation needed';
    const Icon = savedMandate ? CheckCircle2 : AlertCircle;
    const status = <span className={`inline-flex items-center gap-1.5 text-xs ${savedMandate ? 'text-green-700 dark:text-green-400' : 'text-amber-800 dark:text-amber-300'}`}><Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{label}</span>;
    const canEditAuthorisation = auth.isAdmin && !auth.isReadOnly && storageAvailable && canWrite;
    const blocked = authorisationBlocked && !savedMandate && savedMethod === 'autopay';
    const panel = blocked ? 'space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40'
      : open ? 'space-y-3 rounded-lg border border-line bg-wash p-3' : 'space-y-2';
    return inline ? <section className={panel} aria-label="Bank authorisation">
      {blocked ? <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
          <AlertCircle className="size-5 shrink-0" aria-hidden />Autopay blocked
        </h3>
        {!open && (canEditAuthorisation
          ? <Button ref={trigger} variant="primary" icon={Landmark} className="min-h-10 whitespace-normal" onClick={beginEditing}>
              Record bank authorisation
            </Button>
          : <span className="text-sm">Bank authorisation required</span>)}
      </div> : open ? <h3 className="text-sm font-semibold">Bank authorisation</h3> : <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={savedMandate ? 'success' : 'warning'} className="text-xs"><Icon className="size-3.5" aria-hidden />{label}</Badge>
        {canEditAuthorisation && <Button ref={trigger} size="sm" variant="secondary" icon={savedMandate ? Pencil : Landmark}
          aria-label={savedMandate ? 'Edit authorisation' : 'Record bank authorisation'} onClick={beginEditing}>
          {savedMandate ? 'Edit' : 'Record bank authorisation'}
        </Button>}
      </div>}
      {open ? form : authorisationHint && <p role="status" className="text-xs text-ink-subtle">{authorisationHint}</p>}
    </section> : <div className="space-y-1">
      {canEditAuthorisation ? <Button ref={trigger} size="sm" onClick={beginEditing}
        variant={roster ? 'secondary' : 'quiet'}
        className={!roster ? 'h-auto gap-1.5 px-0 py-0' : savedMandate ? 'h-auto min-h-9 gap-2 whitespace-normal'
          : 'h-auto min-h-9 whitespace-normal border-amber-600 bg-amber-500/10 font-semibold text-amber-900 hover:bg-amber-500/20 dark:text-amber-200'}
        aria-label={roster
          ? `${savedMandate ? 'Edit authorisation' : 'Record authorisation'} for ${studentName ?? 'student'}`
          : studentName ? `Bank authorisation for ${studentName}` : 'Bank authorisation'}>
        {!roster ? <>{status}<Settings2 className="h-3 w-3 text-ink-subtle" aria-hidden /></>
          : savedMandate ? <>{status}<Pencil size={14} aria-hidden /></>
          : <><Landmark size={16} aria-hidden />Record authorisation</>}
      </Button> : status}
      {notice && <p role="status" className="text-xs text-ink-subtle">{notice}</p>}
      {settingsModal}
    </div>;
  }
  if (presentation === 'profile') return <>
    <PaymentMethodBadge method={savedMethod} />
    {auth.isAdmin && !auth.isReadOnly && storageAvailable && canWrite &&
      <Button ref={trigger} size="sm" icon={Pencil} variant="quiet" data-profile-action aria-label="Change payment plan" onClick={beginEditing}>Change</Button>}
    {settingsModal}
  </>;
  if (presentation === 'badge') return <>
    <Button ref={trigger} size="sm" variant="quiet" className="h-auto gap-1 px-0 py-0" aria-label={`Payment method: ${savedMethod === 'manual' ? 'Manual' : savedMethod === 'autopay' ? 'Autopay' : 'Not set'}`} title="Payment method" onClick={beginEditing}><PaymentMethodBadge method={savedMethod} /><Settings2 className="h-3 w-3 text-ink-subtle" aria-hidden="true" /></Button>
    {settingsModal}
  </>;
  const summary = <><span className="inline-flex items-center gap-1.5"><span>{inline ? 'Saved choice' : 'Payment preference'}</span><PaymentMethodBadge method={savedMethod} /></span>{savedMethod === 'autopay' && <span>Autopay setup: {savedMandate == null ? 'Not recorded' : savedMandate ? 'Ready' : 'Not ready'}</span>}</>;
  return inline ? <section className="space-y-3" aria-label="Payment plan settings">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">Payment plan</h3><PaymentMethodBadge method={activePlan} />{previewDiffers && <span className="text-xs text-ink-subtle">Not saved</span>}</div>
      {!expanded && <Button ref={trigger} size="sm" variant="quiet" onClick={beginEditing}>Change</Button>}
    </div>
    {expanded ? form : hint && <p role="status" className="text-xs text-ink-subtle">{hint}</p>}
  </section> : <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-subtle">{summary}<Button ref={trigger} size="sm" variant="quiet" icon={Settings2} onClick={beginEditing}>Payment method</Button></div>
    {settingsModal}
  </div>;
}
