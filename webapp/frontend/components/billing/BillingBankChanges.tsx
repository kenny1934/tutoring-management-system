import { useEffect, useState } from 'react';
import { billingAPI } from '@/lib/billing-api';
import { Badge } from '@/components/controls';
import { ExternalLink, CalendarX2 } from 'lucide-react';
import { formatShortDate, plural } from '@/lib/formatters';
import type { BillingBankRunDetail } from '@/types/billing';

type Row = NonNullable<BillingBankRunDetail['reconciliation']>['rows'][number];

export function changeLabel(row: Row) {
  const changes = row.schedule_changes;
  if (!changes) return 'Check enrollment';
  if (!changes.length) return 'Schedule restored';
  return changes.every(change => change.field === 'Tutor') ? 'Tutor changed' : 'Schedule changed';
}

const value = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatShortDate(text) : text;

export function BillingBankChanges({row, studentId}: {row: Row; studentId: number}) {
  const [linked, setLinked] = useState<number[]>([]);
  const needsLinks = !row.enrollment_ids?.length && !row.schedule_changes?.length;
  useEffect(() => {
    if (!needsLinks) return;
    const abort = new AbortController();
    void billingAPI.payment(row.payment_id, undefined, abort.signal).then(payment => {
      if (!abort.signal.aborted && payment.id === row.payment_id && payment.student_id === studentId)
        setLinked(payment.lines.map(line => line.enrollment_id));
    }).catch(() => { /* Payment details remains available in the review. */ });
    return () => abort.abort();
  }, [needsLinks, row.payment_id, studentId]);
  const ids = new Set([...(row.enrollment_ids ?? []), ...(row.schedule_changes ?? []).map(change => change.enrollment_id), ...linked]);
  const changes = row.schedule_changes;
  return <section aria-label="Enrollment changes" className="space-y-2">
    <h4 className="font-semibold">{changeLabel(row)}</h4>
    {!changes && <Badge tone="warning"><CalendarX2 aria-hidden className="size-3" />Earlier schedule unavailable</Badge>}
    {changes?.length === 0 && <p>The schedule now matches the one saved with the bank file.</p>}
    {[...ids].map(id => {
      const rows = changes?.filter(change => change.enrollment_id === id);
      const tutors = rows?.length && rows.every(change => change.field === 'Tutor' && change.lesson_date);
      return <div key={id} className="overflow-hidden rounded-lg border border-line">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-wash px-3 py-2">
          <a className="inline-flex items-center gap-1 font-medium text-accent-ink underline underline-offset-2"
            href={'/enrollments/' + id} target="_blank" rel="noopener noreferrer">
            Enrollment #{id}<ExternalLink aria-hidden className="size-3.5" />
          </a>
          {!!tutors && <span>{plural(rows!.length, 'lesson')}</span>}
        </div>
        {!!rows?.length && <table className="w-full table-fixed text-left [overflow-wrap:anywhere]">
          <thead><tr className="border-b border-line">
            <th className="px-3 py-2 font-medium">{tutors ? 'Lesson' : 'Change'}</th>
            <th className="py-2 pr-2 font-medium">{rows.some(row => row.makeup) ? 'Before change' : 'At export'}</th>
            <th className="py-2 pr-2 font-medium">Current</th>
          </tr></thead>
          <tbody className="divide-y divide-line">{rows.map((change, i) => <tr key={i}>
            <th scope="row" className="px-3 py-2 font-normal">
              {!tutors && change.field}
              {change.lesson_date && <span className="block">{formatShortDate(change.lesson_date)}</span>}
              {change.makeup && <span className="inline-block rounded bg-tint px-1.5 text-xs font-medium">Make-up</span>}
            </th>
            <td className="py-2 pr-2">{value(change.before)}</td>
            <td className="py-2 pr-2 font-semibold">{value(change.current)}</td>
          </tr>)}</tbody>
        </table>}
      </div>;
    })}
  </section>;
}
