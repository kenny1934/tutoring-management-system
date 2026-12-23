'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { CalendarDays, ChevronDown, FileText, ArrowUpRight } from 'lucide-react';
import { Badge, Button, buttonClasses, Field, Input, Select, Textarea } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { useAuth } from '@/contexts/AuthContext';
import { billingDraftAuthScope, billingDraftTutorId } from '@/components/billing/BillingDraftReview';
import { makeupAPI } from '@/lib/makeup-api';
import { invalidateCaches } from '@/lib/hooks';
import { invalidateRenewalQueueCache } from '@/lib/renewal-queue';
import { formatShortDate } from '@/lib/formatters';
import type { ParticipationChange, ParticipationDetail, ParticipationPreview, ParticipationStatus } from '@/types/makeup';

const statusLabel = (status: ParticipationStatus) => status === 'Left' ? 'Terminated' : status;

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Macau', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export function StudentParticipation({ studentId, studentName }: { studentId: number; studentName?: string }) {
  const auth = useAuth();
  const scope = JSON.stringify([studentId, billingDraftAuthScope(auth)]);
  return <ParticipationContent key={scope} studentId={studentId} scope={scope} studentName={studentName} />;
}

function ParticipationContent({ studentId, scope, studentName }: { studentId: number; scope: string; studentName?: string }) {
  const auth = useAuth();
  const state = useSWR(auth.user && !auth.isGuest ? ['student-participation', scope] : null,
    () => makeupAPI.participation(studentId, billingDraftTutorId(auth)), { keepPreviousData: false });
  const detail = state.data?.student_id === studentId ? state.data : null;
  const [open, setOpen] = useState(false);
  if (state.error) return <div className="flex items-center gap-2 text-xs text-ink-subtle"><span>Could not load participation.</span><Button size="sm" variant="quiet" onClick={() => state.mutate()}>Retry</Button></div>;
  if (!detail?.enabled) return null;
  const canManage = auth.isAdmin && !auth.isReadOnly && detail.can_manage;
  return <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Student participation">
    <button type="button" aria-label={`Participation: ${statusLabel(detail.status)}`} title={canManage ? 'Change participation' : 'View participation history'} aria-haspopup="dialog" onClick={() => setOpen(true)} className="inline-flex min-h-8 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Badge tone={detail.status === 'Active' ? 'success' : 'warning'}>{statusLabel(detail.status)}<ChevronDown className="ml-1 h-3 w-3" aria-hidden="true" /></Badge></button>
    {detail.scheduled_status && <span>{statusLabel(detail.scheduled_status)} from {formatShortDate(detail.scheduled_effective_on)}</span>}
    {open && <ParticipationDialog key={`${scope}:${detail.version}`} detail={detail} studentName={studentName} canManage={canManage} onClose={() => setOpen(false)}
      onReload={() => state.mutate()}
      onSaved={async next => { await state.mutate(next, false); setOpen(false); invalidateCaches('sessions', { studentId }); invalidateCaches('enrollments', { studentId }); invalidateCaches('proposals', { studentId }); void invalidateRenewalQueueCache(); }} />}
  </div>;
}

function TerminationSummary({ detail, studentName }: { detail: ParticipationDetail; studentName?: string }) {
  const report = detail.termination_report;
  const event = detail.history.find(item => item.status === 'Left' && item.effective_on === detail.effective_on);
  const reason = report?.reason?.trim() || (!detail.report_terminated && event?.reason.trim());
  return <section aria-label="Termination details" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {studentName && <h3 className="min-w-0 break-words text-base font-semibold">{studentName}</h3>}
      <Badge tone="warning">Terminated</Badge>
    </div>
    <dl className="grid grid-cols-2 gap-3">
      {report && <div><dt className="text-ink-subtle">Enrollment ended</dt><dd className="font-semibold">{formatShortDate(report.enrollment_end)}</dd></div>}
      {detail.effective_on && <div><dt className="text-ink-subtle">Terminated from</dt><dd className="font-semibold">{formatShortDate(detail.effective_on)}</dd></div>}
      {detail.paid_through && detail.paid_through !== report?.enrollment_end && <div><dt className="text-ink-subtle">Paid through</dt><dd className="font-semibold">{formatShortDate(detail.paid_through)}</dd></div>}
    </dl>
    {report ? <div className="overflow-hidden rounded-lg border border-line">
      <div className="space-y-2 bg-tint px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <FileText size={17} aria-hidden="true" />
          <h4 className="font-semibold">Termination report</h4>
          <Badge>Q{report.quarter} {report.year}</Badge>
        </div>
        <p className="flex items-center gap-2"><CalendarDays size={16} aria-hidden="true" />{formatShortDate(report.period_start)} – {formatShortDate(report.period_end)}</p>
      </div>
      <div className="space-y-2 border-t border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Reason</span>
          {report.category && <Badge>{report.category}</Badge>}
        </div>
        {reason ? <p className="whitespace-pre-wrap break-words">{reason}</p>
          : !report.category && <p className="text-ink-subtle">No reason recorded</p>}
        {report.updated_on && <p className="text-ink-subtle">Last updated {formatShortDate(report.updated_on)}</p>}
      </div>
    </div> : reason ? <p className="whitespace-pre-wrap break-words">{reason}</p>
      : detail.report_terminated && <p>Terminated in the termination report.</p>}
  </section>;
}

