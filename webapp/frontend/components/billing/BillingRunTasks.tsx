'use client';

import { useState } from 'react';
import { AlertCircle, Banknote, CalendarDays, ChevronRight, CircleCheckBig, Clock, FileSpreadsheet, ReceiptText, RotateCcw, Upload } from 'lucide-react';
import { Badge } from '@/components/controls';
import { formatShortDate, plural } from '@/lib/formatters';
import type { BillingBankRunSummary as Run } from '@/types/billing';

function actionFor(run: Run) {
  const count = run.task?.count ?? 0;
  switch (run.task?.action) {
    case 'upload': return [run.replaces_run_id ? 'Updated bank file' : 'Confirm upload', FileSpreadsheet] as const;
    case 'import': return ['Import results', Upload] as const;
    case 'record': return ['Record ' + plural(count, 'payment'), ReceiptText] as const;
    case 'unpaid': return [`Review unpaid (${count})`, Banknote] as const;
    case 'check': return [`Check payments (${count})`, ReceiptText] as const;
    case 'dates': return [`Check dates (${count})`, CalendarDays] as const;
    case 'cancelled': return [`Check cancelled (${count})`, ReceiptText] as const;
    case 'retry': return ['View retry file', RotateCcw] as const;
    case 'import_retry': return ['Import retry results', Upload] as const;
    case 'close': return ['Close collection', CircleCheckBig] as const;
    case 'report':
    case 'review': return ['Check results', AlertCircle] as const;
    // Older responses cannot prove that a collection is ready to close.
    default: return [!run.submitted_at ? 'Confirm upload' : !run.latest_import_id ? 'Import results'
      : run.status === 'needs_attention' ? 'Check results' : 'Review payments', ChevronRight] as const;
  }
}

export function BillingRunTasks({ id, runs, writable, onOpen }: {
  id: string; runs: Run[]; writable: boolean; onOpen: (run: Run, trigger: HTMLButtonElement) => void;
}) {
  const attention: Run[] = [], waiting: Run[] = [], closing: Run[] = [];
  for (const run of [...runs].sort((a, b) => a.collection_month.localeCompare(b.collection_month)
    || a.created_at.localeCompare(b.created_at))) {
    const action = run.task?.action;
    if (action === 'close') closing.push(run);
    else if (action === 'import' || action === 'import_retry') waiting.push(run);
    else attention.push(run);
  }
  const onlyClosing = !attention.length && !waiting.length;
  const [expanded, setExpanded] = useState(false);
  const showClosing = onlyClosing || expanded;

  function row(run: Run) {
    const [action, Icon] = actionFor(run);
    const label = writable ? action : 'View bank run';
    const month = new Date(run.collection_month + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const saved = formatShortDate(run.created_at);
    const unpaid = run.task?.unpaid_count;
    const quiet = run.task?.action === 'import' || run.task?.action === 'import_retry';
    return <li key={run.id}>
      <button type="button" id={id + '-run-' + run.id} aria-label={`${label} for ${run.branch} ${month}, saved ${saved}`}
        aria-describedby={id + '-info-' + run.id} onClick={event => onOpen(run, event.currentTarget)}
        className="group grid w-full grid-cols-[minmax(0,1fr)_10rem] @max-[20rem]:grid-cols-[1fr_auto] @min-[22rem]:grid-cols-[minmax(0,1fr)_11.5rem] @min-[26rem]:grid-cols-[minmax(0,1fr)_13rem] items-center gap-x-2 gap-y-1.5 px-3 py-2.5 text-left hover:bg-wash focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[44rem]:grid-cols-[1fr_1.15fr_5rem_13rem] @min-[44rem]:gap-x-4 @min-[44rem]:px-4">
        <span className="flex flex-wrap items-center gap-1.5 font-semibold"><strong className="rounded bg-wash px-1.5 py-1 text-xs text-accent-ink">{run.branch}</strong>{month}</span>
        <span id={id + '-info-' + run.id} className="col-start-1 row-start-2 flex flex-col gap-x-4 @min-[44rem]:col-start-2 @min-[44rem]:row-start-1 @min-[55rem]:flex-row @min-[55rem]:flex-wrap @min-[55rem]:items-center">
          <span>{plural(run.payment_count, 'payment')}</span>
          <span className="text-xs text-ink-subtle">Saved {saved}</span>
          {!!unpaid && <span className="sr-only">{unpaid} unpaid</span>}
        </span>
        {!!unpaid && <span className="col-start-2 row-start-1 justify-self-end @min-[44rem]:col-start-3"><Badge tone="warning">{unpaid} unpaid</Badge></span>}
        <span className={`flex min-h-10 items-center justify-center gap-2 rounded-lg border px-2 py-1 text-center group-hover:border-accent-ink group-hover:bg-tint
          @min-[20rem]:col-start-2 @min-[44rem]:col-start-4 @min-[44rem]:row-span-1 @min-[44rem]:row-start-1
          @max-[20rem]:col-span-2 @max-[20rem]:row-start-3 @max-[32rem]:text-[13px]
          ${unpaid ? '@min-[20rem]:row-start-2' : '@min-[20rem]:row-span-2 @min-[20rem]:row-start-1'}
          ${quiet ? 'border-line-strong font-medium' : 'border-accent-ink/60 font-semibold text-accent-ink'}`}>
          <Icon size={16} aria-hidden className="shrink-0 @max-[22rem]:hidden" />{label}
        </span>
      </button>
    </li>;
  }

  const heading = 'flex min-h-10 items-center gap-2 border-t border-line bg-wash px-3 py-2 font-semibold sm:px-4';
  return <div className="@container text-sm">
    {!!attention.length && <section aria-labelledby={id + '-attention'}>
      <h3 id={id + '-attention'} className={heading}><AlertCircle size={17} className="text-accent-ink" aria-hidden />Needs attention ({attention.length})</h3>
      <ul className="divide-y divide-line">{attention.map(row)}</ul>
    </section>}
    {!!waiting.length && <section aria-labelledby={id + '-waiting'}>
      <h3 id={id + '-waiting'} className={heading + ' text-ink-subtle'}><Clock size={17} aria-hidden />Awaiting bank results ({waiting.length})</h3>
      <ul className="divide-y divide-line">{waiting.map(row)}</ul>
    </section>}
    {!!closing.length && <>
      <button type="button" id={id + '-closing'} aria-expanded={showClosing} aria-controls={id + '-settled'}
        aria-disabled={onlyClosing} onClick={() => { if (!onlyClosing) setExpanded(!expanded); }}
        className={heading + ' min-h-11 w-full text-accent-ink aria-disabled:cursor-default [&:not([aria-disabled=true])]:hover:bg-tint focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'}>
        <CircleCheckBig size={17} aria-hidden />Ready to close ({closing.length})
        {!onlyClosing && <ChevronRight size={18} aria-hidden className={`ml-auto motion-safe:transition-transform ${expanded ? 'rotate-90' : ''}`} />}
      </button>
      <div id={id + '-settled'} inert={!showClosing} aria-hidden={!showClosing}
        className={`grid motion-safe:transition-[grid-template-rows,visibility] motion-safe:duration-200 ${showClosing ? 'grid-rows-[1fr]' : 'invisible grid-rows-[0fr]'}`}>
        <ul className="min-h-0 divide-y divide-line overflow-hidden">{closing.map(row)}</ul>
      </div>
    </>}
  </div>;
}
