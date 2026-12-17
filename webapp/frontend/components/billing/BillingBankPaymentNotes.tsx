import { StickyNote } from 'lucide-react';
import { formatShortDate } from '@/lib/formatters';
import type { BillingBankRunDetail } from '@/types/billing';

type Entry = BillingBankRunDetail['export_preview']['rows'][number];

export function BillingBankPaymentNotes({ notes, entry, showStudent = false }: {
  notes?: Record<string, string>;
  entry?: Entry;
  showStudent?: boolean;
}) {
  if (!entry || !notes) return null;
  return (entry.allocations?.length ? entry.allocations : [entry]).map(part => {
    const note = notes[part.payment_id];
    if (!note?.trim()) return null;
    return <div key={part.payment_id} className="col-span-full flex min-w-0 items-start gap-2 rounded-md bg-tint px-3 py-2 text-sm">
      <StickyNote aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-ink" />
      <div className="min-w-0">
        <strong>Payment note{showStudent && ' for ' + entry.student.student_name}
          {'coverage_from' in part && ' (' + formatShortDate(part.coverage_from) + ')'}</strong>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</p>
      </div>
    </div>;
  });
}
