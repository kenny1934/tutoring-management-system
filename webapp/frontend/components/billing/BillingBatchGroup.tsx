'use client';

import { useId, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import { Badge } from '@/components/controls';

export function BatchGroup({ title, label, count, warning, action, children }: {
  title: string; label: string; count: number; warning?: boolean; action?: ReactNode; children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const id = useId();
  const Icon = warning ? AlertTriangle : CheckCircle2;
  return <section aria-label={label} className="overflow-hidden rounded-xl border border-line text-sm">
    <div className={`flex items-center justify-between gap-2 px-3 sm:px-4 ${warning ? 'bg-amber-500/10' : 'bg-emerald-600/10'}`}>
      <h3 className="flex-1">
        <button type="button" className="flex min-h-12 w-full cursor-pointer items-center gap-2 font-semibold"
          aria-label={`${title} ${count}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Icon size={18} aria-hidden="true" className={warning ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'} />
          {title}<Badge>{count}</Badge>
          <ChevronDown size={16} aria-hidden="true" className={`motion-safe:transition-transform ${open ? '' : '-rotate-90'}`} />
        </button>
      </h3>
      {action}
    </div>
    <div id={id} hidden={!open}>{children}</div>
  </section>;
}
