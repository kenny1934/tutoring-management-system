'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/controls';
import { useAuth } from '@/contexts/AuthContext';
import { billingAPI } from '@/lib/billing-api';
import { invalidateCaches } from '@/lib/hooks';
import type { BillingQueueRow } from '@/types/billing';
import { billingDraftAuthScope, billingDraftTutorId } from './BillingDraftReview';

const Workspace = dynamic(() => import('./BillingRenewalWorkspace').then(module => module.BillingRenewalWorkspace));

export function StudentRenewalButton({ studentId }: { studentId: number }) {
  const auth = useAuth();
  if (!auth.isAdmin || auth.isReadOnly || !auth.canViewAdminPages) return null;
  return <Renew key={studentId + billingDraftAuthScope(auth)} studentId={studentId} tutorId={billingDraftTutorId(auth)} />;
}

function Renew({ studentId, tutorId }: { studentId: number; tutorId?: number }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [row, setRow] = useState<BillingQueueRow>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    setLoading(true);
    setError('');
    try {
      const key = `student-${studentId}-renewal`;
      const result = await billingAPI.queue({ row_key: key, tutor_id: tutorId, limit: 1 });
      const task = result.rows.find(item => item.key === key && item.student.id === studentId);
      if (task?.stage === 'continuation') setError('Confirm continuation in Renewals first.');
      else if (!task?.renewal_available || task.stage !== 'prepare') setError('No renewal available for this student.');
      else setRow(task);
    } catch {
      setError('Could not load the renewal. Try again.');
    } finally {
      setLoading(false);
    }
  }
  return <>
    <Button ref={trigger} size="sm" icon={RefreshCw} disabled={loading} onClick={open}>{loading ? 'Loading…' : 'Renew'}</Button>
    {error && <span role="alert" className="text-sm text-ink-subtle">{error}</span>}
    {row && <Workspace row={row} trigger={trigger} initialAction={row.origin === 'draft' && row.draft_id
      ? { kind: 'draft', id: row.draft_id } : { kind: 'renew' }}
      onClose={() => setRow(undefined)} onChanged={() => {
        invalidateCaches('enrollments', { studentId });
        invalidateCaches('sessions', { studentId });
      }} />}
  </>;
}