function ParticipationDialog({ detail, studentName, canManage, onClose, onSaved, onReload }: { detail: ParticipationDetail; studentName?: string; canManage: boolean; onClose: () => void; onSaved: (next: ParticipationDetail) => Promise<void>; onReload: () => Promise<unknown> }) {
  const [status, setStatus] = useState<ParticipationStatus>(detail.status === 'Active' ? 'Paused' : 'Active');
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const [returnId, setReturnId] = useState('');
  const [review, setReview] = useState<{ key: string; value: ParticipationPreview } | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<{ key: string; body: ParticipationChange & { expected_version: number; expected_review_hash: string; idempotency_key: string } } | null>(null);
  const change: ParticipationChange = { status, effective_on: date, reason: reason.trim(), return_enrollment_id: status === 'Active' && returnId ? Number(returnId) : null };
  const key = JSON.stringify([detail.student_id, detail.version, change]);
  const current = useRef(key); current.current = key;
  const preview = review?.key === key ? review.value : null;
  const returning = status === 'Active';
  const complete = !!date && !!change.reason && (!returning || !!returnId);
  useEffect(() => () => operation.current?.abort(), [key]);

  async function check() {
    if (!canManage || !complete || running.current) return;
    running.current = true; setBusy(true); setFailure(null); setConfirmed(null);
    const abort = new AbortController(); operation.current = abort;
    try {
      const result = await makeupAPI.previewParticipation(detail.student_id, change, abort.signal);
      if (abort.signal.aborted || current.current !== key) return;
      if (result.student_id !== detail.student_id || result.version !== detail.version || result.change.status !== change.status
        || result.change.effective_on !== change.effective_on || result.change.reason !== change.reason || result.change.return_enrollment_id !== change.return_enrollment_id) { setNeedsReload(true); throw new Error('Participation changed. Refresh before continuing.'); }
      setReview({ key, value: result });
    } catch (error) { if (!abort.signal.aborted && current.current === key) { setFailure(error instanceof Error ? error.message : 'Could not review this change.'); if ((error as { status?: number }).status === 409) setNeedsReload(true); } }
    finally { running.current = false; if (current.current === key) setBusy(false); }
  }

  async function save() {
    if (!canManage || !preview?.can_confirm || preview.blocked_reasons.length || confirmed !== key || running.current) return;
    const content = JSON.stringify([key, preview.review_hash]);
    if (retry.current?.key !== content) retry.current = { key: content, body: { ...preview.change, expected_version: preview.version, expected_review_hash: preview.review_hash, idempotency_key: crypto.randomUUID() } };
    const abort = new AbortController(); operation.current = abort; running.current = true; setBusy(true); setFailure(null);
    try {
      const saved = await makeupAPI.changeParticipation(detail.student_id, retry.current.body, abort.signal);
      if (abort.signal.aborted || current.current !== key) return;
      if (saved.student_id !== detail.student_id) throw new Error('The student changed. Refresh participation.');
      await onSaved(saved);
    } catch (error) { if (!abort.signal.aborted && current.current === key) { setFailure(error instanceof Error ? error.message : 'Could not save participation. Retry this reviewed change.'); if ((error as { status?: number }).status === 409) setNeedsReload(true); } }
    finally { running.current = false; if (current.current === key) setBusy(false); }
  }

  const terminated = detail.status === 'Left';
  const report = detail.termination_report;
  return <Modal isOpen onClose={() => { if (!busy) onClose(); }} persistent={busy} title="Student participation" size={terminated && !canManage ? 'md' : 'lg'}
    footer={<div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={onClose}>Close</Button>
      {report?.can_open && <Link href={`/terminated-students?year=${report.year}&quarter=${report.quarter}`}
        className={buttonClasses({ variant: 'primary' })}>Open report <ArrowUpRight size={16} aria-hidden="true" /></Link>}
      {canManage && (preview ? <Button variant="primary" loading={busy} disabled={!preview.can_confirm || preview.blocked_reasons.length > 0 || confirmed !== key} onClick={save}>Confirm change</Button> : <Button variant="primary" loading={busy} disabled={!complete} onClick={check}>Review change</Button>)}</div>}>
    <div className="space-y-4 text-sm">
      {terminated ? <TerminationSummary detail={detail} studentName={studentName} /> :
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs"><span>Current: {statusLabel(detail.status)}</span>{detail.paid_through && <span>Paid through {formatShortDate(detail.paid_through)}</span>}</div>}
      {detail.report_conflict && <p role="status" className="text-amber-800 dark:text-amber-300">{detail.report_conflict === 'booking' ? 'Termination needs review. Future make-ups are still booked.' : 'Review the termination report and participation history.'}</p>}
      {canManage && <fieldset disabled={busy} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Participation" id="participation-status"><Select value={status} onChange={event => { setStatus(event.target.value as ParticipationStatus); setConfirmed(null); }}><option value="Active">Active</option><option value="Paused">Paused</option><option value="Left">Terminated</option></Select></Field><Field label="From" id="participation-date"><Input type="date" min={detail.academic_start} value={date} onChange={event => setDate(event.target.value)} /></Field></div>
        {returning && <Field label="Paid return enrollment" id="participation-return" hint={!detail.return_candidates.length ? 'Record the paid return enrollment first.' : undefined}><Select value={returnId} onChange={event => setReturnId(event.target.value)}><option value="">Choose paid enrollment</option>{detail.return_candidates.map(candidate => <option key={candidate.enrollment_id} value={candidate.enrollment_id}>{formatShortDate(candidate.coverage_from)} to {formatShortDate(candidate.coverage_through)}</option>)}</Select></Field>}
        <Field label="Reason" id="participation-reason"><Textarea maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></Field>
      </fieldset>}
      {failure && <div role="alert" className="space-y-2 text-sm text-red-700 dark:text-red-300"><p>{failure}</p>{needsReload && <Button size="sm" disabled={busy} onClick={async () => { await onReload(); setReview(null); setConfirmed(null); setFailure(null); setNeedsReload(false); }}>Refresh participation</Button>}</div>}
      {preview && <section aria-label="Participation change review" className="space-y-3 border-t border-line pt-3">
        <p className="font-medium">{statusLabel(preview.change.status)} from {formatShortDate(preview.change.effective_on)}</p>
        {preview.affected_bookings.length > 0 ? <><p>{preview.affected_bookings.length} future makeup {preview.affected_bookings.length === 1 ? 'booking will' : 'bookings will'} return to pending.</p><ul className="space-y-2">{preview.affected_bookings.map(booking => <li key={booking.session_id} className="rounded border border-line p-2 text-xs"><span>{formatShortDate(booking.session_date)} / {booking.time_slot}</span><span className="mt-1 block text-ink-subtle">{booking.tutor_name} / {booking.location}</span></li>)}</ul></> : <p className="text-xs text-ink-subtle">No future makeup bookings need releasing.</p>}
        {[...preview.blocked_reasons, ...preview.warnings].map((message, index) => <p key={index} className="text-xs text-amber-800 dark:text-amber-300">{message}</p>)}
        {preview.can_confirm && <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy} checked={confirmed === key} onChange={event => setConfirmed(event.target.checked ? key : null)} />{preview.affected_bookings.length ? 'Release these bookings and keep the unused makeups pending.' : 'I checked this participation change.'}</label>}
      </section>}
      {detail.history.length > 0 && <details className="border-t border-line pt-3"><summary className="cursor-pointer text-sm">History</summary><ul className="mt-3 space-y-3">{detail.history.map(item => <li key={item.id} className="space-y-1 text-xs"><p className="font-medium">{statusLabel(item.status)} from {formatShortDate(item.effective_on)}</p><p>{item.reason}</p><p className="text-ink-subtle">{item.actor_name} / {formatShortDate(item.created_at)}{item.released_session_ids.length ? ` / ${item.released_session_ids.length} bookings released` : ''}</p></li>)}</ul></details>}
    </div>
  </Modal>;
}
