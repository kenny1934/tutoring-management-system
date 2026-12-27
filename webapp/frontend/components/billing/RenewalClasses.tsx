import { CalendarDays } from 'lucide-react';
import { formatShortDate } from '@/lib/formatters';
import type { BillingMethod, BillingSlotCandidate, StudentBillingContext } from '@/types/billing';

export function RenewalClasses({ source, selected, method, onChange }: {
  source: StudentBillingContext;
  selected: number[];
  method: BillingMethod | null;
  onChange: (ids: number[]) => void;
}) {
  const current: BillingSlotCandidate[] = [];
  const earlier: BillingSlotCandidate[] = [];
  for (const slot of source.slot_candidates) {
    const recent = slot.first_uncovered_date && slot.first_uncovered_date >= source.as_of;
    (selected.includes(slot.enrollment_id) || recent || source.slot_candidates.length <= 2 ? current : earlier).push(slot);
  }

  function choice(slot: BillingSlotCandidate) {
    const id = slot.enrollment_id;
    const checked = selected.includes(id);
    const disabled = !checked && selected.length >= 2;
    const block = source.source_blocks.find(item => item.enrollment_id === id);
    const unpaid = block && ['Pending Payment', 'Overdue', 'Unpaid', 'Partially Paid'].includes(block.payment_status);
    const end = slot.last_retained_original_date;
    return <label key={id} className={`flex min-w-0 items-start gap-2.5 rounded-lg border p-3 text-sm transition-colors ${checked ? 'border-primary bg-primary/5' : 'border-line bg-raised'} ${disabled ? 'opacity-60' : 'cursor-pointer hover:border-primary'}`}>
      <input type="checkbox" checked={checked} disabled={disabled} className="mt-0.5 size-4 shrink-0 accent-primary"
        onChange={() => onChange(checked ? selected.filter(value => value !== id) : [...selected, id].sort((a, b) => a - b))} />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
          <span>{slot.weekday} {slot.time_slot}</span>
          {unpaid && <span className="rounded bg-amber-100 px-1.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">Unpaid</span>}
        </span>
        <span className="block text-ink-subtle">{[slot.tutor_name, slot.location].filter(Boolean).join(' / ')}</span>
        {end && <span className="block">Enrolled through {formatShortDate(end)}</span>}
        {checked && slot.first_uncovered_date && <span className="block font-medium text-accent-ink">Next {formatShortDate(slot.first_uncovered_date)}</span>}
      </span>
    </label>;
  }

  return <fieldset className="@container min-w-0 space-y-2 text-sm">
    <legend className="w-full">
      <span className="flex flex-wrap items-center justify-between gap-2 font-semibold">
        Classes to renew
        {method && selected.length > 0 && <span className="inline-flex items-center gap-1.5 font-medium">
          <CalendarDays aria-hidden className="size-4" />{method === 'autopay' || selected.length > 1 ? 'Monthly' : 'Every 2 months'}
        </span>}
      </span>
    </legend>
    <div className="grid gap-2 @lg:grid-cols-2">{current.map(choice)}</div>
    {earlier.length > 0 && <details><summary className="cursor-pointer font-medium">Earlier classes ({earlier.length})</summary>
      <div className="mt-2 grid gap-2 @lg:grid-cols-2">{earlier.map(choice)}</div></details>}
    {!selected.length && <p role="status">Select a class to continue.</p>}
    {selected.length === 2 && earlier.length + current.length > 2 && <p>Uncheck a class to choose another.</p>}
  </fieldset>;
}
