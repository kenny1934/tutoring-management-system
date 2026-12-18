'use client';

import { AlertTriangle, CircleMinus, Clock, MapPin } from 'lucide-react';
import { formatProposalDate } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import type { BillingDraftReview, BillingPeriod, BillingPreviewResponse, BillingWeekday } from '@/types/billing';

type Lesson = BillingPeriod['lessons'][number];
type PreviewRow = Lesson & { skipped: boolean; skipReason?: string };
const WEEKDAYS: BillingWeekday[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? day : null;
}

function after(value: string) {
  const day = calendarDate(value);
  if (!day) return null;
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

/** Add calendar context only when it belongs to the exact reviewed payment. */
function previewRows(review: BillingDraftReview, calculation?: BillingPreviewResponse): PreviewRow[] {
  const rows: PreviewRow[] = review.period.lessons.map(lesson => ({ ...lesson, skipped: false }));
  const matching = calculation?.policy_version === review.policy_version
    && calculation.payment_method === review.scenario.payment_method
    && calculation.periods.some(period => JSON.stringify(period) === JSON.stringify(review.period));
  if (matching && calendarDate(review.scenario.first_lesson_date)) {
    const previous = calculation?.periods.filter(period => period.number < review.period.number)
      .sort((a, b) => b.number - a.number)[0];
    const periodStart = previous ? after(previous.coverage_through) : review.scenario.first_lesson_date;
    const occupied = new Set(rows.map(row => `${row.date}:${row.slot}`));
    for (const date of new Set(calculation?.excluded_holidays)) {
      const day = calendarDate(date);
      if (!day || !periodStart || date < periodStart || date < review.scenario.first_lesson_date
        || date > review.period.coverage_through) continue;
      review.scenario.slots.forEach((slot, index) => {
        const key = `${date}:${index}`;
        if (WEEKDAYS[day.getUTCDay()] !== slot.weekday || occupied.has(key)
          || (slot.covered_through && date <= slot.covered_through)
          || slot.holiday_exceptions?.includes(date)) return;
        rows.push({ date, slot: index, weekday: slot.weekday, time_slot: slot.time_slot || '',
          location: slot.location || '', holiday_exception: false, skipped: true });
        occupied.add(key);
      });
    }
  }
  const previous = calculation?.periods.find(period => period.number === review.period.number - 1);
  const start = review.period.number === 1 ? review.scenario.first_lesson_date
    : previous ? after(previous.coverage_through) : review.period.coverage_from;
  review.scenario.slots.forEach((slot, index) => {
    for (const lesson of slot.skipped_lessons || []) {
      if (!start || lesson.date < start || lesson.date > review.period.coverage_through
        || (slot.covered_through && lesson.date <= slot.covered_through)) continue;
      rows.push({ date: lesson.date, slot: index, weekday: slot.weekday, time_slot: slot.time_slot || '',
        location: slot.location || '', holiday_exception: false, skipped: true, skipReason: lesson.reason });
    }
  });
  return rows.sort((a, b) => a.date.localeCompare(b.date)
    || a.time_slot.localeCompare(b.time_slot) || a.slot - b.slot);
}

export function RenewalSessionPreview({ review, calculation }: {
  review: BillingDraftReview;
  calculation?: BillingPreviewResponse;
}) {
  const rows = previewRows(review, calculation);
  const hasClasses = review.scenario.slots.length > 1
    || new Set(review.period.lessons.map(lesson => `${lesson.time_slot.replace(/\s/g, '')}:${lesson.location}`)).size > 1;
  const conflicts = review.issues.some(issue => (issue.period === null || issue.period === review.period.number)
    && ['RENEWAL_SESSION_CONFLICT', 'EXISTING_ORIGINALS_OVERLAP'].includes(issue.code));
  const months = new Map<string, PreviewRow[]>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(row);
  }
  const single = !hasClasses && (review.period.lessons[0] ?? rows[0]);
  let count = 0;
  return <section aria-label="Enrollment session dates" className="@container overflow-hidden rounded-lg border border-line text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-wash px-3 py-2.5">
      <h4 className="font-semibold">Session preview</h4>
      {single && <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="inline-flex items-center gap-1"><Clock size={14} aria-hidden />{single.time_slot || 'To confirm'}</span>
        {single.location && <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden />{single.location}</span>}
      </div>}
    </div>
    {conflicts && <p role="status" className="flex items-center gap-1.5 px-3 py-2 text-amber-800 dark:text-amber-300"><AlertTriangle size={16} aria-hidden />Check session conflicts.</p>}
    <div className={cn('grid gap-px bg-line', months.size > 1 && !hasClasses && '@min-[25.5rem]:grid-cols-2')}>
      {Array.from(months, ([month, dates]) => {
        const total = dates.filter(row => !row.skipped).length;
        const label = new Date(month + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
        return <div key={month} className={cn("min-w-0 bg-paper p-3", !hasClasses && months.size % 2 === 1 && "last:col-span-full")}>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-1">
            <h5 className="font-semibold">{label}</h5>
            <span className="text-xs text-ink-subtle">{total} {total === 1 ? 'session' : 'sessions'}</span>
          </div>
          <ul aria-label={label} className="space-y-2">
            {dates.map((row, index) => <li key={index} className="flex items-start gap-2">
              {row.skipped ? <CircleMinus aria-label="Skipped" className="h-6 w-6 shrink-0 p-1 text-amber-700 dark:text-amber-300" />
                : <span className="grid h-6 min-w-6 place-items-center rounded bg-wash px-1 text-xs font-semibold tabular-nums">{++count}</span>}
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1 leading-6">
                <time dateTime={row.date}>{formatProposalDate(row.date).replace(/, \d{4}$/, '')}</time>
                {hasClasses && <span className="text-xs">{row.time_slot || 'To confirm'}{row.location && ` @ ${row.location}`}</span>}
                {(row.skipped || row.holiday_exception) && <span className="rounded bg-amber-50 px-1.5 py-1 text-xs font-medium wrap-anywhere text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  {row.skipReason ? `Skipped: ${row.skipReason}` : row.skipped ? 'Holiday' : 'Holiday class'}
                </span>}
              </div>
            </li>)}
          </ul>
        </div>;
      })}
    </div>
  </section>;
}
