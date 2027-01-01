'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { billingAPI } from '@/lib/billing-api';
import { Button } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import type { Enrollment } from '@/types';
import { billingDraftAuthScope, billingDraftTutorId } from './BillingDraftReview';
import { BillingPayments } from './BillingPayments';
import { receiptConfirmation } from './ReceiptMethod';

export function EnrollmentReceiptModal({ enrollment, paymentId, onSaved, onCancel }: {
  enrollment: Enrollment;
  paymentId: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();
  const scope = billingDraftAuthScope(auth);
  const studentId = enrollment.student_id;
  const admin = auth.isAdmin && !auth.isReadOnly;
  const options = useSWR(admin ? ['billing-payment-options', scope] : null, () => billingAPI.options());
  const payment = useSWR(admin ? ['billing-payment', studentId + ':' + scope, paymentId] : null,
    () => billingAPI.payment(paymentId, billingDraftTutorId(auth)), { keepPreviousData: false });
  const detail = payment.data;
  const linked = detail?.student_id === studentId && detail.id === paymentId &&
    detail.lines.some(line => line.enrollment_id === enrollment.id);
  return (
    <Modal isOpen title="Record payment" size="lg" persistent={busy} onClose={() => { if (!busy) onCancel(); }}>
      {!admin ? <p>Payment changes are unavailable.</p>
        : payment.error || options.error ? <div role="alert" className="space-y-3">
          <p>Couldn’t load the payment.</p>
          <Button onClick={() => { void payment.mutate(); void options.mutate(); }}>Try again</Button>
        </div>
        : !detail || !options.data ? <p role="status">Loading payment…</p>
        : !linked ? <p role="alert">This enrollment is no longer linked to this payment.</p>
        : <BillingPayments inline action="paid" studentId={studentId} initialPaymentId={paymentId}
          initialDetail={detail} canWrite={options.data.workflow_writes_available}
          onBusyChange={setBusy} onActionClose={onCancel} onChanged={() => {
            showToast(receiptConfirmation(detail.receipt_bank_file), 'success');
            onSaved();
          }} />}
    </Modal>
  );
}
