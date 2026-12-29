'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { CreditCard } from 'lucide-react';
import { Button, buttonClasses } from '@/components/controls';
import { BillingPaymentSettings } from '@/components/billing/BillingPaymentSettings';
import { billingDraftAuthScope, billingDraftTutorId } from '@/components/billing/BillingDraftReview';
import { useAuth } from '@/contexts/AuthContext';
import { billingAPI } from '@/lib/billing-api';
import styles from './StudentProfileLayout.module.css';

export function StudentPaymentPlan({ studentId, hideJourney }: { hideJourney?: boolean; studentId: number; isMobile: boolean }) {
  const auth = useAuth();
  const enabled = !!auth.user && !auth.isGuest;
  const options = useSWR(enabled ? 'billing-preview-options' : null, billingAPI.options);
  const scope = `${studentId}:${billingDraftAuthScope(auth)}`;
  const preferences = useSWR(enabled && options.data?.workflow_available ? ['billing-preferences', scope] : null,
    () => billingAPI.preferences(studentId, billingDraftTutorId(auth)), { keepPreviousData: false });
  const saved = preferences.data?.student_id === studentId ? preferences.data : null;
  if (!enabled) return null;
  const error = options.error || preferences.error;
  const loading = !options.data || (!!options.data.workflow_available && !saved);

  return <section aria-label="Student payment plan" className={styles.card}>
    <h3><CreditCard size={16} aria-hidden />Payment plan</h3>
    {!hideJourney && <Link href={`/billing/students/${studentId}`} className={buttonClasses({ size: 'sm', variant: 'secondary' })}>Payment journey</Link>}
    {error ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-ink-subtle"><span>Could not load payment plan.</span><Button size="sm" variant="quiet" onClick={() => { if (options.error) void options.mutate(); else void preferences.mutate(); }}>Retry</Button></div>
      : loading ? <p role="status" className="text-sm text-ink-subtle">Loading payment plan…</p>
      : !options.data?.workflow_available ? <p className="text-sm text-ink-subtle">Payment settings are unavailable.</p>
      : saved && <div className={styles.value}>
        <BillingPaymentSettings studentId={studentId} presentation={hideJourney ? 'profile' : 'badge'} storageAvailable canWrite={!!options.data.preferences_writes_available}
          recordedMethod={saved.payment_method} mandateReady={saved.mandate_ready} onSaved={value => { void preferences.mutate(value, false); }} />
        {saved.payment_method === 'autopay' && <BillingPaymentSettings studentId={studentId} presentation={hideJourney ? 'authorisation-roster' : 'authorisation'} storageAvailable canWrite={!!options.data.preferences_writes_available}
          recordedMethod={saved.payment_method} mandateReady={saved.mandate_ready} onSaved={value => { void preferences.mutate(value, false); }} />}
      </div>}
  </section>;
}
