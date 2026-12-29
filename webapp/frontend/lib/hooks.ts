import { useEffect, useState, useRef, RefObject, useMemo, useCallback } from 'react';
import useSWR, { mutate, preload } from 'swr';
import { loadStudentRecords } from './student-record-pages';
import { employmentAPI, homeworkAPI, sessionsAPI, tutorsAPI, calendarAPI, studentsAPI, enrollmentsAPI, revenueAPI, coursewareAPI, curriculumAPI, holidaysAPI, terminationsAPI, messagesAPI, proposalsAPI, examRevisionAPI, parentCommunicationsAPI, extensionRequestsAPI, unlistedLessonsAPI, summerAPI, regularAPI, prospectsAPI, api, ApiError, type ParentCommunication } from './api';
import { CODE_TO_LOCATION, INACTIVE_APP_STATUSES } from './summer-utils';
import { pickableTutors } from './employment';
import { isCurriculumEligible } from './curriculum-labels';
import { isFileSystemAccessSupported } from './file-system';
import { loadPendingMakeups } from "./pending-makeups";
import { invalidateRenewalQueueCache } from './renewal-queue';
import type { Session, SessionFilters, Tutor, CalendarEvent, Student, StudentFilters, Enrollment, DashboardStats, ActivityEvent, MonthlyRevenueSummary, SessionRevenueDetail, TutorYearMatrixResponse, CoursewarePopularity, CoursewareUsageDetail, CurriculumSuggestionsResponse, CurriculumTimelineResponse, CurriculumCoverageRow, CurriculumGradeCheckResponse, CurriculumConceptVocab, CurriculumSearchResponse, CurriculumExamsResponse, CurriculumRevisionPackResponse, Holiday, TerminatedStudent, TerminationStatsResponse, QuarterOption, QuarterTrendPoint, StatDetailStudent, TerminationReviewCount, OverdueEnrollment, UncheckedAttendanceReminder, UncheckedAttendanceCount, AgedPendingMakeupsCount, MessageThread, Message, MessageCategory, MakeupProposal, ProposalStatus, PendingProposalCount, PendingExtensionRequestCount, ExamRevisionSlot, ExamRevisionSlotDetail, EligibleStudent, ExamWithRevisionSlots, PaginatedThreadsResponse, UnlistedLesson, CountResponse, StudentProgress, PrimaryProspect, HomeworkCompletion, DepartureLoad, EmploymentOverrun, StudentCouponResponse, SummerApplication, SummerCourseFormConfig, PrimaryProspectMatchResult, ProspectCourse } from '@/types';

// SWR configuration is now global in Providers.tsx
// Hooks inherit: revalidateOnFocus, revalidateOnReconnect, dedupingInterval, keepPreviousData
//
// The one rule the global config cannot express: a hook keyed on a single
// record's id has to pass { keepPreviousData: false }. The global default is
// right for a filtered list, which should hold its content while the filter
// changes, and wrong here, because SWR would otherwise hand back the record
// for the id you were looking at a moment ago and the caller would render it
// under the new one's name. useStudent below has the long version.

/**
 * Hook to detect unseen app updates.
 * Compares NEXT_PUBLIC_APP_VERSION against localStorage 'last-seen-version'.
 * Returns true when there's a new version the user hasn't viewed yet.
 */
/** Dispatch this event after marking version as seen to notify same-tab listeners. */
export function markVersionSeen(): void {
  const version = process.env.NEXT_PUBLIC_APP_VERSION;
  if (version && version !== 'dev') {
    localStorage.setItem('last-seen-version', version);
    window.dispatchEvent(new Event('version-seen'));
  }
}

/**
 * Boolean preference persisted in localStorage ('1'/'0'). Reads after mount
 * so SSR and the first client render agree.
 */
export function usePersistedBoolean(key: string, defaultValue = false): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(defaultValue);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored !== null) setValue(stored === '1');
    } catch {
      // localStorage unavailable; keep default
    }
  }, [key]);

  const update = useCallback((next: boolean) => {
    setValue(next);
    try {
      localStorage.setItem(key, next ? '1' : '0');
    } catch {
      // localStorage unavailable; state still works for this page view
    }
  }, [key]);

  return [value, update];
}

/**
 * Declutter toggle shared by the student and enrollment detail session lists:
 * hides cancelled and make-up-booked rows. One key so the choice carries
 * across both pages.
 */
export function useHideSupersededSessions(): [boolean, (value: boolean) => void] {
  return usePersistedBoolean('sessions-hide-superseded');
}

export function useUnseenUpdates(): boolean {
  const [hasUnseen, setHasUnseen] = useState(false);

  useEffect(() => {
    const checkVersion = () => {
      const version = process.env.NEXT_PUBLIC_APP_VERSION;
      if (!version || version === 'dev') {
        setHasUnseen(false);
        return;
      }
      const lastSeen = localStorage.getItem('last-seen-version');
      setHasUnseen(lastSeen !== version);
    };

    checkVersion();

    // Listen for storage changes from other tabs
    window.addEventListener('storage', checkVersion);
    // Listen for same-tab version-seen events (fired by markVersionSeen)
    window.addEventListener('version-seen', checkVersion);
    return () => {
      window.removeEventListener('storage', checkVersion);
      window.removeEventListener('version-seen', checkVersion);
    };
  }, []);

  return hasUnseen;
}

/**
 * Hydration-safe File System Access support check (Chrome/Edge desktop
 * only). Defaults to true so supported browsers, the common case, don't
 * flash their file affordances in after mount; unsupported ones drop
 * them right after.
 */
export function useFileSystemAccessSupported(): boolean {
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(isFileSystemAccessSupported()), []);
  return supported;
}

/**
 * Hook for visibility-aware polling intervals.
 * Returns 0 (disabled) when the browser tab is hidden to save API calls.
 * Resumes polling when the tab becomes visible again.
 */
export function useVisibilityAwareInterval(baseInterval: number): number {
  const [isVisible, setIsVisible] = useState(() =>
    typeof document !== 'undefined' ? !document.hidden : true
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const handler = () => setIsVisible(!document.hidden);
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, []);

  // Return 0 (disabled) when hidden, else normal interval
  return isVisible ? baseInterval : 0;
}

function minutesNow(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Minutes since local midnight, kept fresh on an interval. Pass 0 to disable
 * ticking entirely (surfaces in a state where no now indicator can render).
 * Ticks pause while the tab is hidden and catch up when it becomes visible.
 * State only moves when the minute value changes, so consumers re-render at
 * most once a minute.
 */
export function useNowMinutes(intervalMs = 30000): number {
  const interval = useVisibilityAwareInterval(intervalMs);
  const [nowMinutes, setNowMinutes] = useState(minutesNow);

  useEffect(() => {
    if (!interval) return;
    // Catch up immediately: the effect re-runs when the tab becomes visible.
    setNowMinutes(minutesNow());
    const id = setInterval(() => setNowMinutes(minutesNow()), interval);
    return () => clearInterval(id);
  }, [interval]);

  return nowMinutes;
}

/**
 * Hook for debouncing a value
 * Useful for search inputs to avoid filtering on every keystroke
 */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debouncedValue;
}

/**
 * Hook for filtering a list by search query across multiple fields.
 * Generic and reusable for any list type.
 */
export function useFilteredList<T extends Record<string, unknown>>(
  items: T[],
  searchQuery: string,
  searchFields: (keyof T)[]
): T[] {
  return useMemo(() => {
    if (!searchQuery.trim()) return items;
    const query = searchQuery.toLowerCase();
    return items.filter(item =>
      searchFields.some(field => {
        const value = item[field];
        return typeof value === 'string' && value.toLowerCase().includes(query);
      })
    );
  }, [items, searchQuery, searchFields]);
}

/**
 * Hook for fetching sessions list with filters
 * Returns cached data immediately, then revalidates in background
 */
export function useSessions(filters?: SessionFilters) {
  // Create a stable cache key from filters
  const key = filters ? ['sessions', JSON.stringify(filters)] : ['sessions'];

  return useSWR<Session[]>(
    key,
    () => filters?.pending_makeups ? loadPendingMakeups(filters, sessionsAPI.getAll) : sessionsAPI.getAll(filters)
  );
}

/**
 * Homework still open across a set of sessions, keyed by session id.
 *
 * One request covers the whole set, so callers holding several sessions (the
 * bulk rate modal, wide lesson mode) do not fan out per session.
 */
export function useHomeworkToCheck(sessionIds: number[] | null | undefined) {
  const ids = useMemo(
    () => (sessionIds?.length ? [...new Set(sessionIds)].sort((a, b) => a - b) : []),
    [sessionIds]
  );

  const { data, isLoading } = useSWR(
    ids.length ? ['homework-to-check', ids.join(',')] : null,
    () => homeworkAPI.getToCheck(ids)
  );

  const bySession = useMemo(() => {
    const map = new Map<number, HomeworkCompletion[]>();
    data?.forEach((entry) => map.set(entry.session_id, entry.homework));
    return map;
  }, [data]);

  return { bySession, isLoading };
}

