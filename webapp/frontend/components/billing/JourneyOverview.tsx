'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { AlertTriangle, CalendarDays, ChevronRight, CircleCheck, Clock3, MapPin, UserRound, MailCheck } from 'lucide-react';
import { Badge, Button } from '@/components/controls';
import { PaymentMethodBadge } from '@/components/payments/PaymentMethodBadge';
import { useAuth } from '@/contexts/AuthContext';
import { enrollmentsAPI, sessionsAPI } from '@/lib/api';
import { billingAPI } from '@/lib/billing-api';
import { formatMOP, formatShortDate, plural } from '@/lib/formatters';
import type { BillingGapEvidence, BillingPaymentDetail, StudentBillingContext } from '@/types/billing';
import { billingDraftAuthScope, billingDraftTutorId } from './BillingDraftReview';
import { billingPaymentStatus, BillingPaymentStatus } from './BillingPaymentStatus';
import { BillingChecks } from './BillingChecks';

const card = 'min-w-0 rounded-lg border border-line bg-paper overflow-hidden';
const heading = 'flex flex-wrap items-center gap-2 px-4 py-3 border-b border-line bg-wash font-semibold text-sm';
const date = (d: string | null) => (d ? formatShortDate(d) : 'To confirm');

export function isGap(issue: StudentBillingContext['issues'][number]) {
  return (issue.code === 'PAID_COVERAGE_GAP' || issue.code === 'CONDITIONAL_COVERAGE_GAP') && !!issue.gap_evidence?.length;
}

