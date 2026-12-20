'use client';

import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type {
  BillingContextBasis,
  BillingPreferenceFilter,
  BillingQueueUrgency,
  BillingWeekday,
  BillingAutopayStage,
} from '@/types/billing';
import type { BillingQueueView } from './BillingRenewalQueue';
import type { BillingRenewalAction } from './BillingRenewalPanel';

interface ListState {
  search: string;
  page: { scope: string; offset: number };
}
type Sources = {
  plans: ListState & { basis: BillingContextBasis; filter: BillingPreferenceFilter };
  auto: ListState & {
    month: string;
    stage: BillingAutopayStage;
    details?: string;
    renewal?: { key: string; review: boolean };
  };
  renew: ListState & {
    month: string;
    stage: Exclude<BillingQueueView, 'attention'>;
    preparationFilter: 'all' | 'checking';
    collapsed: Set<BillingQueueUrgency>;
    weekday: BillingWeekday | '';
    timeSlot: string;
    expiresFrom: string;
    expiresTo: string;
    sort: 'expiry' | 'student_id';
    display: 'compact' | 'cards';
    workspace?: { key: string; studentId: number; action?: BillingRenewalAction };
  };
};
const labels = { plans: 'Payment plans', auto: 'Autopay', renew: 'Enrollment renewals' };
type Source = keyof Sources;
type Visit = {
  label: string;
  destination: string;
  origin: string;
  scope?: string;
  source?: Source;
  state?: Sources[Source];
  created: number;
};

// Keep only the filters and identifiers needed to reload the source, never student or payment objects.
// History holds an opaque key. Copied links and fresh tabs have no trusted return destination.
const visits = new Map<string, Visit>();
let pending: string | undefined;
const address = () => location.pathname + location.search;
function mark(key: string, value: string) {
  history.replaceState({ ...history.state, [key]: value }, '');
}
function key() {
  return Math.random().toString(36).slice(2);
}
function remember(
  event: MouseEvent,
  visit: Omit<Visit, 'destination' | 'origin' | 'created'>,
  sourceToken?: string,
) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  const a = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  if (
    !a ||
    a.origin !== location.origin ||
    !/^\/billing\/students\/\d+\/?$/.test(a.pathname) ||
    a.target === '_blank' ||
    a.getAttribute('aria-disabled') === 'true'
  )
    return;
  const token = sourceToken ?? history.state?.journeySource ?? key();
  mark('journeySource', token);
  visits.delete(token);
  visits.set(token, {
    ...visit,
    origin: address(),
    destination: a.pathname + a.search,
    created: Date.now(),
  });
  if (visits.size > 20) visits.delete(visits.keys().next().value!);
  pending = token;
}
export function rememberStudent(event: MouseEvent, label: string) {
  remember(event, { label });
}
export function useJourneySource<K extends Source>(source: K, scope: string) {
  const baseToken = useRef<string | undefined>(undefined);
  const [saved] = useState(() => {
    if (typeof window === 'undefined') return;
    const v = visits.get(history.state?.journeySource);
    return v?.origin === address() && v.scope === scope && v.source === source ? v : undefined;
  });
  useLayoutEffect(() => {
    // Mark the base entry before a touch dialog adds its own temporary entry.
    if (!history.state?.journeySource) mark('journeySource', key());
    baseToken.current = history.state?.journeySource;
    // ScrollMemory restores the app scroller on popstate once this list has loaded.
  }, []);
  return {
    saved: saved?.scope === scope ? (saved.state as Sources[K]) : undefined,
    capture: (state: Sources[K]) => (event: MouseEvent) =>
      remember(event, { label: labels[source], source, scope, state }, baseToken.current),
  };
}
export function useJourneyReturn() {
  const [label, setLabel] = useState<string>();
  useLayoutEffect(() => {
    const candidate = pending;
    pending = undefined;
    const visit = candidate ? visits.get(candidate) : undefined;
    if (candidate && visit?.destination === address() && Date.now() - visit.created < 30000) mark('journeyBack', candidate);
    const previous = visits.get(history.state?.journeyBack);
    if (previous?.destination === address()) setLabel(previous.label);
  }, []);
  return label;
}