/**
 * A student's whole homework record, keyed by assignment.
 *
 * Unlike useHomeworkToCheck this is not a backlog: it covers everything ever
 * set, including items no session can still reach, which is what lets the
 * student page mark and correct them.
 *
 * Opts out of keepPreviousData for the same reason as useStudent: while the
 * new student's record loads, the marks you were just looking at would show
 * under their name, and this is the data the student page marks against.
 */
export function useStudentHomework(studentId: number | null | undefined) {
  const { data, error, isLoading, mutate } = useSWR<HomeworkCompletion[]>(
    studentId ? ['student-homework', studentId] : null,
    () => homeworkAPI.getForStudent(studentId!),
    { keepPreviousData: false }
  );

  const byExercise = useMemo(() => {
    const map = new Map<number, HomeworkCompletion>();
    data?.forEach((hw) => map.set(hw.session_exercise_id, hw));
    return map;
  }, [data]);

  // error is returned rather than swallowed: without it a failed fetch looks
  // exactly like a student who has never been set any homework.
  return { homework: data, byExercise, error, isLoading, mutate };
}

/**
 * Hook for fetching a single session by ID
 * Returns null key when id is falsy to skip fetching
 *
 * Opts out of keepPreviousData for the same reason as useStudent: the
 * popovers and the session page stay mounted while the id changes underneath
 * them, so they would otherwise show the session you had open a moment ago.
 */
