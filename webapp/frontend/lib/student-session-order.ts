import { ATTENDABLE_STATUSES, PENDING_MAKEUP_STATUSES, type Session } from '@/types';
import { compareSessionChronology } from './session-order';
import { getDisplayStatus, isSupersededSession } from './session-status';
import { parseTimeRange } from './time-slots';

const attendable = new Set<string>(ATTENDABLE_STATUSES);
const pending = new Set<string>(PENDING_MAKEUP_STATUSES);

const localClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Macau', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function sessionLocalTime(date = new Date()) {
  return localClock.format(date);
}

export function hasSessionEnded(session: Session, now: string) {
  const today = now.slice(0, 10);
  if (session.session_date !== today) return session.session_date < today;
  const slot = parseTimeRange(session.time_slot ?? '');
  // Keep a lesson with an unknown end time visible through the day.
  return !!slot && slot.end <= now.slice(-5);
}

export function isHiddenSession(session: Session) {
  return isSupersededSession(session) || session.enrollment_payment_status === 'Cancelled';
}

export function isUpcomingSession(session: Session, now: string) {
  return !isHiddenSession(session) && attendable.has(getDisplayStatus(session)) && !hasSessionEnded(session, now);
}

export function groupStudentSessions(sessions: Session[], now: string) {
  const upcoming: Session[] = [];
  const makeups: Session[] = [];
  const other: Session[] = [];
  const past: Session[] = [];
  for (const session of sessions) {
    if (isUpcomingSession(session, now)) upcoming.push(session);
    else if (!isHiddenSession(session) && pending.has(getDisplayStatus(session))) makeups.push(session);
    else if (hasSessionEnded(session, now)) past.push(session);
    else other.push(session);
  }
  upcoming.sort(compareSessionChronology);
  other.sort(compareSessionChronology);
  makeups.sort((a, b) => compareSessionChronology(b, a));
  past.sort((a, b) => compareSessionChronology(b, a));
  return { upcoming, makeups, other, past };
}