export function coverageGaps(context: StudentBillingContext) {
  const gaps = new Map<string, BillingGapEvidence>();
  for (const issue of context.issues.filter(isGap)) {
    for (const g of issue.gap_evidence ?? []) gaps.set(JSON.stringify([g.date, g.time_slot, g.location]), g);
  }
  return [...gaps.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// A gap in regular tuition does not establish whether a one-time lesson was paid.
export function GapReview({ context }: { context: StudentBillingContext }) {
  const auth = useAuth(),
    studentId = context.student.id,
    tutorId = billingDraftTutorId(auth);
  const gaps = coverageGaps(context);
  const evidence = useSWR(
    gaps.length ? ['billing-gap-lessons', billingDraftAuthScope(auth), studentId, context.source_fingerprint] : null,
    async () => {
      const [enrollments, sessions] = await Promise.all([
        enrollmentsAPI.getAll(studentId),
        sessionsAPI.getAll({
          student_id: studentId,
          tutor_id: tutorId,
          from_date: gaps[0].date,
          to_date: gaps[gaps.length - 1].date,
          limit: 100,
        }),
      ]);
      const paid = new Set(
        enrollments
          .filter(
            (e) =>
              e.student_id === studentId &&
              e.payment_status === 'Paid' &&
              e.enrollment_type === 'One-Time' &&
              (tutorId == null || e.tutor_id === tutorId),
          )
          .map((e) => e.id),
      );
      return sessions.filter(
        (s) =>
          s.student_id === studentId &&
          paid.has(s.enrollment_id) &&
          s.enrollment_payment_status === 'Paid' &&
          s.financial_status === 'Paid' &&
          s.session_status !== 'Cancelled' &&
          (tutorId == null || s.tutor_id === tutorId),
      );
    },
    { keepPreviousData: false },
  );
  if (!gaps.length) return null;
  return (
    <section className={card}>
      <h2 className={heading}>
        <AlertTriangle size={17} />
        Check enrollment dates
      </h2>
      <div className="space-y-3 p-4 text-sm">
        {evidence.error && (
          <p role="alert">
            Could not check one-time lessons.{' '}
            <Button size="sm" onClick={() => evidence.mutate()}>
              Retry
            </Button>
          </p>
        )}
        {evidence.isLoading && <p role="status">Checking one-time lessons…</p>}
        {gaps.map((g) => (
          <div
            key={JSON.stringify([g.date, g.time_slot, g.location])}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              {date(g.date)} / {g.time_slot} / {g.location}
            </span>
            {!evidence.error &&
              evidence.data
                ?.filter((s) => s.session_date === g.date && s.time_slot === g.time_slot && s.location === g.location)
                .map((s) => (
                  <Link
                    key={s.id}
                    className="inline-flex items-center gap-1 text-accent-ink underline"
                    href={`/enrollments/${s.enrollment_id}`}
                  >
                    Paid one-time lesson
                    <ChevronRight size={15} />
                  </Link>
                ))}
          </div>
        ))}
        <BillingChecks issues={context.issues.filter(isGap)} />
      </div>
    </section>
  );
}

function Unpaid({ payment: p, open, primary }: { payment: BillingPaymentDetail; open: () => void; primary: boolean }) {
  const period = p.review.period,
    c = period.collection,
    extra = p.outstanding_supplement_amount ?? 0;
  const amount = extra > 0 ? extra : period.total_fee;
  return (
    <article className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {date(period.first_lesson_date)} – {date(period.last_lesson_date)}
        </h3>
        <strong className="text-lg tabular-nums">{amount == null ? 'Fee to confirm' : formatMOP(amount, 0)}</strong>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!primary && billingPaymentStatus(p) !== 'Unpaid' && <BillingPaymentStatus detail={p} />}
        <PaymentMethodBadge method={c.method} />
        <span>{plural(period.lesson_count, 'session')}</span>
        {extra > 0 ? (
          <span>Additional tuition</span>
        ) : (
          <span className="text-ink-subtle">
            {c.method === 'manual'
              ? c.due_before_lesson
                ? 'Pay before ' + date(c.due_before_lesson)
                : 'Deadline to confirm'
              : c.debit_from && c.debit_to
                ? 'Debit ' + date(c.debit_from) + ' – ' + date(c.debit_to)
                : 'Debit window to confirm'}
          </span>
        )}
      </div>
      {p.review_issues.length > 0 && <Badge tone="warning">Payment changed</Badge>}
      {p.batch_action_issue && <p>{p.batch_action_issue}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {extra === 0 &&
          (p.message_needs_resend ? (
            <Badge tone="warning">Resend fee message</Badge>
          ) : p.sent_at ? (
            <span className="inline-flex items-center gap-1.5 text-ink-subtle">
              <MailCheck size={16} />
              Message sent {date(p.sent_at)}
            </span>
          ) : (
            <Badge tone="warning">Message not sent</Badge>
          ))}
        <Button variant={primary ? 'primary' : 'secondary'} onClick={open}>
          Open payment
          <ChevronRight size={16} />
        </Button>
      </div>
    </article>
  );
}

export function JourneyOverview({
  context: c,
  selected,
  refreshKey,
  enabled,
  open,
  inspect,
  blocked,
}: {
  context: StudentBillingContext;
  selected: number[];
  refreshKey: number;
  enabled: boolean;
  open: (id: string) => void;
  inspect: () => void;
  blocked: boolean;
}) {
  const auth = useAuth();
  const list = useSWR(
    enabled ? ['billing-payments', c.student.id + ':' + billingDraftAuthScope(auth), refreshKey] : null,
    () => billingAPI.payments(c.student.id, billingDraftTutorId(auth)),
    { keepPreviousData: false },
  );
  const pending = (list.error ? [] : (list.data ?? []))
    .filter(
      (p) =>
        p.student_id === c.student.id &&
        p.status !== 'Cancelled' &&
        (p.status === 'Pending Payment' || (p.outstanding_supplement_amount ?? 0) > 0),
    )
    .sort((a, b) => (a.review.period.first_lesson_date ?? '').localeCompare(b.review.period.first_lesson_date ?? ''));
  const linked = new Set(pending.flatMap((p) => p.lines.map((line) => line.enrollment_id)));
  const missing = c.source_blocks.filter(
    (b) => ['Pending Payment', 'Unpaid', 'Overdue'].includes(b.payment_status) && !linked.has(b.enrollment_id),
  );
  const unmatched = Math.max(missing.length, c.pending_bill_count - linked.size);
  const gaps = coverageGaps(c);
  const slots = c.slot_candidates.filter((x) => selected.includes(x.enrollment_id));
  const paid = c.source_blocks
    .filter((b) => b.payment_status === 'Paid')
    .sort((a, b) => (b.last_original_date ?? '').localeCompare(a.last_original_date ?? ''))[0];
  const loading = enabled && !list.data && !list.error;
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(19rem,1fr)]">
      <div className="min-w-0 space-y-4">
        {loading && <p role="status">Loading payments…</p>}
        {list.error && (
          <p role="alert">
            Could not load payments.{' '}
            <Button size="sm" onClick={() => list.mutate()}>
              Retry
            </Button>
          </p>
        )}
        {!!pending.length && (
          <section className={card}>
            <h2 className={heading}>
              <Clock3 size={17} />
              {pending.length === 1 ? billingPaymentStatus(pending[0]) : 'Unpaid'}{' '}
              {pending.length > 1 && <Badge tone="warning">{pending.length}</Badge>}
            </h2>
            <div className="divide-y divide-line">
              {pending.map((p) => (
                <Unpaid key={p.id} payment={p} primary={pending.length === 1 && !blocked} open={() => open(p.id)} />
              ))}
            </div>
          </section>
        )}
        {(!!gaps.length || (!loading && !list.error && !!unmatched)) && (
          <section className={card}>
            <h2 className={heading}>
              <AlertTriangle size={17} />
              {gaps.length ? 'Check enrollment dates' : plural(unmatched, 'unpaid enrollment')}
            </h2>
            <div className="space-y-3 p-4 text-sm">
              {!!gaps.length && (
                <>
                  <p>
                    {gaps.every((g) => g.kind === 'between_enrollments')
                      ? 'These dates fall between regular enrollments. Check for one-time lessons.'
                      : 'Check these dates against the enrollment records.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {gaps.map((g) => (
                      <span key={JSON.stringify([g.date, g.time_slot, g.location])} className="rounded bg-wash px-2 py-1">
                        {date(g.date)}
                        {slots.length > 1 && ' / ' + g.time_slot}
                      </span>
                    ))}
                  </div>
                </>
              )}
              {!loading && !list.error && !!unmatched && (
                <p>{enabled ? 'No matching payment found.' : 'Check the enrollment records for payment details.'}</p>
              )}
              <Button variant={pending.length || blocked ? 'secondary' : 'primary'} onClick={inspect}>
                Review enrollments <ChevronRight size={16} />
              </Button>
            </div>
          </section>
        )}
        {!loading && !list.error && !pending.length && !unmatched && paid && (
          <section className={card}>
            <h2 className={heading}>
              <CircleCheck size={17} className="text-green-700 dark:text-green-400" />
              Latest paid enrollment
            </h2>
            <div className="space-y-2 p-4 text-sm">
              <p className="font-semibold">
                {date(paid.first_lesson_date)} – {date(paid.last_original_date)}
              </p>
              {paid.lessons_recorded != null && <p>{plural(paid.lessons_recorded, 'session')}</p>}
            </div>
          </section>
        )}
        {!loading && !list.error && !pending.length && !unmatched && !paid && !gaps.length && (
          <p className="text-sm">No paid enrollment recorded for this teaching year.</p>
        )}
      </div>
      <section className={card} aria-label="Continuing timetable">
        <h2 className={heading}>
          <CalendarDays size={17} />
          Weekly timetable
        </h2>
        <div className="divide-y divide-line">
          {slots.map((slot) => (
            <div className="space-y-2 p-4 text-sm" key={slot.enrollment_id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {slot.weekday || 'Day to confirm'} {slot.time_slot || 'Time to confirm'}
                </strong>
                <span className="inline-flex items-center gap-1">
                  <MapPin size={15} />
                  {slot.location || 'Branch to confirm'}
                </span>
              </div>
              <p className="flex items-center gap-1.5">
                <UserRound size={15} />
                {slot.tutor_name}
              </p>
              {(!!pending.length || !!c.pending_bill_count) && (
                <p className="text-ink-subtle">Last paid session: {date(slot.last_paid_original_date)}</p>
              )}
            </div>
          ))}
        </div>
        {!slots.length && <p className="p-4 text-sm">Choose a continuing timetable in Edit preview.</p>}
      </section>
    </div>
  );
}
