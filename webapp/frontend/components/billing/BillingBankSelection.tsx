'use client';

import { useRef, useState } from 'react';
import { CircleCheck, HandCoins } from 'lucide-react';
import { Badge, Button, Input, Select } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { formatMOP, formatShortDate } from '@/lib/formatters';
import type { BankAllocation, BankSelection, BillingAutopayExportPreview } from '@/types/billing';
import { BillingDraftFocus } from './BillingDraftReview';

type DebitOption = 'tuition' | 'combined' | 'excluded';
type Choice = NonNullable<BillingAutopayExportPreview['choices']>[number];
export type ManualReceipt = { choice: Choice; part?: BankAllocation };
export type PaidFee = { name: string; number?: string | null; part: BankAllocation };
const money = (amount: number | string) => formatMOP(Number(amount), 2);
const range = (part: BankAllocation) => formatShortDate(part.coverage_from) + ' to ' + formatShortDate(part.coverage_through);
const columns = 'grid grid-cols-2 lg:grid-cols-[minmax(0,1fr)_7.5rem_9rem_8rem_11.75rem] items-center gap-x-3 gap-y-3 px-3 py-3';

export function BillingBankSelection({preview, selection, revise, disabled, onReceipt, paid}: {
  preview: BillingAutopayExportPreview;
  selection: BankSelection;
  revise: (next: BankSelection) => void;
  disabled: boolean;
  onReceipt: (value: ManualReceipt, button: HTMLButtonElement | null) => void;
  paid: PaidFee[];
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [choice, setChoice] = useState<Choice>();
  const [debit, setDebit] = useState<DebitOption>('excluded');
  const trigger = useRef<HTMLButtonElement | null>(null);
  const included = new Map(preview.rows.map(row => [row.payment_id,row]));
  const matches = (name: string, number?: string | null) =>
    [name, number].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const [seen, setSeen] = useState(0);
  const receipts = (filter === 'paid' ? paid : paid.slice(seen)).filter(item => matches(item.name, item.number));
  const choices = preview.choices ?? [];
  const rows = choices.filter(row => {
    const selected = included.has(row.current.payment_id);
    return (filter === 'all' || (filter === 'selected' && selected) || (filter === 'later' && !selected)
      || (filter === 'unpaid' && row.earlier.length > 0)) &&
      matches(row.student.student_name, row.student.school_student_id);
  });
  const currentDebit = (id: string): DebitOption => {
    if (!included.has(id)) return 'excluded';
    return selection.combine_ids?.includes(id) ? 'combined' : 'tuition';
  };
  const updatePreview = (id: string, next: DebitOption) => {
    const exclude = new Set(selection.exclude_ids);
    const combine = new Set(selection.combine_ids);
    if (next === 'excluded') exclude.add(id); else exclude.delete(id);
    if (next === 'combined') combine.add(id); else combine.delete(id);
    revise({exclude_ids: [...exclude], combine_ids: [...combine]});
  };
  const id = choice?.current.payment_id;
  const open = (row: Choice, button: HTMLButtonElement) => {
    trigger.current = button;
    setChoice(row);
    setDebit(currentDebit(row.current.payment_id));
  };
  const unpaid = (row: Choice) => row.earlier.reduce((sum, part) => sum + Number(part.amount), 0);
  return <section className="space-y-3 text-sm" aria-label="Select students">
    <div className="flex flex-wrap items-center gap-2">
      <Input className="sm:max-w-72" type="search" aria-label="Search students" placeholder="Student name or number" value={search} onChange={e => setSearch(e.target.value)} />
      <Select className="sm:max-w-60" aria-label="Filter students" value={filter} onChange={e => {setSeen(paid.length); setFilter(e.target.value);}}>
        <option value="all">All students</option><option value="selected">Selected</option>
        <option value="later">Excluded</option><option value="unpaid">Earlier unpaid fees ({choices.filter(row => row.earlier.length).length})</option>
        {!!paid.length && <option value="paid">Paid this session ({paid.length})</option>}
      </Select>
      {(!!selection.exclude_ids?.length || !!selection.combine_ids?.length) &&
        <Button size="sm" className="ml-auto" disabled={disabled} onClick={() => revise({})}>Reset selection</Button>}
    </div>
    {!!receipts.length && <div role="status" className="divide-y divide-line rounded-lg border border-line bg-wash">
      {receipts.map(({name, number, part}) => <div key={part.payment_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
        <Badge tone="success"><CircleCheck aria-hidden className="size-3" />Paid</Badge>
        <span><span className="mr-1.5 font-mono text-[11px]">{number}</span><strong className="font-semibold">{name}</strong></span>
        <span className="text-xs">{range(part)}</span>
        <strong className="ml-auto font-semibold tabular-nums">{money(part.amount)}</strong>
      </div>)}
    </div>}
    {!!rows.length && <div className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      <div className={columns + ' hidden bg-wash text-right font-medium lg:grid'}>
        <span className="text-left">Student</span><span>Tuition</span><span>Earlier unpaid fees</span><span>Bank debit</span>
      </div>
      {rows.map(row => {
        const {student, current, earlier, requires_combination} = row;
        const selected = included.get(current.payment_id);
        return <div className={columns} key={current.payment_id}>
          <label className="col-span-2 lg:col-span-1 flex min-h-11 min-w-0 items-center gap-3">
            <input className="size-4 shrink-0" type="checkbox" disabled={disabled || (requires_combination && !selected)}
              checked={!!selected} onChange={() => updatePreview(current.payment_id, selected ? 'excluded' : 'tuition')} />
            <span className="min-w-0 break-words"><span className="mr-1.5 font-mono text-[11px]">{student.school_student_id}</span><strong className="font-semibold">{student.student_name}</strong></span>
          </label>
          <span className="max-lg:self-start lg:text-right tabular-nums"><span className="block lg:hidden">Tuition</span>{money(current.amount)}</span>
          <div className="text-right tabular-nums max-lg:self-start">
            {earlier.length ? <div className="flex flex-col items-end gap-1">
              <span className="lg:hidden">Earlier unpaid fees</span>
              <span>{money(unpaid(row))}</span>
              <Button size="sm" disabled={disabled} aria-label={'Review fees for ' + student.student_name}
                onClick={e => open(row,e.currentTarget)}>Review fees</Button>
            </div> : <span className="hidden text-ink-subtle lg:inline">—</span>}
          </div>
          <div className="flex flex-col items-start gap-1 font-semibold tabular-nums max-sm:col-span-2 max-sm:flex-row max-sm:flex-wrap max-sm:justify-between lg:items-end">
            <span className="lg:hidden">Bank debit</span>
            {selected?.amount ? money(selected.amount) : selected ? 'Check amount' :
              <Badge tone={requires_combination ? 'warning' : 'neutral'}>{requires_combination ? 'Review fees' : 'Excluded'}</Badge>}
            {!!selected?.allocations && selected.allocations.length > 1 &&
              <Badge tone="success"><CircleCheck aria-hidden className="size-3" />Combined</Badge>}
          </div>
          <Button variant="secondary" size="sm" icon={HandCoins}
            className="h-auto min-h-9 max-w-full justify-self-end whitespace-normal border-accent-ink bg-tint px-2 py-1 text-ink hover:bg-wash max-sm:col-span-2 max-sm:w-full"
            aria-label={'Record manual payment for ' + student.student_name} disabled={disabled}
            onClick={e => onReceipt({choice: row, part: earlier.length ? undefined : current},e.currentTarget)}>
            Record manual payment
          </Button>
        </div>;
      })}
    </div>}
    {!rows.length && !receipts.length && <p className="p-4">No matching students.</p>}
    {choice && id && <Modal isOpen title="Review fees" persistent={disabled} onClose={() => setChoice(undefined)}>
      <BillingDraftFocus trigger={trigger}>
        <div className="space-y-4 text-sm">
          <div><span className="mr-1.5 font-mono text-[11px]">{choice.student.school_student_id}</span><strong className="font-semibold">{choice.student.student_name}</strong></div>
          <div className="divide-y divide-line rounded-lg border border-line">
            {[...choice.earlier, choice.current].map(part => <div key={part.payment_id} className="space-y-1 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{part === choice.current ? 'Tuition' : 'Earlier unpaid fees'}</span>
                <strong className="whitespace-nowrap font-semibold tabular-nums">{money(part.amount)}</strong>
              </div>
              <p>{range(part)}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2"><Badge tone="warning">Unpaid</Badge>{part.method === 'manual' ? 'Manual' : 'Autopay'}</span>
                <Button size="sm" icon={HandCoins} disabled={disabled} onClick={() => {setChoice(undefined); onReceipt({choice, part},trigger.current);}}>Record manual payment</Button>
              </div>
            </div>)}
          </div>
          <fieldset className="space-y-2">
            <legend className="font-semibold">Bank file preview</legend>
            {([
              {value: 'tuition', label: 'Tuition only', amount: money(choice.current.amount)},
              {value: 'combined', label: 'Tuition + earlier unpaid fees', amount: money(Number(choice.current.amount) + unpaid(choice))},
              {value: 'excluded', label: 'Exclude from this file', amount: money(0)},
            ] as const).map(option => {
              if (option.value === 'tuition' && choice.requires_combination) return null;
              return <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 has-checked:border-accent-ink has-checked:bg-tint">
                <input type="radio" name="bank-debit" className="size-4 shrink-0 accent-primary" checked={debit === option.value}
                  disabled={disabled} onChange={() => setDebit(option.value)} />
                <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                  <span>{option.label}</span><strong className="font-semibold tabular-nums">{option.amount}</strong>
                </span>
              </label>;
            })}
            {choice.requires_combination && <p>Pay the earlier fees first to include tuition alone.</p>}
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <Button disabled={disabled} onClick={() => setChoice(undefined)}>Cancel</Button>
            <Button variant="primary" disabled={disabled || debit === currentDebit(id)}
              onClick={() => {setChoice(undefined); updatePreview(id, debit);}}>Update preview</Button>
          </div>
        </div>
      </BillingDraftFocus>
    </Modal>}
  </section>;
}
