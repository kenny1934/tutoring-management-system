"use client";

import workspaceStyles from "@/components/sessions/SessionWorkspace.module.css";
import { useSessionWorkspace } from "@/components/sessions/useSessionWorkspace";
import { SessionLayoutControls } from "@/components/sessions/SessionLayoutControls";
import { SessionTutorGroups } from "@/components/sessions/SessionTutorGroups";

import { sameTimeSlot } from "@/lib/time-slots";

import { NativeRequestError } from "@/components/design-preview/NativeRequestError";
import { useNativeNavigationMemory, useNativeSessionSelection, useNativeViewState } from "@/components/design-preview/NativeNavigationMemory";
import { nativePageKey } from "@/components/design-preview/nativeNavigationMemory";
import React, { useEffect, useLayoutEffect, useState, useMemo, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import { useSessions, useTutors, usePageTitle, useProposalsInDateRange, useProposalsForOriginalSessions, useUnlistedLessons, useNowMinutes, useEmploymentOverrun, preloadCurriculumSuggestions } from "@/lib/hooks";
import { pickableTutors, pickableWithLeavers, withCurrentTutor, worksAt, type DateWindow } from "@/lib/employment";
import { TutorOptions } from "@/components/selectors/TutorOptions";
import { useLocation } from "@/contexts/LocationContext";
import { useRole } from "@/contexts/RoleContext";
import { useAuth } from "@/contexts/AuthContext";
import { useSearchParams } from "next/navigation";
import type { Session, Tutor, MakeupProposal, UnlistedLesson } from "@/types";
import Link from "next/link";
import { Calendar, CalendarDays, Clock, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, HandCoins, CheckSquare, Square, MinusSquare, CheckCheck, X, UserX, CalendarClock, CalendarPlus, Ambulance, CloudRain, PenTool, Home, RefreshCw, GraduationCap, Loader2, ArrowUpDown, AlertTriangle, AlertCircle, XCircle, MessageSquarePlus, Copy, Check, UserPlus } from "lucide-react";
import { getSessionStatusConfig, getDisplayStatus, isCountableSession, isSessionUnpaid } from "@/lib/session-status";
import { SessionActionButtons } from "@/components/ui/action-buttons";
import { MakeupEligibilityNotice } from "@/components/sessions/MakeupEligibilityNotice";
import { PageSurface } from "@/components/layout/PageSurface";
import { StickyNote } from "@/lib/design-system";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { Button, IconButton, Select, PageHeader } from "@/components/controls";
import { NativeSessionsPresentation, NativeSessionResults, NativeSessionsViewSwitcher, SessionsDaySwipe } from "@/components/design-preview/NativeSessionsPresentation";
import { useNativePresentation } from "@/components/design-preview/useNativePresentation";
import { type ViewMode } from "@/components/sessions/ViewSwitcher";
import { StatusFilterDropdown } from "@/components/sessions/StatusFilterDropdown";
import { DatePickerPopover } from "@/components/sessions/DatePickerPopover";
import { ExerciseDropdownButton } from "@/components/sessions/ExerciseDropdownButton";
import { groupExercisesByStudent, bulkDownloadByStudent, bulkPrintAllStudents } from "@/lib/bulk-exercise-download";

// Loading skeleton for grid views
const GridViewLoading = () => (
  <div className="flex-1 flex items-center justify-center">
    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
  </div>
);

// Dynamic imports for view components - only loaded when needed
const WeeklyGridView = dynamic(
  () => import("@/components/sessions/WeeklyGridView").then(mod => mod.WeeklyGridView),
  { loading: GridViewLoading }
);

const DailyGridView = dynamic(
  () => import("@/components/sessions/DailyGridView").then(mod => mod.DailyGridView),
  { loading: GridViewLoading }
);

const MonthlyCalendarView = dynamic(
  () => import("@/components/sessions/MonthlyCalendarView").then(mod => mod.MonthlyCalendarView),
  { loading: GridViewLoading }
);
// Lazy-load modal components to reduce initial bundle size
const SessionDetailPopover = dynamic(
  () => import("@/components/sessions/SessionDetailPopover").then(m => m.SessionDetailPopover),
  { ssr: false }
);
const BulkExerciseModal = dynamic(
  () => import("@/components/sessions/BulkExerciseModal").then(m => m.BulkExerciseModal),
  { ssr: false }
);
const BulkChangeTutorModal = dynamic(
  () => import("@/components/sessions/BulkChangeTutorModal").then(m => m.BulkChangeTutorModal),
  { ssr: false }
);
const BulkRateModal = dynamic(
  () => import("@/components/sessions/BulkRateModal").then(m => m.BulkRateModal),
  { ssr: false }
);
const ExerciseModal = dynamic(
  () => import("@/components/sessions/ExerciseModal").then(m => m.ExerciseModal),
  { ssr: false }
);
const RateSessionModal = dynamic(
  () => import("@/components/sessions/RateSessionModal").then(m => m.RateSessionModal),
  { ssr: false }
);
const EditSessionModal = dynamic(
  () => import("@/components/sessions/EditSessionModal").then(m => m.EditSessionModal),
  { ssr: false }
);
const TaughtLessonModal = dynamic(
  () => import("@/components/sessions/TaughtLessonModal").then(m => m.TaughtLessonModal),
  { ssr: false }
);
import { StarRating, parseStarRating } from "@/components/ui/star-rating";
import { ScrollToTopButton } from "@/components/ui/scroll-to-top-button";
import { toDateString, getWeekBounds, getMonthBounds, getNowSlotPosition } from "@/lib/calendar-utils";
import { NativeLessonPreview } from "@/components/design-preview/NativeLessonPreview";
import { SlotLessonLink } from "@/components/design-preview/SlotLessonLink";
import { LessonNudge } from "@/components/sessions/LessonNudge";
import { NowChip, NowDivider } from "@/components/sessions/NowIndicator";
import { sessionsAPI } from "@/lib/api";
import { updateSessionInCache } from "@/lib/session-cache";
import { formatCompactDateTimeSlot, formatWeekdayLong, formatWeekdayShort, plural } from "@/lib/formatters";
import { useToast } from "@/contexts/ToastContext";
import { useCommandPalette } from "@/contexts/CommandPaletteContext";
import { getTutorSortName, canBeMarked, isAttended } from "@/components/zen/utils/sessionSorting";
import { ProposedSessionRow } from "@/components/sessions/ProposedSessionCard";
import { hasSomethingToShow } from "@/lib/unlisted-lesson-entries";
import { TaughtLessonRow } from "@/components/sessions/TaughtLessonRow";
import type { TaughtLessonPrefill } from "@/components/sessions/TaughtLessonModal";
import { TutorLink } from "@/components/tutors/TutorLink";
import { ProposalIndicatorBadge } from "@/components/sessions/ProposalIndicatorBadge";
import { HomeworkCountsProvider } from "@/components/homework/HomeworkCountsProvider";
import { HomeworkCheckBadge } from "@/components/homework/HomeworkCheckBadge";
import { SessionLessonBadge } from "@/components/sessions/LessonNumberBadge";
import { SummerClassHeader } from "@/components/sessions/SummerClassHeader";
import { flattenSummerClusters } from "@/lib/summer-class-grouping";
import { groupSessionsForList } from "@/lib/session-grouping";
import { AfterLastDayBanner } from "@/components/sessions/AfterLastDayBanner";
import { SummerFilterPopover } from "@/components/sessions/SummerFilterPopover";
import {
  EMPTY_SUMMER_FILTER,
  applySummerFilter,
  decodeSummerFilter,
  deriveSummerFilterOptions,
  encodeSummerFilter,
  isSummerFilterActive,
  summerFiltersEqual,
  type SummerFilterState,
} from "@/lib/summer-session-filter";
const ProposalDetailModal = dynamic(
  () => import("@/components/sessions/ProposalDetailModal").then(m => m.ProposalDetailModal),
  { ssr: false }
);
const ScheduleMakeupModal = dynamic(
  () => import("@/components/sessions/ScheduleMakeupModal").then(m => m.ScheduleMakeupModal),
  { ssr: false }
);
import { proposalSlotsToSessions, filterProposedSessions, createSessionProposalMap, type ProposedSession } from "@/lib/proposal-utils";
import { GradeBadge } from "@/components/ui/grade-label";

// Key for storing scroll position in sessionStorage
const SCROLL_POSITION_KEY = 'sessions-list-scroll-position';

// Stable empty arrays to avoid new references on each render when SWR returns undefined
const EMPTY_PROPOSALS: MakeupProposal[] = [];
const EMPTY_SESSIONS: Session[] = [];
const EMPTY_PROPOSED_SESSIONS: ProposedSession[] = [];
const EMPTY_WAITING_LESSONS: UnlistedLesson[] = [];
const EMPTY_TUTORS: Tutor[] = [];

// Number of session cards to show per tier before "Show more"
const TIER_PAGE_SIZE = 20;

// Pending make-up statuses for special filter
const PENDING_MAKEUP_STATUSES = [
  "Rescheduled - Pending Make-up",
  "Sick Leave - Pending Make-up",
  "Weather Cancelled - Pending Make-up",
];

// Filters that choose their own dates to fetch. Neither has a single day to
// point a date picker at, and neither has a window a proposal overlay could
// line up with, so both of those controls stand down.
const DATELESS_FILTERS = new Set(["pending-makeups", "after-last-day"]);

/**
 * Single source of truth for which view the URL asks for.
 *
 * The pending make-ups view has to stay a list, because its urgency tiers and
 * its sort control only exist there and a grid would slice its 120-day window
 * down to a week with nothing on screen explaining the mode. A departure, on
 * the other hand, leaves whole days of lessons behind, so the week grid opens
 * that view: it shows the days side by side, which is how somebody reassigning
 * the work has to think about it. The other views stay reachable from there.
 */
function resolveViewMode(urlView: string | null, urlFilter: string | null): ViewMode {
  if (urlFilter === "pending-makeups") return 'list';
  if (urlView) return urlView as ViewMode;
  return urlFilter === "after-last-day" ? 'weekly' : 'list';
}

/** Tutors in the order every picker on the site shows them, titles ignored. */
function byTutorName(a: Tutor, b: Tutor): number {
  return getTutorSortName(a.tutor_name).localeCompare(getTutorSortName(b.tutor_name));
}

/**
 * Classes for what sticks under the toolbar: the bulk action bar sits under
 * the toolbar, and the time slot headers under both. The page writes their
 * offsets into a small stylesheet of its own (see writeStickyOffsets).
 */
const UNDER_TOOLBAR = "sessions-under-toolbar";
const UNDER_BARS = "sessions-under-bars";

/**
 * One provider above the view-mode branch, so homework badges get their counts
 * whichever view renders them.
 */
export default function SessionsPage() {
  return (
    <HomeworkCountsProvider>
      <NativeLessonPreview><SessionsPageContent /></NativeLessonPreview>
    </HomeworkCountsProvider>
  );
}

function SessionsPageContent() {
  const nativeMode = useNativePresentation();
  const navigationMemory = useNativeNavigationMemory();
  usePageTitle("Sessions");

  const { selectedLocation } = useLocation();
  const { viewMode: roleViewMode } = useRole();  // center-view or my-view
  const { isAdmin, user, isImpersonating, impersonatedTutor, effectiveRole, isGuest, isReadOnly, isLoading: authLoading } = useAuth();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const { isOpen: isCommandPaletteOpen } = useCommandPalette();

  // Initialize state from URL query params (with fallbacks)
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const dateParam = searchParams.get('date');
    return dateParam ? new Date(dateParam + 'T00:00:00') : new Date();
  });
  const [statusFilter, setStatusFilter] = useState(() => {
    return searchParams.get('status') || "";
  });
  const [tutorFilter, setTutorFilter] = useState(() => {
    return searchParams.get('tutor') || "";
  });
  // Track if URL had an explicit ?tutor= param (consumed once on mount)
  const urlTutorOverride = useRef(searchParams.get('tutor') || '');

  // Get the effective user ID (respects impersonation)
  const effectiveUserId = useMemo(() => {
    if (isImpersonating && effectiveRole === 'Tutor' && impersonatedTutor?.id) {
      return impersonatedTutor.id.toString();
    }
    return user?.id?.toString() || "";
  }, [isImpersonating, effectiveRole, impersonatedTutor, user?.id]);

  // Sync tutor filter with center/my view mode
  useEffect(() => {
    // Wait until we know who is signed in. This effect runs again the moment
    // auth resolves, and until then its centre-view branch would clear a
    // ?tutor= the page was opened with before it had ever been honoured. That
    // is how a leaver's profile link could land on everybody's sessions.
    if (authLoading) return;
    // On mount, respect explicit ?tutor= param (e.g., navigated from session popover)
    if (urlTutorOverride.current) {
      setTutorFilter(urlTutorOverride.current);
      urlTutorOverride.current = '';
      return;
    }
    if (roleViewMode === 'my-view') {
      // In my-view, default to own tutor
      setTutorFilter(effectiveUserId);
    } else {
      // In center-view, show all tutors
      setTutorFilter("");
    }
  }, [roleViewMode, effectiveUserId, authLoading]);

  // Special filter modes (e.g., "pending-makeups")
  const [specialFilter, setSpecialFilter] = useState(() => {
    return searchParams.get('filter') || "";
  });
  const [makeupSort, setMakeupSort] = useState<"most" | "least">("most");
  const [isMobile, setIsMobile] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    resolveViewMode(searchParams.get('view'), searchParams.get('filter'))
  );

  // Summer class filter (grade / type / lesson), applies in every view
  const [summerFilter, setSummerFilter] = useState<SummerFilterState>(() =>
    decodeSummerFilter(searchParams)
  );

  // Reached only from the notification bell and the command palette, so it is a
  // focused destination rather than a view the user assembles: the toolbar drops
  // everything the mode overrides or cannot act on and keeps the tutor filter,
  // which still narrows the fetch.
  const isPendingMakeupsView = specialFilter === "pending-makeups";

  // Lessons still booked for somebody past their last working day. Reached
  // from the notification bell and from a leaver's profile. Unlike the
  // make-ups view this keeps the status and summer filters and the bulk
  // selection, because the job here is to work through the list and move
  // sessions onto other tutors, which is exactly what those controls are for.
  const isAfterLastDayView = specialFilter === "after-last-day";
  const { data: overrun } = useEmploymentOverrun(isAfterLastDayView);

  const isDatelessView = DATELESS_FILTERS.has(specialFilter);

  // A filter this mode does not own is disarmed, not merely hidden. Hiding a
  // control while its value kept filtering is the defect this page already had
  // once, so the effective values feed the fetch, the client-side passes and the
  // URL alike — a saved ?filter=pending-makeups&sgrade=F1 link cannot silently
  // drop rows with the control that would explain it out of reach.
  const effectiveStatusFilter = isPendingMakeupsView ? "" : statusFilter;
  const effectiveSummerFilter = isPendingMakeupsView ? EMPTY_SUMMER_FILTER : summerFilter;

  // Sync state from URL when searchParams change (for client-side navigation)
  useEffect(() => {
    const urlFilter = searchParams.get('filter') || "";
    const urlView = searchParams.get('view') as ViewMode | null;
    const urlDate = searchParams.get('date');
    const urlStatus = searchParams.get('status') || "";
    const urlSummer = decodeSummerFilter(searchParams);

    setSummerFilter(prev => summerFiltersEqual(prev, urlSummer) ? prev : urlSummer);

    if (urlFilter !== specialFilter) {
      setSpecialFilter(urlFilter);
    }
    const nextView = resolveViewMode(urlView, urlFilter);
    if (nextView !== viewMode) {
      setViewMode(nextView);
    }
    if (urlDate) {
      const parsed = new Date(urlDate + 'T00:00:00');
      if (!isNaN(parsed.getTime()) && parsed.toDateString() !== selectedDate.toDateString()) {
        setSelectedDate(parsed);
      }
    }
    if (urlStatus !== statusFilter) {
      setStatusFilter(urlStatus);
    }
    // Apply tutor from URL (for client-side navigation, e.g., session popover link)
    const urlTutor = searchParams.get('tutor');
    if (urlTutor || (navigationMemory && navigationMemory.pop.key === nativePageKey(`/sessions?${searchParams}`))) {
      if (urlTutor !== tutorFilter) {
        setTutorFilter(urlTutor || "");
      }
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  // The stretch of days this view puts on screen. Worked out once and then
  // used twice: the fetch below is built from it, and so is the tutor list the
  // toolbar offers. Those two have to agree, because a tutor covering another
  // branch for a few days belongs in the dropdown exactly when their work is
  // on the page. Deriving both from one value is what keeps them in step when
  // a new view is added.
  const [includeMakeupHistory, setIncludeMakeupHistory] = useState(false);

  const shownDates = useMemo<DateWindow>(() => {
    // Back 120 days to catch overdue pending make-ups, with no end.
    if (isPendingMakeupsView) {
      const start = new Date();
      start.setDate(start.getDate() - 120);
      return { from: toDateString(start), until: null };
    }
    // No bounds at all: the cut-off is each tutor's own last working day, which
    // only the server can apply, and work left behind by a departure stays
    // listed until somebody moves it.
    if (isAfterLastDayView) return { from: null, until: null };
    if (viewMode === "weekly") {
      const { start, end } = getWeekBounds(selectedDate);
      return { from: toDateString(start), until: toDateString(end) };
    }
    if (viewMode === "monthly") {
      const { start, end } = getMonthBounds(selectedDate);
      return { from: toDateString(start), until: toDateString(end) };
    }
    const day = toDateString(selectedDate);
    return { from: day, until: day };
  }, [selectedDate, viewMode, isPendingMakeupsView, isAfterLastDayView]);

  // Build filters for SWR hook
  const sessionFilters = useMemo(() => {
    const filters: Record<string, string | number | boolean | undefined> = {
      location: selectedLocation !== "All Locations" ? selectedLocation : undefined,
      status: (statusFilter && statusFilter !== "__active") ? statusFilter : undefined,
      tutor_id: tutorFilter ? parseInt(tutorFilter) : undefined,
      limit: (viewMode === "monthly" || viewMode === "weekly") ? 2000 : 500,
    };

    // Both special views pin the status set or the cut-off as well as the
    // dates, which is the only reason they are named here again.
    if (isPendingMakeupsView) {
      filters.pending_makeups = true;
      filters.include_history = includeMakeupHistory;
      filters.status = PENDING_MAKEUP_STATUSES.join(",");
      filters.limit = 2000;
    } else if (isAfterLastDayView) {
      filters.after_last_day = true;
      filters.limit = 2000;
    } else if (shownDates.from && shownDates.from === shownDates.until) {
      filters.date = shownDates.from;
    } else {
      filters.from_date = shownDates.from ?? undefined;
      filters.to_date = shownDates.until ?? undefined;
    }

    return filters;
  }, [shownDates, statusFilter, tutorFilter, selectedLocation, viewMode, isPendingMakeupsView, isAfterLastDayView, includeMakeupHistory]);

  // SWR hooks for data fetching with caching
  const { data: rawSessions = EMPTY_SESSIONS, error, isLoading: loading, isValidating: sessionsValidating, mutate: mutateSessions } = useSessions(sessionFilters);
  const hasLoadedSessions = useRef(false);
  useEffect(() => { if (!loading) hasLoadedSessions.current = true; }, [loading]);
  const isList = viewMode === "list";
  const showSkeleton = loading && !(nativeMode === "motion" && isList && hasLoadedSessions.current);
  const showLoadError = !showSkeleton && !!error && !(nativeMode === "motion" && isList);
  const { data: allTutors = EMPTY_TUTORS } = useTutors();

  // Who the page's tutor controls may name. Normally that is whoever can still
  // be given work. The after-a-last-day view needs the people who have gone as
  // well, because they are its whole subject and a filter that cannot name the
  // tutor you came to look at is no filter at all.
  const tutors = useMemo(
    () => (isAfterLastDayView ? pickableWithLeavers(allTutors) : pickableTutors(allTutors)),
    [allTutors, isAfterLastDayView]
  );

  // Client-side filtering for composite "Active" filter
  const statusFilteredSessions = useMemo(() => {
    if (effectiveStatusFilter !== "__active") return rawSessions;
    return rawSessions.filter(s =>
      !s.session_status.includes('Pending Make-up') &&
      !s.session_status.includes('Make-up Booked') &&
      s.session_status !== 'Cancelled'
    );
  }, [rawSessions, effectiveStatusFilter]);

  // Summer class facets, derived from what is loaded rather than the course
  // config: the control only offers values that would return something, and
  // it disappears on its own outside the summer course period.
  const summerFilterOptions = useMemo(
    () => deriveSummerFilterOptions(statusFilteredSessions),
    [statusFilteredSessions]
  );

  const sessions = useMemo(
    () => applySummerFilter(statusFilteredSessions, effectiveSummerFilter),
    [statusFilteredSessions, effectiveSummerFilter]
  );

  const countableSessionCount = useMemo(
    () => sessions.filter(isCountableSession).length,
    [sessions]
  );

  // Scroll to time slot specified in URL ?slot= param (once per navigation)
  const lastScrolledSlot = useRef('');
  useEffect(() => {
    const slot = searchParams.get('slot');
    if (!slot || slot === lastScrolledSlot.current || loading || sessions.length === 0) return;
    lastScrolledSlot.current = slot;
    requestAnimationFrame(() => {
      const el = document.getElementById(`slot-${slot}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [searchParams, loading, sessions.length]);


  // Current user's tutor ID for proposal actions (respects impersonation)
  const currentTutorId = useMemo(() => {
    if (isImpersonating && effectiveRole === "Tutor" && impersonatedTutor?.id) {
      return impersonatedTutor.id;
    }
    return user?.id ?? 0;
  }, [user?.id, isImpersonating, effectiveRole, impersonatedTutor?.id]);

  // Lessons taught but not in CSM yet show faintly in their time slots, where
  // the real lesson will appear, in the list view's dates.
  const { data: waitingLessons = EMPTY_WAITING_LESSONS } = useUnlistedLessons(
    viewMode === "list" && !isPendingMakeupsView && !isAfterLastDayView && shownDates.from && !isGuest
      ? {
          status: "waiting",
          from_date: shownDates.from,
          to_date: shownDates.until ?? shownDates.from,
          tutor_id: tutorFilter ? parseInt(tutorFilter) : undefined,
          location: selectedLocation !== "All Locations" ? selectedLocation : undefined,
        }
      : null
  );
  const [taughtLessonWindow, setTaughtLessonWindow] = useState<{ prefill?: TaughtLessonPrefill; lesson?: UnlistedLesson } | null>(null);

  // Fetch proposals for the current date range (for showing proposed sessions)
  const proposalDateRange = useMemo(() => {
    if (isDatelessView) {
      // Neither focused view is anchored to a date range, so a proposal
      // overlay has nothing to line up with.
      return { from: null, to: null };
    }
    if (viewMode === "list" || viewMode === "daily") {
      return { from: toDateString(selectedDate), to: toDateString(selectedDate) };
    } else if (viewMode === "weekly") {
      const { start, end } = getWeekBounds(selectedDate);
      return { from: toDateString(start), to: toDateString(end) };
    } else if (viewMode === "monthly") {
      const { start, end } = getMonthBounds(selectedDate);
      return { from: toDateString(start), to: toDateString(end) };
    }
    return { from: null, to: null };
  }, [selectedDate, viewMode, isDatelessView]);

  // Fetch proposals where PROPOSED SLOTS are in the date range (for ghost session display)
  const { data: proposalsForSlots = EMPTY_PROPOSALS } = useProposalsInDateRange(
    proposalDateRange.from,
    proposalDateRange.to
  );

  // Fetch proposals where ORIGINAL SESSION is in the date range (for indicator badge on original sessions)
  const { data: proposalsForOriginals = EMPTY_PROPOSALS } = useProposalsForOriginalSessions(
    proposalDateRange.from,
    proposalDateRange.to
  );

  // Create lookup map: session_id -> proposal (for showing indicators on pending makeup sessions)
  // Uses proposals fetched by original session date so badges show correctly
  const sessionProposalMap = useMemo(() => {
    return createSessionProposalMap(proposalsForOriginals);
  }, [proposalsForOriginals]);

  // Convert proposal slots to session-like objects for display
  // Uses proposals fetched by slot date so ghost sessions appear on correct dates
  // Ghost rows carry no summer class of their own, so they drop out with every
  // other non-summer row once a facet is set — they reach the views as their own
  // prop rather than through the sessions memo, so they need saying explicitly.
  const proposedSessions = useMemo(
    () => isSummerFilterActive(effectiveSummerFilter)
      ? EMPTY_PROPOSED_SESSIONS
      : filterProposedSessions(
          proposalSlotsToSessions(proposalsForSlots),
          tutorFilter ? parseInt(tutorFilter) : null,
          selectedLocation
        ),
    [proposalsForSlots, tutorFilter, selectedLocation, effectiveSummerFilter]
  );

  const workspace = useSessionWorkspace();
  const compactRows = workspace.compact && workspace.width >= 1400;
  const docked = viewMode === "list" && workspace.width >= 1400 && workspace.dock;
  const tutorColumns = !tutorFilter && !isPendingMakeupsView && workspace.columns && workspace.width >= 2200
    ? Math.max(1, Math.min(4, Math.floor((workspace.width - (docked ? workspace.detailWidth : 0) - 80) / 600)))
    : 1;
  const [dockTarget, setDockTarget] = useState<HTMLDivElement | null>(null);

  // Popover state for list view
  const [popoverSession, setPopoverSession] = useState<Session | null>(null);
  const [popoverClickPosition, setPopoverClickPosition] = useState<{ x: number; y: number } | null>(null);

  // Proposal detail modal state
  const [selectedProposal, setSelectedProposal] = useState<MakeupProposal | null>(null);

  // Schedule makeup modal state
  const [makeupModalSession, setMakeupModalSession] = useState<Session | null>(null);

  // Sync popover session with updated data from SWR (e.g., after marking attended)
  useEffect(() => {
    if (popoverSession && sessions) {
      const updatedSession = sessions.find((s) => s.id === popoverSession.id);
      if (updatedSession && updatedSession !== popoverSession) {
        setPopoverSession(updatedSession);
      }
    }
  }, [sessions, popoverSession]);

  const stateParams = new URLSearchParams({ view: viewMode });
  if (specialFilter) stateParams.set("filter", specialFilter);
  else {
    stateParams.set("date", toDateString(selectedDate));
    if (statusFilter) stateParams.set("status", statusFilter);
  }
  if (tutorFilter) stateParams.set("tutor", tutorFilter);
  for (const [key, value] of Object.entries(encodeSummerFilter(effectiveSummerFilter))) stateParams.set(key, value);
  const stateKey = nativePageKey(`/sessions?${stateParams}`);

  // Bulk selection state
  const [selectedIds, setSelectedIds] = useNativeSessionSelection(stateKey, selectedLocation);
  const [bulkExerciseType, setBulkExerciseType] = useState<"CW" | "HW" | null>(null);
  const [bulkRateModalOpen, setBulkRateModalOpen] = useState(false);
  const [bulkTutorModalOpen, setBulkTutorModalOpen] = useState(false);
  const [showSelectDropdown, setShowSelectDropdown] = useState(false);
  const [slotDropdownOpen, setSlotDropdownOpen] = useState<string | null>(null);

  // Keyboard navigation state (J/K to move, Enter to open popover)
  const [focusedSessionId, setFocusedSessionId] = useState<number | null>(null);
  // Use a Map to store refs for all cards (avoids conditional ref timing issues)
  const cardRefsMap = useRef<Map<number, HTMLDivElement>>(new Map());
  const popoverTrigger = useRef<HTMLElement | null>(null);

  // Quick action state (for keyboard shortcuts on focused card)
  const [quickActionSession, setQuickActionSession] = useState<Session | null>(null);
  const [quickActionType, setQuickActionType] = useState<'CW' | 'HW' | 'Rate' | 'Edit' | null>(null);

  // Loading state for keyboard-triggered A/N actions (Map to track which action per session)
  const [loadingSessionActions, setLoadingSessionActions] = useState<Map<number, string>>(new Map());

  // Keyboard shortcut hints panel visibility
  const [showShortcutHints, setShowShortcutHints] = useState(false);

  // Track if scrolled past threshold (to move ? button above scroll-to-top)
  const [isScrolledPastThreshold, setIsScrolledPastThreshold] = useState(false);

  // Collapse state for time slot groups
  const [collapsedSlots, setCollapsedSlots] = useNativeViewState<Set<string>>(`${stateKey}:collapsed`, () => new Set());
  const [copiedSlot, setCopiedSlot] = useState<string | null>(null);

  // Lazy loading: how many sessions to show per tier in pending-makeups view
  const [tierShowCount, setTierShowCount] = useNativeViewState<Record<string, number>>(`${stateKey}:tiers`, () => ({}));
  const pendingMakeupsInitialized = useRef(false);

  const toggleSlot = (timeSlot: string) => {
    setCollapsedSlots(prev => {
      const next = new Set(prev);
      if (next.has(timeSlot)) {
        next.delete(timeSlot);
      } else {
        next.add(timeSlot);
      }
      return next;
    });
  };

  // The toolbar's height, and the bulk action bar's, set the sticky offset of
  // everything below them. They aren't kept in state: the toolbar wraps onto
  // a second row when the page narrows, as it does while the sidebar opens,
  // and re-rendering this whole page each time froze it for about a third of
  // a second. A CSS variable on the page restyled all 9,000 or so elements
  // under it instead, at about 40ms a time. So the offsets go into rules for
  // the two classes above, and only the elements that carry them restyle.
  // Use callback ref (setState) so effect re-runs when element mounts
  const [toolbarElement, setToolbarElement] = useState<HTMLDivElement | null>(null);
  const [bulkActionBarElement, setBulkActionBarElement] = useState<HTMLDivElement | null>(null);

  // Scroll container ref for position restoration
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Track time slots that have been rendered (to skip stagger animation on re-expand)
  const seenSlotsRef = useRef<Set<string>>(new Set());

  // Refs for keyboard effect — avoids re-subscribing the listener on every data change
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  // A card focused from the keyboard is one keystroke away from the exercise
  // modal, so its School Progress suggestions start loading now. Mouse users
  // get the same from hovering the CW/HW button itself.
  useEffect(() => {
    if (!focusedSessionId) return;
    const focused = sessionsRef.current?.find((s) => s.id === focusedSessionId);
    if (focused) preloadCurriculumSuggestions(focused);
  }, [focusedSessionId]);
  const bulkActionsRef = useRef<Record<string, boolean>>({} as Record<string, boolean>);
  const handleBulkAttendedRef = useRef<() => void>(() => {});
  const handleBulkNoShowRef = useRef<() => void>(() => {});
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const showShortcutHintsRef = useRef(showShortcutHints);
  showShortcutHintsRef.current = showShortcutHints;

  const stickyOffsets = useRef({ toolbar: 52, bulkBar: 0 });
  const stickyStyle = useRef<HTMLStyleElement | null>(null);
  const writeStickyOffsets = useCallback(() => {
    const { toolbar, bulkBar } = stickyOffsets.current;
    const text = `.${UNDER_TOOLBAR}{top:${toolbar}px}.${UNDER_BARS}{top:${toolbar + bulkBar}px;scroll-margin-top:${toolbar + bulkBar}px}`;
    // Rewriting a stylesheet restyles whatever its rules match, so only write when an offset has changed.
    if (stickyStyle.current && stickyStyle.current.textContent !== text) stickyStyle.current.textContent = text;
  }, []);
  useLayoutEffect(() => {
    const style = document.createElement("style");
    document.head.append(style);
    stickyStyle.current = style;
    writeStickyOffsets();
    return () => {
      style.remove();
      stickyStyle.current = null;
    };
  }, [writeStickyOffsets]);

  // Track toolbar height changes (for responsive wrapping)
  useLayoutEffect(() => {
    // Only track when in list view and element is mounted
    if (viewMode !== "list" || !toolbarElement) return;

    const updateHeight = () => {
      stickyOffsets.current.toolbar = toolbarElement.getBoundingClientRect().height;
      writeStickyOffsets();
    };

    // Initial measurement
    updateHeight();

    // ResizeObserver for element size changes
    const resizeObserver = new ResizeObserver(() => {
      updateHeight();
    });
    resizeObserver.observe(toolbarElement);

    // Window resize listener as backup (for when wrapping changes due to width)
    window.addEventListener('resize', updateHeight);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateHeight);
    };
  }, [viewMode, toolbarElement, writeStickyOffsets]);

  // Track bulk action bar height changes
  useLayoutEffect(() => {
    if (!bulkActionBarElement) return;

    // The bar is only there while sessions are selected, so with none selected its offset is nothing.
    const updateHeight = () => {
      stickyOffsets.current.bulkBar = bulkActionBarElement.getBoundingClientRect().height;
      writeStickyOffsets();
    };

    updateHeight();

    const resizeObserver = new ResizeObserver(updateHeight);
    resizeObserver.observe(bulkActionBarElement);

    return () => {
      resizeObserver.disconnect();
      stickyOffsets.current.bulkBar = 0;
      writeStickyOffsets();
    };
  }, [bulkActionBarElement, writeStickyOffsets]);

  // Detect mobile device for performance optimization
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Sync view state to URL (use replace to avoid polluting history)
  useEffect(() => {
    const params = new URLSearchParams();
    params.set('view', viewMode);
    // Special filters override normal date/status params
    if (specialFilter) {
      params.set('filter', specialFilter);
    } else {
      params.set('date', toDateString(selectedDate));
      if (statusFilter) params.set('status', statusFilter);
    }
    if (tutorFilter) params.set('tutor', tutorFilter);
    for (const [key, value] of Object.entries(encodeSummerFilter(effectiveSummerFilter))) {
      params.set(key, value);
    }

    params.delete('ui-preview');
    const newUrl = `/sessions?${params.toString()}`;
    // Only call replaceState if URL actually changed — Next.js 15 patches
    // history.replaceState which triggers useSearchParams updates, creating a loop
    if (newUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, '', newUrl);
    }
  }, [viewMode, selectedDate, statusFilter, tutorFilter, specialFilter, effectiveSummerFilter, nativeMode]);

  // Restore scroll position when returning to list view (after data loads)
  useEffect(() => {
    if (navigationMemory || viewMode !== 'list' || loading) return;

    const savedPosition = sessionStorage.getItem(SCROLL_POSITION_KEY);
    if (savedPosition && scrollContainerRef.current) {
      // Use requestAnimationFrame to ensure DOM is ready after render
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = parseInt(savedPosition, 10);
        }
        sessionStorage.removeItem(SCROLL_POSITION_KEY);
      });
    }
  }, [viewMode, loading, navigationMemory]);

  // Track scroll position to move ? button above scroll-to-top when needed
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleScroll = () => {
      const shouldShow = container.scrollTop > 300;
      setIsScrolledPastThreshold(prev => prev === shouldShow ? prev : shouldShow);
    };

    handleScroll();
    container.addEventListener('scroll', handleScroll);
    return () => container.removeEventListener('scroll', handleScroll);
  }, [isList]);

  // Save scroll position before navigating to session detail
  const saveScrollPosition = () => {
    if (scrollContainerRef.current) {
      sessionStorage.setItem(SCROLL_POSITION_KEY, scrollContainerRef.current.scrollTop.toString());
    }
  };


  // Handle card click - open popover at click position
  const handleCardClick = (session: Session, event: React.MouseEvent) => {
    const card = cardRefsMap.current.get(session.id);
    const target = event.currentTarget;
    const trigger = target === card
      ? card.querySelector<HTMLElement>("[data-session-open]")
      : target instanceof HTMLElement ? target : null;
    popoverTrigger.current = trigger ?? card ?? null;
    const rect = trigger?.getBoundingClientRect();
    setPopoverClickPosition(event.detail === 0 && rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: event.clientX, y: event.clientY });
    setPopoverSession(session);
    if (docked) setFocusedSessionId(session.id);
  };

  // The groups the list renders, and what tells one from another.
  //
  // Every date-anchored view holds a single day, so a time slot is the whole
  // identity of a group there. The after-a-last-day view holds as many days as
  // it has to, and a slot alone put five separate dates into one pile, so there
  // the date is part of the group as well. groupSessionsForList keeps the key
  // unchanged when the list is grouped by slot alone, which is what the "Now"
  // jump button relies on to find its anchor.
  //
  // It is also the one list not anchored to a date the reader picked, so it is
  // the one that has to name the day above each block of sessions. Everywhere
  // else the toolbar's date picker has already said which day you are looking
  // at. The test is the mode rather than a count of the dates on screen: a
  // leaver whose leftovers all fall on one Thursday still needs to be told it
  // is a Thursday.
  const listShowsDates = isAfterLastDayView;
  const groupedSessions = useMemo(() => {
    const selectedDateString = toDateString(selectedDate);
    return groupSessionsForList(sessions, {
      groupByDate: listShowsDates,
      // Proposed make-up slots render as ghost rows, and a ghost whose slot
      // holds no real lessons still needs a group to appear in.
      placeholderSlots: [
        ...proposedSessions
          .filter((ps) => ps.session_date === selectedDateString)
          .map((ps) => ({ date: ps.session_date, timeSlot: ps.time_slot })),
        // So is a lesson taught but not in CSM yet, often the only one its slot has.
        ...waitingLessons
          .filter((lesson) => lesson.time_slot)
          .map((lesson) => ({ date: lesson.lesson_date, timeSlot: lesson.time_slot! })),
      ],
    });
  }, [sessions, selectedDate, proposedSessions, waitingLessons, listShowsDates]);

  // How many countable sessions sit on each date, for the day headings. One
  // pass here rather than a rescan of every group per heading.
  const countableByDate = useMemo(() => {
    const counts = new Map<string, number>();
    if (!listShowsDates) return counts;
    for (const session of sessions) {
      if (!isCountableSession(session)) continue;
      counts.set(session.session_date, (counts.get(session.session_date) ?? 0) + 1);
    }
    return counts;
  }, [sessions, listShowsDates]);

  // Which day the after-a-last-day view opens on.
  //
  // A departure's leftovers can be weeks out, so the grid would otherwise open
  // on today with nothing in it. This lands on the earliest lesson still to be
  // moved. The week grid only cares which week that is, but the day grid needs
  // the day itself, and landing on the exact date serves both. It fires once
  // per tutor you look at rather than on every empty day, so paging through the
  // dates yourself is not fought. Null means it has not landed yet, which an
  // empty tutor filter would otherwise be indistinguishable from.
  const landedOnRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isAfterLastDayView) {
      landedOnRef.current = null;
      return;
    }
    // SWR keeps the previous result on screen while it revalidates, so waiting
    // for the fetch to settle is what stops this landing on the week belonging
    // to the leaver you were looking at a moment ago.
    if (landedOnRef.current === tutorFilter || loading || sessionsValidating || sessions.length === 0) return;
    landedOnRef.current = tutorFilter;

    const earliest = sessions.reduce(
      (soonest, session) => (session.session_date < soonest ? session.session_date : soonest),
      sessions[0].session_date
    );
    if (earliest !== toDateString(selectedDate)) {
      setSelectedDate(new Date(earliest + 'T00:00:00'));
    }
  }, [isAfterLastDayView, tutorFilter, loading, sessionsValidating, sessions, selectedDate]);

  // Current-time position among the listed slots (today + list view only):
  // drives the now divider, the header Now chip, the toolbar jump chip,
  // the one-shot autoscroll and the lesson-mode nudge. The tick is disabled
  // in states where no indicator can render, so other views and dates skip
  // the once-a-minute re-render of this heavy page.
  const selectedDateString = toDateString(selectedDate);
  const isTodaySelected = selectedDateString === toDateString(new Date());
  const nowIndicatorLive = viewMode === "list" && !isDatelessView && isTodaySelected;

  // The day before or after, for the arrows beside the date and for a swipe
  // across the list on a phone.
  const shiftDay = (days: number) =>
    setSelectedDate((date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
  const nowMinutes = useNowMinutes(nowIndicatorLive ? 30000 : 0);
  const nowPosition = useMemo(() => {
    if (!nowIndicatorLive) return null;
    return getNowSlotPosition(groupedSessions.map((group) => group.timeSlot), nowMinutes);
  }, [nowIndicatorLive, groupedSessions, nowMinutes]);

  const scrollToSlot = useCallback((timeSlot: string) => {
    document.getElementById(`slot-${timeSlot}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // Jump the list to the current time slot once per visit, on today only.
  // Explicit ?slot= links and restored scroll positions take precedence.
  const autoScrollDecidedRef = useRef(false);
  useEffect(() => {
    if (autoScrollDecidedRef.current || viewMode !== "list" || loading || sessions.length === 0) return;
    autoScrollDecidedRef.current = true;
    if (!nowPosition || searchParams.get('slot') || sessionStorage.getItem(SCROLL_POSITION_KEY) || navigationMemory?.getPlace(stateKey)) return;
    const { timeSlot } = nowPosition;
    requestAnimationFrame(() => scrollToSlot(timeSlot));
  }, [viewMode, loading, sessions.length, nowPosition, searchParams, scrollToSlot, navigationMemory, stateKey]);

  // What the day grid is allowed to draw.
  //
  // The week and month grids sort their sessions into dates themselves and draw
  // only the dates they hold, so a wider set of sessions costs them nothing. The
  // day grid takes its one day on trust, because the fetch has always bounded it
  // to the date you picked. The two dateless views ask for every date at once,
  // so the bound has to be applied here instead: without it a leaver's whole
  // remaining term piles onto whichever day you happen to be standing on.
  //
  // The filter is deliberately not applied to the ordinary views. SWR keeps the
  // previous day on screen while the next one loads, and filtering that away
  // would empty the grid for a moment on every step through the days.
  const sessionsForDay = useMemo(
    () => (isDatelessView ? sessions.filter((s) => s.session_date === selectedDateString) : sessions),
    [isDatelessView, sessions, selectedDateString]
  );

  // Compute days old and urgency tier for a session
  const getSessionUrgency = useCallback((session: Session) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const rootDate = session.root_original_session_date
      ? new Date(session.root_original_session_date + 'T00:00:00')
      : new Date(session.session_date + 'T00:00:00');
    const daysOld = Math.floor((today.getTime() - rootDate.getTime()) / (1000 * 60 * 60 * 24));
    const daysRemaining = Math.max(0, 60 - daysOld);
    const tier: 'overdue' | 'critical' | 'warning' | 'ok' =
      daysOld > 60 ? 'overdue' : daysOld >= 45 ? 'critical' : daysOld >= 30 ? 'warning' : 'ok';
    return { daysOld, daysRemaining, tier };
  }, []);

  // Group sessions by urgency tier for pending-makeups view
  const groupedByUrgencyTier = useMemo(() => {
    if (!isPendingMakeupsView) return null;

    const tiers: Record<'overdue' | 'critical' | 'warning' | 'ok', Session[]> = {
      overdue: [],
      critical: [],
      warning: [],
      ok: [],
    };

    sessions.forEach(session => {
      const { tier } = getSessionUrgency(session);
      tiers[tier].push(session);
    });

    // Sort sessions within each tier based on makeupSort
    const sortFn = (a: Session, b: Session) => {
      const dateA = a.root_original_session_date || a.session_date;
      const dateB = b.root_original_session_date || b.session_date;
      const dateCmp = makeupSort === 'most'
        ? dateA.localeCompare(dateB)   // ascending = most urgent first
        : dateB.localeCompare(dateA);  // descending = least urgent first
      if (dateCmp !== 0) return dateCmp;
      // Same pending days: sort by location, then school student ID
      const locCmp = (a.location || '').localeCompare(b.location || '');
      if (locCmp !== 0) return locCmp;
      return (a.school_student_id || '').localeCompare(b.school_student_id || '');
    };

    Object.values(tiers).forEach(arr => arr.sort(sortFn));

    const result: Array<[string, Session[]]> = [];
    if (tiers.overdue.length > 0) result.push(['overdue', tiers.overdue]);
    if (tiers.critical.length > 0) result.push(['critical', tiers.critical]);
    if (tiers.warning.length > 0) result.push(['warning', tiers.warning]);
    if (tiers.ok.length > 0) result.push(['ok', tiers.ok]);
    return result;
  }, [sessions, isPendingMakeupsView, makeupSort, getSessionUrgency]);


  // Filter and sort tutors by selected location, counting anybody covering the
  // branch on the days being shown. The window matters: somebody covering MSB
  // for one Saturday belongs in this dropdown on that Saturday, in the week and
  // the month that contain it, and nowhere else. The pending make-ups and
  // after-a-last-day views have no window, and there the answer falls back to
  // whether the arrangement has run out.
  const filteredTutors = useMemo(() => {
    const filtered = tutors.filter(t => worksAt(t, selectedLocation, shownDates));
    return [...filtered].sort(byTutorName);
  }, [tutors, selectedLocation, shownDates]);

  // What the toolbar's tutor dropdown offers. It is the location-narrowed list
  // plus whoever the filter is currently set to, because a select whose value
  // has no option renders blank and then tells you nothing about what you are
  // looking at. The branch narrowing is the usual way to lose the option.
  const tutorOptions = useMemo(
    () => [...withCurrentTutor(
      filteredTutors,
      tutorFilter ? parseInt(tutorFilter) : null,
      allTutors
    )].sort(byTutorName),
    [filteredTutors, tutorFilter, allTutors]
  );

  // Bulk selection computations - use grouped order to match visual display
  const allSessionIds = useMemo(() => {
    // For pending-makeups view, use groupedByUrgencyTier order
    if (groupedByUrgencyTier) {
      return groupedByUrgencyTier.flatMap(([_, tierSessions]) => tierSessions.map(s => s.id));
    }
    // For normal view, use groupedSessions order (by date and time slot)
    return groupedSessions.flatMap((group) => flattenSummerClusters(group.sessions).map(({ session }) => session.id));
  }, [groupedSessions, groupedByUrgencyTier]);

  // Visible session IDs - excludes sessions in collapsed time slots
  const visibleSessionIds = useMemo(() => {
    if (collapsedSlots.size === 0) return allSessionIds;
    if (groupedByUrgencyTier) {
      return groupedByUrgencyTier
        .filter(([tier]) => !collapsedSlots.has(`tier-${tier}`))
        .flatMap(([_, tierSessions]) => tierSessions.map(s => s.id));
    }
    return groupedSessions
      .filter((group) => !collapsedSlots.has(group.key))
      .flatMap((group) => flattenSummerClusters(group.sessions).map(({ session }) => session.id));
  }, [allSessionIds, groupedSessions, groupedByUrgencyTier, collapsedSlots]);

  const selectedSessions = useMemo(() => {
    const selected = sessions.filter(s => selectedIds.has(s.id));
    const orderMap = new Map(allSessionIds.map((id, i) => [id, i]));
    return selected.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
  }, [sessions, selectedIds, allSessionIds]);

  const bulkActionsAvailable = useMemo(() => ({
    attended: selectedSessions.length > 0 && selectedSessions.every(canBeMarked),
    noShow: selectedSessions.length > 0 && selectedSessions.every(canBeMarked),
    reschedule: selectedSessions.length > 0 && selectedSessions.every(canBeMarked),
    sickLeave: selectedSessions.length > 0 && selectedSessions.every(canBeMarked),
    weatherCancelled: selectedSessions.length > 0 && selectedSessions.every(canBeMarked),
    rate: selectedSessions.length > 0,
  }), [selectedSessions]);

  // Bulk exercise download/print state
  const [bulkExerciseProcessing, setBulkExerciseProcessing] = useState<'CW' | 'HW' | null>(null);
  const selectedHaveCW = useMemo(() =>
    selectedSessions.some(s => s.exercises?.some(e => e.exercise_type === 'CW')),
    [selectedSessions]
  );
  const selectedHaveHW = useMemo(() =>
    selectedSessions.some(s => s.exercises?.some(e => e.exercise_type === 'HW')),
    [selectedSessions]
  );

  // Bulk selection handlers
  const toggleSelect = useCallback((id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, [setSelectedIds]);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds(prev => {
      if (prev.size === visibleSessionIds.length && visibleSessionIds.every(id => prev.has(id))) {
        return new Set();
      }
      return new Set(visibleSessionIds);
    });
  }, [visibleSessionIds, setSelectedIds]);

  // Get selection state for a timeslot (none, partial, all)
  const getSlotSelectionState = useCallback((sessionsInSlot: Session[]): 'none' | 'partial' | 'all' => {
    if (sessionsInSlot.length === 0) return 'none';
    const selectedCount = sessionsInSlot.filter(s => selectedIds.has(s.id)).length;
    if (selectedCount === 0) return 'none';
    if (selectedCount === sessionsInSlot.length) return 'all';
    return 'partial';
  }, [selectedIds]);

  // Toggle selection for all sessions in a timeslot
  const toggleSlotSelection = useCallback((sessionsInSlot: Session[], e: React.MouseEvent) => {
    e.stopPropagation(); // Don't trigger collapse
    const slotIds = sessionsInSlot.map(s => s.id);
    setSelectedIds(prev => {
      const allSelected = slotIds.every(id => prev.has(id));
      const next = new Set(prev);
      if (allSelected) {
        slotIds.forEach(id => next.delete(id));
      } else {
        slotIds.forEach(id => next.add(id));
      }
      return next;
    });
  }, [setSelectedIds]);

  // Select only markable sessions (Scheduled, Trial Class, Make-up Class)
  const selectMarkableOnly = useCallback(() => {
    const markableIds = sessions.filter(canBeMarked).map(s => s.id);
    if (markableIds.length === 0) {
      showToast('No markable sessions to select', 'info');
      return;
    }
    setSelectedIds(new Set(markableIds));
  }, [sessions, showToast, setSelectedIds]);

  // Select only markable sessions within a specific timeslot
  const selectMarkableInSlot = useCallback((sessionsInSlot: Session[]) => {
    const markableIds = sessionsInSlot.filter(canBeMarked).map(s => s.id);
    if (markableIds.length === 0) {
      showToast('No markable sessions in this slot', 'info');
      return;
    }
    setSelectedIds(prev => {
      const next = new Set(prev);
      markableIds.forEach(id => next.add(id));
      return next;
    });
  }, [showToast, setSelectedIds]);

  // Select only attended sessions (for CW/HW/rating actions)
  const selectAttendedOnly = useCallback(() => {
    const attendedIds = sessions.filter(isAttended).map(s => s.id);
    if (attendedIds.length === 0) {
      showToast('No attended sessions to select', 'info');
      return;
    }
    setSelectedIds(new Set(attendedIds));
  }, [sessions, showToast, setSelectedIds]);

  // Select only attended sessions within a specific timeslot
  const selectAttendedInSlot = useCallback((sessionsInSlot: Session[]) => {
    const attendedIds = sessionsInSlot.filter(isAttended).map(s => s.id);
    if (attendedIds.length === 0) {
      showToast('No attended sessions in this slot', 'info');
      return;
    }
    setSelectedIds(prev => {
      const next = new Set(prev);
      attendedIds.forEach(id => next.add(id));
      return next;
    });
  }, [showToast, setSelectedIds]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, [setSelectedIds]);

  // Handler for action buttons to update loading state
  // Note: This is called by SessionActionButtons which manages its own loadingAction internally.
  // We just track that something is loading for that session (for status strip spinner).
  const handleActionLoadingChange = useCallback((sessionId: number, isLoading: boolean, actionId?: string) => {
    setLoadingSessionActions(prev => {
      const next = new Map(prev);
      if (isLoading && actionId) {
        next.set(sessionId, actionId);
      } else {
        next.delete(sessionId);
      }
      return next;
    });
  }, []);

  // Bulk attendance action handlers
  const [bulkActionLoading, setBulkActionLoading] = useState<string | null>(null);

  const handleBulkAttended = useCallback(async () => {
    if (selectedSessions.length === 0) return;
    setBulkActionLoading('attended');

    // Add all session IDs to loading state upfront with action ID
    setLoadingSessionActions(prev => {
      const next = new Map(prev);
      for (const s of selectedSessions) {
        next.set(s.id, 'attended');
      }
      return next;
    });

    let successCount = 0;
    let failCount = 0;

    for (const session of selectedSessions) {
      try {
        const updatedSession = await sessionsAPI.markAttended(session.id);
        updateSessionInCache(updatedSession);
        successCount++;
      } catch (error) {
        failCount++;
      }
      // Remove this session from loading state
      setLoadingSessionActions(prev => {
        const next = new Map(prev);
        next.delete(session.id);
        return next;
      });
    }

    setBulkActionLoading(null);
    clearSelection();

    if (failCount === 0) {
      showToast(`${successCount} session${successCount !== 1 ? 's' : ''} marked as attended`, 'success');
    } else {
      showToast(`${successCount} succeeded, ${failCount} failed`, failCount > successCount ? 'error' : 'info');
    }
  }, [selectedSessions, clearSelection, showToast]);

  const handleBulkNoShow = useCallback(async () => {
    if (selectedSessions.length === 0) return;
    setBulkActionLoading('no-show');

    // Add all session IDs to loading state upfront with action ID
    setLoadingSessionActions(prev => {
      const next = new Map(prev);
      for (const s of selectedSessions) {
        next.set(s.id, 'no-show');
      }
      return next;
    });

    let successCount = 0;
    let failCount = 0;

    for (const session of selectedSessions) {
      try {
        const updatedSession = await sessionsAPI.markNoShow(session.id);
        updateSessionInCache(updatedSession);
        successCount++;
      } catch (error) {
        failCount++;
      }
      // Remove this session from loading state
      setLoadingSessionActions(prev => {
        const next = new Map(prev);
        next.delete(session.id);
        return next;
      });
    }

    setBulkActionLoading(null);
    clearSelection();

    if (failCount === 0) {
      showToast(`${successCount} session${successCount !== 1 ? 's' : ''} marked as no show`, 'success');
    } else {
      showToast(`${successCount} succeeded, ${failCount} failed`, failCount > successCount ? 'error' : 'info');
    }
  }, [selectedSessions, clearSelection, showToast]);

  // Keep keyboard effect refs in sync (assigned after values are defined)
  bulkActionsRef.current = bulkActionsAvailable;
  handleBulkAttendedRef.current = handleBulkAttended;
  handleBulkNoShowRef.current = handleBulkNoShow;

  const handleBulkReschedule = useCallback(async () => {
    if (selectedSessions.length === 0) return;
    setBulkActionLoading('reschedule');

    const markableSessions = selectedSessions.filter(canBeMarked);
    // Add all markable session IDs to loading state upfront with action ID
    setLoadingSessionActions(prev => {
      const next = new Map(prev);
      for (const s of markableSessions) {
        next.set(s.id, 'reschedule');
      }
      return next;
    });

    let successCount = 0;
    let failCount = 0;

    for (const session of markableSessions) {
      try {
        const updatedSession = await sessionsAPI.markRescheduled(session.id);
        updateSessionInCache(updatedSession);
        successCount++;
      } catch (error) {
        failCount++;
      }
      // Remove this session from loading state
      setLoadingSessionActions(prev => {
        const next = new Map(prev);
        next.delete(session.id);
        return next;
      });
    }

    setBulkActionLoading(null);
    clearSelection();

    if (failCount === 0) {
      showToast(`${successCount} session${successCount !== 1 ? 's' : ''} marked as rescheduled`, 'success');
    } else {
      showToast(`${successCount} succeeded, ${failCount} failed`, failCount > successCount ? 'error' : 'info');
    }
  }, [selectedSessions, clearSelection, showToast]);

  const handleBulkSickLeave = useCallback(async () => {
    if (selectedSessions.length === 0) return;
    setBulkActionLoading('sick-leave');

    const markableSessions = selectedSessions.filter(canBeMarked);
    // Add all markable session IDs to loading state upfront with action ID
    setLoadingSessionActions(prev => {
      const next = new Map(prev);
      for (const s of markableSessions) {
        next.set(s.id, 'sick-leave');
      }
      return next;
    });

    let successCount = 0;
    let failCount = 0;

    for (const session of markableSessions) {
      try {
        const updatedSession = await sessionsAPI.markSickLeave(session.id);
        updateSessionInCache(updatedSession);
        successCount++;
      } catch (error) {
        failCount++;
      }
      // Remove this session from loading state
      setLoadingSessionActions(prev => {
        const next = new Map(prev);
        next.delete(session.id);
        return next;
      });
    }

    setBulkActionLoading(null);
    clearSelection();

    if (failCount === 0) {
      showToast(`${successCount} session${successCount !== 1 ? 's' : ''} marked as sick leave`, 'success');
    } else {
      showToast(`${successCount} succeeded, ${failCount} failed`, failCount > successCount ? 'error' : 'info');
    }
  }, [selectedSessions, clearSelection, showToast]);

  const handleBulkWeatherCancelled = useCallback(async () => {
    if (selectedSessions.length === 0) return;
    setBulkActionLoading('weather-cancelled');

    const markableSessions = selectedSessions.filter(canBeMarked);
    // Add all markable session IDs to loading state upfront with action ID
    setLoadingSessionActions(prev => {
      const next = new Map(prev);
      for (const s of markableSessions) {
        next.set(s.id, 'weather-cancelled');
      }
      return next;
    });

    let successCount = 0;
    let failCount = 0;

    for (const session of markableSessions) {
      try {
        const updatedSession = await sessionsAPI.markWeatherCancelled(session.id);
        updateSessionInCache(updatedSession);
        successCount++;
      } catch (error) {
        failCount++;
      }
      // Remove this session from loading state
      setLoadingSessionActions(prev => {
        const next = new Map(prev);
        next.delete(session.id);
        return next;
      });
    }

    setBulkActionLoading(null);
    clearSelection();

    if (failCount === 0) {
      showToast(`${successCount} session${successCount !== 1 ? 's' : ''} marked as weather cancelled`, 'success');
    } else {
      showToast(`${successCount} succeeded, ${failCount} failed`, failCount > successCount ? 'error' : 'info');
    }
  }, [selectedSessions, clearSelection, showToast]);

  const handleBulkDownloadExercises = useCallback(async (type: 'CW' | 'HW') => {
    const groups = groupExercisesByStudent(selectedSessions, type);
    if (groups.length === 0) {
      showToast(`No ${type} exercises found for selected sessions`, 'info');
      return;
    }
    setBulkExerciseProcessing(type);
    const result = await bulkDownloadByStudent(groups);
    setBulkExerciseProcessing(null);

    const parts: string[] = [];
    if (result.succeeded > 0) parts.push(`${result.succeeded} downloaded`);
    if (result.failed > 0) parts.push(`${result.failed} failed`);
    if (result.skipped > 0) parts.push(`${result.skipped} had no exercises`);
    showToast(`${type} download: ${parts.join(', ')}`, result.failed > 0 ? 'error' : 'success');
  }, [selectedSessions, showToast]);

  const handleBulkPrintExercises = useCallback(async (type: 'CW' | 'HW') => {
    const groups = groupExercisesByStudent(selectedSessions, type);
    if (groups.length === 0) {
      showToast(`No ${type} exercises found for selected sessions`, 'info');
      return;
    }
    setBulkExerciseProcessing(type);
    const error = await bulkPrintAllStudents(groups);
    setBulkExerciseProcessing(null);

    if (error === 'not_supported') {
      showToast('File System Access not supported. Use Chrome/Edge.', 'error');
    } else if (error === 'no_valid_files') {
      showToast(`No valid ${type} PDF files found`, 'error');
    } else if (error === 'print_failed') {
      showToast('Print failed. Check popup blocker settings.', 'error');
    }
  }, [selectedSessions, showToast]);

  // Global selection state (none, partial, all) - based on visible (non-collapsed) sessions
  const getGlobalSelectionState = useMemo((): 'none' | 'partial' | 'all' => {
    if (visibleSessionIds.length === 0) return 'none';
    if (selectedIds.size === 0) return 'none';
    if (visibleSessionIds.every(id => selectedIds.has(id))) return 'all';
    return 'partial';
  }, [selectedIds, visibleSessionIds]);

  const isAllSelected = getGlobalSelectionState === 'all';
  const hasSelection = selectedIds.size > 0;


  // Close select dropdowns on outside click
  useEffect(() => {
    if (!showSelectDropdown && !slotDropdownOpen) return;
    const handleClick = () => {
      setShowSelectDropdown(false);
      setSlotDropdownOpen(null);
    };
    // Delay to avoid closing immediately on the click that opened it
    const timer = setTimeout(() => {
      document.addEventListener('click', handleClick);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', handleClick);
    };
  }, [showSelectDropdown, slotDropdownOpen]);

  // J/K keyboard navigation for sessions list
  useEffect(() => {
    if (viewMode !== "list") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if typing in an input, modal open, or command palette open
      if (e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
      const control = target?.closest("button, a[href], [role='button'], [role='tab']");
      if (control && (e.key === "Enter" || e.key === " ")) return;
      if ((popoverSession && !docked) || target?.closest("[data-session-details], [role='dialog']") || bulkExerciseType || bulkRateModalOpen || bulkTutorModalOpen || quickActionSession || isCommandPaletteOpen) return;

      // Read latest values from refs (avoids needing these as effect deps)
      const currentSessions = sessionsRef.current;
      const currentSelectedIds = selectedIdsRef.current;
      const currentBulkActions = bulkActionsRef.current;

      // Cmd/Ctrl+Shift+A - Cycle: markable → attended → clear
      // If a session is focused, scope to that timeslot; otherwise scope to visible (non-collapsed) sessions
      // Selection shortcuts are off in the pending make-ups view, which offers no
      // selection at all. J/K navigation and the per-row shortcuts still work.
      if (!isPendingMakeupsView && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const visibleSet = new Set(visibleSessionIds);
        const scopeSessions = focusedSessionId
          ? (() => {
              const focused = currentSessions.find(s => s.id === focusedSessionId);
              return focused ? currentSessions.filter(s => sameTimeSlot(s.time_slot, focused.time_slot)) : currentSessions.filter(s => visibleSet.has(s.id));
            })()
          : currentSessions.filter(s => visibleSet.has(s.id));

        const markableIds = scopeSessions.filter(canBeMarked).map(s => s.id);
        const attendedIds = scopeSessions.filter(isAttended).map(s => s.id);
        const allMarkableSelected = markableIds.length > 0 && markableIds.every(id => currentSelectedIds.has(id));
        const allAttendedSelected = attendedIds.length > 0 && attendedIds.every(id => currentSelectedIds.has(id));

        if (!allMarkableSelected && markableIds.length > 0) {
          setSelectedIds(new Set(markableIds));
          showToastRef.current(`Selected ${markableIds.length} markable session${markableIds.length !== 1 ? 's' : ''}`, 'info');
        } else if (!allAttendedSelected && attendedIds.length > 0) {
          setSelectedIds(new Set(attendedIds));
          showToastRef.current(`Selected ${attendedIds.length} attended session${attendedIds.length !== 1 ? 's' : ''}`, 'info');
        } else if (currentSelectedIds.size > 0) {
          setSelectedIds(new Set());
          showToastRef.current('Selection cleared', 'info');
        } else {
          showToastRef.current('No sessions to select', 'info');
        }
        return;
      }

      // Cmd/Ctrl+A - Select all visible (non-collapsed) sessions
      if (!isPendingMakeupsView && (e.metaKey || e.ctrlKey) && e.key === 'a') {
        e.preventDefault();
        setSelectedIds(new Set(visibleSessionIds));
        return;
      }

      // ? - Toggle shortcut hints
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShowShortcutHints(prev => !prev);
        return;
      }

      const key = e.key.toLowerCase();
      // For single-letter shortcuts, require no modifiers (Ctrl/Cmd+A, Ctrl+Shift+A handled above)
      const hasModifier = e.shiftKey || e.altKey || e.metaKey || e.ctrlKey;

      // Escape - close hints panel, clear selection, or clear focus (works with modifiers)
      if (key === 'escape') {
        if (showShortcutHintsRef.current) {
          setShowShortcutHints(false);
          return;
        }
        if (currentSelectedIds.size > 0) {
          clearSelection();
          return;
        }
        setFocusedSessionId(null);
        return;
      }

      if (!hasModifier && (key === 'j' || key === 'k')) {
        // Guard against empty list - only navigate visible (non-collapsed) sessions
        if (visibleSessionIds.length === 0) return;

        e.preventDefault();
        const currentIndex = focusedSessionId ? visibleSessionIds.indexOf(focusedSessionId) : -1;

        if (key === 'j') {
          // Move down
          const nextIndex = currentIndex < visibleSessionIds.length - 1 ? currentIndex + 1 : 0;
          setFocusedSessionId(visibleSessionIds[nextIndex]);
          if (docked && popoverSession) setPopoverSession(currentSessions.find(s => s.id === visibleSessionIds[nextIndex]) ?? null);
        } else {
          // Move up
          const prevIndex = currentIndex > 0 ? currentIndex - 1 : visibleSessionIds.length - 1;
          setFocusedSessionId(visibleSessionIds[prevIndex]);
          if (docked && popoverSession) setPopoverSession(currentSessions.find(s => s.id === visibleSessionIds[prevIndex]) ?? null);
        }
      } else if (key === 'enter' && focusedSessionId) {
        e.preventDefault();
        // Open popover for focused session
        const session = currentSessions.find(s => s.id === focusedSessionId);
        if (session) {
          setPopoverSession(session);
          // Use card position if available, otherwise center of screen
          const card = cardRefsMap.current.get(focusedSessionId);
          if (card) {
            const rect = card.getBoundingClientRect();
            setPopoverClickPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
          }
          popoverTrigger.current = card?.querySelector<HTMLElement>("[data-session-open]") ?? null;
        }
      }
      // Space - toggle selection on focused card
      else if (!isPendingMakeupsView && key === ' ' && focusedSessionId) {
        e.preventDefault();
        toggleSelect(focusedSessionId);
        return;
      }
      // Bulk action shortcuts (when sessions are selected, no modifiers)
      else if (!hasModifier && currentSelectedIds.size > 0) {
        switch (key) {
          case 'a':
            if (currentBulkActions.attended) {
              e.preventDefault();
              handleBulkAttendedRef.current();
            }
            break;
          case 'n':
            if (currentBulkActions.noShow) {
              e.preventDefault();
              handleBulkNoShowRef.current();
            }
            break;
          case 'c':
            e.preventDefault();
            setBulkExerciseType('CW');
            break;
          case 'h':
            e.preventDefault();
            setBulkExerciseType('HW');
            break;
          case 'r':
            if (currentBulkActions.rate) {
              e.preventDefault();
              setBulkRateModalOpen(true);
            }
            break;
        }
        return;
      }
      // Action shortcuts on focused card (A/N/C/H/R/E, no modifiers)
      else if (!hasModifier && focusedSessionId) {
        const session = currentSessions.find(s => s.id === focusedSessionId);
        if (!session) return;

        switch (key) {
          case 'a': // Mark Attended
            if (canBeMarked(session)) {
              e.preventDefault();
              setLoadingSessionActions(prev => new Map(prev).set(session.id, 'attended'));
              sessionsAPI.markAttended(session.id).then(updated => {
                updateSessionInCache(updated);
                showToastRef.current(`${session.student_name} marked as attended`);
              }).catch(() => {
                showToastRef.current('Failed to mark attended', 'error');
              }).finally(() => {
                setLoadingSessionActions(prev => {
                  const next = new Map(prev);
                  next.delete(session.id);
                  return next;
                });
              });
            }
            break;
          case 'n': // Mark No Show
            if (canBeMarked(session)) {
              e.preventDefault();
              setLoadingSessionActions(prev => new Map(prev).set(session.id, 'no-show'));
              sessionsAPI.markNoShow(session.id).then(updated => {
                updateSessionInCache(updated);
                showToastRef.current(`${session.student_name} marked as no show`);
              }).catch(() => {
                showToastRef.current('Failed to mark no show', 'error');
              }).finally(() => {
                setLoadingSessionActions(prev => {
                  const next = new Map(prev);
                  next.delete(session.id);
                  return next;
                });
              });
            }
            break;
          case 'c': // Open CW modal
            e.preventDefault();
            setQuickActionSession(session);
            setQuickActionType('CW');
            break;
          case 'h': // Open HW modal
            e.preventDefault();
            setQuickActionSession(session);
            setQuickActionType('HW');
            break;
          case 'r': // Open Rate modal
            e.preventDefault();
            setQuickActionSession(session);
            setQuickActionType('Rate');
            break;
          case 'e': // Open Edit modal
            e.preventDefault();
            setQuickActionSession(session);
            setQuickActionType('Edit');
            break;
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [viewMode, docked, isPendingMakeupsView, visibleSessionIds, focusedSessionId, popoverSession, bulkExerciseType, bulkRateModalOpen, bulkTutorModalOpen, quickActionSession, isCommandPaletteOpen, clearSelection, toggleSelect]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll focused card into view
  useEffect(() => {
    if (!focusedSessionId || !scrollContainerRef.current) return;

    const card = cardRefsMap.current.get(focusedSessionId);
    if (!card) return;

    const container = scrollContainerRef.current;
    const containerRect = container.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();

    // Card position relative to container's scroll position
    const cardTopInContainer = cardRect.top - containerRect.top + container.scrollTop;

    // Target: center the card in the container
    const targetScroll = cardTopInContainer - (containerRect.height / 2) + (cardRect.height / 2);

    card.focus({ preventScroll: true });
    container.scrollTo({ top: targetScroll, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [focusedSessionId]);

  // Clear focus when filters change
  useEffect(() => {
    setFocusedSessionId(null);
    setPopoverSession(null);
  }, [selectedDate, statusFilter, tutorFilter, selectedLocation, summerFilter]);

  // Mark visible time slots as "seen" after initial render (to skip stagger on re-expand)
  useEffect(() => {
    if (viewMode === "list" && !loading) {
      groupedSessions.forEach((group) => {
        if (!collapsedSlots.has(group.key)) {
          seenSlotsRef.current.add(group.key);
        }
      });
    }
  }, [viewMode, loading, groupedSessions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mark visible urgency tier groups as "seen" for pending-makeups view
  useEffect(() => {
    if (groupedByUrgencyTier && !loading) {
      groupedByUrgencyTier.forEach(([tier]) => {
        const tierKey = `tier-${tier}`;
        if (!collapsedSlots.has(tierKey)) {
          seenSlotsRef.current.add(tierKey);
        }
      });
    }
  }, [groupedByUrgencyTier, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Default collapse: only expand the first (most urgent) tier in pending-makeups
  useEffect(() => {
    if (!groupedByUrgencyTier || groupedByUrgencyTier.length === 0) {
      pendingMakeupsInitialized.current = false;
      return;
    }
    if (pendingMakeupsInitialized.current) return;
    pendingMakeupsInitialized.current = true;

    if (navigationMemory?.get(`${stateKey}:makeups-initialized`)) return;
    navigationMemory?.set(`${stateKey}:makeups-initialized`, true);
    // Collapse all tiers except the first (critical) and reset pagination
    setTierShowCount({});
    const toCollapse = groupedByUrgencyTier.slice(1).map(([tier]) => `tier-${tier}`);
    if (toCollapse.length > 0) {
      setCollapsedSlots(new Set(toCollapse));
    }
  }, [groupedByUrgencyTier, navigationMemory, stateKey, setCollapsedSlots, setTierShowCount]);


  const loadingContent = showSkeleton ? (
    <>
      <span role="status" className="sr-only">Loading sessions...</span>
          {viewMode === "weekly" ? (
            /* Weekly View Skeleton */
            <div className="flex-1 bg-raised border-2 border-line rounded-lg overflow-hidden">
              {/* Day headers row */}
              <div className="grid border-b-2 border-line" style={{ gridTemplateColumns: "60px repeat(7, 1fr)" }}>
                <div className="p-2 bg-paper" />
                {[1,2,3,4,5,6,7].map(i => (
                  <div key={i} className="py-2 px-1.5 text-center bg-paper border-l border-line">
                    <div className="h-3 w-8 mx-auto bg-gray-300 dark:bg-gray-600 rounded animate-pulse mb-1" />
                    <div className="h-5 w-6 mx-auto bg-gray-400 dark:bg-gray-500 rounded animate-pulse" />
                  </div>
                ))}
              </div>
              {/* Grid body */}
              <div className="grid flex-1" style={{ gridTemplateColumns: "60px repeat(7, 1fr)", height: "calc(100% - 52px)" }}>
                {/* Time labels column */}
                <div className="bg-paper border-r border-line py-4">
                  {["10AM","11AM","12PM","1PM","2PM","3PM","4PM","5PM"].map(t => (
                    <div key={t} className="h-3 w-10 mx-auto bg-gray-300 dark:bg-gray-600 rounded animate-pulse mb-8" />
                  ))}
                </div>
                {/* Day columns */}
                {[1,2,3,4,5,6,7].map(d => (
                  <div key={d} className="border-l border-line relative p-1">
                    {d % 2 === 0 && (
                      <div className="absolute top-4 left-1 right-1 h-6 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                    )}
                    {d % 3 === 0 && (
                      <div className="absolute top-16 left-1 right-1 h-8 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : viewMode === "daily" ? (
            /* Daily View Skeleton */
            <div className="flex-1 flex flex-col gap-1 overflow-hidden">
              {/* Day Navigation Skeleton */}
              <div className="flex items-center justify-between gap-2 bg-paper border-2 border-line-strong rounded-lg px-3 py-1.5">
                <div className="h-7 w-16 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                <div className="flex items-center gap-2">
                  <div className="h-7 w-16 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                  <div className="h-7 w-28 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                  <div className="h-5 w-40 bg-gray-300 dark:bg-gray-600 rounded animate-pulse hidden sm:block" />
                </div>
                <div className="h-7 w-16 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
              </div>

              {/* Grid Skeleton */}
              <div className="flex-1 bg-raised border-2 border-line rounded-lg overflow-hidden">
                {/* Tutor headers row - 1 expanded + 3 collapsed */}
                <div className="grid border-b-2 border-line" style={{ gridTemplateColumns: "60px 1fr 36px 36px 36px" }}>
                  <div className="p-1.5 bg-paper border-r border-line">
                    <div className="h-3 w-8 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                  </div>
                  {/* Expanded tutor header */}
                  <div className="py-1 px-1.5 text-center bg-paper border-r border-line">
                    <div className="h-3 w-20 mx-auto bg-gray-300 dark:bg-gray-600 rounded animate-pulse mb-1" />
                    <div className="h-3 w-16 mx-auto bg-line-strong/50 rounded animate-pulse" />
                  </div>
                  {/* Collapsed tutor headers */}
                  {[1, 2, 3].map(i => (
                    <div key={i} className={cn(
                      "py-1 px-0.5 border-r last:border-r-0 border-line",
                      i % 2 === 1 ? "bg-[#f5ede3] dark:bg-[#181510]" : "bg-paper"
                    )}>
                      <div className="h-full flex items-center justify-center">
                        <div className="h-8 w-2 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                      </div>
                    </div>
                  ))}
                </div>
                {/* Grid body */}
                <div className="grid flex-1" style={{ gridTemplateColumns: "60px 1fr 36px 36px 36px", height: "calc(100% - 40px)" }}>
                  {/* Time labels column */}
                  <div className="bg-paper border-r border-line py-4">
                    {["10:00","11:00","12:00","13:00","14:00","15:00","16:00","17:00"].map(t => (
                      <div key={t} className="h-3 w-10 mx-auto bg-gray-300 dark:bg-gray-600 rounded animate-pulse mb-8" />
                    ))}
                  </div>
                  {/* Expanded tutor column with session placeholders */}
                  <div className="border-r border-line relative p-1">
                    <div className="absolute top-8 left-1 right-1 h-12 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                    <div className="absolute top-28 left-1 right-1 h-10 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                    <div className="absolute top-48 left-1 right-1 h-14 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                  </div>
                  {/* Collapsed tutor columns */}
                  {[1, 2, 3].map(i => (
                    <div key={i} className={cn(
                      "border-r last:border-r-0 border-line",
                      i % 2 === 1 ? "bg-paper dark:bg-canvas" : ""
                    )} />
                  ))}
                </div>
              </div>
            </div>
          ) : viewMode === "monthly" ? (
            /* Monthly View Skeleton */
            <div className="flex-1 flex flex-col gap-1 overflow-hidden">
              {/* Month Navigation Skeleton */}
              <div className="flex items-center justify-between gap-2 bg-paper border-2 border-line-strong rounded-lg px-3 py-1.5">
                <div className="h-7 w-16 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                <div className="flex items-center gap-2">
                  <div className="h-7 w-16 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                  <div className="h-5 w-32 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                </div>
                <div className="h-7 w-16 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
              </div>

              {/* Calendar Grid Skeleton */}
              <div className="flex-1 bg-raised border-2 border-line rounded-lg overflow-hidden">
                {/* Weekday Headers */}
                <div className="grid grid-cols-7 border-b-2 border-line">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
                    <div
                      key={day}
                      className={cn(
                        "py-1.5 px-1 text-center bg-paper",
                        i > 0 && "border-l border-line"
                      )}
                    >
                      <div className="h-3 w-8 mx-auto bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                    </div>
                  ))}
                </div>
                {/* Calendar Days Grid - 6 rows */}
                <div className="grid grid-cols-7 auto-rows-fr" style={{ minHeight: isMobile ? "400px" : "500px" }}>
                  {Array.from({ length: 42 }).map((_, i) => (
                    <div
                      key={i}
                      className={cn(
                        "p-1.5 border-b border-line",
                        i % 7 !== 0 && "border-l",
                        (i < 3 || i > 30) && "opacity-40"
                      )}
                    >
                      {/* Day number */}
                      <div className="h-4 w-4 bg-gray-300 dark:bg-gray-600 rounded animate-pulse mb-1" />
                      {/* Tutor workload placeholders - show on some cells */}
                      {i % 4 === 0 && i >= 3 && i <= 30 && (
                        <div className="space-y-0.5">
                          <div className="h-2.5 w-12 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                          <div className="h-2.5 w-10 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                        </div>
                      )}
                      {/* Load bar placeholder */}
                      {i % 3 === 0 && i >= 3 && i <= 30 && (
                        <div className="absolute bottom-1 left-1 right-1">
                          <div className="h-1 w-full bg-gray-200 dark:bg-gray-700 rounded-full animate-pulse" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* List View Skeleton */
            <AnimatePresence>
              {[1, 2, 3].map((i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, x: -30 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{
                    delay: i * 0.1,
                    duration: 0.4,
                    ease: [0.38, 1.21, 0.22, 1.00]
                  }}
                >
                  {/* Time slot header skeleton */}
                  <div className="flex items-center gap-2 px-3 py-2 border-b-2 border-accent-ink/50 mb-2">
                    <div className="w-6 h-6 bg-accent-ink/20 rounded animate-pulse" />
                    <div className="flex-1 flex items-center sm:justify-center gap-2">
                      <div className="w-6 h-6 bg-accent-ink/30 rounded-full animate-pulse" />
                      <div className="h-5 w-24 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                    </div>
                    <div className="h-5 w-16 bg-amber-200 dark:bg-amber-800 rounded-full animate-pulse" />
                  </div>
                  {/* Session card skeletons */}
                  <div className="ml-0 sm:ml-4 space-y-2">
                    {[1, 2].map((j) => (
                      <div key={j} className={cn(
                        "flex rounded-lg overflow-hidden bg-raised border border-line",
                        !isMobile && "paper-texture"
                      )}>
                        <div className="flex-1 p-2 sm:p-3 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <div className="h-4 w-14 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                            <div className="h-5 w-28 bg-gray-300 dark:bg-gray-600 rounded animate-pulse" />
                            <div className="h-4 w-10 bg-green-200 dark:bg-green-900 rounded animate-pulse hidden sm:block" />
                          </div>
                          <div className="h-3 w-20 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                          {/* Action buttons skeleton */}
                          <div className="mt-1.5 mx-2 sm:mx-3 pt-1.5 flex gap-1.5">
                            <div className="h-5 w-12 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                            <div className="h-5 w-12 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
                            <div className="h-5 w-14 bg-gray-200 dark:bg-gray-700 rounded animate-pulse hidden sm:block" />
                          </div>
                        </div>
                        <div className="w-8 sm:w-10 bg-gray-300 dark:bg-gray-600 animate-pulse" />
                      </div>
                    ))}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          )}
    </>
  ) : null;

  const loadErrorContent = showLoadError ? (
    <div className="flex flex-1 items-center justify-center p-8">
      <StickyNote variant="pink" size="lg" showTape={true}>
        <div className="text-center">
          <p className="text-lg font-bold text-red-600 dark:text-red-400 mb-2">Oops!</p>
          <p className="text-sm text-gray-900 dark:text-gray-100">Error: {error instanceof Error ? error.message : "Failed to load sessions"}</p>
          {nativeMode && <Button className="mt-3" loading={sessionsValidating} onClick={() => { void mutateSessions(); }}>Try again</Button> }
        </div>
      </StickyNote>
    </div>
  ) : null;

  const showSessionCount = !loading && !error && countableSessionCount > 0;
  const defaultTutorFilter = roleViewMode === "my-view" ? effectiveUserId : "";
  const hasToolbarFilters = !!effectiveStatusFilter || tutorFilter !== defaultTutorFilter || isSummerFilterActive(effectiveSummerFilter);
  const resetToolbarFilters = (event: React.MouseEvent<HTMLButtonElement>) => {
    const control = event.currentTarget.closest("[data-native-session-filters]")?.querySelector<HTMLElement>('[role="combobox"], select');
    setStatusFilter("");
    setTutorFilter(defaultTutorFilter);
    setSummerFilter(EMPTY_SUMMER_FILTER);
    requestAnimationFrame(() => { if (control?.isConnected) control.focus({ preventScroll: true }); });
  };

  // The toolbar stays mounted when the results change layout or reload.
  const toolbarContent = (
    <PageHeader
      icon={Calendar}
      // The name has always been left off on phones, where the toolbar needs
      // the room, but screen readers still hear it.
      title={<span className="max-sm:sr-only">Sessions</span>}
      titleExtra={
        <span className="inline-flex w-8 shrink-0 justify-center">
          {showSessionCount && (
            <span data-native-session-count className="min-w-[16px] h-4 px-1 inline-flex items-center justify-center text-[10px] font-bold rounded-full bg-primary text-primary-foreground">
              {countableSessionCount}<span className="sr-only"> {countableSessionCount === 1 ? "session" : "sessions"}</span>
            </span>
          )}
        </span>
      }
      className="pb-1.5 sm:pb-2"
    >

      {/* View switcher. Hidden only in the pending make-ups view, which has to
          stay a list. The after-a-last-day view opens on the week grid, and the
          switcher is what says so and lets you move off it. */}
      {!isPendingMakeupsView && (
        <>
          <div className="h-6 w-px bg-line hidden sm:block" />
          <NativeSessionsViewSwitcher currentView={viewMode} onViewChange={setViewMode} />
        </>
      )}

      {/* Filters — status and tutor apply in every view */}
      <div className="h-6 w-px bg-line hidden sm:block" />

      {/* Date Picker (list view only; the other views carry their own navigation).
          The pending make-ups window is fixed at 120 days, so no date to pick. */}
      {viewMode === "list" && !isDatelessView && (
        <div data-native-session-date className="flex items-center gap-2">
          <div className="flex items-center">
            <IconButton label="The day before" icon={ChevronLeft} onClick={() => shiftDay(-1)} className="max-sm:h-10 max-sm:w-10" />
            <DatePickerPopover selectedDate={selectedDate} onSelect={setSelectedDate} />
            <IconButton label="The day after" icon={ChevronRight} onClick={() => shiftDay(1)} className="max-sm:h-10 max-sm:w-10" />
          </div>
          {/* Today button - only show when not on today */}
          {!isTodaySelected && (
            <Button size="sm" onClick={() => setSelectedDate(new Date())}>
              Today
            </Button>
          )}
          {/* Jump to the current time slot - today only, while lessons remain */}
          {nowPosition && (
            <Button
              size="sm"
              onClick={() => scrollToSlot(nowPosition.timeSlot)}
              title="Jump to the current time slot"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />
              Now
            </Button>
          )}
        </div>
      )}

      {/* The filters and the select-all control wrap as one group. On their
          own, the select-all control was the piece left over when a narrow
          phone ran out of room, so it sat alone on a third row at the left
          edge, and its menu (which opens leftward from the control's right
          edge) ran off the screen. Kept together, the tutor dropdown narrows
          to make room instead, and the control stays at the right end of the
          row where its menu has space to open. */}
      <div data-native-session-filters className="flex min-w-0 flex-auto items-center gap-x-2.5">
      {/* Compact Status Filter with color indicators. Hidden in the pending
          make-ups view, where the mode pins the status set and the dropdown
          would sit there inert. */}
      {!isPendingMakeupsView && (
        <StatusFilterDropdown value={statusFilter} onChange={setStatusFilter} compactDefaultLabel={nativeMode === "motion"} />
      )}

      {/* Compact Tutor Filter — kept everywhere, including the pending make-ups
          view, where it still narrows the fetch */}
      <Select
        value={tutorFilter}
        onChange={(e) => setTutorFilter(e.target.value)}
        aria-label="Tutor"
        data-native-filter-active={nativeMode === "motion" && tutorFilter !== defaultTutorFilter || undefined}
        title={nativeMode === "motion" ? tutorOptions.find(tutor => String(tutor.id) === tutorFilter)?.tutor_name || "All tutors" : undefined}
        className="font-medium max-w-[min(16rem,60vw)] sm:max-w-none truncate"
      >
        <option value="">{nativeMode === "motion" ? "All tutors" : "Tutor"}</option>
        <TutorOptions tutors={tutorOptions} location={selectedLocation} />
      </Select>

      {/* Summer class filter — every view; hides itself outside the course period */}
      {!isPendingMakeupsView && (
        <SummerFilterPopover
          value={summerFilter}
          onChange={setSummerFilter}
          options={summerFilterOptions}
          matchCount={sessions.length}
          totalCount={statusFilteredSessions.length}
        />
      )}

      <div className="flex-1" />

      <div data-native-session-selection className="flex shrink-0 items-center gap-1">
      {nativeMode === "motion" && hasToolbarFilters && (
        <button type="button" data-native-session-reset aria-label="Reset session filters"
          title={`Reset filters for ${roleViewMode === "my-view" ? "My view" : "Centre view"}`}
          onClick={resetToolbarFilters}>Reset</button>
      )}
      {/* Select All checkbox with dropdown (list view only). Every attendance
          bulk action needs a Scheduled, Trial or Make-up Class row, which no
          pending make-up is, so the control has nothing to offer there. */}
      {viewMode === "list" && !isPendingMakeupsView && sessions.length > 0 && (
        <div className="relative flex-shrink-0">
          <div className="flex items-center">
            <button
              type="button"
              onClick={toggleSelectAll}
              aria-label="Select all sessions"
              role="checkbox"
              aria-checked={getGlobalSelectionState === "partial" ? "mixed" : getGlobalSelectionState === "all"}
              title="Select all sessions"
              className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
            >
              {getGlobalSelectionState === 'all' ? (
                <CheckSquare className="h-3.5 w-3.5 text-accent-ink" />
              ) : getGlobalSelectionState === 'partial' ? (
                <MinusSquare className="h-3.5 w-3.5 text-accent-ink" />
              ) : (
                <Square className="h-3.5 w-3.5" />
              )}
              {/* The word only shows on very wide screens: at 1440 the toolbar is
                  full, and it used to push this control onto a line of its own. */}
              <span className="hidden 2xl:inline">Select</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSelectDropdown(!showSelectDropdown)}
              aria-label="Session selection options"
              aria-expanded={showSelectDropdown}
              className="p-0.5 text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
              title="Selection options (Ctrl+A all, Ctrl+Shift+A cycle markable/attended)"
            >
              <ChevronDown className="h-3 w-3" />
            </button>
          </div>
          {showSelectDropdown && (
            <div className="absolute top-full right-0 mt-1 bg-paper shadow-lg rounded-md border border-line z-50 py-1 min-w-[160px]">
              <button
                onClick={() => { toggleSelectAll(); setShowSelectDropdown(false); }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-gray-700 dark:text-gray-300"
              >
                Select all
              </button>
              <button
                onClick={() => { selectMarkableOnly(); setShowSelectDropdown(false); }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-gray-700 dark:text-gray-300"
              >
                Select markable only
              </button>
              <button
                onClick={() => { selectAttendedOnly(); setShowSelectDropdown(false); }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-gray-700 dark:text-gray-300"
              >
                Select attended
              </button>
              {hasSelection && (
                <button
                  onClick={() => { clearSelection(); setShowSelectDropdown(false); }}
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-red-600 dark:text-red-400"
                >
                  Clear selection
                </button>
              )}
            </div>
          )}
        </div>
      )}
      </div>
      {viewMode === "list" && workspace.width >= 1400 && (
        <SessionLayoutControls compact={workspace.compact} columns={workspace.columns} dock={workspace.dock}
          showColumns={!tutorFilter && !isPendingMakeupsView && workspace.width >= 2200}
          onChange={workspace.save} />
      )}
      </div>
    </PageHeader>
  );

  const afterLastDayBanner = isAfterLastDayView ? (
    <AfterLastDayBanner
      total={sessions.length}
      leavers={overrun?.leavers ?? []}
      selectedTutorId={tutorFilter}
      onSelectTutor={setTutorFilter}
      onClear={() => setSpecialFilter("")}
    />
  ) : null;

  const listContent = isList && !showSkeleton && !showLoadError ? (
    <>
            {/* Special Filter Banner */}
            {isPendingMakeupsView && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                <div className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
                  <RefreshCw className="h-4 w-4" />
                  <span className="font-medium">Pending Make-ups</span>
                  <span className="text-amber-700 dark:text-amber-400">({sessions.length} total)</span>
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={includeMakeupHistory} onChange={event => setIncludeMakeupHistory(event.target.checked)} />Earlier years</label>
                  {/* Sort toggle */}
                  <Button
                    size="sm"
                    icon={ArrowUpDown}
                    onClick={() => {
                      setMakeupSort(prev => prev === 'most' ? 'least' : 'most');
                      setTierShowCount({});
                    }}
                  >
                    {makeupSort === 'most' ? 'Longest waiting' : 'Shortest waiting'}
                  </Button>
                  <Button variant="quiet" size="sm" icon={X} onClick={() => setSpecialFilter("")}>
                    Clear
                  </Button>
                </div>
              </div>
            )}

            {/* Bulk Action Bar - appears when selections exist */}
            {hasSelection && (
              <div ref={setBulkActionBarElement} className={cn(UNDER_TOOLBAR, "sticky z-25 bg-paper border-2 border-line-strong rounded-lg px-3 sm:px-4 py-2")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300">
                    {selectedIds.size} selected
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isAdmin && (
                      <Button size="sm" icon={UserPlus} onClick={() => setBulkTutorModalOpen(true)} disabled={bulkActionLoading !== null}>
                        Change tutor
                      </Button>
                    )}
                    {/* Attendance actions - conditional based on selected sessions */}
                    {bulkActionsAvailable.attended && (
                      <Button
                        size="sm"
                        icon={CheckCheck}
                        iconClassName={cn("text-green-700 dark:text-green-400", bulkActionLoading === 'attended' && "animate-pulse")}
                        onClick={handleBulkAttended}
                        disabled={bulkActionLoading !== null}
                        className={cn(bulkActionLoading === 'attended' && "cursor-wait")}
                        title="Mark all as attended"
                      >
                        <span className="hidden xs:inline">{bulkActionLoading === 'attended' ? '...' : 'Attended'}</span>
                      </Button>
                    )}
                    {bulkActionsAvailable.noShow && (
                      <Button
                        size="sm"
                        icon={UserX}
                        iconClassName={cn("text-red-600 dark:text-red-400", bulkActionLoading === 'no-show' && "animate-pulse")}
                        onClick={handleBulkNoShow}
                        disabled={bulkActionLoading !== null}
                        className={cn(bulkActionLoading === 'no-show' && "cursor-wait")}
                        title="Mark all as no show"
                      >
                        <span className="hidden xs:inline">{bulkActionLoading === 'no-show' ? '...' : 'No show'}</span>
                      </Button>
                    )}
                    {bulkActionsAvailable.reschedule && (
                      <Button
                        size="sm"
                        icon={CalendarClock}
                        iconClassName={cn("text-orange-700 dark:text-orange-400", bulkActionLoading === 'reschedule' && "animate-pulse")}
                        onClick={handleBulkReschedule}
                        disabled={bulkActionLoading !== null}
                        className={cn(bulkActionLoading === 'reschedule' && "cursor-wait")}
                        title="Mark all as rescheduled"
                      >
                        <span className="hidden xs:inline">{bulkActionLoading === 'reschedule' ? '...' : 'Reschedule'}</span>
                      </Button>
                    )}
                    {bulkActionsAvailable.sickLeave && (
                      <Button
                        size="sm"
                        icon={Ambulance}
                        iconClassName={cn("text-orange-700 dark:text-orange-400", bulkActionLoading === 'sick-leave' && "animate-pulse")}
                        onClick={handleBulkSickLeave}
                        disabled={bulkActionLoading !== null}
                        className={cn(bulkActionLoading === 'sick-leave' && "cursor-wait")}
                        title="Mark all as sick leave"
                      >
                        <span className="hidden xs:inline">{bulkActionLoading === 'sick-leave' ? '...' : 'Sick'}</span>
                      </Button>
                    )}
                    {bulkActionsAvailable.weatherCancelled && (
                      <Button
                        size="sm"
                        icon={CloudRain}
                        iconClassName={cn("text-orange-700 dark:text-orange-400", bulkActionLoading === 'weather-cancelled' && "animate-pulse")}
                        onClick={handleBulkWeatherCancelled}
                        disabled={bulkActionLoading !== null}
                        className={cn(bulkActionLoading === 'weather-cancelled' && "cursor-wait")}
                        title="Mark all as weather cancelled"
                      >
                        <span className="hidden xs:inline">{bulkActionLoading === 'weather-cancelled' ? '...' : 'Weather'}</span>
                      </Button>
                    )}
                    {/* Exercise actions - always visible */}
                    <ExerciseDropdownButton
                      exerciseType="CW"
                      onAssign={() => setBulkExerciseType("CW")}
                      onDownload={() => handleBulkDownloadExercises('CW')}
                      onPrint={() => handleBulkPrintExercises('CW')}
                      hasExercises={selectedHaveCW}
                      isProcessing={bulkExerciseProcessing === 'CW'}
                    />
                    <ExerciseDropdownButton
                      exerciseType="HW"
                      onAssign={() => setBulkExerciseType("HW")}
                      onDownload={() => handleBulkDownloadExercises('HW')}
                      onPrint={() => handleBulkPrintExercises('HW')}
                      hasExercises={selectedHaveHW}
                      isProcessing={bulkExerciseProcessing === 'HW'}
                    />
                    {/* Rate button - always visible */}
                    <Button size="sm" icon={MessageSquarePlus} onClick={() => setBulkRateModalOpen(true)} title="Rate selected sessions (R)">
                      <span className="hidden xs:inline">Rate</span>
                    </Button>
                    {/* Clear button - always visible */}
                    <Button variant="quiet" size="sm" icon={X} onClick={clearSelection}>
                      <span className="hidden xs:inline">Clear</span>
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <NativeSessionResults date={selectedDateString} filterKey={`${statusFilter}|${tutorFilter}|${selectedLocation}|${JSON.stringify(encodeSummerFilter(summerFilter))}`} ready={!error && !loading && !sessionsValidating}>
            {error ? <NativeRequestError label="Couldn’t load sessions" retry={() => { void mutateSessions(); }} loading={sessionsValidating} /> : loading ? <div role="status" className="flex min-h-40 items-center justify-center gap-2 text-sm text-ink-subtle"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Loading sessions...</div> : (<>
            {/* List view content */}
            {(groupedByUrgencyTier ? groupedByUrgencyTier.length === 0 : groupedSessions.length === 0) ? (
              <div className="flex justify-center py-12">
                <StickyNote variant="yellow" size="lg" showTape={true} className="desk-shadow-medium">
                  <div className="text-center">
                    <Clock className="h-12 w-12 mx-auto mb-4 text-gray-700 dark:text-gray-300" />
                    <p className="text-lg font-bold text-gray-900 dark:text-gray-100 mb-2">No sessions found</p>
                    {isPendingMakeupsView ? (
                      <p className="text-sm text-gray-700 dark:text-gray-300">
                        No pending makeups match these filters.
                      </p>
                    ) : isAfterLastDayView ? (
                      <p className="text-sm text-gray-700 dark:text-gray-300">
                        Nothing on this list is still booked past a last working day.
                        Clear the filter above to go back to the ordinary timetable.
                      </p>
                    ) : isSummerFilterActive(effectiveSummerFilter) ? (
                      <>
                        <p className="text-sm text-gray-700 dark:text-gray-300">
                          No summer classes match the grade, type and lesson you picked
                        </p>
                        <Button size="sm" icon={X} onClick={() => setSummerFilter(EMPTY_SUMMER_FILTER)} className="mt-3">
                          Clear summer filter
                        </Button>
                      </>
                    ) : (
                      <p className="text-sm text-gray-700 dark:text-gray-300">
                        Try selecting a different date or adjusting your filters
                      </p>
                    )}
                  </div>
                </StickyNote>
              </div>
            ) : groupedByUrgencyTier ? (
              /* Pending Make-ups View: Grouped by Urgency Tier */
              <>
                {groupedByUrgencyTier.map(([tier, tierSessions], groupIndex) => {
                  const tierKey = `tier-${tier}`;
                  const isCollapsed = collapsedSlots.has(tierKey);
                  const tierConfig = {
                    overdue: {
                      label: 'Waiting 60+ days',
                      icon: <XCircle className="h-4 w-4 sm:h-5 sm:w-5 text-white" />,
                      bgColor: 'bg-purple-600 dark:bg-purple-500',
                      badgeBg: 'bg-purple-100 dark:bg-purple-900',
                      badgeText: 'text-purple-900 dark:text-purple-100',
                      badgeBorder: 'border-purple-600 dark:border-purple-500',
                    },
                    critical: {
                      label: 'Waiting 45-59 days',
                      icon: <AlertTriangle className="h-4 w-4 sm:h-5 sm:w-5 text-white" />,
                      bgColor: 'bg-red-500 dark:bg-red-600',
                      badgeBg: 'bg-red-100 dark:bg-red-900',
                      badgeText: 'text-red-900 dark:text-red-100',
                      badgeBorder: 'border-red-500 dark:border-red-600',
                    },
                    warning: {
                      label: 'Waiting 30-44 days',
                      icon: <AlertCircle className="h-4 w-4 sm:h-5 sm:w-5 text-white" />,
                      bgColor: 'bg-orange-500 dark:bg-orange-600',
                      badgeBg: 'bg-orange-100 dark:bg-orange-900',
                      badgeText: 'text-orange-900 dark:text-orange-100',
                      badgeBorder: 'border-orange-500 dark:border-orange-600',
                    },
                    ok: {
                      label: 'Waiting 0-29 days',
                      icon: <Clock className="h-4 w-4 sm:h-5 sm:w-5 text-white" />,
                      bgColor: 'bg-gray-400 dark:bg-gray-500',
                      badgeBg: 'bg-gray-100 dark:bg-gray-800',
                      badgeText: 'text-gray-900 dark:text-gray-100',
                      badgeBorder: 'border-gray-400 dark:border-gray-500',
                    },
                  }[tier as 'overdue' | 'critical' | 'warning' | 'ok'];
                  return (
                    <React.Fragment key={tierKey}>
                      {/* Tier Header */}
                      <div className={cn(UNDER_BARS, "sticky z-20 mb-4")}>
                        <h3 className="surface-bar relative border-b-2 border-accent-ink/50 hover:border-accent-ink transition-colors">
                          <button type="button" aria-expanded={!isCollapsed} aria-controls={`session-group-${tierKey}`}
                            onClick={() => toggleSlot(tierKey)}
                            className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-3 text-start focus-visible:outline-offset-[-2px]">
                            <span className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                              <span aria-hidden="true" className={cn("p-2 rounded-full", tierConfig.bgColor)}>
                                {tierConfig.icon}
                              </span>
                              <span className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100">
                                {tierConfig.label}
                              </span>
                              <span aria-hidden="true" className="flex-shrink-0">
                                {isCollapsed
                                  ? <ChevronDown className="h-5 w-5 text-gray-500 dark:text-gray-400" />
                                  : <ChevronUp className="h-5 w-5 text-gray-500 dark:text-gray-400" />}
                              </span>
                            </span>
                            <span className={cn("px-3 py-1 rounded-full border-2 font-bold text-xs sm:text-sm flex-shrink-0", tierConfig.badgeBg, tierConfig.badgeText, tierConfig.badgeBorder)}>
                              {tierSessions.length} session{tierSessions.length !== 1 ? 's' : ''}{isCollapsed ? '' : (() => {
                                const shown = tierShowCount[tierKey] || TIER_PAGE_SIZE;
                                return shown < tierSessions.length ? ` (showing ${shown})` : '';
                              })()}
                            </span>
                          </button>
                        </h3>
                      </div>

                      {/* Session Cards for this tier */}
                      <div id={`session-group-${tierKey}`} inert={isCollapsed}>
                      <AnimatePresence initial={false}>
                        {!isCollapsed && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
                            className="overflow-hidden"
                          >
                            <div className="space-y-2 ml-0 sm:ml-4 p-1">
                              {(() => {
                                const showCount = tierShowCount[tierKey] || TIER_PAGE_SIZE;
                                const visibleSessions = tierSessions.slice(0, showCount);
                                const hasMore = tierSessions.length > showCount;
                                return (<>
                              {visibleSessions.map((session, sessionIndex) => {
                                const displayStatus = getDisplayStatus(session);
                                const statusConfig = getSessionStatusConfig(displayStatus);
                                const StatusIcon = statusConfig.Icon;
                                const sessionDate = new Date(session.session_date + 'T00:00:00');
                                const dateStr = sessionDate.toLocaleDateString('en-US', {
                                  weekday: 'short',
                                  month: 'short',
                                  day: 'numeric'
                                });
                                const isCancelledEnrollment = session.enrollment_payment_status === 'Cancelled';
                                const urgency = getSessionUrgency(session);
                                const isSuperAdmin = effectiveRole === "Super Admin";
                                const isOverdue = urgency.daysOld > 60;
                                const canScheduleMakeup = session.makeup_eligibility ? session.makeup_eligibility.can_book : !isOverdue || isSuperAdmin || session.extension_request_status === 'Approved';
                                const urgencyBadgeConfig = {
                                  overdue: { bg: 'bg-purple-100 dark:bg-purple-900/40', text: 'text-purple-700 dark:text-purple-300', border: 'border-purple-300 dark:border-purple-700' },
                                  critical: { bg: 'bg-red-100 dark:bg-red-900/40', text: 'text-red-700 dark:text-red-300', border: 'border-red-300 dark:border-red-700' },
                                  warning: { bg: 'bg-orange-100 dark:bg-orange-900/40', text: 'text-orange-700 dark:text-orange-300', border: 'border-orange-300 dark:border-orange-700' },
                                  ok: { bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-600 dark:text-gray-400', border: 'border-gray-300 dark:border-gray-600' },
                                }[urgency.tier];
                                return (
                                  <motion.div
                                    key={session.id}
                                    initial={nativeMode === "motion" ? false : { opacity: 0, x: -20 }}
                                    animate={{ opacity: isCancelledEnrollment ? 0.5 : 1, x: 0 }}
                                    transition={{
                                      delay: isMobile || seenSlotsRef.current.has(tierKey) ? 0 : Math.min(groupIndex * 0.03 + sessionIndex * 0.02, 0.2),
                                      duration: 0.2,
                                      ease: "easeOut"
                                    }}
                                    onClick={(e) => handleCardClick(session, e)}
                              data-native-session-row
                              tabIndex={-1}
                                    title="Click for quick view"
                                    ref={(el) => {
                                      if (el) cardRefsMap.current.set(session.id, el);
                                      else cardRefsMap.current.delete(session.id);
                                    }}
                                    className={cn(
                                      "relative rounded-lg cursor-pointer transition-colors overflow-hidden flex border border-line hover:border-line-strong",
                                      statusConfig.bgTint,
                                      // Only the keyboard focus outline: nothing in this
                                      // view can be selected.
                                      focusedSessionId === session.id && "outline outline-2 outline-accent-ink"
                                    )}
                                  >
                                    {/* Main content */}
                                    <div data-session-row-body className="flex-1 p-2 sm:p-3 min-w-0">
                                      <div className="flex items-start justify-between gap-2">
                                        <div data-native-session-identity className="space-y-1 flex-1 min-w-0">
                                          {/* Student name + badges */}
                                          <div className="flex items-center gap-1.5 flex-wrap" style={{ opacity: statusConfig.opacity ?? 1 }}>
                                            <span className="text-xs text-gray-500 dark:text-gray-400 flex-shrink-0">
                                              {selectedLocation === "All Locations" && session.location && `${session.location}-`}{session.school_student_id}
                                            </span>
                                            <button type="button" data-session-open aria-haspopup={docked ? undefined : "dialog"}
                                              aria-label={`Open session for ${session.student_name}`}
                                              onClick={(e) => { e.stopPropagation(); handleCardClick(session, e); }}
                                              className="truncate rounded-sm text-start text-sm font-bold text-foreground hover:underline">
                                              {session.student_name}
                                            </button>
                                            <SessionLessonBadge session={session} size="xs" />
                                            {session.grade && (
                                              <GradeBadge className="text-[11px] px-1 py-0.5 rounded text-gray-800 whitespace-nowrap hidden sm:inline flex-shrink-0" grade={session.grade} langStream={session.lang_stream} />
                                            )}
                                          </div>

                                          {/* Date + Time Slot + Urgency badge */}
                                          <div className="flex items-center gap-2 flex-wrap" style={{ opacity: statusConfig.opacity ?? 1 }}>
                                            <span className="text-sm font-semibold text-accent-ink">
                                              {session.root_original_session_date && session.root_original_session_date !== session.session_date ? (
                                                <>
                                                  {new Date(session.root_original_session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                                                  <span className="text-gray-500 dark:text-gray-400 mx-1">&rarr;</span>
                                                  {dateStr}
                                                </>
                                              ) : dateStr}
                                            </span>
                                            <span className="text-xs text-gray-500 dark:text-gray-400">
                                              {session.time_slot}
                                            </span>
                                            {/* Urgency badge */}
                                            <span className={cn("text-[11px] font-bold px-1.5 py-0.5 rounded border flex-shrink-0", urgencyBadgeConfig.bg, urgencyBadgeConfig.text, urgencyBadgeConfig.border)}>
                                              {urgency.daysOld}d old
                                            </span>
                                            {session.makeup_eligibility ? <MakeupEligibilityNotice eligibility={session.makeup_eligibility} compact /> : <>
                                            <span className={cn("text-[11px] px-1.5 py-0.5 rounded flex-shrink-0",
                                              urgency.daysRemaining <= 0 ? "bg-red-200 dark:bg-red-900/60 text-red-800 dark:text-red-200 font-bold" :
                                              urgency.daysRemaining <= 15 ? "text-red-600 dark:text-red-400" :
                                              "text-gray-500 dark:text-gray-400"
                                            )}>
                                              {urgency.daysRemaining <= 0 ? 'Overdue' : `${urgency.daysRemaining}d left`}
                                            </span>
                                            </>}
                                            {session.extension_request_id && (
                                              <span title={`Extension ${session.extension_request_status}`} role="img" aria-label={`Extension ${session.extension_request_status?.toLowerCase()}`}><Clock className="h-3.5 w-3.5 text-amber-700 flex-shrink-0" /></span>
                                            )}
                                          </div>

                                          {/* Action buttons */}
                                          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                            <Button
                                              size="sm"
                                              icon={CalendarPlus}
                                              onClick={() => canScheduleMakeup && setMakeupModalSession(session)}
                                              disabled={!canScheduleMakeup}
                                              title={!canScheduleMakeup ? session.makeup_eligibility?.reason || "Exceeds 60-day makeup limit" : "Schedule Make-up"}
                                            >
                                              <span className="hidden sm:inline">Make-up</span>
                                            </Button>
                                          </div>
                                        </div>

                                        {/* Right side - Status + Tutor */}
                                        <div className="flex flex-col items-end gap-0.5 flex-shrink-0 text-right" style={{ opacity: statusConfig.opacity ?? 1 }}>
                                          <p className={cn("text-sm font-medium truncate max-w-[80px] sm:max-w-none", statusConfig.textClass)}>
                                            {displayStatus}
                                          </p>
                                          {session.tutor_name && (
                                            <p className="text-xs text-gray-600 dark:text-gray-400">
                                              <TutorLink tutorId={session.tutor_id} tutorName={session.tutor_name} />
                                            </p>
                                          )}
                                          <HomeworkCheckBadge
                                            sessionId={session.id}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleCardClick(session, e);
                                            }}
                                          />
                                        </div>
                                      </div>
                                    </div>

                                    {/* Status color strip with icon */}
                                    <div className={cn("w-10 sm:w-12 flex-shrink-0 flex items-center justify-center rounded-r-lg", statusConfig.stripClass)} style={{ opacity: statusConfig.opacity ?? 1 }}>
                                      {loadingSessionActions.has(session.id) ? (
                                        <div className={cn("w-5 h-5 sm:w-6 sm:h-6 border-2 border-current border-t-transparent rounded-full animate-spin", statusConfig.stripIconClass)} />
                                      ) : (
                                        <StatusIcon className={cn("h-5 w-5 sm:h-6 sm:w-6", statusConfig.stripIconClass)} />
                                      )}
                                    </div>
                                  </motion.div>
                                );
                              })}
                              {hasMore && (
                                <Button
                                  variant="quiet"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setTierShowCount(prev => ({
                                      ...prev,
                                      [tierKey]: (prev[tierKey] || TIER_PAGE_SIZE) + TIER_PAGE_SIZE
                                    }));
                                  }}
                                  className="w-full"
                                >
                                  Show {Math.min(TIER_PAGE_SIZE, tierSessions.length - showCount)} more ({tierSessions.length - showCount} remaining)
                                </Button>
                              )}
                              </>);
                              })()}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      </div>
                    </React.Fragment>
                  );
                })}
              </>
            ) : (
              /* Normal View: grouped by time slot, and by date as well when the
                 list covers more than one day */
              <>
                {groupedSessions.map((group, groupIndex) => {
                  const { key: slotKey, date: groupDate, timeSlot, sessions: sessionsInSlot } = group;
                  const copyText = formatCompactDateTimeSlot(new Date(groupDate + 'T00:00:00'), timeSlot);
                  const isCurrentSlot = nowPosition?.kind === "during" && nowPosition.timeSlot === timeSlot;
                  // The first group of a day carries that day's heading, and the
                  // count beside it covers the whole day rather than this one slot.
                  const showDayHeading = listShowsDates && group.isFirstOfDate;
                  const isCollapsed = collapsedSlots.has(slotKey);
                  const slotSelection = getSlotSelectionState(sessionsInSlot);
                  return (
                  <React.Fragment key={slotKey}>
                    {/* Current-time divider (shown in the gap before the next slot) */}
                    {nowPosition?.kind === "before" && nowPosition.timeSlot === timeSlot && (
                      <NowDivider nowMinutes={nowMinutes} />
                    )}

                    {/* The day this block of sessions belongs to. Only a list that
                        covers more than one day shows it, because everywhere else
                        the date picker in the toolbar has already said it. */}
                    {showDayHeading && (
                      <div className="mt-2 flex items-center gap-2 border-b border-line px-3 py-1.5">
                        <CalendarDays aria-hidden="true" className="h-4 w-4 text-accent-ink" />
                        <h2 className="text-sm font-bold text-foreground">{formatWeekdayLong(groupDate)}</h2>
                        <span className="text-xs text-ink-subtle">
                          {plural(countableByDate.get(groupDate) ?? 0, "session")}
                        </span>
                      </div>
                    )}

                    {/* Non-sticky wrapper carries the scroll anchor: a stuck header's
                        own rect already sits at the scroll target, which made
                        scrollIntoView a no-op when jumping back up to it.
                        scrollMarginTop keeps anchored scrolls clear of the sticky toolbar. */}
                    <div id={`slot-${slotKey}`} className={cn(UNDER_BARS, "flex flex-col gap-2 sm:gap-3")}>
                    {/* Time slot header, a ruled heading over its sessions (click to collapse).
                        surface-bar gives it the page's own background, or a paper
                        strip on the wood desk, so the cards scrolling under it stay hidden. */}
                    {/* Outer div is clean sticky container; inner div has visual effects */}
                    <div className={cn(UNDER_BARS, "sticky mb-2", slotDropdownOpen === slotKey ? "z-50" : "z-20")}>
                      <div
                        data-native-lesson-slot
                        className="surface-bar relative border-b-2 border-accent-ink/50 hover:border-accent-ink px-3 py-2 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          {/* Slot selection checkbox with dropdown */}
                          <div className="relative flex items-center">
                            <button
                              type="button"
                              onClick={(e) => toggleSlotSelection(sessionsInSlot, e)}
                              role="checkbox"
                              aria-checked={slotSelection === "partial" ? "mixed" : slotSelection === "all"}
                              aria-label={`Select all sessions in ${timeSlot}`}
                              className="p-1 hover:bg-primary/10 rounded transition-colors"
                              title={`Select all sessions in ${timeSlot}`}
                            >
                              {(() => {
                                if (slotSelection === 'all') return <CheckSquare className="h-4 w-4 sm:h-5 sm:w-5 text-accent-ink" />;
                                if (slotSelection === 'partial') return <MinusSquare className="h-4 w-4 sm:h-5 sm:w-5 text-accent-ink" />;
                                return <Square className="h-4 w-4 sm:h-5 sm:w-5 text-gray-500 dark:text-gray-400" />;
                              })()}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setSlotDropdownOpen(slotDropdownOpen === slotKey ? null : slotKey); }}
                              aria-label={`Selection options for ${timeSlot}`}
                              aria-expanded={slotDropdownOpen === slotKey}
                              className="p-0.5 text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
                              title="Selection options (Ctrl+Shift+A cycle markable/attended when focused)"
                            >
                              <ChevronDown className="h-3 w-3" />
                            </button>
                            {slotDropdownOpen === slotKey && (
                              <div className="absolute top-full left-0 mt-1 bg-paper shadow-lg rounded-md border border-line z-[100] py-1 min-w-[160px]">
                                <button
                                  onClick={(e) => { e.stopPropagation(); toggleSlotSelection(sessionsInSlot, e); setSlotDropdownOpen(null); }}
                                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-gray-700 dark:text-gray-300"
                                >
                                  Select all in slot
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); selectMarkableInSlot(sessionsInSlot); setSlotDropdownOpen(null); }}
                                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-gray-700 dark:text-gray-300"
                                >
                                  Select markable only
                                </button>
                                <button
                                  onClick={(e) => { e.stopPropagation(); selectAttendedInSlot(sessionsInSlot); setSlotDropdownOpen(null); }}
                                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-tint text-gray-700 dark:text-gray-300"
                                >
                                  Select attended in slot
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Center: time slot label */}
                          <div className={cn("flex-1 flex items-center gap-1 sm:gap-2", workspace.width < 1400 && "sm:justify-center")}>
                            <h3 className="text-base font-semibold text-foreground sm:text-lg">
                              <button type="button" aria-expanded={!isCollapsed} aria-controls={`session-group-${slotKey}`}
                                onClick={() => toggleSlot(slotKey)}
                                className="flex min-h-8 items-center gap-1 whitespace-nowrap rounded-md hover:bg-tint sm:gap-2">
                                <Clock aria-hidden="true" className="h-5 w-5 rounded-full bg-primary p-1 text-primary-foreground sm:h-6 sm:w-6" />
                                {listShowsDates ? `${formatWeekdayShort(groupDate)}, ${timeSlot}` : timeSlot}
                                {isCollapsed
                                  ? <ChevronDown aria-hidden="true" className="h-4 w-4 text-ink-subtle" />
                                  : <ChevronUp aria-hidden="true" className="h-4 w-4 text-ink-subtle" />}
                              </button>
                            </h3>
                            {isCurrentSlot && <NowChip />}
                            <IconButton
                              size="sm"
                              label="Copy the date and time slot"
                              icon={copiedSlot === slotKey ? Check : Copy}
                              iconClassName={copiedSlot === slotKey ? "text-green-700 dark:text-green-400" : undefined}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigator.clipboard.writeText(copyText);
                                setCopiedSlot(slotKey);
                                setTimeout(() => setCopiedSlot(null), 2000);
                              }}
                              title={copyText}
                            />
                          </div>

                          {/* Right: lesson button + counts */}
                          <div className="flex items-center gap-1 sm:gap-2">
                            {/* Lesson mode needs a lesson in CSM, or a worksheet of a student who isn't in CSM yet, to show */}
                            {tutorFilter && (sessionsInSlot.length > 0 || waitingLessons.some((lesson) =>
                              sameTimeSlot(lesson.time_slot, timeSlot) && lesson.lesson_date === groupDate && hasSomethingToShow(lesson)
                            )) && (
                              <LessonNudge
                                active={tutorFilter === effectiveUserId && isCurrentSlot && sessionsInSlot.some(isCountableSession)}
                                date={groupDate}
                                timeSlot={timeSlot}
                                tutorId={tutorFilter}
                              >
                                <SlotLessonLink
                                  date={groupDate}
                                  slot={timeSlot}
                                  tutorId={tutorFilter}
                                  tutor={allTutors.find(tutor => String(tutor.id) === tutorFilter)?.tutor_name ?? sessionsInSlot[0]?.tutor_name ?? ""}
                                  location={selectedLocation !== "All Locations" ? selectedLocation : [...new Set(sessionsInSlot.map(session => session.location).filter(Boolean))].join(" / ")}
                                />
                              </LessonNudge>
                            )}
                            {!isReadOnly && (
                              <IconButton
                                label="Add a student who isn't listed"
                                icon={UserPlus}
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTaughtLessonWindow({
                                    prefill: {
                                      date: groupDate,
                                      timeSlot,
                                      location: selectedLocation !== "All Locations" ? selectedLocation : sessionsInSlot[0]?.location ?? null,
                                      tutorId: tutorFilter ? parseInt(tutorFilter) : null,
                                    },
                                  });
                                }}
                              />
                            )}
                            {/* On a phone the count is just the number; the word is still read out. */}
                            <div className="whitespace-nowrap bg-amber-100 dark:bg-amber-900 text-amber-900 dark:text-amber-100 px-2 py-0.5 rounded-full border-2 border-amber-600 dark:border-amber-700 font-bold text-xs">
                              {sessionsInSlot.filter(isCountableSession).length}
                              <span className="max-sm:sr-only"> session{sessionsInSlot.filter(isCountableSession).length !== 1 ? "s" : ""}</span>
                            </div>
                            {(() => {
                              const proposedCount = proposedSessions.filter(
                                (ps) => sameTimeSlot(ps.time_slot, timeSlot) && ps.session_date === groupDate
                              ).length;
                              if (proposedCount > 0) {
                                return (
                                  <div className="bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full border border-dashed border-amber-400 dark:border-amber-600 text-xs font-medium flex items-center gap-1">
                                    <CalendarClock className="h-3 w-3" />
                                    {proposedCount}
                                    <span className="max-sm:sr-only"> proposed</span>
                                  </div>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Session Cards (Collapsible) */}
                    <div id={`session-group-${slotKey}`} inert={isCollapsed}>
                    <AnimatePresence initial={false}>
                      {!isCollapsed && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
                          className="overflow-hidden"
                        >
                          <div className="space-y-2 ml-0 sm:ml-4 p-1">
                            <SessionTutorGroups sessions={sessionsInSlot} columns={tutorColumns}>{({ session, classHeader }, sessionIndex, flatRows) => {
                        const displayStatus = getDisplayStatus(session);
                        const statusConfig = getSessionStatusConfig(displayStatus);
                        const StatusIcon = statusConfig.Icon;
                        const prevSession = sessionIndex > 0 ? flatRows[sessionIndex - 1].session : null;
                        const isNewTutor = prevSession && prevSession.tutor_name !== session.tutor_name;
                        return (
                          <div key={session.id}>
                            {isNewTutor && tutorColumns === 1 && (
                              <div className="border-t-2 border-dashed border-line-strong my-3" />
                            )}
                            {classHeader && <SummerClassHeader classInfo={classHeader} />}
                            <motion.div
                              initial={nativeMode === "motion" ? false : { opacity: 0, x: -20 }}
                              animate={{
                                opacity: session.enrollment_payment_status === 'Cancelled' ? 0.5 : 1,
                                x: 0
                              }}
                              transition={{
                                // Skip the stagger on re-expand (only animate on first render),
                                // and cap it so a long list doesn't keep arriving.
                                delay: isMobile || seenSlotsRef.current.has(slotKey) ? 0 : Math.min(groupIndex * 0.03 + sessionIndex * 0.02, 0.2),
                                duration: 0.2,
                                ease: "easeOut"
                              }}
                              onClick={(e) => handleCardClick(session, e)}
                              data-native-session-row
                              tabIndex={-1}
                              title="Click for quick view"
                              ref={(el) => {
                                      if (el) cardRefsMap.current.set(session.id, el);
                                      else cardRefsMap.current.delete(session.id);
                                    }}
                              className={cn(
                                "relative rounded-lg cursor-pointer transition-colors overflow-hidden flex border border-line hover:border-line-strong",
                                statusConfig.bgTint,
                                selectedIds.has(session.id) && focusedSessionId !== session.id && "outline outline-2 outline-accent-ink",
                                focusedSessionId === session.id && !selectedIds.has(session.id) && "outline outline-2 outline-accent-ink",
                                focusedSessionId === session.id && selectedIds.has(session.id) && "outline outline-dashed outline-2 outline-accent-ink"
                              )}
                            >
                              {/* Checkbox for bulk selection */}
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); toggleSelect(session.id); }}
                                role="checkbox"
                                aria-label={`Select session for ${session.student_name}`}
                                aria-checked={selectedIds.has(session.id)}
                                className="flex-shrink-0 p-1.5 sm:p-2 flex items-center justify-center border-r border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                              >
                                {selectedIds.has(session.id) ? (
                                  <CheckSquare className="h-4 w-4 sm:h-5 sm:w-5 text-accent-ink" />
                                ) : (
                                  <Square className="h-4 w-4 sm:h-5 sm:w-5 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300" />
                                )}
                              </button>

                              {/* Main content */}
                              <div data-session-row-body className="flex-1 p-2 sm:p-3 min-w-0">
                                <div data-session-row-content className="flex items-start justify-between gap-2" style={{ opacity: statusConfig.opacity ?? 1 }}>
                                  {/* Left side - Session info */}
                                  <div data-native-session-identity className="space-y-1 flex-1 min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <p className={cn(
                                        "flex items-center gap-1.5 min-w-0 w-full sm:w-auto",
                                        statusConfig.strikethrough && "line-through decoration-gray-500 dark:decoration-gray-400"
                                      )}>
                                        <span className={cn(
                                          "text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap flex-shrink-0",
                                          statusConfig.strikethrough && "text-gray-500 dark:text-gray-400"
                                        )}>
                                          {selectedLocation === "All Locations" && session.location && `${session.location}-`}{session.school_student_id}
                                        </span>
                                        <button type="button" data-session-open aria-haspopup={docked ? undefined : "dialog"}
                                          aria-label={`Open session for ${session.student_name}`}
                                          onClick={(e) => { e.stopPropagation(); handleCardClick(session, e); }}
                                          className={cn(
                                          "rounded-sm text-start font-bold text-base truncate hover:underline",
                                          session.enrollment_payment_status === 'Cancelled'
                                            ? "text-gray-500 dark:text-gray-400"
                                            : isSessionUnpaid(session)
                                              ? "text-red-600 dark:text-red-400"
                                              : statusConfig.strikethrough
                                                ? "text-gray-500 dark:text-gray-400"
                                                : "text-gray-900 dark:text-gray-100",
                                        )}>
                                          {session.student_name}
                                        </button>
                                        <SessionLessonBadge session={session} size="xs" />
                                        {session.enrollment_payment_status !== 'Cancelled' && isSessionUnpaid(session) && (
                                          <HandCoins className="h-3.5 w-3.5 text-red-600 flex-shrink-0" />
                                        )}
                                      </p>
                                      {session.grade && (
                                        <GradeBadge className="text-[11px] px-1.5 py-0.5 rounded text-gray-800 whitespace-nowrap" grade={session.grade} langStream={session.lang_stream} />
                                      )}
                                      {session.school && (
                                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 whitespace-nowrap">{session.school}</span>
                                      )}
                                      {session.exam_revision_slot_id && (
                                        <span title="Exam Revision" role="img" aria-label="Exam revision"><GraduationCap className="h-3.5 w-3.5 text-purple-600 flex-shrink-0" /></span>
                                      )}
                                      {session.extension_request_id && (
                                        <span title={`Extension ${session.extension_request_status}`} role="img" aria-label={`Extension ${session.extension_request_status?.toLowerCase()}`}><Clock className="h-3.5 w-3.5 text-amber-700 flex-shrink-0" /></span>
                                      )}
                                      {session.enrollment_payment_status === 'Cancelled' && (
                                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 whitespace-nowrap font-medium">
                                          Cancelled
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Right side - Status text + Proposal Indicator */}
                                  <div data-session-status className="flex flex-col items-end gap-0.5 flex-shrink-0 text-right">
                                    <p className={cn("text-sm font-medium truncate max-w-[80px] sm:max-w-none", statusConfig.textClass)}>
                                      {displayStatus}
                                    </p>
                                    {session.tutor_name && (
                                      <p className="text-xs text-gray-600 dark:text-gray-400">
                                        <TutorLink tutorId={session.tutor_id} tutorName={session.tutor_name} />
                                      </p>
                                    )}
                                    <HomeworkCheckBadge
                                      sessionId={session.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleCardClick(session, e);
                                      }}
                                    />
                                    {/* Show proposal indicator if session has pending proposal */}
                                    {sessionProposalMap.has(session.id) && (
                                      <ProposalIndicatorBadge
                                        proposal={sessionProposalMap.get(session.id)!}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setSelectedProposal(sessionProposalMap.get(session.id)!);
                                        }}
                                        size="sm"
                                      />
                                    )}
                                  </div>
                                </div>

                                {/* Action buttons row */}
                                <SessionActionButtons
                                  session={session}
                                  size="md"
                                  showLabels
                                  disablePushRight={isMobile}
                                  // On a phone, three actions and More, which opens
                                  // the lesson's quick view where the rest are. The
                                  // checkbox and the status strip leave these cards
                                  // too narrow for the dashboard's four in one row.
                                  maxVisible={isMobile ? 3 : undefined}
                                  onMore={(e) => handleCardClick(session, e)}
                                  hideActions={
                                    (session.session_status.includes('Pending Make-up') || session.session_status.includes('Make-up Booked') || session.session_status === 'Cancelled')
                                      ? ['cw', 'hw', 'rate']
                                      : undefined
                                  }
                                  onLoadingChange={handleActionLoadingChange}
                                  loadingActionId={loadingSessionActions.get(session.id) || null}
                                  className={cn("session-row-actions mt-1.5 mx-2 sm:mx-3 -mb-2 sm:-mb-3 px-2 sm:px-3 py-1.5 bg-black/[0.03] dark:bg-white/[0.04] rounded-t", compactRows && "!mx-0 !mb-0 !mt-1 !py-1")}
                                />
                              </div>

                              {/* Status color strip with icon - RIGHT side */}
                              <div className={cn("w-8 sm:w-10 flex-shrink-0 flex items-center justify-center rounded-r-lg", statusConfig.stripClass)} style={{ opacity: statusConfig.opacity ?? 1 }}>
                                {loadingSessionActions.has(session.id) ? (
                                  <div className={cn("w-4 h-4 sm:w-5 sm:h-5 border-2 border-current border-t-transparent rounded-full animate-spin", statusConfig.stripIconClass)} />
                                ) : (
                                  <StatusIcon className={cn("h-4 w-4 sm:h-5 sm:w-5", statusConfig.stripIconClass)} />
                                )}
                              </div>
                            </motion.div>
                          </div>
                        );
                            }}</SessionTutorGroups>

                            {/* Proposed Sessions for this time slot */}
                            {proposedSessions
                              .filter((ps) => sameTimeSlot(ps.time_slot, timeSlot) && ps.session_date === toDateString(selectedDate))
                              .map((proposedSession, psIndex) => (
                                <ProposedSessionRow
                                  key={proposedSession.id}
                                  proposedSession={proposedSession}
                                  onClick={() => setSelectedProposal(proposedSession.proposal)}
                                />
                              ))}

                            {/* Lessons taught but not in CSM yet, for this time slot */}
                            {waitingLessons
                              .filter((lesson) => sameTimeSlot(lesson.time_slot, timeSlot) && lesson.lesson_date === groupDate)
                              .map((lesson) => (
                                <TaughtLessonRow
                                  key={`taught-${lesson.id}`}
                                  lesson={lesson}
                                  onClick={() => setTaughtLessonWindow({ lesson })}
                                />
                              ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    </div>
                    </div>
                  </React.Fragment>
                  );
                })}
              </>
            )}
            </>)}
            </NativeSessionResults>
    </>
  ) : null;

  const listDialogs = isList && !showSkeleton && !showLoadError ? (
    <>
        {/* Session Detail Popover */}
        {popoverSession && (
          <SessionDetailPopover
            session={popoverSession}
            dockTarget={docked ? dockTarget : null}
            showLocationPrefix={selectedLocation === "All Locations"}
            isOpen={!!popoverSession}
            onClose={() => {
              if (docked) {
                const card = cardRefsMap.current.get(popoverSession.id);
                const trigger = card?.querySelector<HTMLElement>("[data-session-open]");
                (trigger ?? card ?? popoverTrigger.current)?.focus({ preventScroll: true });
              }
              setPopoverSession(null);
            }}
            clickPosition={popoverClickPosition}
            transitionSource={cardRefsMap.current.get(popoverSession.id) ?? null}
            returnFocusTo={popoverTrigger.current}
            tutorFilter={tutorFilter}
            onNavigate={saveScrollPosition}
            sessionProposalMap={sessionProposalMap}
            onProposalClick={setSelectedProposal}
          />
        )}

        {/* Bulk Exercise Modal */}
        {bulkExerciseType && (
          <BulkExerciseModal
            sessions={selectedSessions}
            exerciseType={bulkExerciseType}
            isOpen={true}
            onClose={() => setBulkExerciseType(null)}
          />
        )}

        {bulkTutorModalOpen && isAdmin && (
          <BulkChangeTutorModal
            sessions={selectedSessions}
            isOpen
            onClose={() => setBulkTutorModalOpen(false)}
            onSaved={clearSelection}
          />
        )}

        {/* Bulk Rate Modal */}
        {bulkRateModalOpen && (
          <BulkRateModal
            sessions={selectedSessions}
            isOpen={true}
            onClose={() => setBulkRateModalOpen(false)}
          />
        )}

        {/* Quick action modals (triggered by keyboard shortcuts on focused card) */}
        {quickActionSession && quickActionType === 'CW' && (
          <ExerciseModal
            session={quickActionSession}
            exerciseType="CW"
            isOpen={true}
            onClose={() => { setQuickActionSession(null); setQuickActionType(null); }}
          />
        )}
        {quickActionSession && quickActionType === 'HW' && (
          <ExerciseModal
            session={quickActionSession}
            exerciseType="HW"
            isOpen={true}
            onClose={() => { setQuickActionSession(null); setQuickActionType(null); }}
          />
        )}
        {quickActionSession && quickActionType === 'Rate' && (
          <RateSessionModal
            session={quickActionSession}
            isOpen={true}
            onClose={() => { setQuickActionSession(null); setQuickActionType(null); }}
          />
        )}
        {quickActionSession && quickActionType === 'Edit' && (
          <EditSessionModal
            session={quickActionSession}
            isOpen={true}
            onClose={() => { setQuickActionSession(null); setQuickActionType(null); }}
          />
        )}

        {/* Proposal Detail Modal */}
        <ProposalDetailModal
          proposal={selectedProposal}
          currentTutorId={currentTutorId}
          isOpen={!!selectedProposal}
          onClose={() => setSelectedProposal(null)}
        />

        {/* Schedule Makeup Modal */}
        {makeupModalSession && (
          <ScheduleMakeupModal
            session={makeupModalSession}
            isOpen={!!makeupModalSession}
            onClose={() => setMakeupModalSession(null)}
            onScheduled={() => { setMakeupModalSession(null); mutateSessions(); }}
          />
        )}

        {/* Recording or changing a lesson taught but not in CSM yet */}
        {taughtLessonWindow && (
          <TaughtLessonModal
            isOpen
            onClose={() => setTaughtLessonWindow(null)}
            prefill={taughtLessonWindow.prefill}
            lesson={taughtLessonWindow.lesson}
          />
        )}

        {/* Keyboard shortcut hint button (shows when panel is hidden) */}
        {!showShortcutHints && (
          <button
            onClick={() => setShowShortcutHints(true)}
            className={cn(
              "hidden md:flex fixed right-4 z-40 w-8 h-8 rounded-full transition-all duration-200",
              "bg-paper border border-line-strong",
              "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200",
              "shadow-md items-center justify-center",
              isScrolledPastThreshold ? "bottom-20" : "bottom-4"
            )}
            title="Keyboard shortcuts (?)"
          >
            <span className="text-sm font-mono">?</span>
          </button>
        )}

        {/* Keyboard Shortcut Hints Panel */}
        <AnimatePresence>
          {showShortcutHints && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="fixed bottom-4 right-4 z-50 p-4 rounded-lg shadow-lg border
                bg-paper border-line-strong dark:border-line-strong
                text-sm w-64"
            >
              <div className="flex justify-between items-center mb-3">
                <span className="font-semibold text-[#5c4033] dark:text-[#d4a574]">
                  Keyboard Shortcuts
                </span>
                <IconButton size="sm" label="Close keyboard shortcuts" icon={X} onClick={() => setShowShortcutHints(false)} />
              </div>
              <div className="space-y-1.5 text-gray-600 dark:text-gray-300">
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">J↓ K↑</kbd>
                  <span>Navigate sessions</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">Space</kbd>
                  <span>Toggle selection</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">Enter</kbd>
                  <span>Open details</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">A/N</kbd>
                  <span>Attended / No Show</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">C/H</kbd>
                  <span>CW / HW</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">R</kbd>
                  <span>Rate & Comment</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">Ctrl+A</kbd>
                  <span>Select all</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">Ctrl+Shift+A</kbd>
                  <span>Cycle markable/attended</span>
                </div>
                <div className="flex justify-between gap-4">
                  <kbd className="px-1.5 py-0.5 bg-field-fill rounded border text-xs font-mono">Esc</kbd>
                  <span>Deselect / Clear</span>
                </div>
              </div>
              <div className="mt-3 pt-2 border-t border-gray-200 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
                Press <kbd className="px-1 py-0.5 bg-field-fill rounded border font-mono">?</kbd> to toggle
              </div>
            </motion.div>
          )}
        </AnimatePresence>
    </>
  ) : null;

  const calendarContent = !isList && !showSkeleton && !showLoadError ? (
    <>
      {/* Weekly Calendar View */}
      {viewMode === "weekly" && (
        <WeeklyGridView
          sessions={sessions}
          selectedDate={selectedDate}
          onDateChange={setSelectedDate}
          isMobile={isMobile}
          tutorFilter={tutorFilter}
          fillHeight
          proposedSessions={proposedSessions}
          onProposalClick={setSelectedProposal}
          sessionProposalMap={sessionProposalMap}
        />
      )}

      {/* Daily View */}
      {viewMode === "daily" && (
        <DailyGridView
          sessions={sessionsForDay}
          tutors={filteredTutors}
          selectedDate={selectedDate}
          onDateChange={setSelectedDate}
          isMobile={isMobile}
          fillHeight
          proposedSessions={proposedSessions}
          onProposalClick={setSelectedProposal}
          sessionProposalMap={sessionProposalMap}
        />
      )}

      {/* Monthly View */}
      {viewMode === "monthly" && (
        <MonthlyCalendarView
          sessions={sessions}
          tutors={filteredTutors}
          selectedDate={selectedDate}
          onDateChange={setSelectedDate}
          onViewModeChange={setViewMode}
          isMobile={isMobile}
          proposedSessions={proposedSessions}
          onProposalClick={setSelectedProposal}
          sessionProposalMap={sessionProposalMap}
        />
      )}

    </>
  ) : null;

  return (
    <NativeSessionsPresentation>
      <PageSurface fullHeight>
        {isList && <SessionsDaySwipe containerRef={scrollContainerRef} enabled={!isDatelessView && !loading} onPrevious={() => shiftDay(-1)} onNext={() => shiftDay(1)} />}
        <div ref={workspace.ref} data-session-workspace className={cn(workspaceStyles.workspace, isList && compactRows && workspaceStyles.compact)}>
        <div
          ref={isList ? scrollContainerRef : undefined}
          data-native-scroll={isList ? "sessions-list" : undefined}
          className={cn(workspaceStyles.scroll, "min-h-0 flex-1", isList ? "overflow-y-auto" : "overflow-hidden")}
        >
          <div className={cn("flex flex-col gap-2 p-4 sm:gap-3 sm:p-6", isList && workspaceStyles.list, !isList && "h-full")}>
            <div ref={setToolbarElement} className={cn("shrink-0", isList && "sticky top-0 z-30")}>
              <div className={cn("surface-bar pt-1.5 sm:pt-2", isList && workspaceStyles.toolbar)}>
                {toolbarContent}
              </div>
            </div>
            <div className={cn(isList ? workspaceStyles.listContent : "contents", isList && tutorColumns > 1 && workspaceStyles.columns)}>
            {!showSkeleton && !showLoadError && afterLastDayBanner}
            {loadingContent}
            {loadErrorContent}
            {listContent}
            {calendarContent}
            </div>
          </div>
          {isList && !showSkeleton && !showLoadError && <ScrollToTopButton />}
        </div>
        {docked && <aside className={workspaceStyles.details} style={{ width: workspace.detailWidth }} aria-label="Session details pane">
          <div role="separator" aria-label="Resize session details" aria-orientation="vertical" aria-valuemin={480} aria-valuemax={640} aria-valuenow={workspace.detailWidth} tabIndex={0}
            className={workspaceStyles.resize}
            onKeyDown={event => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
                event.preventDefault();
                workspace.save({ detailWidth: event.key === "Home" ? 480 : event.key === "End" ? 640 : workspace.detailWidth + (event.key === "ArrowLeft" ? 16 : -16) });
              }
            }}
            onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); }}
            onPointerMove={event => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                const right = workspace.ref.current?.getBoundingClientRect().right;
                if (right !== undefined) workspace.save({ detailWidth: right - event.clientX });
              }
            }}
            onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
          />
          <div ref={setDockTarget} className={workspaceStyles.detailScroll}>
            {!popoverSession && <div className={workspaceStyles.empty}><h2 className={workspaceStyles.paneSectionTitle}>Session details</h2><p>Select a session to see its details.</p></div>}
          </div>
        </aside>}
        </div>
        {listDialogs}
        {!isList && !showSkeleton && !showLoadError && (
          <ProposalDetailModal
            proposal={selectedProposal}
            currentTutorId={currentTutorId}
            isOpen={!!selectedProposal}
            onClose={() => setSelectedProposal(null)}
          />
        )}
      </PageSurface>
    </NativeSessionsPresentation>
  );
}
