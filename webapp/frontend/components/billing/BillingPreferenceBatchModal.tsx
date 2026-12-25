'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowRight, Check, Landmark, Loader2 } from 'lucide-react';
import { Badge, Button, Field, Select } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { StudentInfoBadges } from '@/components/ui/student-info-badges';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { billingAPI } from '@/lib/billing-api';
import { BillingPreferenceUpdater, checkedPreferences } from '@/lib/billing-preferences';
import { plural } from '@/lib/formatters';
import type { BillingMethod, BillingPreferences, BillingRosterRow } from '@/types/billing';
import { BillingDraftFocus } from './BillingDraftReview';

interface Item { row: BillingRosterRow; done?: boolean; skipped?: boolean; error?: string; attempted?: BillingMethod; }

export function BillingPreferenceBatchModal({ mode = 'preference', rows, tutorId, trigger, onSaved, onClose }: {
  mode?: 'preference' | 'authorisation'; rows: BillingRosterRow[]; tutorId?: number; trigger: RefObject<HTMLButtonElement | null>;
  onSaved: (value: BillingPreferences) => void; onClose: (completed: number[]) => void;
}) {
  const authorisation = mode === 'authorisation';
  const [items, setItems] = useState<Item[]>(() => [...new Map(rows.map(row => [row.student.id, row])).values()]
    .sort((a, b) => (a.student.school_student_id ?? '').localeCompare(b.student.school_student_id ?? '', undefined, { numeric: true }) || a.student.id - b.student.id).map(row => ({ row })));
  const [method, setMethod] = useState<BillingMethod | ''>('');
  const [checked, setChecked] = useState(false);
  const [working, setWorking] = useState<number | null>(null);
  const [updater] = useState(() => new BillingPreferenceUpdater());
  const active = useRef(true);
  const running = useRef(false);
  const operations = useRef(new Set<AbortController>());
  const resultHeading = useRef<HTMLParagraphElement>(null);
  const saved = useRef(onSaved); saved.current = onSaved;
  useEffect(() => { active.current = true; const pending = operations.current; return () => { active.current = false; for (const operation of pending) operation.abort(); pending.clear(); }; }, []);
  const completed = items.filter(item => item.done);
  const errors = items.filter(item => item.error);
  const pending = items.filter(item => !item.done && !item.error);
  const needsChange = ({ row, skipped }: Item) => !skipped && (authorisation
    ? row.recorded_payment_method === 'autopay' && !row.mandate_ready
    : !!method && row.recorded_payment_method !== method);
  const ready = pending.filter(needsChange);
  const unchanged = pending.filter(item => !needsChange(item));
  const busy = working !== null;
  const choosing = !authorisation && !method;
  const finished = !!completed.length && !ready.length && !errors.length;

  function close() {
    if (running.current) return;
    // Clear matching selections only after the user has applied the batch.
    onClose(items.filter(item => item.done || (completed.length && !item.error && !needsChange(item)))
      .map(item => item.row.student.id));
  }

  function replace(next: Item) { setItems(current => current.map(item => item.row.student.id === next.row.student.id ? next : item)); }

  async function run(retry?: Item) {
    if (running.current || (!retry && ((!authorisation && !method) || !checked || !ready.length))) return;
    running.current = true; setChecked(false);
    // Keep the original exclusions if staff choose a different plan after a recheck.
    if (!retry && unchanged.length) {
      const excluded = new Set(unchanged.map(item => item.row.student.id));
      setItems(current => current.map(item => excluded.has(item.row.student.id) ? { ...item, skipped: true } : item));
    }
    const abort = new AbortController(); operations.current.add(abort);
    try {
      for (const item of retry ? [retry] : ready) {
        if (!active.current || abort.signal.aborted) break;
        const id = item.row.student.id;
        setWorking(id);
        const attempted = authorisation ? 'autopay' : retry ? item.attempted! : method as BillingMethod;
        try {
          const value = await updater.save(item.row, authorisation ? { mandate_ready: true } : { payment_method: attempted }, tutorId, abort.signal, authorisation ? 'autopay' : undefined);
          if (!active.current || abort.signal.aborted) break;
          replace({ row: { ...item.row, recorded_payment_method: value.payment_method, mandate_ready: value.mandate_ready, preference_version: value.version }, done: true });
          saved.current(value);
        } catch (error) {
          if (!active.current || abort.signal.aborted) break;
          replace({ ...item, attempted, error: error instanceof Error ? error.message : 'Could not save. Retry.' });
        }
      }
    } finally {
      operations.current.delete(abort); running.current = false;
      if (active.current) { setWorking(null); resultHeading.current?.focus(); }
    }
  }

  async function recheck(item: Item) {
    if (running.current) return;
    running.current = true; setChecked(false); setWorking(item.row.student.id);
    const abort = new AbortController(); operations.current.add(abort);
    try {
      const fresh = checkedPreferences(await billingAPI.preferences(item.row.student.id, tutorId, abort.signal), item.row.student.id);
      if (active.current && !abort.signal.aborted) {
        replace({ row: { ...item.row, recorded_payment_method: fresh.payment_method, mandate_ready: fresh.mandate_ready, preference_version: fresh.version }, done: authorisation && fresh.payment_method === 'autopay' && fresh.mandate_ready });
        if (authorisation) saved.current(fresh);
      }
    } catch (error) {
      if (active.current && !abort.signal.aborted) replace({ ...item, error: error instanceof Error ? error.message : 'Could not reload.' });
    } finally { operations.current.delete(abort); running.current = false; if (active.current) setWorking(null); }
  }

  function group(title: string, entries: Item[], state: 'change' | 'same' | 'saved' | 'error') {
    if (!entries.length) return null;
    const tint = state === 'saved' ? 'bg-emerald-600/10' : state === 'error' ? 'bg-amber-500/10' : 'bg-wash';
    return <section aria-label={title} className="overflow-hidden rounded-lg border border-line">
      <h3 className={`flex items-center gap-2 px-3 py-2 font-semibold ${tint}`}>{title}<Badge>{entries.length}</Badge></h3>
      {entries.map(item => {
        const { student, recorded_payment_method: current, mandate_ready: verified } = item.row;
        const retry = !!item.error && updater.hasPending(student.id);
        const target = authorisation || item.done || state === 'same' ? null : item.attempted || method || null;
        return <article key={student.id} aria-label={`${authorisation ? 'Authorisation' : 'Preference'} for ${student.student_name}`}
          className="grid items-center gap-x-3 gap-y-1.5 border-t border-line p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <StudentInfoBadges student={{ ...student, school_student_id: student.school_student_id ?? undefined, grade: student.grade ?? undefined,
              home_location: student.home_location ?? undefined, lang_stream: student.lang_stream ?? undefined, school: student.school ?? undefined }} showLocationPrefix />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {working === student.id ? <Loader2 size={16} className="animate-spin" aria-label={authorisation ? 'Confirming authorisation' : 'Saving preference'} />
              : item.done && <Check size={16} className="text-green-700 dark:text-green-400" aria-label={authorisation ? 'Confirmed' : 'Saved'} />}
            <PaymentMethodBadge method={current ?? null} />
            {target && <><ArrowRight size={15} aria-label="changes to" /><PaymentMethodBadge method={target} /></>}
            {authorisation && current === 'autopay' && <Badge tone={verified ? 'success' : 'warning'}>{verified ? 'Ready' : 'Setup pending'}</Badge>}
          </div>
          {!authorisation && (target ?? current) === 'autopay' && !verified &&
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-amber-800 sm:col-start-2 sm:justify-self-end dark:text-amber-300">
              <Landmark size={14} aria-hidden />Authorisation needed
            </span>}
          {authorisation && current !== 'autopay' && !item.error && <p className="col-span-full text-ink-subtle">Autopay is not selected.</p>}
          {item.error && <div role="alert" className="col-span-full flex flex-wrap items-center justify-between gap-2 text-red-700 dark:text-red-300">
            <span>{retry ? 'Unconfirmed' : item.error}</span>
            <Button size="sm" disabled={busy} onClick={() => { void (retry ? run(item) : recheck(item)); }}>{retry ? 'Retry save' : 'Recheck'}</Button>
          </div>}
        </article>;
      })}
    </section>;
  }

  const footer = <div className="space-y-2.5 text-sm">
    {!!ready.length && <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-wash px-3 py-2 font-medium">
      <input type="checkbox" className="size-4 shrink-0" checked={checked} disabled={busy} onChange={event => setChecked(event.target.checked)} />
      {authorisation ? 'I verified bank authorisation for these students.' : 'These changes match the parents’ choices.'}
    </label>}
    <div className="flex flex-wrap items-center justify-end gap-2">
      <p role="status" ref={resultHeading} tabIndex={-1} className="mr-auto flex flex-wrap gap-x-3 font-medium outline-none">
        {busy ? 'Saving…' : <>
          {!!completed.length && <span>{completed.length} {authorisation ? 'confirmed' : 'saved'}</span>}
          {!!errors.length && <span>{errors.length} to review</span>}
          {choosing ? plural(pending.length, 'student') : ready.length ? plural(ready.length, 'student') : !completed.length && !errors.length && 'No changes'}
        </>}
      </p>
      <Button disabled={busy} variant={finished ? 'primary' : 'secondary'} onClick={close}>{finished ? 'Done' : 'Close'}</Button>
      {!!ready.length && <Button variant="primary" disabled={busy || !checked} onClick={() => { void run(); }}>
        {authorisation ? 'Confirm authorisation' : method === 'manual' ? 'Save Manual plan' : 'Save Autopay plan'}
      </Button>}
    </div>
  </div>;

  return <Modal isOpen title={authorisation ? 'Confirm bank authorisation' : 'Change payment plan'} size="lg" persistent={busy} onClose={close} footer={footer}>
    <BillingDraftFocus trigger={trigger}><div className="space-y-3 text-sm">
      {!authorisation && pending.some(item => !item.skipped) && <div className="grid items-end gap-2 sm:grid-cols-[11rem_1fr] sm:gap-4">
        <Field label="New plan" id="batch-preference-method">
          <Select value={method} disabled={busy} onChange={event => { setMethod(event.target.value as BillingMethod); setChecked(false); }}>
            <option value="" disabled>Choose plan</option><option value="autopay">Autopay</option><option value="manual">Manual</option>
          </Select>
        </Field>
        <p className="max-w-xs text-ink-subtle">For future enrollments only. Existing payments stay the same.</p>
      </div>}
      {group('Needs review', errors, 'error')}
      {group(authorisation ? 'Verify authorisation' : choosing ? 'Selected students' : 'Plan changes', choosing ? pending : ready, 'change')}
      {group(authorisation ? 'Confirmed' : 'Saved', completed, 'saved')}
      {!choosing && group('Unchanged', unchanged, 'same')}
    </div></BillingDraftFocus>
  </Modal>;
}
