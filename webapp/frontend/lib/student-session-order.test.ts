import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@/types';
import { groupStudentSessions, hasSessionEnded, isUpcomingSession, sessionLocalTime } from './student-session-order';
import { loadStudentRecords } from './student-record-pages';

const now = '2026-12-29 18:25';
const session = (id: number, props: Partial<Session> = {}): Session => ({
  id, student_id: 1, enrollment_id: 1, tutor_id: 1,
  session_date: '2026-12-29', time_slot: '18:25 - 19:55', session_status: 'Scheduled', ...props,
});

describe('Next lesson', () => {
  it('uses Macau time across midnight', () => {
    expect(sessionLocalTime(new Date('2026-12-29T15:59Z'))).toBe('2026-12-29 23:59');
    expect(sessionLocalTime(new Date('2026-12-29T16:00Z'))).toBe('2026-12-30 00:00');
  });

  it('keeps a lesson until the end of its slot and handles unknown slots conservatively', () => {
    expect(isUpcomingSession(session(1), '2026-12-29 19:54')).toBe(true);
    expect(isUpcomingSession(session(1), '2026-12-29 19:55')).toBe(false);
    expect(hasSessionEnded(session(1, { time_slot: '' }), now)).toBe(false);
    expect(hasSessionEnded(session(1, { time_slot: '' }), '2026-12-30 00:00')).toBe(true);
  });

  it('orders across enrollments and retains all rows exactly once', () => {
    const rows = [
      session(1, { session_date: '2027-01-01', session_status: 'Trial Class' }),
      session(2, { enrollment_id: 2, time_slot: '20:00 - 21:00', session_status: 'Make-up Class' }),
      session(3), session(4, { time_slot: '9:00 - 10:30' }),
      session(5, { session_date: '2026-12-01', session_status: 'Attended' }),
      session(6, { session_status: 'Sick Leave - Pending Make-up', session_date: '2026-11-10' }),
      session(7, { session_status: 'Weather Cancelled - Pending Make-up' }),
      session(8, { session_status: 'Sick Leave - Make-up Booked' }),
      session(9, { session_status: 'Cancelled' }),
      session(10, { enrollment_payment_status: 'Cancelled' }),
      session(11, { session_status: 'Rescheduled - Pending Make-up', enrollment_payment_status: 'Cancelled' }),
    ];
    const { upcoming, makeups, other, past } = groupStudentSessions(rows, now);
    expect(upcoming.map(s => s.id)).toEqual([3, 2, 1]);
    expect(makeups.map(s => s.id)).toEqual([7, 6]);
    expect(other.map(s => s.id)).toEqual([8, 9, 10, 11]);
    expect(past.map(s => s.id)).toEqual([4, 5]);
    expect(rows.filter(s => isUpcomingSession(s, now))).toEqual([rows[0], rows[1], rows[2]]);
  });

  it('finds pending make-ups beyond the first page without repeating overlapping sessions', async () => {
    const page = Array.from({ length: 250 }, (_, i) => session(i));
    const older = session(251, { session_date: '2025-12-01', session_status: 'Rescheduled - Pending Make-up' });
    const fetch = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce([page[249], older]);
    const rows = await loadStudentRecords<Session>(1, fetch, 250);
    expect(fetch).toHaveBeenLastCalledWith({ student_id: 1, offset: 250, limit: 250 });
    expect(rows).toHaveLength(251);
    expect(groupStudentSessions(rows, now).makeups).toEqual([older]);
  });

  it('fails safely if the server keeps returning the same page', async () => {
    await expect(loadStudentRecords(1, async () => [session(1)], 1)).rejects.toThrow('next page');
  });
});
