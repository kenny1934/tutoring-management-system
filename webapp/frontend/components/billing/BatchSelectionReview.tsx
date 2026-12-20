'use client';

import { useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Button, IconButton } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { BillingDraftFocus } from './BillingDraftReview';

interface SelectedItem {
  key: string;
  name: string;
  studentNumber?: string | null;
  detail?: string;
  visible: boolean;
}

/** Checked records remain reviewable when a search or page hides their rows. */
export function BatchSelectionReview({ items, onRemove, showCount = false }: { showCount?: boolean; items: SelectedItem[]; onRemove: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const outside = items.filter(item => !item.visible).length;
  return <>
    {outside > 0 && <span className="text-xs text-muted-foreground" role="status">{outside} outside current results</span>}
    <Button ref={trigger} size="sm" variant="quiet" onClick={() => setOpen(true)} aria-label={showCount ? `Review selection, ${items.length} selected` : undefined}>
      {showCount ? <>{items.length} selected <ChevronDown size={15} aria-hidden /></> : 'Review selection'}
    </Button>
    <Modal isOpen={open} onClose={() => setOpen(false)} title="Selected students" size="md">
      {open && <BillingDraftFocus trigger={trigger}>
        <p className="mb-3 text-sm text-muted-foreground">Keep searching to add students. These students will be included in the batch.</p>
        <ul className="divide-y divide-line">
          {items.map(item => <li key={item.key} className="flex min-w-0 items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{item.name}</p>
              <p className="break-words text-xs text-muted-foreground">{[item.studentNumber, item.detail].filter(Boolean).join(' / ')}</p>
              {!item.visible && <p className="text-xs text-muted-foreground">Outside current results</p>}
            </div>
            <IconButton icon={X} label={`Remove ${item.name} from selection`} onClick={event => {
              // Move focus before removing the focused button from the list.
              const list = event.currentTarget.closest('ul');
              const buttons = list ? Array.from(list.querySelectorAll<HTMLButtonElement>('button')) : [];
              const index = buttons.indexOf(event.currentTarget);
              (buttons[index + 1] ?? buttons[index - 1] ?? trigger.current)?.focus();
              onRemove(item.key);
              if (items.length === 1) setOpen(false);
            }} />
          </li>)}
        </ul>
      </BillingDraftFocus>}
    </Modal>
  </>;
}
