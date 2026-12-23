'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, CalendarDays, CheckCircle2 } from 'lucide-react';
import { Badge, Button } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { formatShortDate } from '@/lib/formatters';
import { billingAPI } from '@/lib/billing-api';
import type { BillingQueueRow } from '@/types/billing';

export function ContinuationReview({ row, writable, onRenew, onSaved, onClose }: {
  row: BillingQueueRow;
  writable: boolean;
  onRenew: () => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  const review = row.continuation!;
  const [checked, setChecked] = useState(review.counted);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const running = useRef(false);
  const saving = checked && writable && !review.counted;
  async function save() {
    if (running.current || !saving) return;
    running.current = true;
    setBusy(true);
    setFailure('');
    try {
      await billingAPI.terminateRenewal(row.student.id, review);
      onSaved();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not save the termination. Please try again.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <Modal isOpen title="Check continuation" size="md" persistent={busy} onClose={() => { if (!busy) onClose(); }}
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      {saving ? <Button variant="primary" loading={busy} onClick={save}>Save termination</Button>
        : <Button variant="primary" onClick={onRenew}>Review renewal</Button>}
    </div>}>
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-base">{row.student.student_name}</strong>
        {row.student.school_student_id && <Badge>{row.student.school_student_id}</Badge>}
      </div>
      <div className="flex items-center gap-2"><CalendarDays size={16} />Enrollment ended {formatShortDate(review.expiry)}</div>
      <div className="space-y-2">
        <p className="font-medium">Termination report / Q{review.quarter} {review.year}</p>
        {(writable || review.counted) && <label className="flex min-h-12 items-center gap-3 rounded-lg border border-line bg-paper px-3">
          <input className="size-4" type="checkbox" checked={checked} disabled={busy || review.counted || !writable}
            onChange={event => setChecked(event.target.checked)} />Count as terminated
        </label>}
      </div>
      {review.conflict ? <p className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
        <AlertTriangle className="shrink-0" size={17} />
        {review.conflict === 'booking' ? 'Admin review needed. Future make-ups stay booked.' : 'Review the existing participation change before updating this student.'}
      </p> : checked && <div className="flex flex-wrap items-center gap-2">
        <CheckCircle2 size={17} />Removed from renewal tasks after saving <Badge tone="warning">Terminated</Badge>
      </div>}
      {failure && <p role="alert" className="text-red-700 dark:text-red-300">{failure}</p>}
    </div>
  </Modal>;
}
