import { useEffect, useState } from 'react';
import { BookOpen, CalendarX, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { StudentRenewalButton } from '@/components/billing/StudentRenewalButton';
import { Button } from '@/components/controls';
import { billingToday } from '@/lib/billing-clock';
import { formatShortDate } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import type { Enrollment } from '@/types';
import styles from './StudentProfileLayout.module.css';

type Props = {
  studentId: number;
  enrollments: Enrollment[];
  loading: boolean;
  retry?: () => void;
  selectedId?: number;
  isAdmin: boolean;
  readOnly: boolean;
  onNewTrial: () => void;
  onNewEnrollment: () => void;
  onSelect: (enrollment: Enrollment, event: React.MouseEvent) => void;
};

export function groupProfileEnrollments(enrollments: Enrollment[], today: string) {
  const visible: Enrollment[] = [];
  const history: Enrollment[] = [];
  for (const item of enrollments) {
    // Missing coverage and unsettled payments must stay visible, even after the last lesson.
    const ended = item.effective_end_date && item.effective_end_date < today;
    if (item.payment_status === 'Cancelled' || (item.payment_status === 'Paid' && ended)) history.push(item);
    else visible.push(item);
  }
  visible.sort((a, b) => (a.effective_end_date ?? '').localeCompare(b.effective_end_date ?? ''));
  return { visible, history };
}

function dates({ first_lesson_date: start, effective_end_date: end }: Enrollment) {
  if (!start) return end ? 'Ends ' + formatShortDate(end) : null;
  if (!end) return 'Started ' + formatShortDate(start);
  if (start === end) return formatShortDate(start);
  const from = formatShortDate(start);
  return (start.slice(0, 4) === end.slice(0, 4) ? from.replace(/, \d{4}$/, '') : from) + ' – ' + formatShortDate(end);
}

export function ProfileEnrollments({ studentId, enrollments, loading, retry, selectedId, isAdmin, readOnly, onNewTrial, onNewEnrollment, onSelect }: Props) {
  const [today, setToday] = useState(billingToday);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const refresh = () => setToday(billingToday());
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);

  if (loading) return <p className="col-span-full text-sm text-ink-subtle" role="status">Loading enrollments…</p>;
  if (retry) return <div className="col-span-full flex flex-wrap items-center gap-3 text-sm" role="alert">
    Could not load enrollments. <Button onClick={retry} size="sm">Retry</Button>
  </div>;

  const { visible, history } = groupProfileEnrollments(enrollments, today);
  const canCreate = isAdmin && !readOnly;
  const regular = enrollments.some(item => (!item.enrollment_type || item.enrollment_type === 'Regular') && item.payment_status !== 'Cancelled');
  const row = (item: Enrollment) => {
    const pending = item.payment_status === 'Pending Payment';
    const status = pending ? (item.first_lesson_date && item.first_lesson_date <= today ? 'Overdue' : 'Unpaid')
      : item.payment_status === 'Partially Paid' ? 'Partially paid' : item.payment_status;
    const type = item.enrollment_type;
    const range = dates(item);
    return <button type="button" key={item.id} className={cn(styles.row, 'rounded-lg bg-tint/60 hover:bg-tint transition-colors', selectedId === item.id && 'ring-2 ring-primary')}
      onClick={event => onSelect(item, event)}>
      <span className={styles.schedule}>
        <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {item.assigned_day || 'Unassigned'} {item.assigned_time}
        </span>
        <span className="text-xs text-gray-500 dark:text-gray-400">{[item.location, item.tutor_name || 'No tutor'].filter(Boolean).join(' / ')}</span>
      </span>
      <span className="text-xs text-gray-500 dark:text-gray-400">{range}</span>
      <span className={styles.tags}>
        {item.summer_unavailability_notes && <CalendarX size={14} aria-label={`Unavailable: ${item.summer_unavailability_notes}`}
          className="text-amber-700 dark:text-amber-400" />}
        {type && <span className={cn('text-xs px-2 py-0.5 rounded-full font-medium',
          type === 'Trial' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
            : type === 'One-Time' ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300'
              : type === 'Summer' ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-300'
                : 'bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300')}>{type}</span>}
        <span className={cn('text-xs px-2 py-0.5 rounded-full font-medium',
          status === 'Paid' ? 'bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300'
            : status === 'Cancelled' ? 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'
              : status === 'Overdue' ? 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300')}>{status}</span>
      </span>
      <ChevronRight size={15} className="text-gray-500 dark:text-gray-400" aria-hidden />
    </button>;
  };

  return <section className={styles.enrollments} aria-label="Enrollments">
    <div className={styles.title}>
      <h3><BookOpen size={17} />Enrollments</h3>
      <div className={styles.actions}>
        {regular && canCreate && <StudentRenewalButton studentId={studentId} />}
        {!enrollments.length && !readOnly && <Button size="sm" variant="primary" icon={Plus} onClick={onNewTrial}>New trial</Button>}
        {canCreate && <Button size="sm" icon={Plus} onClick={onNewEnrollment}>{enrollments.length ? 'New' : 'New enrollment'}</Button>}
      </div>
    </div>
    {!enrollments.length && <p className="text-sm text-ink-subtle">No enrollments yet</p>}
    <div className="grid gap-2">
      {visible.map(row)}
      {!!history.length && <button type="button" className={styles.history} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <ChevronDown className={cn('motion-safe:transition-transform', expanded && 'rotate-180')} size={16} />
        Enrollment history ({history.length})
      </button>}
      {expanded && history.map(row)}
    </div>
  </section>;
}