export function useSession(id: number | null | undefined) {
  return useSWR<Session>(
    id ? ['session', id] : null,
    () => sessionsAPI.getById(id!),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching tutors list
 */
export function useTutors() {
  return useSWR<Tutor[]>(
    'tutors',
    () => tutorsAPI.getAll()
  );
}

/**
 * Hook for fetching a single tutor by id (admin-level roles also get compensation).
 *
 * Opts out of keepPreviousData for the same reason as useStudent, and this
 * payload carries pay: the tutor page keeps the same component across ids, so
 * it would otherwise show one tutor's compensation under another's name.
 */
export function useTutor(id: number | null | undefined) {
  return useSWR<Tutor>(
    id != null && Number.isFinite(id) ? ['tutor', id] : null,
    () => tutorsAPI.getById(id as number),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching the tutors a picker may offer.
 *
 * Two separate exclusions. Supervisors and non-teaching admin staff never
 * teach, which is what is_active_tutor records. Anyone whose last working day
 * has passed is gone, which is what departure_effective_on records. Somebody
 * serving notice is in neither group and stays in the list, because they are
 * still teaching until the day they leave.
 */
export function useActiveTutors() {
  const { data: tutors, ...rest } = useTutors();
  const activeTutors = useMemo(
    () => pickableTutors(tutors ?? []),
    [tutors]
  );
  return { data: activeTutors, ...rest };
}

/**
 * Hook for fetching locations list
 */
export function useLocations() {
  return useSWR<string[]>(
    'locations',
    () => api.stats.getLocations()  );
}

/**
 * Hook for fetching calendar events (tests/exams)
 * Returns cached data immediately, then revalidates in background
 * @param daysAhead Number of days ahead to fetch (default: 30)
 * @param includePast Include past events (default: false)
 * @param daysBehind Days in the past to fetch when includePast=true (default: 365)
 */
export function useCalendarEvents(daysAhead: number = 30, includePast: boolean = false, daysBehind?: number) {
  return useSWR<CalendarEvent[]>(
    ['calendar-events', daysAhead, includePast, daysBehind],
    () => calendarAPI.getEvents(daysAhead, includePast, daysBehind),
    { keepPreviousData: true, revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching students list with filters
 * Returns cached data immediately, then revalidates in background
 */
export function useStudents(filters?: StudentFilters) {
  const key = filters ? ['students', JSON.stringify(filters)] : ['students'];
  return useSWR<Student[]>(
    key,
    () => studentsAPI.getAll(filters)  );
}

/**
 * Hook for fetching a single student by ID
 * Returns null key when id is falsy to skip fetching
 *
 * keepPreviousData is on globally, which is wrong for a record keyed on one
 * person: while the new id loads, the hook would hand back the student you
 * were looking at a moment ago, and every caller here renders that record
 * under the new student's name. Opting out means callers see their loading
 * state instead, which is what they already handle.
 */
export function useStudent(id: number | null | undefined) {
  return useSWR<Student>(
    id ? ['student', id] : null,
    () => studentsAPI.getById(id!),
    { keepPreviousData: false }
  );
}

/**
 * P6 prospect record opened from an application surface — a chip on a card or
 * inside a detail modal. Owns the id, the fetch and the close, so a page wires
 * one of these and hands `open` to every chip it renders.
 *
 * The SWR key is shared with every other host of this hook, so two application
 * pages reuse one another's cache for the same prospect.
 */
export function useProspectPreview() {
  const [prospectId, setProspectId] = useState<number | null>(null);
  const { data: prospect, mutate: mutateProspect } = useSWR<PrimaryProspect>(
    prospectId ? ['prospect-preview', prospectId] : null,
    () => prospectsAPI.adminGet(prospectId!),
    // Opts out of keepPreviousData for the same reason as useStudent, and it
    // is what lets the return below be a plain null check: with the option
    // off, closing the panel drops the record instead of leaving the last one
    // this hook saw.
    { keepPreviousData: false },
  );
  const open = useCallback((id: number) => setProspectId(id), []);
  const close = useCallback(() => setProspectId(null), []);
  // Saving closes the record, so revalidating would land in a cache nobody is
  // reading. Dropping the entry costs no request and still means a re-open
  // shows the saved values rather than the ones from before the edit.
  const invalidate = useCallback(
    () => mutateProspect(undefined, { revalidate: false }),
    [mutateProspect],
  );
  return { prospect: prospect ?? null, open, close, invalidate };
}

/**
 * The applications a P6 prospect might turn out to be, for one course.
 *
 * The list page's quick-link popover and the prospect detail modal both offer
 * these matches and both link one with a single click, so they share the key
 * and read one another's fetch. `enabled` is how each surface holds the fetch
 * back: the popover waits until it is open, and the modal skips a course the
 * prospect is already linked to.
 *
 * Opts out of keepPreviousData for the same reason as useStudent: a list left
 * over from the last prospect would attach the wrong one to an application.
 */
export function useProspectMatches(
  prospectId: number | null | undefined,
  course: ProspectCourse,
  enabled: boolean,
) {
  return useSWR<PrimaryProspectMatchResult>(
    enabled && prospectId ? ['prospect-matches', course, prospectId] : null,
    () => prospectsAPI.findCourseMatches(prospectId!, course),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching active students list (for HeaderStats popover)
 * Only fetches when enabled=true (popover is open)
 */
export function useActiveStudents(location?: string, tutorId?: number, enabled: boolean = true) {
  return useSWR<Array<{
    id: number;
    school_student_id: string | null;
    student_name: string;
    grade: string | null;
    lang_stream: string | null;
    school: string | null;
    home_location: string | null;
  }>>(
    enabled ? ['active-students', location || 'all', tutorId || 'all'] : null,
    () => api.stats.getActiveStudents(location, tutorId),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching a student's coupon availability
 * Returns null key when studentId is falsy to skip fetching
 *
 * Opts out of keepPreviousData for the same reason as useStudent, and here it
 * decides money: a panel that showed one student's coupons under the next
 * student's name once preselected a discount nobody was owed, and the fee
 * message quoted it to the parent.
 */
export function useStudentCoupon(studentId: number | null | undefined) {
  return useSWR<StudentCouponResponse>(
    studentId ? ['student-coupon', studentId] : null,
    () => studentsAPI.getCoupon(studentId!),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching enrollments for a student
 * Returns null key when studentId is falsy to skip fetching
 * Note: revalidateOnFocus disabled to prevent N+1 API calls when switching view modes
 *
 * Opts out of keepPreviousData for the same reason as useStudent: fees, end
 * dates and payment status all hang off these, and the session modals read
 * them to work out a make-up deadline for whoever they were handed.
 */
export function useStudentEnrollments(studentId: number | null | undefined) {
  return useSWR<Enrollment[]>(
    studentId ? ['enrollments', studentId] : null,
    () => loadStudentRecords(studentId!, enrollmentsAPI.getAll),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching "My Students" enrollments for a specific tutor
 * Returns active, latest enrollments filtered by tutor and optionally location
 */
export function useMyStudents(tutorId: number | null | undefined, location?: string) {
  return useSWR<Enrollment[]>(
    tutorId ? ['my-students', tutorId, location || 'all'] : null,
    () => enrollmentsAPI.getMyStudents(tutorId!, location)  );
}

/**
 * Hook for fetching all active enrollments in a location
 * Used for "All Tutors" mode in My Students view and dashboard charts
 * @param location - Filter by location
 * @param tutorId - Filter by tutor (for 'My View' mode) - uses getMyStudents
 */
export function useAllStudents(location?: string, tutorId?: number) {
  return useSWR<Enrollment[]>(
    ['all-students', location || 'all', tutorId || 'all'],
    () => tutorId
      ? enrollmentsAPI.getMyStudents(tutorId, location)
      : enrollmentsAPI.getActive(location),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching sessions for a specific student
 * Returns null key when studentId is falsy to skip fetching
 *
 * Opts out of keepPreviousData for the same reason as useStudent: an
 * attendance list has to belong to the student whose page it sits on.
 */
export function useStudentSessions(studentId: number | null | undefined, limit: number | 'all' = 100) {
  return useSWR<Session[]>(
    studentId ? ['student-sessions', studentId, limit] : null,
    () => limit === 'all'
      ? loadStudentRecords(studentId!, sessionsAPI.getAll, 250)
      : sessionsAPI.getAll({ student_id: studentId!, limit }),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching parent communications for a specific student
 * Returns null key when studentId is falsy to skip fetching
 * Results are sorted by contact_date descending (most recent first)
 *
 * Opts out of keepPreviousData for the same reason as useStudent: what was
 * said to one family must never be read as the history of another.
 */
export function useStudentParentContacts(studentId: number | null | undefined) {
  return useSWR<ParentCommunication[]>(
    studentId ? ['student-parent-contacts', studentId] : null,
    () => parentCommunicationsAPI.getAll({ student_id: studentId! })
      .then(contacts => contacts.sort((a, b) =>
        new Date(b.contact_date).getTime() - new Date(a.contact_date).getTime()
      )),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching one student's progress figures.
 *
 * Opts out of keepPreviousData for the same reason as useStudent: the
 * progress drawer would otherwise chart the student you opened before this
 * one, and the two look identical on screen.
 */
export function useStudentProgress(studentId: number | null | undefined) {
  return useSWR<StudentProgress>(
    studentId ? ['student-progress', studentId] : null,
    () => studentsAPI.getProgress(studentId!),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching a single enrollment by ID
 * Returns null key when id is falsy to skip fetching
 *
 * Opts out of keepPreviousData for the same reason as useStudent, and here it
 * decides money: the fee and the payment status belong to one enrollment, and
 * the detail modals swap the id while they stay mounted.
 */
export function useEnrollment(id: number | null | undefined) {
  return useSWR<Enrollment>(
    id ? ['enrollment', id] : null,
    () => enrollmentsAPI.getById(id!),
    // Only fetch when modal opens, not on page load
    { revalidateOnFocus: false, revalidateIfStale: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching sessions for a specific enrollment
 * Returns null key when enrollmentId is falsy to skip fetching
 *
 * Opts out of keepPreviousData for the same reason as useStudent: the lessons
 * listed have to belong to the enrollment named above them.
 */
export function useEnrollmentSessions(enrollmentId: number | null | undefined) {
  return useSWR<Session[]>(
    enrollmentId ? ['enrollment-sessions', enrollmentId] : null,
    () => sessionsAPI.getAll({ enrollment_id: enrollmentId!, limit: 500 }),
    { keepPreviousData: false }
  );
}

/**
 * One summer application, on the ['summer-app', id] key.
 *
 * That key is load-bearing well beyond this hook. The summer detail modal's
 * invalidation matcher looks for it by name, and the enrollment page mutates
 * it directly after a publish, so the three surfaces that read the record
 * (the arrangement board, the certificates page and the enrollment page) go
 * through one definition here instead of repeating the key and the fetcher.
 *
 * Opts out of keepPreviousData for the same reason as useStudent: all three
 * of those surfaces stay mounted while the id changes underneath them, and
 * this record carries the fee.
 */
export function useSummerApplication(id: number | null | undefined) {
  return useSWR<SummerApplication>(
    id ? ['summer-app', id] : null,
    () => summerAPI.getApplication(id!),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching dashboard stats with caching
 * Returns cached data immediately for instant navigation
 * @param location - Filter by location
 * @param tutorId - Filter by tutor (for 'My View' mode)
 */
export function useDashboardStats(location?: string, tutorId?: number, enabled = true) {
  const key = enabled ? ['dashboard-stats', location || 'all', tutorId || 'all'] : null;

  return useSWR<DashboardStats>(
    key,
    () => api.stats.getDashboard(location, tutorId),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching activity feed events
 * Returns recent activity (sessions, payments, enrollments)
 * @param location - Filter by location
 * @param tutorId - Filter by tutor (for 'My View' mode)
 * @param limit - Max number of events to return (default 50, max 100)
 * @param offset - Number of events to skip for pagination
 */
export function useActivityFeed(location?: string, tutorId?: number, limit?: number, offset?: number, enabled = true) {
  const key = enabled ? ['activity-feed', location || 'all', tutorId || 'all', limit || 'default', offset || 0] : null;

  return useSWR<ActivityEvent[]>(
    key,
    () => api.stats.getActivityFeed(location, tutorId, limit, offset),
    { revalidateOnFocus: false }
  );
}

/**
 * The line under the dashboard greeting, fixed for the day.
 *
 * A line like "your 18:25 class is your 100th" is worked out from the day's
 * classes, and a lesson moved during the day could change it. So the first
 * line of the day is kept in this browser and reused until midnight in Hong
 * Kong, which stops the greeting changing under the tutor mid-afternoon.
 */
export function useGreetingLine(tutorId?: number, enabled = true) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Hong_Kong" });
  // Refresh the previous wording while keeping the new line stable for the day.
  const storageKey = `csm_greeting_line:v2:${tutorId ?? "me"}:${today}`;
  // Storage is read after mounting, never during the server render, so the
  // first paint matches on both sides. "unread" means not looked yet.
  const [stored, setStored] = useState<string | null | undefined | "unread">("unread");
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setStored(raw === null ? undefined : (JSON.parse(raw) as string | null));
    } catch {
      setStored(undefined);
    }
  }, [storageKey]);

  const { data } = useSWR(
    enabled && stored === undefined ? ["greeting-line", "v2", tutorId ?? "me", today] : null,
    async () => {
      const { line } = await api.stats.getGreetingLine(tutorId);
      try {
        localStorage.setItem(storageKey, JSON.stringify(line));
      } catch {
        // Without storage the line is simply fetched again on the next visit.
      }
      return line;
    },
    { revalidateOnFocus: false, revalidateIfStale: false, revalidateOnReconnect: false }
  );
  if (stored === "unread") return null;
  return stored !== undefined ? stored : data ?? null;
}

/**
 * Hook for setting dynamic browser tab titles
 * Updates document.title with page context
 */
const BASE_TITLE = "CSM Pro";

export function usePageTitle(title?: string) {
  // Set title immediately on render (not just in effect) to prevent flicker
  if (typeof document !== 'undefined' && title) {
    const newTitle = `${BASE_TITLE} - ${title}`;
    if (document.title !== newTitle) {
      document.title = newTitle;
    }
  }

  // Also set in effect to ensure it persists after any framework resets
  useEffect(() => {
    if (title) {
      document.title = `${BASE_TITLE} - ${title}`;
    }
  }, [title]);
}

/**
 * Hook for fetching monthly revenue summary for a tutor
 * Returns null key when tutorId or period is falsy to skip fetching
 */
export function useMonthlyRevenueSummary(tutorId: number | null | undefined, period: string | null | undefined) {
  return useSWR<MonthlyRevenueSummary>(
    tutorId && period ? ['revenue-summary', tutorId, period] : null,
    () => revenueAPI.getMonthlySummary(tutorId!, period!)
  );
}

/**
 * Hook for fetching current month's revenue summary for a tutor (My View)
 * Automatically uses current month as the period
 * @param tutorId - The tutor ID to fetch revenue for (undefined skips fetching)
 * @param enabled - Whether to enable fetching (default true, set false to prevent API calls)
 */
export function useCurrentMonthRevenue(tutorId: number | undefined, enabled: boolean = true) {
  const period = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  return useSWR<MonthlyRevenueSummary>(
    enabled && tutorId ? ['current-month-revenue', tutorId, period] : null,
    () => revenueAPI.getMonthlySummary(tutorId!, period),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching current month's revenue aggregated by location (Center View)
 * @param location - Location to aggregate (null for all locations)
 * @param enabled - Whether to enable fetching (default true, set false to prevent API calls)
 */
export function useLocationMonthlyRevenue(location: string | null, enabled: boolean = true) {
  const period = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  return useSWR<{ location: string; period: string; total_revenue: number; sessions_count: number; avg_revenue_per_session: number }>(
    enabled ? ['location-month-revenue', location || 'all', period] : null,
    () => revenueAPI.getLocationMonthlySummary(location, period),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching session revenue details for a tutor
 * Returns null key when tutorId or period is falsy to skip fetching
 */
export function useSessionRevenueDetails(tutorId: number | null | undefined, period: string | null | undefined) {
  return useSWR<SessionRevenueDetail[]>(
    tutorId && period ? ['revenue-details', tutorId, period] : null,
    () => revenueAPI.getSessionDetails(tutorId!, period!)
  );
}

/**
 * Hook for fetching the tutor x month revenue matrix for a calendar year.
 * Pass `enabled = false` to skip fetching (e.g. when the user is not an admin).
 */
export function useTutorYearMatrix(year: number, location: string | null | undefined, enabled: boolean = true) {
  const locationKey = location && location !== "All Locations" ? location : null;
  return useSWR<TutorYearMatrixResponse>(
    enabled ? ['revenue-year-matrix', year, locationKey ?? 'all'] : null,
    () => revenueAPI.getTutorYearMatrix(year, locationKey),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching courseware popularity rankings
 * Returns list of courseware sorted by assignment count
 */
export function useCoursewarePopularity(
  timeRange: 'recent' | 'all-time',
  exerciseType?: string,
  grade?: string,
  school?: string
) {
  const key = ['courseware-popularity', timeRange, exerciseType || '', grade || '', school || ''];
  return useSWR<CoursewarePopularity[]>(
    key,
    () => coursewareAPI.getPopularity(timeRange, exerciseType, grade, school)
  );
}

/**
 * Hook for fetching detailed usage for a specific courseware file
 * Returns null key when filename is falsy to skip fetching
 * Supports pagination with limit parameter
 */
export function useCoursewareUsageDetail(
  filename: string | null | undefined,
  timeRange: 'recent' | 'all-time',
  limit?: number,
  exerciseType?: string,
  grade?: string,
  school?: string,
  excludeSchool?: string
) {
  return useSWR<CoursewareUsageDetail[]>(
    filename ? ['courseware-detail', filename, timeRange, limit, exerciseType, grade, school, excludeSchool] : null,
    () => coursewareAPI.getUsageDetail(filename!, timeRange, limit, undefined, exerciseType, grade, school, excludeSchool)
  );
}

/**
 * Hook for fetching school-timeline curriculum suggestions for a student.
 * Pass null studentId to skip fetching (e.g. senior grades).
 */
export function useCurriculumSuggestions(
  studentId: number | null | undefined,
  date?: string | null
) {
  return useSWR<CurriculumSuggestionsResponse>(
    studentId ? curriculumSuggestionsKey(studentId, date) : null,
    () => curriculumAPI.getSuggestions(studentId!, date || undefined)
  );
}

function curriculumSuggestionsKey(studentId: number, date?: string | null) {
  return ['curriculum-suggestions', studentId, date || ''];
}

/**
 * Warm the suggestions cache before the exercise modal opens.
 *
 * The modal's School Progress section keys on the same student and date, so
 * a call made when the tutor hovers the exercise button, or when a session
 * page loads, means the section renders from cache the moment the modal
 * mounts instead of a beat after Trending. Sessions the section would never
 * show for (summer classes, senior grades, no school) are skipped, so nothing
 * is fetched for nothing.
 */
export function preloadCurriculumSuggestions(session: {
  student_id?: number | null;
  session_date?: string | null;
  grade?: string | null;
  school?: string | null;
  summer_slot_id?: number | null;
  lesson_number?: number | null;
}) {
  if (!isCurriculumEligible(session)) return;
  const studentId = session.student_id!;
  const date = session.session_date;
  preload(curriculumSuggestionsKey(studentId, date), () =>
    curriculumAPI.getSuggestions(studentId, date || undefined)
  ).catch(() => {
    // A failed warm-up is not an error anyone needs to see: the section
    // fetches for itself when the modal opens.
  });
}

/**
 * Hook for one school-grade's weekly curriculum timeline (explorer page).
 */
export function useCurriculumTimeline(
  school: string | null | undefined,
  grade: string | null | undefined,
  langStream?: string | null,
  academicYear?: string | null
) {
  return useSWR<CurriculumTimelineResponse>(
    school && grade ? ['curriculum-timeline', school, grade, langStream || '', academicYear || ''] : null,
    () => curriculumAPI.getTimeline(school!, grade!, langStream, academicYear)
  );
}

/**
 * Hook for curriculum observation coverage across all combos (explorer page).
 */
export function useCurriculumCoverage() {
  return useSWR<CurriculumCoverageRow[]>(
    'curriculum-coverage',
    () => curriculumAPI.getCoverage()
  );
}

/**
 * Hook for the students the grade check set aside this school year. Only
 * fetched for admin viewers, since the endpoint refuses everyone else.
 */
export function useCurriculumGradeCheck(enabled: boolean) {
  return useSWR<CurriculumGradeCheckResponse>(
    enabled ? 'curriculum-grade-check' : null,
    () => curriculumAPI.getGradeCheck(),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for the full concept vocabulary (76 rows — cached, filtered client-side
 * for autocomplete).
 */
export function useCurriculumConcepts(enabled: boolean = true) {
  return useSWR<CurriculumConceptVocab[]>(
    enabled ? 'curriculum-concepts' : null,
    () => curriculumAPI.getConcepts(),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for a school-grade's tests and exams with parsed scope topics.
 * Pass null school/grade to skip fetching.
 */
export function useCurriculumExams(
  school: string | null | undefined,
  grade: string | null | undefined
) {
  return useSWR<CurriculumExamsResponse>(
    school && grade ? ['curriculum-exams', school, grade] : null,
    () => curriculumAPI.getExams(school!, grade!),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for one test's revision pack. Pass null eventId while no pack is open.
 */
export function useCurriculumRevisionPack(
  eventId: number | null | undefined,
  limit?: number
) {
  return useSWR<CurriculumRevisionPackResponse>(
    eventId ? ['curriculum-revision-pack', eventId, limit || 0] : null,
    () => curriculumAPI.getRevisionPack(eventId!, limit),
    // Lifting the cap changes the key; keep the capped pack on screen
    // while the full one loads instead of flashing the modal empty.
    { keepPreviousData: true }
  );
}

/**
 * Hook for free curriculum search. Pass null to skip fetching (no active query).
 */
export function useCurriculumSearch(
  query: {
    q?: string;
    concept_id?: number;
    school?: string;
    grade?: string;
    lang_stream?: string;
    limit?: number;
  } | null,
  opts?: { keepPreviousData?: boolean }
) {
  return useSWR<CurriculumSearchResponse>(
    query ? ['curriculum-search', JSON.stringify(query)] : null,
    () => curriculumAPI.search(query!),
    opts
  );
}

/**
 * Hook for fetching holidays within a date range
 * Returns holidays filtered by from_date and to_date
 */
export function useHolidays(from_date?: string, to_date?: string) {
  const key = ['holidays', from_date, to_date].filter(Boolean);
  return useSWR<Holiday[]>(
    key,
    () => holidaysAPI.getHolidays(from_date, to_date),
    { revalidateOnFocus: false }  // Holiday data is essentially static
  );
}

/**
 * Hook for fetching available quarters with terminations
 * Returns quarters in descending order (most recent first)
 */
export function useTerminationQuarters(location?: string) {
  return useSWR<QuarterOption[]>(
    ['termination-quarters', location || 'all'],
    () => terminationsAPI.getQuarters(location),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching terminated students for a quarter
 * Returns null key when quarter or year is falsy to skip fetching
 */
export function useTerminatedStudents(
  quarter: number | null,
  year: number | null,
  location?: string,
  tutorId?: number
) {
  return useSWR<TerminatedStudent[]>(
    quarter && year
      ? ['terminated-students', quarter, year, location || 'all', tutorId || 'all']
      : null,
    () => terminationsAPI.getTerminatedStudents(quarter!, year!, location, tutorId),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching termination stats for a quarter
 * Returns null key when quarter or year is falsy to skip fetching
 */
export function useTerminationStats(
  quarter: number | null,
  year: number | null,
  location?: string,
  tutorId?: number
) {
  return useSWR<TerminationStatsResponse>(
    quarter && year
      ? ['termination-stats', quarter, year, location || 'all', tutorId || 'all']
      : null,
    () => terminationsAPI.getStats(quarter!, year!, location, tutorId),
    { revalidateOnFocus: false }
  );
}

export function useTerminationTrends(location?: string, tutorId?: number, enabled = true) {
  return useSWR<QuarterTrendPoint[]>(
    enabled ? ['termination-trends', location || 'all', tutorId || 'all'] : null,
    () => terminationsAPI.getTrends(location, tutorId),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching count of terminated students needing reason review
 * Used for dashboard badge and notification bell during review period
 * Polls every 60 seconds when tab is visible
 */
export function useTerminationReviewCount(location?: string, tutorId?: number, enabled = true) {
  const refreshInterval = useVisibilityAwareInterval(60000);
  return useSWR<TerminationReviewCount>(
    enabled ? ['termination-review-count', location || 'all', tutorId || 'all'] : null,
    () => terminationsAPI.getReviewNeededCount(location, tutorId),
    { refreshInterval, revalidateOnFocus: false }
  );
}

export function useStatDetails(
  statType: string | null,
  quarter: number | null,
  year: number | null,
  location?: string,
  tutorId?: number
) {
  return useSWR<StatDetailStudent[]>(
    statType && quarter && year
      ? ['stat-details', statType, quarter, year, location || 'all', tutorId || 'all']
      : null,
    () => terminationsAPI.getStatDetails(statType!, quarter!, year!, location, tutorId),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching overdue enrollments (pending payment with lessons started)
 * Returns enrollments sorted by days overdue (most overdue first)
 */
export function useOverdueEnrollments(location?: string, tutorId?: number) {
  return useSWR<OverdueEnrollment[]>(
    ['overdue-enrollments', location || 'all', tutorId || 'all'],
    () => enrollmentsAPI.getOverdue(location, tutorId)
  );
}

/**
 * Hook for fetching unchecked attendance sessions
 * Returns past sessions still marked as Scheduled, Make-up Class, or Trial Class
 */
export function useUncheckedAttendance(location?: string, tutorId?: number, urgency?: string) {
  return useSWR<UncheckedAttendanceReminder[]>(
    ['unchecked-attendance', location || 'all', tutorId || 'all', urgency || 'all'],
    () => sessionsAPI.getUncheckedAttendance(location, tutorId, urgency)
  );
}

/**
 * Hook for fetching unchecked attendance count (for notification bell)
 * Polls every 30 seconds when tab is visible
 */
export function useUncheckedAttendanceCount(location?: string, tutorId?: number) {
  const refreshInterval = useVisibilityAwareInterval(30000);
  return useSWR<UncheckedAttendanceCount>(
    ['unchecked-attendance-count', location || 'all', tutorId || 'all'],
    () => sessionsAPI.getUncheckedAttendanceCount(location, tutorId),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching aged pending makeup count (for notification bell)
 * Polls every 30 seconds when tab is visible
 */
export function useAgedPendingMakeupsCount(tutorId: number | null | undefined) {
  const refreshInterval = useVisibilityAwareInterval(30000);
  return useSWR<AgedPendingMakeupsCount>(
    tutorId ? ['aged-pending-makeups-count', tutorId] : null,
    () => sessionsAPI.getAgedPendingMakeupsCount(tutorId!),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Lessons booked past a leaver's last working day.
 *
 * Admin-only, and passed `enabled` rather than being called conditionally so
 * the rule about who sees it stays at the call site. Refreshed rarely: a
 * departure is not a thing that changes minute to minute, and the number only
 * moves when somebody reassigns a lesson.
 */
export function useEmploymentOverrun(enabled: boolean) {
  const refreshInterval = useVisibilityAwareInterval(300000);
  return useSWR<EmploymentOverrun>(
    enabled ? 'employment-overrun' : null,
    () => employmentAPI.getOverrun(),
    { refreshInterval }
  );
}

/** Everything still assigned to one tutor, for the panel on their profile. */
export function useDepartureLoad(tutorId: number | null | undefined, enabled: boolean) {
  return useSWR<DepartureLoad>(
    tutorId && enabled ? ['departure-load', tutorId] : null,
    () => employmentAPI.getDepartureLoad(tutorId!)
  );
}

/**
 * Hook for fetching message threads for a tutor
 * Returns threads grouped by root message with replies
 * Pauses polling when tab is hidden to save API calls
 *
 * NOTE: This hook fetches all threads for the category (no pagination).
 * For paginated access with Load More, use useMessageThreadsPaginated.
 */
export function useMessageThreads(
  tutorId: number | null | undefined,
  category?: MessageCategory
) {
  const refreshInterval = useVisibilityAwareInterval(30000);
  const result = useSWR<PaginatedThreadsResponse>(
    tutorId ? ['message-threads', tutorId, category || 'all'] : null,
    () => messagesAPI.getThreads(tutorId!, category, 500),
    { refreshInterval, revalidateOnFocus: false }
  );

  // Return threads array for backward compatibility
  return {
    ...result,
    data: result.data?.threads ?? []
  };
}

/**
 * Options for the paginated message threads hook
 */
export interface SearchFilters {
  from_tutor_id?: number;
  date_from?: string;
  date_to?: string;
  has_attachments?: boolean;
  priority?: string;
}

export interface UseMessageThreadsPaginatedOptions {
  tutorId: number | null | undefined;
  category?: MessageCategory;
  search?: string;
  pageSize?: number;
  filters?: SearchFilters;
  broadcastOnly?: boolean;
}

/**
 * Result type for paginated hooks
 */
export interface PaginatedResult<T> {
  data: T[];
  isLoading: boolean;
  isLoadingMore: boolean;
  error: Error | undefined;
  hasMore: boolean;
  totalCount: number;
  loadMore: () => void;
  refresh: () => void;
}

/**
 * Hook for fetching message threads with pagination and server-side search.
 * Supports "Load More" pattern for infinite scrolling.
 */
export function useMessageThreadsPaginated(
  options: UseMessageThreadsPaginatedOptions
): PaginatedResult<MessageThread> {
  const { tutorId, category, search, pageSize = 20, filters, broadcastOnly } = options;
  const filtersKey = filters ? JSON.stringify(filters) : '';
  const [allData, setAllData] = useState<MessageThread[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const refreshInterval = useVisibilityAwareInterval(60000);

  // Reset when search/category/tutorId/filters changes
  useEffect(() => {
    setIsTransitioning(true);
    setOffset(0);
    setHasMore(true);
    setTotalCount(0);
  }, [search, category, tutorId, filtersKey, broadcastOnly]);

  // Fetch current page
  const { data, isLoading, error, mutate } = useSWR<PaginatedThreadsResponse>(
    tutorId ? ['message-threads-paginated', tutorId, category || 'all', search || '', offset, pageSize, filtersKey, broadcastOnly ? 'broadcast' : ''] : null,
    () => messagesAPI.getThreads(tutorId!, category, pageSize, offset, search, filters, broadcastOnly),
    {
      refreshInterval: offset === 0 ? refreshInterval : 0, // Only poll first page
      revalidateOnFocus: false,
      onError: () => {
        setIsTransitioning(false);
        setIsLoadingMore(false);
      },
      onSuccess: (response) => {
        setIsTransitioning(false);  // Clear transition state when data arrives
        if (offset === 0) {
          setAllData(response.threads);
        } else {
          setAllData(prev => [...prev, ...response.threads]);
        }
        setHasMore(response.has_more);
        setTotalCount(response.total_count);
        setIsLoadingMore(false);
      }
    }
  );

  // Sync cached data immediately when SWR returns from cache
  // onSuccess only fires after fetch, not for cache hits
  useEffect(() => {
    if (data && offset === 0) {
      setAllData(data.threads);
      setHasMore(data.has_more);
      setTotalCount(data.total_count);
      setIsTransitioning(false);
    }
  }, [data, offset]);

  const loadMore = useCallback(() => {
    if (hasMore && !isLoadingMore && !isLoading) {
      setIsLoadingMore(true);
      setOffset(prev => prev + pageSize);
    }
  }, [hasMore, isLoadingMore, isLoading, pageSize]);

  const refresh = useCallback(() => {
    setAllData([]);
    setOffset(0);
    setHasMore(true);
    mutate();
  }, [mutate]);

  return {
    data: allData,
    isLoading: (isLoading && offset === 0) || (isTransitioning && !data),
    isLoadingMore,
    error,
    hasMore,
    totalCount,
    loadMore,
    refresh
  };
}

/**
 * Hook for fetching sent messages for a tutor
 */
export function useSentMessages(tutorId: number | null | undefined) {
  return useSWR<Message[]>(
    tutorId ? ['sent-messages', tutorId] : null,
    () => messagesAPI.getSent(tutorId!),
    { revalidateOnFocus: false }  // No refetch on tab switch
  );
}

/**
 * Hook for fetching unread message count for a tutor
 * Pauses polling when tab is hidden to save API calls
 */
export function useUnreadMessageCount(tutorId: number | null | undefined) {
  const refreshInterval = useVisibilityAwareInterval(30000);
  return useSWR<{ count: number }>(
    tutorId ? ['unread-count', tutorId] : null,
    () => messagesAPI.getUnreadCount(tutorId!),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching per-category unread counts for sidebar badges.
 * Replaces the expensive pattern of fetching ALL threads client-side.
 */
export function useUnreadCategoryCounts(tutorId: number | null | undefined) {
  const refreshInterval = useVisibilityAwareInterval(30000);
  return useSWR<{ counts: Record<string, number> }>(
    tutorId ? ['unread-category-counts', tutorId] : null,
    () => messagesAPI.getUnreadCountsByCategory(tutorId!),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching a specific message thread
 *
 * Opts out of keepPreviousData for the same reason as useStudent: opening one
 * thread straight after another would otherwise show the conversation you had
 * just closed.
 */
export function useMessageThread(
  messageId: number | null | undefined,
  tutorId: number | null | undefined
) {
  return useSWR<MessageThread>(
    messageId && tutorId ? ['message-thread', messageId, tutorId] : null,
    () => messagesAPI.getThread(messageId!, tutorId!),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching archived message threads for a tutor
 */
export function useArchivedMessages(tutorId: number | null | undefined) {
  const result = useSWR<PaginatedThreadsResponse>(
    tutorId ? ['archived-messages', tutorId] : null,
    () => messagesAPI.getArchived(tutorId!, 50), // Max allowed by backend
    { revalidateOnFocus: false }
  );
  const data = useMemo(() => result.data?.threads ?? [], [result.data]);

  return { ...result, data };
}

/**
 * Hook for fetching pinned/starred message threads for a tutor
 */
export function usePinnedMessages(tutorId: number | null | undefined) {
  const result = useSWR<PaginatedThreadsResponse>(
    tutorId ? ['pinned-messages', tutorId] : null,
    () => messagesAPI.getPinned(tutorId!, 50),
    { revalidateOnFocus: false }
  );
  const data = useMemo(() => result.data?.threads ?? [], [result.data]);

  return { ...result, data };
}

export function useScheduledMessages(tutorId: number | null | undefined) {
  return useSWR<Message[]>(
    tutorId ? ['scheduled-messages', tutorId] : null,
    () => messagesAPI.getScheduled(tutorId!),
    { revalidateOnFocus: false }
  );
}

export function useMentionedMessages(tutorId: number | null | undefined) {
  const result = useSWR<PaginatedThreadsResponse>(
    tutorId ? ['mentioned-messages', tutorId] : null,
    () => messagesAPI.getMentions(tutorId!, 50),
    { revalidateOnFocus: false }
  );
  const data = useMemo(() => result.data?.threads ?? [], [result.data]);

  return { ...result, data };
}

export function useSnoozedMessages(tutorId: number | null | undefined) {
  return useSWR<Message[]>(
    tutorId ? ['snoozed-messages', tutorId] : null,
    () => messagesAPI.getSnoozed(tutorId!),
    { revalidateOnFocus: false }
  );
}

// ============================================
// Make-up Proposal Hooks
// ============================================

/**
 * Hook for fetching proposals with filters
 * Can filter by target tutor, proposer, or status
 */
export function useProposals(params: {
  tutorId?: number;
  proposedBy?: number;
  status?: ProposalStatus;
  includeSession?: boolean;
} | null = {}) {
  return useSWR<MakeupProposal[]>(
    params ? ['proposals', params.tutorId, params.proposedBy, params.status] : null,
    () => proposalsAPI.getAll({
      tutor_id: params!.tutorId,
      proposed_by: params!.proposedBy,
      status: params!.status,
      include_session: params!.includeSession ?? true,
    }),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching pending proposal count for notification bell
 * Pauses polling when tab is hidden to save API calls
 */
export function usePendingProposalCount(tutorId: number | null | undefined) {
  const refreshInterval = useVisibilityAwareInterval(30000);
  return useSWR<PendingProposalCount>(
    tutorId ? ['pending-proposals-count', tutorId] : null,
    () => proposalsAPI.getPendingCount(tutorId!),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching renewal counts (for notification badge)
 * Only enabled for admins
 * Pauses polling when tab is hidden to save API calls
 */
export function useRenewalCounts(isAdmin: boolean, location?: string) {
  const refreshInterval = useVisibilityAwareInterval(60000); // 1 minute refresh
  return useSWR<{ expiring_soon: number; expired: number; total: number }>(
    isAdmin ? ['renewal-counts', location] : null,
    () => enrollmentsAPI.getRenewalCounts(location),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/** What the public summer config endpoint had to say.
 *
 *  A 404 is an answer rather than a failure: it means no summer intake is
 *  active at all, which is the gap between one year's config being deactivated
 *  and the next being activated. Every public summer page has to tell that
 *  apart from "we could not reach the server", because the first is a season
 *  that is over and the second must never be dressed up as one. Stating the
 *  rule once here is the point: the three pages used to each carry their own
 *  copy of it. */
export type SummerPublicConfigState =
  | { status: "loading" }
  | { status: "ready"; config: SummerCourseFormConfig }
  | { status: "none" }
  | { status: "failed"; error: Error };

export function useSummerPublicConfig(): SummerPublicConfigState {
  // Same SWR key as the admin sidebar badge below, so an admin viewing a
  // public page shares the one request and the one cache entry.
  const { data, error } = useSWR<SummerCourseFormConfig>(
    "summer-public-config",
    () => summerAPI.getFormConfig(),
    { revalidateOnFocus: false },
  );
  if (data) return { status: "ready", config: data };
  if (error) {
    return error instanceof ApiError && error.status === 404
      ? { status: "none" }
      : { status: "failed", error: error as Error };
  }
  // Neither settled yet, so the caller should wait.
  return { status: "loading" };
}

/**
 * Sidebar Summer Course badge state.
 * - `isOpen`: the public form is inside its application window, as resolved
 *   server-side by the config endpoint.
 * - `actionableCount`: applications still in the active workflow at the given
 *   location (excludes Withdrawn / Rejected / Waitlisted / Enrolled). Only
 *   counted while the window is open; see the note on the stats call below.
 * The public form-config endpoint is unauthenticated; the stats call only fires
 * for admins.
 */
export function useSummerSidebarBadge(isAdmin: boolean, location?: string) {
  const refreshInterval = useVisibilityAwareInterval(120000); // 2 min
  // "All Locations" is the unscoped sentinel from LocationContext. Summer
  // applications store the Chinese branch name in preferred_location, so
  // translate the sidebar's short code (MSA/MSB) before querying.
  const scopedLocation = location && location !== "All Locations"
    ? (CODE_TO_LOCATION[location] ?? location)
    : undefined;
  const { data: formConfig } = useSWR(
    isAdmin ? "summer-public-config" : null,
    () => summerAPI.getFormConfig(),
    { revalidateOnFocus: false },
  );

  // The config resolves the window server-side in Hong Kong time. Comparing the
  // dates here used to get it wrong in two ways at once: it measured a
  // YYYY-MM-DD "today" against a full YYYY-MM-DDTHH:MM:SS close date, so the
  // last day always compared as still open, and it used the UTC date, which is
  // a day behind for a Hong Kong viewer late in the evening.
  const isOpen = formConfig?.application_window === "open";

  // The count is a nudge to triage applications during the season, so it is
  // only fetched while the window is open. Once the window closes, or the
  // year's config is deactivated and the config call 404s, whatever is still
  // sitting in Submitted or Fee Sent is a lead nobody is going to chase, and
  // the badge used to keep showing that number through the whole off-season.
  // The applications page still lists them under their status. Keying the
  // request on the window also stops the two-minute poll for the months the
  // intake is not running.
  const { data: stats } = useSWR(
    isAdmin && isOpen ? ["summer-app-stats-sidebar", scopedLocation ?? "all"] : null,
    () => summerAPI.getApplicationStats({ location: scopedLocation }),
    { refreshInterval, revalidateOnFocus: false },
  );

  const actionableCount = stats
    ? Object.entries(stats.by_status).reduce(
        (sum, [status, n]) => (INACTIVE_APP_STATUSES.has(status) ? sum : sum + n),
        0,
      )
    : 0;

  return { isOpen, actionableCount };
}

/**
 * Sidebar Regular Intake badge state — the summer badge's counterpart.
 * - `isOpen`: the public form is inside its application window. The regular
 *   config resolves this server-side in Hong Kong time, so no date maths here.
 * - `actionableCount`: applications still in the active workflow at the given
 *   location. The regular status ladder has the same rungs as summer's, so the
 *   same inactive set applies, and the count is likewise only fetched while
 *   the window is open, for the reason given on the summer hook.
 * The public form-config endpoint is unauthenticated; the stats call only fires
 * for admins.
 */
/** Whether the regular intake is currently taking applications.
 *
 *  Reads the same public config the form itself does, under the same SWR key
 *  as the admin sidebar badge so the two share one request. Unlike that badge
 *  this is not admin-only: tutors need it to know whether they have anyone to
 *  chase, and the surfaces built on it disappear the rest of the year. */
export function useRegularIntakeOpen(enabled: boolean) {
  const { data } = useSWR(
    enabled ? "regular-public-config" : null,
    () => regularAPI.getFormConfig(),
    { revalidateOnFocus: false },
  );
  return data?.application_window === "open";
}


export function useRegularSidebarBadge(isAdmin: boolean, location?: string) {
  const refreshInterval = useVisibilityAwareInterval(120000); // 2 min
  // "All Locations" is the unscoped sentinel from LocationContext. Regular
  // applications store the Chinese branch name in preferred_location, so
  // translate the sidebar's short code (MSA/MSB) before querying.
  const scopedLocation = location && location !== "All Locations"
    ? (CODE_TO_LOCATION[location] ?? location)
    : undefined;
  const { data: formConfig } = useSWR(
    isAdmin ? "regular-public-config" : null,
    () => regularAPI.getFormConfig(),
    { revalidateOnFocus: false },
  );

  const isOpen = formConfig?.application_window === "open";

  const { data: stats } = useSWR(
    isAdmin && isOpen ? ["regular-app-stats-sidebar", scopedLocation ?? "all"] : null,
    () => regularAPI.getApplicationStats({ location: scopedLocation }),
    { refreshInterval, revalidateOnFocus: false },
  );

  const actionableCount = stats
    ? Object.entries(stats.by_status).reduce(
        (sum, [status, n]) => (INACTIVE_APP_STATUSES.has(status) ? sum : sum + n),
        0,
      )
    : 0;

  return { isOpen, actionableCount };
}

/**
 * Hook for fetching pending extension request count (for notification badge)
 * Only enabled for admins
 * Pauses polling when tab is hidden to save API calls
 */
export function usePendingExtensionCount(isAdmin: boolean, location?: string) {
  const refreshInterval = useVisibilityAwareInterval(60000); // 1 minute refresh
  return useSWR<PendingExtensionRequestCount>(
    isAdmin ? ['pending-extension-count', location] : null,
    () => extensionRequestsAPI.getPendingCount(location),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching a single proposal by ID
 *
 * Opts out of keepPreviousData for the same reason as useStudent: a proposal
 * is accepted or declined from where it is shown, so the one on screen has to
 * be the one the buttons act on.
 */
export function useProposal(proposalId: number | null | undefined) {
  return useSWR<MakeupProposal>(
    proposalId ? ['proposal', proposalId] : null,
    () => proposalsAPI.getById(proposalId!),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching the active proposal for a specific session
 *
 * Opts out of keepPreviousData for the same reason as useStudent: this answers
 * whether one session already has a proposal, and the answer for the session
 * before it is not an answer at all.
 */
export function useProposalForSession(sessionId: number | null | undefined) {
  return useSWR<MakeupProposal | null>(
    sessionId ? ['proposal-for-session', sessionId] : null,
    () => proposalsAPI.getForSession(sessionId!),
    { keepPreviousData: false }
  );
}

/**
 * Hook for fetching pending proposals within a date range
 * Used by session views to show proposed sessions as ghost entries
 */
export function useProposalsInDateRange(
  fromDate: string | null | undefined,
  toDate: string | null | undefined
) {
  return useSWR<MakeupProposal[]>(
    fromDate ? ['proposals-date-range', fromDate, toDate] : null,
    () => proposalsAPI.getAll({
      from_date: fromDate!,
      to_date: toDate ?? undefined,
      include_session: true,
      status: 'pending',
    }),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching pending proposals by original session date range
 * Used to show "X slots proposed" badge on sessions that have active proposals
 * This filters by the original session's date, not the proposed slot dates
 */
export function useProposalsForOriginalSessions(
  fromDate: string | null | undefined,
  toDate: string | null | undefined
) {
  return useSWR<MakeupProposal[]>(
    fromDate ? ['proposals-original-sessions', fromDate, toDate] : null,
    () => proposalsAPI.getAll({
      original_from_date: fromDate!,
      original_to_date: toDate ?? undefined,
      include_session: true,
      status: 'pending',
    }),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for browser notifications
 * Handles permission state and sending OS-level notifications
 */
export function useBrowserNotifications() {
  const [permission, setPermission] = useState<NotificationPermission>('default');

  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermission(Notification.permission);
    }
  }, []);

  const requestPermission = async (): Promise<NotificationPermission> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'denied';
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    return result;
  };

  const sendNotification = (title: string, options?: NotificationOptions): Notification | null => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return null;
    }
    // Only send if permission granted and page is not visible
    if (permission === 'granted' && document.hidden) {
      return new Notification(title, options);
    }
    return null;
  };

  return { permission, requestPermission, sendNotification };
}

/**
 * Hook that overlays an unread count badge on the browser favicon.
 * Draws the count on a canvas over the original favicon image.
 */
// Module-level cache so the badge persists across re-renders without redrawing
let _badgeCache: { count: number; dataUrl: string } | null = null;

export function useFaviconBadge(count: number, pathname?: string) {
  useEffect(() => {
    const DEFAULT_HREF = "/favicon.png";

    // Find whatever icon link Next.js currently has in the DOM
    function applyToCurrentLink(href: string) {
      // Small delay to let Next.js finish updating <head> after navigation
      requestAnimationFrame(() => {
        const links = document.querySelectorAll("link[rel~='icon']");
        // Apply to ALL icon links (Next.js may have multiple)
        links.forEach(el => (el as HTMLLinkElement).href = href);
        // If no icon links exist, create one
        if (links.length === 0) {
          const link = document.createElement("link");
          link.rel = "icon";
          link.href = href;
          document.head.appendChild(link);
        }
      });
    }

    if (count <= 0) {
      _badgeCache = null;
      applyToCurrentLink(DEFAULT_HREF);
      return;
    }

    // Use cached badge if count matches
    if (_badgeCache && _badgeCache.count === count) {
      applyToCurrentLink(_badgeCache.dataUrl);
      return;
    }

    // Draw badge onto canvas
    let cancelled = false;
    const img = new Image();
    img.src = DEFAULT_HREF;
    img.onload = () => {
      if (cancelled) return;
      const s = 64;
      const canvas = document.createElement("canvas");
      canvas.width = s;
      canvas.height = s;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, s, s);
      const text = count > 99 ? "99+" : String(count);
      const r = s * 0.3;
      const cx = s - r;
      const cy = r;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      ctx.fillStyle = "#ef4444";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${r * 1.3}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, cx, cy + 1);
      const dataUrl = canvas.toDataURL("image/png");
      _badgeCache = { count, dataUrl };
      applyToCurrentLink(dataUrl);
    };
    return () => { cancelled = true; };
  }, [count, pathname]);
}

/**
 * Hook for detecting clicks outside of a referenced element
 * Useful for closing dropdowns, modals, or popups
 */
export function useClickOutside<T extends HTMLElement>(
  ref: RefObject<T | null>,
  onClickOutside: () => void,
  enabled: boolean = true
) {
  useEffect(() => {
    if (!enabled) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClickOutside();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [ref, onClickOutside, enabled]);
}

/**
 * Focus trap hook for modal dialogs.
 * Traps focus within the modal and returns focus to the trigger element on close.
 */
export function useFocusTrap(isOpen: boolean, modalRef: RefObject<HTMLElement | null>) {
  const previousActiveElement = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen || !modalRef.current) return;

    // Store the currently focused element
    previousActiveElement.current = document.activeElement as HTMLElement;

    // Find all focusable elements within the modal
    const getFocusableElements = () => {
      if (!modalRef.current) return [];
      return Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
    };

    // Focus the first focusable element
    const focusableElements = getFocusableElements();
    if (focusableElements.length > 0) {
      focusableElements[0].focus();
    }

    // Handle tab key to trap focus
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;

      const focusable = getFocusableElements();
      if (focusable.length === 0) return;

      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];

      if (e.shiftKey) {
        // Shift + Tab
        if (document.activeElement === firstElement) {
          e.preventDefault();
          lastElement.focus();
        }
      } else {
        // Tab
        if (document.activeElement === lastElement) {
          e.preventDefault();
          firstElement.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      // Return focus to the previously focused element
      if (previousActiveElement.current && typeof previousActiveElement.current.focus === "function") {
        previousActiveElement.current.focus();
      }
    };
  }, [isOpen, modalRef]);
}

/**
 * Hook for managing modal state with focus trapping.
 * Combines open/close state, ref, and focus trap into a single hook.
 *
 * @example
 * // Simple boolean modal
 * const confirmModal = useModal();
 * // Usage: confirmModal.isOpen, confirmModal.open(), confirmModal.close(), confirmModal.ref
 *
 * @example
 * // Modal with state (e.g., which item is being edited)
 * const editModal = useModal<{ id: number; name: string }>();
 * // Usage: editModal.open({ id: 1, name: "Item" }), editModal.state?.id
 */
export function useModal<T = boolean>() {
  const [state, setState] = useState<T | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const isOpen = state !== null;

  useFocusTrap(isOpen, ref);

  const open = useCallback((value?: T) => {
    setState((value ?? true) as T);
  }, []);

  const close = useCallback(() => {
    setState(null);
  }, []);

  return {
    isOpen,
    state,
    open,
    close,
    ref,
  };
}

// ============================================
// Exam Revision Hooks
// ============================================

/**
 * Hook for fetching exams with their revision slot summaries
 * Used on the exams calendar page
 */
export function useExamsWithSlots(params?: {
  school?: string;
  grade?: string;
  location?: string;
  from_date?: string;
  to_date?: string;
}) {
  const key = params ? ['exams-with-slots', JSON.stringify(params)] : ['exams-with-slots'];
  return useSWR<ExamWithRevisionSlots[]>(
    key,
    () => examRevisionAPI.getCalendarWithSlots(params),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching revision slots with filters
 */
export function useRevisionSlots(params?: {
  calendar_event_id?: number;
  tutor_id?: number;
  location?: string;
  from_date?: string;
  to_date?: string;
}) {
  const key = params ? ['revision-slots', JSON.stringify(params)] : ['revision-slots'];
  return useSWR<ExamRevisionSlot[]>(
    key,
    () => examRevisionAPI.getSlots(params),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for fetching a single revision slot with enrolled students
 *
 * Opts out of keepPreviousData for the same reason as useStudent: the card
 * would otherwise list the students enrolled in the slot you opened before
 * this one.
 */
export function useRevisionSlotDetail(slotId: number | null | undefined) {
  return useSWR<ExamRevisionSlotDetail>(
    slotId ? ['revision-slot-detail', slotId] : null,
    () => examRevisionAPI.getSlotDetails(slotId!),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching eligible students for a revision slot
 *
 * Opts out of keepPreviousData for the same reason as useStudent: you enroll
 * students straight from this list, so it has to be the list for the slot in
 * front of you.
 */
export function useEligibleStudents(slotId: number | null | undefined) {
  return useSWR<EligibleStudent[]>(
    slotId ? ['eligible-students', slotId] : null,
    () => examRevisionAPI.getEligibleStudents(slotId!),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

/**
 * Hook for fetching eligible students by exam (calendar event)
 * This doesn't require a slot to exist - useful for showing eligible students before creating slots
 *
 * Opts out of keepPreviousData for the same reason as useEligibleStudents:
 * the exam card offers this list to act on, so it has to be this exam's.
 */
export function useEligibleStudentsByExam(eventId: number | null | undefined, locations?: string[] | null) {
  return useSWR<EligibleStudent[]>(
    eventId ? ['eligible-students-by-exam', eventId, locations?.join(',') || 'all'] : null,
    () => examRevisionAPI.getEligibleStudentsByExam(eventId!, locations),
    { revalidateOnFocus: false, keepPreviousData: false }
  );
}

// ============================================
// Cache Invalidation Utilities
// ============================================

/**
 * Invalidate SWR caches after mutation operations.
 *
 * Use this after create/update/delete operations to ensure
 * related lists and data are refreshed.
 *
 * @example
 * // After creating an enrollment
 * await enrollmentsAPI.create(data);
 * invalidateCaches('enrollments', { studentId: 123, location: 'MSA' });
 *
 * // After marking attendance
 * await sessionsAPI.markAttended(sessionId);
 * invalidateCaches('sessions', { sessionId, enrollmentId });
 */
export function invalidateCaches(
  type: 'sessions' | 'enrollments' | 'students' | 'proposals' | 'messages',
  context?: {
    sessionId?: number;
    studentId?: number;
    enrollmentId?: number;
    tutorId?: number;
    location?: string;
  }
) {
  // Use a regex-based matcher to invalidate all matching keys
  const revalidateMatchingKeys = (pattern: RegExp) => {
    mutate(
      key => {
        if (typeof key === 'string') return pattern.test(key);
        if (Array.isArray(key)) return pattern.test(key[0]);
        return false;
      },
      undefined,
      { revalidate: true }
    );
  };

  switch (type) {
    case 'sessions':
      void invalidateRenewalQueueCache();
      // Lessons taught but not in CSM yet fill themselves in when a lesson moves onto their day.
      revalidateMatchingKeys(/^sessions|^session|^unchecked-attendance|^unlisted-lessons|^makeup-eligibility|^aged-pending-makeups|^eligible-students|^revision-slot/);
      // Also invalidate related enrollments and dashboard stats
      if (context?.enrollmentId) {
        mutate(['enrollment-sessions', context.enrollmentId]);
        mutate(['enrollment', context.enrollmentId]);
      }
      if (context?.studentId) {
        mutate(key => Array.isArray(key) && key[0] === 'student-sessions' && key[1] === context.studentId);
      }
      // Dashboard stats might change (sessions this week/month)
      revalidateMatchingKeys(/^dashboard-stats|^activity-feed/);
      break;

    case 'enrollments':
      void invalidateRenewalQueueCache();
      // A new enrolment fills in the lessons its tutor taught before it existed.
      revalidateMatchingKeys(/^enrollments|^enrollment|^my-students|^all-students|^renewal(?!-queue)|^unlisted-lessons|^session|^makeup-eligibility|^aged-pending-makeups|^eligible-students|^revision-slot/);
      if (context?.studentId) {
        mutate(['student', context.studentId]);
        mutate(['enrollments', context.studentId]);
      }
      // Dashboard stats might change (enrollment counts)
      revalidateMatchingKeys(/^dashboard-stats|^activity-feed|^overdue/);
      break;

    case 'students':
      void invalidateRenewalQueueCache();
      revalidateMatchingKeys(/^students|^student|^active-students/);
      // Dashboard stats might change (student counts)
      revalidateMatchingKeys(/^dashboard-stats/);
      break;

    case 'proposals':
      revalidateMatchingKeys(/^proposals|^proposal|^pending-proposals/);
      if (context?.sessionId) {
        mutate(['proposal-for-session', context.sessionId]);
      }
      break;

    case 'messages':
      revalidateMatchingKeys(/^message|^unread-count|^archived-messages/);
      break;
  }
}

/**
 * Hook that returns cache invalidation functions for common operations.
 * Use this in components that perform mutations.
 *
 * @example
 * const { invalidateAfterSessionUpdate, invalidateAfterEnrollmentCreate } = useCacheInvalidation();
 *
 * const handleMarkAttended = async () => {
 *   await sessionsAPI.markAttended(sessionId);
 *   invalidateAfterSessionUpdate({ sessionId, enrollmentId });
 * };
 */
export function useCacheInvalidation() {
  const invalidateAfterSessionUpdate = useCallback((context?: {
    sessionId?: number;
    studentId?: number;
    enrollmentId?: number;
  }) => {
    invalidateCaches('sessions', context);
  }, []);

  const invalidateAfterEnrollmentCreate = useCallback((context?: {
    studentId?: number;
    location?: string;
  }) => {
    invalidateCaches('enrollments', context);
  }, []);

  const invalidateAfterEnrollmentUpdate = useCallback((context?: {
    enrollmentId?: number;
    studentId?: number;
    location?: string;
  }) => {
    invalidateCaches('enrollments', context);
  }, []);

  const invalidateAfterStudentUpdate = useCallback((context?: {
    studentId?: number;
  }) => {
    invalidateCaches('students', context);
  }, []);

  const invalidateAfterProposalAction = useCallback((context?: {
    sessionId?: number;
    tutorId?: number;
  }) => {
    invalidateCaches('proposals', context);
    // Also invalidate related sessions since proposals affect session display
    if (context?.sessionId) {
      mutate(['session', context.sessionId]);
    }
  }, []);

  const invalidateAfterMessageAction = useCallback((context?: {
    tutorId?: number;
  }) => {
    invalidateCaches('messages', context);
  }, []);

  return {
    invalidateAfterSessionUpdate,
    invalidateAfterEnrollmentCreate,
    invalidateAfterEnrollmentUpdate,
    invalidateAfterStudentUpdate,
    invalidateAfterProposalAction,
    invalidateAfterMessageAction,
  };
}


/**
 * Lessons taught but not in CSM yet. Pass null to fetch nothing. The Sessions
 * list asks for its date range, so each one shows in its time slot, and the
 * Renewals page asks for every waiting one in a branch.
 */
export function useUnlistedLessons(params: Parameters<typeof unlistedLessonsAPI.getAll>[0] | null) {
  return useSWR<UnlistedLesson[]>(
    params ? ['unlisted-lessons', JSON.stringify(params)] : null,
    () => unlistedLessonsAPI.getAll(params!),
    { revalidateOnFocus: false }
  );
}

/** For the bell: how many lessons are waiting for an enrolment. Admins only. */
export function useUnlistedWaitingCount(isAdmin: boolean, location?: string) {
  const refreshInterval = useVisibilityAwareInterval(60000);
  return useSWR<CountResponse>(
    isAdmin ? ['unlisted-lessons-waiting-count', location] : null,
    () => unlistedLessonsAPI.getWaitingCount(location),
    { refreshInterval, revalidateOnFocus: false }
  );
}

/**
 * Waiting records of the same student on the same day as a lesson, for the
 * lesson page's one-click fill. Opts out of keepPreviousData, like useStudent,
 * because the records belong to one lesson and the page shows them without
 * waiting on a loading flag.
 */
export function useUnlistedForSession(sessionId: number | null | undefined) {
  return useSWR<UnlistedLesson[]>(
    sessionId ? ['session-unlisted-lessons', sessionId] : null,
    () => unlistedLessonsAPI.getWaitingForSession(sessionId!),
    { keepPreviousData: false }
  );
}

/** Refreshes everything that shows lessons taught but not in CSM yet. */
export function revalidateUnlistedLessons() {
  return mutate(
    (key) => Array.isArray(key) && typeof key[0] === "string" && key[0].includes("unlisted-lessons"),
  );
}

/**
 * Hook for fetching message templates (personal + global).
 */
export function useMessageTemplates(tutorId?: number) {
  return useSWR<import("@/types").MessageTemplate[]>(
    tutorId ? ['message-templates', tutorId] : null,
    () => messagesAPI.getTemplates(tutorId!),
    { revalidateOnFocus: false }
  );
}

/**
 * Hook for tracking online presence of tutors.
 * Polls /messages/presence every 30s and returns a Set of online tutor IDs.
 */
export function usePresence() {
  const refreshInterval = useVisibilityAwareInterval(30000);
  const { data } = useSWR<{ online: number[]; last_seen: Record<string, string> }>(
    ['tutor-presence'],
    () => messagesAPI.getPresence(),
    { refreshInterval, revalidateOnFocus: false, dedupingInterval: 10000 }
  );
  return useMemo(() => new Set(data?.online || []), [data?.online]);
}

/**
 * Exit-on-Escape for full-screen style surfaces. Listens on window only while
 * `enabled`. Presses landing on a focused form control are ignored — inputs
 * own their Escape (e.g. the student jump search closes its dropdown without
 * stopping propagation). Callers fold "an overlay is open" into `enabled` so
 * Esc keeps serving modals first.
 */
export function useEscapeKey(enabled: boolean, onEscape: () => void) {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      onEscapeRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}
