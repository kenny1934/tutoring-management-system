"use client";

import { useMemo, useEffect, useLayoutEffect, useRef, useState, useCallback, memo } from "react";
import Link from "next/link";
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useDismiss,
  useInteractions,
  FloatingPortal,
  FloatingFocusManager,
} from "@floating-ui/react";
import { MoreHorizontal, ExternalLink, X, PenTool, Home, Copy, Check, XCircle, CheckCircle2, HandCoins, ArrowRight, Printer, Loader2, AlertTriangle, History, ChevronDown, ChevronRight, Star, Info, Download, Clock, StickyNote } from "lucide-react";
import useSWR from "swr";
import { useSession } from "@/lib/hooks";
import { useAsSheet, usePopoverSheet, PopoverShell, fitToScreen } from "@/hooks/usePopoverSheet";
import { SessionStatusTag } from "@/components/ui/session-status-tag";
import { getDisplayStatus } from "@/lib/session-status";
import { StarRating, parseStarRating } from "@/components/ui/star-rating";
import { buttonClasses, IconButton, CountBadge } from "@/components/controls";
import { SessionActionButtons } from "@/components/ui/action-buttons";
import { MakeupEligibilityNotice } from "./MakeupEligibilityNotice";
import { showsMakeupEligibility } from "@/lib/makeup-eligibility";
import { cn } from "@/lib/utils";
import type { Session, UpcomingTestAlert, MakeupProposal, HomeworkCompletion } from "@/types";
import { parseTimeSlot } from "@/lib/calendar-utils";
import { sessionsAPI, api, extensionRequestsAPI } from "@/lib/api";
import { updateSessionInCache } from "@/lib/session-cache";
import { useToast } from "@/contexts/ToastContext";
import { useConfirmOpen } from "@/contexts/ConfirmContext";
import { useOverlayLayer } from "@/hooks/useOverlayLayer";
import { useAuth } from "@/contexts/AuthContext";
import { ExerciseModal } from "./ExerciseModal";
import { RateSessionModal } from "./RateSessionModal";
import { EditSessionModal } from "./EditSessionModal";
import {
  isFileSystemAccessSupported,
  openFileFromPathWithFallback,
  printFileFromPathWithFallback,
  printBulkFiles,
  downloadBulkFiles,
} from "@/lib/file-system";
import type { PrintStampInfo } from "@/lib/file-system";

import { formatShortDate } from "@/lib/formatters";
import { formatProspectCode } from "@/lib/summer-utils";
import { getExerciseDisplayName, parseExerciseRemarks } from "@/lib/exercise-utils";
import { TutorLink } from "@/components/tutors/TutorLink";
import { ProposalIndicatorBadge } from "./ProposalIndicatorBadge";
import { EditableLessonNumberBadge, useSaveLessonNumber } from "./EditableLessonNumberBadge";
import { HomeworkCheckList } from "@/components/homework/HomeworkCheckList";
import { useHomeworkMarked } from "@/components/homework/useHomeworkMarked";
import { uncheckedCount } from "@/lib/homework-utils";
import { ExtensionRequestReviewModal } from "@/components/admin/ExtensionRequestReviewModal";
import type { ExtensionRequestDetail } from "@/types";
import { GradeBadge } from "@/components/ui/grade-label";
import { useNativePresentation } from "@/components/design-preview/useNativePresentation";
import { lessonHref } from "@/components/design-preview/lessonJourney";
import { requestSingleLesson } from "@/components/design-preview/singleLessonJourney";
import { requestLessonOpening } from "@/components/design-preview/lessonFrame";
import { useNativeSessionDetail } from "@/components/design-preview/useNativeSessionDetail";
import { Segmented } from "@/components/controls/segmented";
import workspaceStyles from "./SessionWorkspace.module.css";
import previewStyles from "@/components/design-preview/NativePreview.module.css";

// Exercise item with copy, open, and print functionality - memoized to prevent re-renders
const ExerciseItem = memo(function ExerciseItem({ exercise, stamp }: { exercise: { pdf_name?: string; url?: string; url_title?: string; page_start?: number; page_end?: number; remarks?: string }; stamp?: PrintStampInfo }) {
  const { complexPages } = parseExerciseRemarks(exercise.remarks);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [openState, setOpenState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [printState, setPrintState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [progressMessage, setProgressMessage] = useState<string | null>(null);
  const canBrowseFiles = typeof window !== 'undefined' && isFileSystemAccessSupported();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exercise.url || exercise.pdf_name || '');
      setCopyState('copied');
      setTimeout(() => setCopyState('idle'), 1500);
    } catch (err) {
      // Clipboard API may not be available on some mobile browsers
      setCopyState('failed');
      setTimeout(() => setCopyState('idle'), 1500);
    }
  };

  const handleOpen = async () => {
    if (openState === 'loading') return;
    setOpenState('loading');
    setProgressMessage(null);
    const error = await openFileFromPathWithFallback(exercise.pdf_name, undefined
    );
    setProgressMessage(null);
    if (error) {
      setOpenState('error');
      setTimeout(() => setOpenState('idle'), 2000);
    } else {
      setOpenState('idle');
    }
  };

  const handlePrint = async () => {
    if (printState === 'loading') return;
    setPrintState('loading');
    setProgressMessage(null);
    const error = await printFileFromPathWithFallback(
      exercise.pdf_name,
      exercise.page_start,
      exercise.page_end,
      complexPages || undefined,
      stamp,
      undefined
    );
    setProgressMessage(null);
    if (error) {
      setPrintState('error');
      setTimeout(() => setPrintState('idle'), 2000);
    } else {
      setPrintState('idle');
    }
  };

  const isUrlExercise = !!exercise.url && !exercise.pdf_name;
  const displayName = getExerciseDisplayName(exercise);
  const pageInfo = complexPages
    ? ` (p${complexPages})`
    : exercise.page_start
      ? exercise.page_end && exercise.page_end !== exercise.page_start
        ? ` (p${exercise.page_start}-${exercise.page_end})`
        : ` (p${exercise.page_start})`
      : '';

  return (
    <div data-exercise-item className="flex items-center gap-1.5 text-xs min-w-0 overflow-hidden flex-1">
      {(openState === 'loading' || printState === 'loading') && progressMessage ? (
        <span className="truncate min-w-0 text-amber-700 dark:text-amber-400 italic" title={exercise.pdf_name || exercise.url}>
          {progressMessage}
        </span>
      ) : (
        <>
          <span className="truncate min-w-0 text-gray-700 dark:text-gray-300" title={exercise.pdf_name || exercise.url}>
            {displayName}
          </span>
          {pageInfo && (
            <span className="flex-shrink-0 text-gray-500 dark:text-gray-400">
              {pageInfo}
            </span>
          )}
        </>
      )}
      <button
        onClick={handleCopy}
        className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded flex-shrink-0"
        title="Copy full path"
      >
        {copyState === 'copied' ? (
          <Check className="h-3 w-3 text-green-700" />
        ) : copyState === 'failed' ? (
          <XCircle className="h-3 w-3 text-red-600" />
        ) : (
          <Copy className="h-3 w-3 text-gray-500 hover:text-gray-600 dark:hover:text-gray-300" />
        )}
      </button>
      {isUrlExercise ? (
        <button
          onClick={() => window.open(exercise.url, '_blank')}
          className="p-0.5 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded flex-shrink-0"
          title="Open URL"
        >
          <ExternalLink className="h-3 w-3 text-blue-600 dark:text-blue-400" />
        </button>
      ) : canBrowseFiles && (
        <>
          <button
            onClick={handleOpen}
            disabled={openState === 'loading'}
            className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded flex-shrink-0"
            title={openState === 'loading' && progressMessage ? progressMessage : "Open PDF in new tab"}
          >
            {openState === 'loading' ? (
              <Loader2 className="h-3 w-3 text-gray-500 animate-spin" />
            ) : openState === 'error' ? (
              <XCircle className="h-3 w-3 text-red-600" />
            ) : (
              <ExternalLink className="h-3 w-3 text-gray-500 hover:text-blue-600" />
            )}
          </button>
          <button
            onClick={handlePrint}
            disabled={printState === 'loading'}
            className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded flex-shrink-0"
            title={printState === 'loading' && progressMessage ? progressMessage : "Print PDF"}
          >
            {printState === 'loading' ? (
              <Loader2 className="h-3 w-3 text-gray-500 animate-spin" />
            ) : printState === 'error' ? (
              <XCircle className="h-3 w-3 text-red-600" />
            ) : (
              <Printer className="h-3 w-3 text-gray-500 hover:text-green-700" />
            )}
          </button>
        </>
      )}
    </div>
  );
}, (prevProps, nextProps) => {
  // Custom comparison - only re-render if exercise data changes
  return (
    prevProps.exercise.pdf_name === nextProps.exercise.pdf_name &&
    prevProps.exercise.url === nextProps.exercise.url &&
    prevProps.exercise.url_title === nextProps.exercise.url_title &&
    prevProps.exercise.page_start === nextProps.exercise.page_start &&
    prevProps.exercise.page_end === nextProps.exercise.page_end &&
    prevProps.exercise.remarks === nextProps.exercise.remarks
  );
});

// Exercises list component
function ExercisesList({ exercises, session, docked = false, loading = false, classworkActions, homeworkActions }: {
  exercises: Array<{ exercise_type: string; pdf_name?: string; url?: string; url_title?: string; page_start?: number; page_end?: number; remarks?: string }>;
  session: Session;
  docked?: boolean;
  loading?: boolean;
  classworkActions?: React.ReactNode;
  homeworkActions?: React.ReactNode;
}) {
  const [cwPrintState, setCwPrintState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [cwDownloadState, setCwDownloadState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [hwPrintState, setHwPrintState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [hwDownloadState, setHwDownloadState] = useState<'idle' | 'loading' | 'error'>('idle');
  const canBrowseFiles = typeof window !== 'undefined' && isFileSystemAccessSupported();

  // Memoize filtered arrays to prevent recalculation on each render
  const cwExercises = useMemo(
    () => exercises.filter((ex) => ex.exercise_type === "Classwork" || ex.exercise_type === "CW"),
    [exercises]
  );
  const hwExercises = useMemo(
    () => exercises.filter((ex) => ex.exercise_type === "Homework" || ex.exercise_type === "HW"),
    [exercises]
  );

  // Generate filename components
  const studentName = (session.student_name || 'Unknown').replace(/\s+/g, '_');
  const dateStr = session.session_date?.replace(/-/g, '') || '';

  // Stamp for individual exercise printing
  const printStamp = useMemo((): PrintStampInfo => ({
    location: session.location,
    schoolStudentId: session.school_student_id,
    studentName: session.student_name,
    sessionDate: session.session_date,
    sessionTime: session.time_slot,
  }), [session.location, session.school_student_id, session.student_name, session.session_date, session.time_slot]);

  const handlePrintAll = async (type: 'CW' | 'HW') => {
    const setLoading = type === 'CW' ? setCwPrintState : setHwPrintState;
    const exerciseList = type === 'CW' ? cwExercises : hwExercises;

    if (exerciseList.length === 0) return;
    setLoading('loading');

    const bulkExercises = exerciseList.map(ex => {
      const { complexPages } = parseExerciseRemarks(ex.remarks);
      return {
        pdf_name: ex.pdf_name,
        page_start: ex.page_start,
        page_end: ex.page_end,
        complex_pages: complexPages || undefined,
      };
    });

    const title = `${type}_${session.school_student_id}_${studentName}_${dateStr}.pdf`;
    const stamp = {
      location: session.location,
      schoolStudentId: session.school_student_id,
      studentName: session.student_name,
      sessionDate: session.session_date,
      sessionTime: session.time_slot,
    };

    const error = await printBulkFiles(bulkExercises, stamp, undefined, title);
    if (error) {
      setLoading('error');
      setTimeout(() => setLoading('idle'), 2000);
    } else {
      setLoading('idle');
    }
  };

  const handleDownloadAll = async (type: 'CW' | 'HW') => {
    const setLoading = type === 'CW' ? setCwDownloadState : setHwDownloadState;
    const exerciseList = type === 'CW' ? cwExercises : hwExercises;

    if (exerciseList.length === 0) return;
    setLoading('loading');

    const bulkExercises = exerciseList.map(ex => {
      const { complexPages } = parseExerciseRemarks(ex.remarks);
      return {
        pdf_name: ex.pdf_name,
        page_start: ex.page_start,
        page_end: ex.page_end,
        complex_pages: complexPages || undefined,
      };
    });

    const filename = `${type}_${session.school_student_id}_${studentName}_${dateStr}.pdf`;
    const stamp = {
      location: session.location,
      schoolStudentId: session.school_student_id,
      studentName: session.student_name,
      sessionDate: session.session_date,
      sessionTime: session.time_slot,
    };

    const error = await downloadBulkFiles(bulkExercises, filename, stamp, undefined);
    if (error) {
      setLoading('error');
      setTimeout(() => setLoading('idle'), 2000);
    } else {
      setLoading('idle');
    }
  };

  return (
    <div className={docked ? workspaceStyles.exerciseSections : "space-y-2 pt-2 border-t border-gray-200 dark:border-gray-700"}>
      {(docked || cwExercises.length > 0) && (
        <section aria-label="Classwork" className={docked ? workspaceStyles.exerciseSection : undefined}>
          <div className={cn("flex items-center gap-1.5 text-gray-600 dark:text-gray-400 mb-1", docked && workspaceStyles.exerciseToolbar)}>
            <PenTool className="h-3 w-3 text-red-600" />
            <h3 className={docked ? workspaceStyles.paneSectionTitle : "text-xs font-medium"}>Classwork</h3>
            {canBrowseFiles && cwExercises.length > 0 && (
              <div className={cn("flex items-center gap-0.5 ml-auto", docked && workspaceStyles.exportActions)}>
                <button
                  onClick={() => handlePrintAll('CW')}
                  disabled={cwPrintState === 'loading'}
                  className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
                  title="Print All CW"
                >
                  {cwPrintState === 'loading' ? (
                    <Loader2 className="h-3 w-3 text-gray-500 animate-spin" />
                  ) : cwPrintState === 'error' ? (
                    <XCircle className="h-3 w-3 text-red-600" />
                  ) : (
                    <Printer className="h-3 w-3 text-gray-500 hover:text-green-700" />
                  )}
                </button>
                <button
                  onClick={() => handleDownloadAll('CW')}
                  disabled={cwDownloadState === 'loading'}
                  className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
                  title="Download All CW"
                >
                  {cwDownloadState === 'loading' ? (
                    <Loader2 className="h-3 w-3 text-gray-500 animate-spin" />
                  ) : cwDownloadState === 'error' ? (
                    <XCircle className="h-3 w-3 text-red-600" />
                  ) : (
                    <Download className="h-3 w-3 text-gray-500 hover:text-blue-600" />
                  )}
                </button>
              </div>
            )}
            {classworkActions}
          </div>
          <div className={docked ? workspaceStyles.exerciseRows : "space-y-0.5 pl-4"}>
            {docked && cwExercises.length === 0 && <p className={workspaceStyles.sectionEmpty}>{loading ? "Loading classwork…" : "No classwork assigned."}</p>}
            {cwExercises.map((ex) => (
              <ExerciseItem key={`${ex.id ?? ex.pdf_name ?? ex.url}-${ex.page_start ?? 0}`} exercise={ex} stamp={printStamp} />
            ))}
          </div>
        </section>
      )}
      {(docked || hwExercises.length > 0) && (
        <section aria-label="Homework" className={docked ? workspaceStyles.exerciseSection : undefined}>
          <div className={cn("flex items-center gap-1.5 text-gray-600 dark:text-gray-400 mb-1", docked && workspaceStyles.exerciseToolbar)}>
            <Home className="h-3 w-3 text-blue-600" />
            <h3 className={docked ? workspaceStyles.paneSectionTitle : "text-xs font-medium"}>Homework</h3>
            {canBrowseFiles && hwExercises.length > 0 && (
              <div className={cn("flex items-center gap-0.5 ml-auto", docked && workspaceStyles.exportActions)}>
                <button
                  onClick={() => handlePrintAll('HW')}
                  disabled={hwPrintState === 'loading'}
                  className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
                  title="Print All HW"
                >
                  {hwPrintState === 'loading' ? (
                    <Loader2 className="h-3 w-3 text-gray-500 animate-spin" />
                  ) : hwPrintState === 'error' ? (
                    <XCircle className="h-3 w-3 text-red-600" />
                  ) : (
                    <Printer className="h-3 w-3 text-gray-500 hover:text-green-700" />
                  )}
                </button>
                <button
                  onClick={() => handleDownloadAll('HW')}
                  disabled={hwDownloadState === 'loading'}
                  className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
                  title="Download All HW"
                >
                  {hwDownloadState === 'loading' ? (
                    <Loader2 className="h-3 w-3 text-gray-500 animate-spin" />
                  ) : hwDownloadState === 'error' ? (
                    <XCircle className="h-3 w-3 text-red-600" />
                  ) : (
                    <Download className="h-3 w-3 text-gray-500 hover:text-blue-600" />
                  )}
                </button>
              </div>
            )}
            {homeworkActions}
          </div>
          <div className={docked ? workspaceStyles.exerciseRows : "space-y-0.5 pl-4"}>
            {docked && hwExercises.length === 0 && <p className={workspaceStyles.sectionEmpty}>{loading ? "Loading homework…" : "No homework assigned."}</p>}
            {hwExercises.map((ex) => (
              <ExerciseItem key={`${ex.id ?? ex.pdf_name ?? ex.url}-${ex.page_start ?? 0}`} exercise={ex} stamp={printStamp} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

interface SessionDetailPopoverProps {
  session: Session | null;
  isOpen: boolean;
  isLoading?: boolean;
  onClose: () => void;
  clickPosition: { x: number; y: number } | null;
  tutorFilter?: string;
  onNavigate?: () => void;
  sessionProposalMap?: Map<number, MakeupProposal>;
  onProposalClick?: (proposal: MakeupProposal) => void;
  transitionSource?: HTMLElement | null;
  dockTarget?: HTMLElement | null;
  showLocationPrefix?: boolean;
  returnFocusTo?: HTMLElement | null;
}

export function SessionDetailPopover({
  session,
  isOpen,
  isLoading = false,
  onClose,
  clickPosition,
  tutorFilter = "",
  onNavigate,
  sessionProposalMap,
  onProposalClick,
  transitionSource,
  returnFocusTo,
  dockTarget = null,
  showLocationPrefix = false,
}: SessionDetailPopoverProps) {
  const docked = !!dockTarget;
  const detailSurface = useRef<HTMLElement | null>(null);
  const [dockBounds, setDockBounds] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!dockTarget) return;
    const update = () => setDockBounds(dockTarget.getBoundingClientRect());
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dockTarget);
    // The sidebar can move this pane without changing its own size.
    if (dockTarget.parentElement?.parentElement) observer.observe(dockTarget.parentElement.parentElement);
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, [dockTarget]);
  const { showToast } = useToast();
  const { user, effectiveRole, impersonatedTutor, isReadOnly } = useAuth();
  const isAdmin = effectiveRole === "Admin" || effectiveRole === "Super Admin";
  const saveLessonNumber = useSaveLessonNumber(session?.id);
  const confirmDialogOpen = useConfirmOpen();
  // The popover joins the overlay stack like the modals do. That is how a
  // modal underneath it (the exercise modal, when the popover is opened from
  // the School Progress usage list) knows to leave Escape and backdrop clicks
  // alone, and how this popover knows to leave them alone once one of its own
  // dialogs is open over it. It also paints the popover above whatever it was
  // opened from, where a fixed z-index could land it underneath.
  const { isTopmost, zIndex } = useOverlayLayer(isOpen && !docked);

  const moreActionsRef = useRef<HTMLDetailsElement>(null);
  const [dockSection, setDockSection] = useState<"work" | "recap" | "info">("work");
  const [attendanceTarget, setAttendanceTarget] = useState<HTMLDivElement | null>(null);
  const [classworkTarget, setClassworkTarget] = useState<HTMLDivElement | null>(null);
  const [homeworkTarget, setHomeworkTarget] = useState<HTMLDivElement | null>(null);
  const [ratingTarget, setRatingTarget] = useState<HTMLDivElement | null>(null);
  const [moreTarget, setMoreTarget] = useState<HTMLDivElement | null>(null);
  const dockActionTargets = docked ? {
    attended: attendanceTarget, "no-show": attendanceTarget, undo: attendanceTarget,
    reschedule: attendanceTarget, edit: attendanceTarget,
    "schedule-makeup": attendanceTarget, "request-extension": attendanceTarget,
    cw: classworkTarget, hw: homeworkTarget, rate: ratingTarget, default: moreTarget,
  } : undefined;

  // Modal state for keyboard shortcuts
  const [exerciseModalType, setExerciseModalType] = useState<"CW" | "HW" | null>(null);
  const [isRateModalOpen, setIsRateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [loadingActionId, setLoadingActionId] = useState<string | null>(null);

  // Extension request modal state
  const [extensionRequest, setExtensionRequest] = useState<ExtensionRequestDetail | null>(null);
  const [isExtensionModalOpen, setIsExtensionModalOpen] = useState(false);
  const [isLoadingExtension, setIsLoadingExtension] = useState(false);

  // Tests and Recap section state (using SWR for caching)
  const [testsExpanded, setTestsExpanded] = useState(false);
  const [recapExpanded, setRecapExpanded] = useState(false);
  // The P6 handover note starts folded to its heading, like the sections below.
  const [handoverExpanded, setHandoverExpanded] = useState(false);
  const [expandedTest, setExpandedTest] = useState<string | null>(null);
  // Whether the Lesson mode menu in the footer is open. It closes again
  // whenever the popover moves on to another session.
  const [lessonChoiceOpen, setLessonChoiceOpen] = useState(false);
  useEffect(() => setLessonChoiceOpen(false), [session?.id]);

  // Fetch upcoming tests with SWR caching
  const { data: upcomingTests = [], isLoading: isLoadingTests } = useSWR<UpcomingTestAlert[]>(
    isOpen && session?.id ? ['upcoming-tests', session.id] : null,
    () => api.sessions.getUpcomingTests(session!.id),
    { keepPreviousData: false }
  );

  // Fetch detailed session with SWR caching (for previous_session and homework_completion)
  const { data: sessionDetails, isLoading: isLoadingDetails } = useSession(isOpen ? session?.id : null);
  // A previous selection may remain in the cache while the next session loads.
  const detailedSession = sessionDetails?.id === session?.id ? sessionDetails : undefined;

  const handleHomeworkMarked = useHomeworkMarked();

  // Stamp for individual exercise printing in recap section
  const printStamp = useMemo((): PrintStampInfo => ({
    location: session?.location,
    schoolStudentId: session?.school_student_id,
    studentName: session?.student_name,
    sessionDate: session?.session_date,
    sessionTime: session?.time_slot,
  }), [session?.location, session?.school_student_id, session?.student_name, session?.session_date, session?.time_slot]);

  // Check if session can be marked (not already attended/completed)
  const canBeMarked = useCallback((s: Session | null) => {
    if (!s) return false;
    return ['Scheduled', 'Trial Class', 'Make-up Class'].includes(s.session_status);
  }, []);

  // Check if current user can mark attendance (tutors can only mark their own sessions)
  const canMarkAttendance = useCallback((s: Session | null) => {
    if (!s || isReadOnly) return false;
    if (!canBeMarked(s)) return false;
    // Tutors can only mark their own sessions
    if (effectiveRole === 'Tutor') {
      return s.tutor_id === (impersonatedTutor?.id ?? user?.id);
    }
    return true;
  }, [canBeMarked, effectiveRole, user?.id, impersonatedTutor?.id, isReadOnly]);

  // Handler to open extension request modal
  const handleOpenExtensionRequest = useCallback(async () => {
    if (!session?.extension_request_id) return;
    setIsLoadingExtension(true);
    try {
      const detail = await extensionRequestsAPI.getById(session.extension_request_id);
      setExtensionRequest(detail);
      setIsExtensionModalOpen(true);
    } catch (error) {
      showToast("Failed to load extension request", "error");
    } finally {
      setIsLoadingExtension(false);
    }
  }, [session?.extension_request_id, showToast]);

  // Keyboard shortcuts handler
  useEffect(() => {
    if (!isOpen || !session) return;

    const handleKeyDown = async (e: KeyboardEvent) => {
      // Skip if typing in an input, if a modal is open, or if anything else
      // has been stacked over the popover
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (docked && (!(e.target instanceof Node) || !detailSurface.current?.contains(e.target))) return;
      if (e.target instanceof Element && e.target.closest("select, [contenteditable]:not([contenteditable='false'])")) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (exerciseModalType || isRateModalOpen || isEditModalOpen || isExtensionModalOpen || confirmDialogOpen || !isTopmost) return;

      const key = e.key.toLowerCase();

      switch (key) {
        case 'a':
          // Mark Attended (tutors can only mark their own sessions)
          if (canMarkAttendance(session)) {
            e.preventDefault();
            setLoadingActionId('attended');
            try {
              const updatedSession = await sessionsAPI.markAttended(session.id);
              updateSessionInCache(updatedSession);
              showToast("Session marked as attended", "success");
            } catch (error) {
              showToast("Failed to mark as attended", "error");
            } finally {
              setLoadingActionId(null);
            }
          }
          break;
        case 'n':
          // Mark No Show (tutors can only mark their own sessions)
          if (canMarkAttendance(session)) {
            e.preventDefault();
            setLoadingActionId('no-show');
            try {
              const updatedSession = await sessionsAPI.markNoShow(session.id);
              updateSessionInCache(updatedSession);
              showToast("Session marked as no show", "success");
            } catch (error) {
              showToast("Failed to mark as no show", "error");
            } finally {
              setLoadingActionId(null);
            }
          }
          break;
        case 'c':
          // Open CW modal
          e.preventDefault();
          setExerciseModalType("CW");
          break;
        case 'h':
          // Open HW modal
          e.preventDefault();
          setExerciseModalType("HW");
          break;
        case 'r':
          // Open Rate modal
          e.preventDefault();
          setIsRateModalOpen(true);
          break;
        case 'e':
          // Open Edit modal
          e.preventDefault();
          setIsEditModalOpen(true);
          break;
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, docked, isTopmost, session, exerciseModalType, isRateModalOpen, isEditModalOpen, isExtensionModalOpen, confirmDialogOpen, canMarkAttendance, showToast]);

  // Virtual reference based on click position
  const virtualReference = useMemo(() => {
    if (!clickPosition) return null;
    return {
      getBoundingClientRect: () => ({
        x: clickPosition.x,
        y: clickPosition.y,
        top: clickPosition.y,
        left: clickPosition.x,
        bottom: clickPosition.y,
        right: clickPosition.x,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }),
    };
  }, [clickPosition]);

  const preview = useNativePresentation();
  const phoneSheet = useAsSheet();
  const asSheet = phoneSheet && !docked;
  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open: isOpen && !docked,
    onOpenChange: (open) => {
      if (!open) nativeDetail.close();
    },
    middleware: [
      offset(8),
      flip({
        fallbackAxisSideDirection: "end",
        padding: 16,
      }),
      shift({
        padding: 16,
      }),
      !asSheet && fitToScreen(16),
    ],
    whileElementsMounted: autoUpdate,
    placement: "bottom-start",
  });

  const nativeDetail = useNativeSessionDetail({
    enabled: !docked && preview === "motion" && !!transitionSource && isOpen,
    source: transitionSource, returnFocusTo, asSheet, positioned: isPositioned, zIndex, onClose,
    canFocus: isTopmost && !exerciseModalType && !isRateModalOpen && !isEditModalOpen && !isExtensionModalOpen && !confirmDialogOpen,
  });
  const setFloating = refs.setFloating;
  const setNativeSurface = nativeDetail.setSurface;
  const setSurface = useCallback((node: HTMLElement | null) => {
    detailSurface.current = node;
    setFloating(docked ? null : node);
    setNativeSurface(node);
  }, [docked, setFloating, setNativeSurface]);
  // The existing phone sheet owns its drag and exit animation.
  const sheet = usePopoverSheet(asSheet, floatingStyles, nativeDetail.close, zIndex, nativeDetail.beginClose);

  if (docked) {
    sheet.style = { position: "fixed", left: dockBounds?.left ?? 0, top: dockBounds?.top ?? 0,
      width: dockBounds?.width ?? 0, height: dockBounds?.height ?? 0, overflowY: "hidden",
      visibility: dockBounds ? "visible" : "hidden", zIndex: 35 };
  }

  // Use setPositionReference for virtual references (not elements.reference)
  useEffect(() => {
    if (virtualReference) {
      refs.setPositionReference(virtualReference);
    }
  }, [virtualReference, refs]);

  // The Lesson mode menu floats above its button, outside the popover, so it
  // opens without making the popover taller or wider. A click in it must not
  // count as a click outside the popover, or the popover would close first.
  const lessonMenu = useFloating({
    open: lessonChoiceOpen,
    onOpenChange: setLessonChoiceOpen,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
    placement: "top-end",
  });
  const lessonMenuDismiss = useDismiss(lessonMenu.context, { escapeKey: false });
  const lessonMenuInteractions = useInteractions([lessonMenuDismiss]);

  // Disable click-outside dismissal when any modal is open or anything else
  // sits above the popover. Escape is handled below instead of here. A sheet
  // leaves taps outside it to its own backdrop.
  const anyModalOpen = !!exerciseModalType || isRateModalOpen || isEditModalOpen || isExtensionModalOpen || confirmDialogOpen;
  const dismiss = useDismiss(context, {
    enabled: !docked && !anyModalOpen && isTopmost,
    escapeKey: false,
    outsidePress: asSheet ? false : (event) => !lessonMenu.refs.floating.current?.contains(event.target as Node) && !(event.target instanceof Element && event.target.closest("[data-session-layout]")),
  });
  const { getFloatingProps } = useInteractions([dismiss]);

  useEffect(() => {
    if (!isOpen || !docked) return;
    const dismissMore = (event: PointerEvent) => {
      const more = moreActionsRef.current;
      if (more?.open && event.target instanceof Node && !more.contains(event.target)) more.open = false;
    };
    document.addEventListener("pointerdown", dismissMore, true);
    return () => document.removeEventListener("pointerdown", dismissMore, true);
  }, [isOpen, docked]);

  // Escape is heard in the capture phase at the window. The exercise modal
  // catches every key there and stops it reaching the document, where
  // floating-ui listens, so a popover opened over that modal would never hear
  // Escape otherwise. Only the topmost overlay answers it. With the Lesson
  // mode menu open, Escape closes just the menu.
  const closeSheet = sheet.close;
  useEffect(() => {
    if (!isOpen || !isTopmost || anyModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (docked && (!(e.target instanceof Node) || (!detailSurface.current?.contains(e.target) && !lessonMenu.refs.floating.current?.contains(e.target)))) return;
      if (e.key !== "Escape") return;
      // Closing can make the modal underneath topmost before this event
      // reaches its document listener. Consume Escape before unmounting.
      e.preventDefault();
      e.stopPropagation();
      if (moreActionsRef.current?.open) {
        moreActionsRef.current.open = false;
        moreActionsRef.current.querySelector<HTMLElement>("summary")?.focus();
      }
      else if (lessonChoiceOpen) setLessonChoiceOpen(false);
      else if (nativeDetail.enabled) closeSheet();
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, docked, isTopmost, anyModalOpen, onClose, lessonChoiceOpen, lessonMenu.refs.floating, nativeDetail.enabled, closeSheet]);

  if (!isOpen) return null;

  const shellClass = cn(
    "bg-paper border-2 border-line-strong shadow-lg p-4",
    nativeDetail.enabled && previewStyles.sessionDetail,
    docked ? cn(workspaceStyles.pane, "h-full w-full !overflow-hidden !rounded-none !border-0 !shadow-none !p-0") : asSheet ? sheet.sheetClass : "paper-texture rounded-lg w-[280px]",
  );

  // Loading skeleton
  if (isLoading || !session) {
    return (
      <FloatingPortal>
        <FloatingFocusManager context={context} disabled={docked || (!nativeDetail.enabled && !returnFocusTo) || !isTopmost || anyModalOpen} modal={asSheet} initialFocus={nativeDetail.enabled ? -1 : 0} returnFocus={!docked && isTopmost && !anyModalOpen ? nativeDetail.returnFocus : false} closeOnFocusOut={false}>
      <PopoverShell
          sheet={sheet}
          floatingRef={setSurface}
          floatingProps={docked ? { role: "region", "aria-label": "Session details", "data-session-details": true } : getFloatingProps(nativeDetail.enabled ? { role: "dialog", "aria-label": "Session details", "aria-modal": asSheet || undefined } : undefined)}
          className={shellClass}
          header={<IconButton label="Close" icon={X} size="sm" onClick={sheet.close} className="absolute top-2 right-2" />}
        >
          <div className="animate-pulse space-y-3">
            <div className="h-3 w-16 bg-gray-300 dark:bg-gray-600 rounded" />
            <div className="h-5 w-32 bg-gray-300 dark:bg-gray-600 rounded" />
            <div className="space-y-2 pt-2">
              <div className="flex justify-between">
                <div className="h-3 w-12 bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-3 w-16 bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
              <div className="flex justify-between">
                <div className="h-3 w-10 bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-3 w-24 bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
              <div className="flex justify-between">
                <div className="h-3 w-8 bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-3 w-20 bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
              <div className="flex justify-between">
                <div className="h-3 w-10 bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-3 w-16 bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
              <div className="flex justify-between">
                <div className="h-3 w-12 bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-5 w-20 bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
            </div>
            <div className="h-8 w-full bg-gray-200 dark:bg-gray-700 rounded mt-4" />
          </div>
        </PopoverShell>
        </FloatingFocusManager>
      </FloatingPortal>
    );
  }

  const parsed = parseTimeSlot(session.time_slot);

  // Computed values for Recap section (using detailedSession from API)
  const uncheckedHwCount = uncheckedCount(detailedSession?.homework_completion || []);

  const starCount = detailedSession?.previous_session?.performance_rating
    ? (detailedSession.previous_session.performance_rating.match(/⭐/g) || []).length
    : 0;

  const prevClasswork = detailedSession?.previous_session?.exercises?.filter(
    ex => ex.exercise_type === "Classwork" || ex.exercise_type === "CW"
  ) || [];

  const factsContent = (
<div className={docked ? workspaceStyles.paneFacts : "space-y-2"}>
          {!nativeDetail.enabled && !docked && session.grade && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Grade{!docked && ":"}</span>
              <GradeBadge className="text-xs px-1.5 py-0.5 rounded text-gray-800" grade={session.grade} langStream={session.lang_stream} />
            </div>
          )}

          {!nativeDetail.enabled && !docked && session.school && (
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">School{!docked && ":"}</span>
              <span className="font-medium text-gray-900 dark:text-gray-100">
                {session.school}
              </span>
            </div>
          )}

          {!tutorFilter && session.tutor_name && (
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Tutor{!docked && ":"}</span>
              <span className="font-medium text-gray-900 dark:text-gray-100">
                <TutorLink tutorId={session.tutor_id} tutorName={session.tutor_name} />
              </span>
            </div>
          )}

          {!docked && session.session_date && (
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Date{!docked && ":"}</span>
              <span className="font-medium text-gray-900 dark:text-gray-100">
                {new Date(session.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
              </span>
            </div>
          )}

          {!docked && parsed && (
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Time{!docked && ":"}</span>
              <span className="font-medium text-gray-900 dark:text-gray-100 flex items-center gap-1">
                {parsed.start} - {parsed.end}
                {session.session_date && (
                  <Link
                    href={`/sessions?date=${session.session_date}${session.tutor_id ? `&tutor=${session.tutor_id}` : ''}${session.time_slot ? `&slot=${encodeURIComponent(session.time_slot)}` : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onNavigate?.();
                      onClose();
                    }}
                    className="text-gray-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                    title="View in schedule"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </span>
            </div>
          )}

          {session.location && (
            <div className="flex justify-between">
              <span className="text-gray-600 dark:text-gray-400">Location{!docked && ":"}</span>
              <span className="font-medium text-gray-900 dark:text-gray-100">
                {session.location}
              </span>
            </div>
          )}

          {/* Enrollment */}
          {session.enrollment_id && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Enrollment{!docked && ":"}</span>
              <div className="flex items-center gap-2">
                <Link
                  href={`/enrollments/${session.enrollment_id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate?.();
                    onClose();
                  }}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline font-mono text-xs"
                >
                  #{session.enrollment_id}
                </Link>
                {session.enrollment_payment_status === 'Cancelled' && (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 font-medium">
                    Cancelled
                  </span>
                )}
              </div>
            </div>
          )}

          {session.financial_status && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Payment{!docked && ":"}</span>
              <div className="flex items-center gap-1">
                {session.financial_status === "Paid" ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-green-700" />
                    <span className="text-sm font-medium text-green-700">Paid</span>
                  </>
                ) : session.financial_status === "Waived" ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-gray-500" />
                    <span className="text-sm font-medium text-gray-500">Waived</span>
                  </>
                ) : (
                  <>
                    <HandCoins className="h-3.5 w-3.5 text-red-600" />
                    <span className="text-sm font-medium text-red-600">Unpaid</span>
                  </>
                )}
              </div>
            </div>
          )}

          {!docked && (
          <div className="flex justify-between items-center">
            <span className="text-gray-600 dark:text-gray-400">Status{!docked && ":"}</span>
            {loadingActionId ? (
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-xs text-gray-500">Updating...</span>
              </div>
            ) : (
              <SessionStatusTag status={getDisplayStatus(session)} size="sm" className="max-w-[140px] min-w-0" />
            )}
          </div>
          )}

          </div>
  );
  const factsSection = <div key="facts">{docked ? (
    <section className={workspaceStyles.secondaryDetails}>
      <h3 className={workspaceStyles.paneSectionTitle}>Session</h3>{factsContent}
    </section>
  ) : factsContent}</div>;
  const backgroundSection = <div key="background" className="space-y-2">
          {/* Proposal Indicator (for sessions with active makeup proposals) */}
          {sessionProposalMap?.has(session.id) && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Proposal:</span>
              <ProposalIndicatorBadge
                proposal={sessionProposalMap.get(session.id)!}
                onClick={(e) => {
                  e.stopPropagation();
                  if (onProposalClick) {
                    onProposalClick(sessionProposalMap.get(session.id)!);
                    onClose();
                  }
                }}
              />
            </div>
          )}

          {/* Exam Revision Indicator */}
          {session.exam_revision_slot_id && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Type:</span>
              <Link
                href="/exams"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400 hover:bg-purple-200 dark:hover:bg-purple-900/50 transition-colors"
              >
                Exam Revision
              </Link>
            </div>
          )}

          {/* Extension Request Indicator */}
          {session.extension_request_id && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Extension:</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenExtensionRequest();
                }}
                disabled={isLoadingExtension}
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full transition-colors",
                  session.extension_request_status === "Pending"
                    ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 hover:bg-amber-200 dark:hover:bg-amber-900/50"
                    : session.extension_request_status === "Approved"
                    ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 hover:bg-green-200 dark:hover:bg-green-900/50"
                    : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50"
                )}
              >
                {isLoadingExtension ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Clock className="h-3 w-3" />
                )}
                {session.extension_request_status}
              </button>
            </div>
          )}

          {/* Session Linking */}
          {session.rescheduled_to && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-gray-600 dark:text-gray-400">Make-up Session</span>
                <Link
                  href={`/sessions/${session.rescheduled_to.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate?.();
                    onClose();
                  }}
                  className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <ArrowRight className="h-3 w-3" />
                  <span className="font-mono">#{session.rescheduled_to.id}</span>
                </Link>
              </div>
              <div className="text-xs text-gray-700 dark:text-gray-300 space-y-0.5 pl-2">
                <div className="flex items-center justify-between">
                  <span>
                    {new Date(session.rescheduled_to.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                    {session.rescheduled_to.time_slot && ` · ${session.rescheduled_to.time_slot}`}
                  </span>
                  <SessionStatusTag status={session.rescheduled_to.session_status} size="sm" className="text-[11px] px-1 py-0 truncate max-w-[60px]" />
                </div>
                {session.rescheduled_to.tutor_name && <div>{session.rescheduled_to.tutor_name}</div>}
              </div>
            </div>
          )}

          {session.make_up_for && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-gray-600 dark:text-gray-400">Original Session</span>
                <Link
                  href={`/sessions/${session.make_up_for.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate?.();
                    onClose();
                  }}
                  className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <ArrowRight className="h-3 w-3 rotate-180" />
                  <span className="font-mono">#{session.make_up_for.id}</span>
                </Link>
              </div>
              <div className="text-xs text-gray-700 dark:text-gray-300 space-y-0.5 pl-2">
                <div className="flex items-center justify-between">
                  <span>
                    {new Date(session.make_up_for.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                    {session.make_up_for.time_slot && ` · ${session.make_up_for.time_slot}`}
                  </span>
                  <SessionStatusTag status={session.make_up_for.session_status} size="sm" className="text-[11px] px-1 py-0 truncate max-w-[60px]" />
                </div>
                {session.make_up_for.tutor_name && <div>{session.make_up_for.tutor_name}</div>}
              </div>
            </div>
          )}

</div>;
  const feedbackSection = <section key="feedback" className={docked ? workspaceStyles.feedbackSection : "space-y-2"}>
    {docked && <div className={workspaceStyles.sectionHeading}><h3 className={workspaceStyles.paneSectionTitle}>Rating</h3>
      {session.performance_rating ? <StarRating rating={parseStarRating(session.performance_rating)} showEmpty size="sm" /> : <span className={workspaceStyles.sectionEmpty}>Not rated</span>}
      <div ref={setRatingTarget} className={workspaceStyles.actionSlot} /></div>}
              {!docked && session.performance_rating && (
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400">Rating:</span>
              <StarRating
                rating={parseStarRating(session.performance_rating)}
                showEmpty={true}
                size="sm"
              />
            </div>
          )}

          {/* Notes */}
          {session.notes && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <span className="text-xs font-medium text-gray-600 dark:text-gray-400">Comments:</span>
              <p className="text-xs text-gray-700 dark:text-gray-300 mt-0.5 whitespace-pre-wrap">
                {session.notes}
              </p>
            </div>
          )}


  </section>;
  const testsSection = <div key="tests">
          {/* Upcoming Tests Section */}
          {isLoadingTests ? (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-1.5">
                <div className="h-3 w-3 animate-pulse bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-3 w-12 animate-pulse bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
            </div>
          ) : upcomingTests.length > 0 && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              {docked ? <h3 className={workspaceStyles.paneSectionTitle}>Upcoming tests</h3> : <button
                onClick={() => setTestsExpanded(!testsExpanded)}
                className="flex items-center gap-1.5 w-full text-left"
              >
                {testsExpanded ? <ChevronDown className="h-3 w-3 text-gray-500" /> : <ChevronRight className="h-3 w-3 text-gray-500" />}
                <AlertTriangle className="h-3 w-3 text-amber-700" />
                <span className="text-xs font-medium text-gray-600 dark:text-gray-400">Tests</span>
                <CountBadge count={upcomingTests.length} tone="warning" className="ml-auto" />
              </button>}
              {(docked || testsExpanded) && (
                <div className="mt-1.5 space-y-1.5 pl-4">
                  {upcomingTests.map(test => (
                    <div key={test.event_id} className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className={cn(
                          "px-1 py-0.5 rounded text-[11px] font-medium text-white flex-shrink-0",
                          test.event_type.toLowerCase().includes('quiz') ? 'bg-green-500' :
                          test.event_type.toLowerCase().includes('exam') ? 'bg-purple-500' : 'bg-red-500'
                        )}>
                          {test.event_type}
                        </span>
                        <span className="truncate text-gray-700 dark:text-gray-300">{test.title}</span>
                        <span className="text-gray-500 ml-auto flex-shrink-0">{test.days_until}d</span>
                        {test.description && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedTest(expandedTest === test.event_id ? null : test.event_id);
                            }}
                            className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded flex-shrink-0"
                            title="Show syllabus"
                          >
                            <Info className={cn("h-3 w-3", expandedTest === test.event_id ? "text-amber-700" : "text-gray-500")} />
                          </button>
                        )}
                      </div>
                      {expandedTest === test.event_id && test.description && (
                        <div className="pl-5 text-[11px] text-gray-600 dark:text-gray-400 whitespace-pre-wrap bg-gray-50 dark:bg-gray-800/50 rounded p-1.5 max-h-24 overflow-y-auto">
                          {test.description}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

</div>;
  const recapSection = <div key="recap">
          {/* Recap Section (Previous Session + Homework to Check) */}
          {isLoadingDetails ? (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-1.5">
                <div className="h-3 w-3 animate-pulse bg-gray-200 dark:bg-gray-700 rounded" />
                <div className="h-3 w-12 animate-pulse bg-gray-200 dark:bg-gray-700 rounded" />
              </div>
            </div>
          ) : (detailedSession?.previous_session || (detailedSession?.homework_completion && detailedSession.homework_completion.length > 0)) && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              {docked ? <h3 className={workspaceStyles.paneSectionTitle}>Previous lesson</h3> : <button
                onClick={() => setRecapExpanded(!recapExpanded)}
                className="flex items-center gap-1.5 w-full text-left"
              >
                {recapExpanded ? <ChevronDown className="h-3 w-3 text-gray-500" /> : <ChevronRight className="h-3 w-3 text-gray-500" />}
                <History className="h-3 w-3 text-[#8b6f47]" />
                <span className="text-xs font-medium text-gray-600 dark:text-gray-400">Recap</span>
                <CountBadge count={uncheckedHwCount} tone="warning" className="ml-auto" />
              </button>}
              {(docked || recapExpanded) && (
                <div className={docked ? workspaceStyles.recapBody : "mt-1.5 space-y-2 pl-4"}>
                  {/* Previous Session Info */}
                  {detailedSession?.previous_session && (
                    <div className="text-xs">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Link
                            href={`/sessions/${detailedSession.previous_session.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate?.();
                              onClose();
                            }}
                            className="text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {new Date(detailedSession.previous_session.session_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                            {detailedSession.previous_session.time_slot && (
                              <span className="text-gray-500 dark:text-gray-400 ml-1">· {detailedSession.previous_session.time_slot}</span>
                            )}
                          </Link>
                          <Link
                            href={`/sessions/${detailedSession.previous_session.id}`}
                            target="_blank"
                            onClick={(e) => e.stopPropagation()}
                            className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
                            title="Open in new tab"
                          >
                            <ExternalLink className="h-3 w-3 text-gray-500" />
                          </Link>
                        </div>
                        {detailedSession.previous_session.performance_rating && (
                          <div className="flex">
                            {Array.from({ length: 5 }).map((_, i) => (
                              <Star key={i} className={cn("h-2.5 w-2.5", i < starCount ? "fill-yellow-400 text-yellow-700" : "text-gray-300")} />
                            ))}
                          </div>
                        )}
                      </div>
                      {/* Previous CW */}
                      {prevClasswork.length > 0 && (
                        <div className="mt-1 space-y-0.5">
                          {prevClasswork.map((ex) => (
                            <ExerciseItem key={`${ex.id ?? ex.pdf_name ?? ex.url}-${ex.page_start ?? 0}`} exercise={ex} stamp={printStamp} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {/* Homework to check, markable in place */}
                  {detailedSession?.homework_completion && detailedSession.homework_completion.length > 0 && (
                    <div className="text-xs">
                      <span className="text-gray-500 text-[11px]">Homework to check</span>
                      <HomeworkCheckList
                        items={detailedSession.homework_completion}
                        sessionId={session.id}
                        readOnly={isReadOnly}
                        onMarked={handleHomeworkMarked}
                        className="divide-y divide-gray-100 dark:divide-gray-800"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

</div>;
  const exercisesSection = <div key="exercises">{(docked || session.exercises && session.exercises.length > 0) && <ExercisesList
    exercises={(docked ? detailedSession?.exercises : undefined) || session.exercises || []} session={session} docked={docked} loading={isLoadingDetails}
    classworkActions={docked && <div ref={setClassworkTarget} className={workspaceStyles.actionSlot} />}
    homeworkActions={docked && <div ref={setHomeworkTarget} className={workspaceStyles.actionSlot} />}
  />}</div>;
  const bodySections = [factsSection, backgroundSection, feedbackSection, testsSection, recapSection, exercisesSection];

  return (
    <FloatingPortal>
      <FloatingFocusManager context={context} disabled={docked || (!nativeDetail.enabled && !returnFocusTo) || !isTopmost || anyModalOpen} modal={asSheet} initialFocus={nativeDetail.enabled ? -1 : 0} returnFocus={!docked && isTopmost && !anyModalOpen ? nativeDetail.returnFocus : false} closeOnFocusOut={false}>
      <PopoverShell
        sheet={sheet}
        floatingRef={setSurface}
        floatingProps={docked ? { role: "region", "aria-label": "Session details", "data-session-details": true } : getFloatingProps(nativeDetail.enabled ? { role: "dialog", "aria-label": "Session details", "aria-modal": asSheet || undefined } : undefined)}
        className={shellClass}
        header={
          <div className={docked ? workspaceStyles.paneHeader : undefined}>
            {/* Close button */}
            <IconButton label="Close" icon={X} size="sm" onClick={sheet.close} className={cn("absolute top-2 right-2", docked && "!top-4 !right-4")} />

            {/* Header */}
            <div className={cn("pr-6", docked ? workspaceStyles.identityHeader : "mb-3")}>
              <div className="flex items-center gap-2">
                <p data-student-code className="text-sm font-bold text-gray-600 dark:text-gray-400">
                  {session.school_student_id ? `${showLocationPrefix && session.location ? `${session.location}-` : ""}${session.school_student_id}` : "N/A"}
                </p>
                {!docked && <span className="text-[11px] text-gray-500 font-mono">#{session.id}</span>}
                <EditableLessonNumberBadge
                  lessonNumber={session.lesson_number}
                  movedLessonNumber={session.moved_lesson_number}
                  size="sm"
                  disabled={isReadOnly}
                  onSave={saveLessonNumber}
                />
              </div>
              <div data-native-session-target ref={nativeDetail.identity} className={cn((nativeDetail.enabled || docked) && "flex flex-wrap items-center gap-1.5")}>
              <Link
                href={`/students/${session.student_id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate?.();
                  onClose();
                }}
                className={cn("text-lg font-bold text-gray-900 dark:text-gray-100 hover:text-blue-600 dark:hover:text-blue-400 hover:underline", docked && workspaceStyles.paneName)}
              >
                {session.student_name || "Unknown Student"}
              </Link>
              {(nativeDetail.enabled || docked) && session.grade && <GradeBadge className="text-xs px-1.5 py-0.5 rounded text-gray-800" grade={session.grade} langStream={session.lang_stream} />}
              {(nativeDetail.enabled || docked) && session.school && <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">{session.school}</span>}
              </div>
            </div>
            {docked && <div className={workspaceStyles.lessonContext}>
              <div className={workspaceStyles.lessonWhen}>
                <span>{new Date(session.session_date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                {parsed && <span>{parsed.start} - {parsed.end}</span>}
                <SessionStatusTag status={getDisplayStatus(session)} size="sm" />
              </div>
              <div className={workspaceStyles.contextActions}>
                <div ref={setAttendanceTarget} className={workspaceStyles.attendanceActions} />
                <details ref={moreActionsRef} className={workspaceStyles.moreActions}>
                  <summary aria-label="More session actions"><MoreHorizontal className="h-4 w-4" aria-hidden="true" />More<ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /></summary>
                  <div ref={setMoreTarget} className={workspaceStyles.actionMenu} />
                </details>
              </div>
            </div>}
            {docked && <Segmented label="Session section" appearance="expressive" size="sm"
              value={dockSection} onChange={setDockSection} className={workspaceStyles.paneTabs}
              options={[{ value: "work", label: "Work", icon: PenTool }, { value: "recap", label: "Recap", icon: History }, { value: "info", label: "Info", icon: Info }]} />}
          </div>
        }
      >
        <div className={docked ? workspaceStyles.paneContent : undefined}>
        <div data-session-detail-body className={docked ? workspaceStyles.paneBody : undefined} onClickCapture={event => {
          // Portalled action events follow their owner through this body.
          if (docked && moreActionsRef.current?.open && event.target instanceof Element && event.target.closest("button, a")) moreActionsRef.current.open = false;
        }}>
        {showsMakeupEligibility(detailedSession || session) && <MakeupEligibilityNotice eligibility={(detailedSession || session).makeup_eligibility} targetDate={session.make_up_for_id ? session.session_date : undefined} compact />}
        {detailedSession?.show_handover_first_lesson && detailedSession?.handover_prospect && (
          <div className="mb-3 px-3 py-2.5 rounded-lg border-2 bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700">
            <button
              type="button"
              onClick={() => setHandoverExpanded(!handoverExpanded)}
              aria-expanded={handoverExpanded}
              className="flex items-start gap-2.5 w-full text-left"
            >
              <StickyNote className="h-4 w-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" />
              <p className="flex-1 min-w-0 text-xs font-semibold text-amber-800 dark:text-amber-200">
                First lesson — handover from {formatProspectCode(
                  detailedSession.handover_prospect.source_branch,
                  detailedSession.handover_prospect.primary_student_id,
                )}
                {detailedSession.handover_prospect.student_name && ` ${detailedSession.handover_prospect.student_name}`}
              </p>
              {handoverExpanded
                ? <ChevronDown className="h-3 w-3 mt-1 shrink-0 text-amber-700 dark:text-amber-300" />
                : <ChevronRight className="h-3 w-3 mt-1 shrink-0 text-amber-700 dark:text-amber-300" />}
            </button>
            {handoverExpanded && (
              <div className="pl-[26px]">
                {detailedSession.handover_prospect.tutor_remark ? (
                  <p className="mt-1 text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                    {detailedSession.handover_prospect.tutor_remark}
                  </p>
                ) : (
                  <p className="mt-1 text-xs italic text-gray-500 dark:text-gray-400">
                    No handover notes were left.
                  </p>
                )}
                <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                  {detailedSession.handover_prospect.tutor_name && `— ${detailedSession.handover_prospect.tutor_name}`}
                  {detailedSession.handover_prospect.submitted_at && ` · ${formatShortDate(detailedSession.handover_prospect.submitted_at)}`}
                </p>
              </div>
            )}
          </div>
        )}

        {docked ? <div className={workspaceStyles.detailSections}>
          <div role="region" aria-label="Work" hidden={dockSection !== "work"} className={workspaceStyles.paneSections}>
            {exercisesSection}{feedbackSection}
          </div>
          <div role="region" aria-label="Recap" hidden={dockSection !== "recap"} className={workspaceStyles.paneSections}>
            {recapSection}{testsSection}
            {!isLoadingDetails && !detailedSession?.previous_session && !detailedSession?.homework_completion?.length && !upcomingTests.length && <p className={workspaceStyles.sectionEmpty}>No previous lesson or homework to check.</p>}
          </div>
          <div role="region" aria-label="Info" hidden={dockSection !== "info"} className={workspaceStyles.paneSections}>
            {factsSection}{backgroundSection}
            <section className={workspaceStyles.shortcutsInfo}>
              <h3 className={workspaceStyles.paneSectionTitle}>Shortcuts</h3>
              <div className={workspaceStyles.shortcutGrid}>{[["A", "Attended"], ["N", "No show"], ["C", "Classwork"], ["H", "Homework"], ["R", "Rate"], ["E", "Edit"]].map(([key, label]) => <span key={key}><kbd>{key}</kbd>{label}</span>)}</div>
            </section>
          </div>
        </div> : <div className="space-y-2 text-sm mb-4">{bodySections}</div>}

        {/* Action Buttons */}
        <SessionActionButtons
          session={session}
          size="md"
          showLabels
          disablePushRight
          actionTargets={dockActionTargets}
          actionLabels={docked ? { cw: isReadOnly ? "View" : "Manage", hw: isReadOnly ? "View" : "Manage", rate: isReadOnly ? "View" : "Rate" } : undefined}
          loadingActionId={loadingActionId}
          className={cn("mb-3 pt-3 border-t border-gray-200 dark:border-gray-700", docked && workspaceStyles.paneActions)}
        />

        </div>
        <div className={docked ? workspaceStyles.paneFooter : undefined}>
        {/* The way out to the session's own page, and into lesson mode. Both
            end in links, so Ctrl+click and middle-click open a new tab.
            Lesson mode opens either for the whole class, which is every
            student the tutor has in this time slot, or for this student only.
            A cancelled session, or one waiting for or booked into a make-up,
            has no lesson to teach, so it offers no lesson mode. */}
        {(() => {
          const canTeach = !(
            session.session_status.includes("Pending Make-up") ||
            session.session_status.includes("Make-up Booked") ||
            session.session_status === "Cancelled"
          );
          const wholeClassHref = session.tutor_id != null
            ? lessonHref(`/sessions/lesson?${new URLSearchParams({
                date: session.session_date,
                slot: session.time_slot,
                tutor_id: String(session.tutor_id),
              }).toString()}`, session.id)
            : null;
          const menuItem = "block w-full whitespace-nowrap px-3 py-1.5 text-left text-sm hover:bg-primary/10";
          if (docked) {
            const studentHref = lessonHref(`/sessions/${session.id}?lesson=true`);
            const leave = (event: React.MouseEvent<HTMLAnchorElement>) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              onNavigate?.(); onClose();
            };
            const openLesson = (event: React.MouseEvent<HTMLAnchorElement>, kind: "class" | "single") => {
              if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              const source = transitionSource ?? dockTarget;
              const panel = detailSurface.current;
              if (preview === "motion" && source && panel) {
                const returnFocus = event.currentTarget;
                const handled = kind === "single"
                  ? requestSingleLesson(session, source, { panel, returnFocus, beforeNavigate: onClose })
                  : requestLessonOpening({
                      kind: "class", href: wholeClassHref!, source, returnFocus, beforeNavigate: onClose,
                      identity: panel.querySelector<HTMLElement>("[data-native-session-target]"),
                      from: panel.getBoundingClientRect(),
                      tutor: session.tutor_name ?? "", slot: session.time_slot, date: session.session_date,
                      location: session.location ?? "", student: session.student_name ?? "", grade: session.grade, school: session.school,
                    });
                if (handled) {
                  event.preventDefault();
                  onNavigate?.();
                  return;
                }
              }
              leave(event);
            };
            return <div>
              <div className={workspaceStyles.footerHeading}>
                {canTeach && <p className={workspaceStyles.paneSectionTitle}>Lesson mode</p>}
                <Link href={`/sessions/${session.id}`} onClick={leave} className={workspaceStyles.detailLink}>View details <ExternalLink className="h-3.5 w-3.5" /></Link>
              </div>
              {canTeach && <>
                <div className={workspaceStyles.lessonLinks}>
                  {wholeClassHref && <Link href={wholeClassHref} onClick={event => openLesson(event, "class")} className={buttonClasses({ variant: "primary" })}>Whole class</Link>}
                  <Link href={studentHref} onClick={event => openLesson(event, "single")} className={buttonClasses({ variant: wholeClassHref ? "secondary" : "primary" })}>This student</Link>
                </div>
              </>}
            </div>;
          }
          return (
            <div className="flex gap-2">
              <Link
                href={`/sessions/${session.id}`}
                onClick={() => {
                  onNavigate?.();
                  onClose();
                }}
                className={cn(buttonClasses({ variant: "primary", size: "sm" }), "min-w-0 flex-1")}
              >
                View details
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              {canTeach && (
                <button
                  type="button"
                  ref={lessonMenu.refs.setReference}
                  {...lessonMenuInteractions.getReferenceProps({
                    onClick: () => setLessonChoiceOpen((open) => !open),
                  })}
                  aria-haspopup="menu"
                  aria-expanded={lessonChoiceOpen}
                  className={cn(buttonClasses({ variant: "secondary", size: "sm" }), "shrink-0")}
                >
                  Lesson mode
                  <ChevronDown className={cn("h-3.5 w-3.5 text-ink-subtle transition-transform", lessonChoiceOpen && "rotate-180")} aria-hidden="true" />
                </button>
              )}
              {canTeach && lessonChoiceOpen && (
                <FloatingPortal>
                  <div
                    ref={lessonMenu.refs.setFloating}
                    style={{ ...lessonMenu.floatingStyles, zIndex: zIndex + 1 }}
                    {...lessonMenuInteractions.getFloatingProps()}
                    role="menu"
                    aria-label="Open lesson mode for"
                    className="min-w-[10rem] rounded-lg border border-line bg-paper py-1 shadow-lg"
                  >
                    {wholeClassHref && (
                      // A new tab, the same as the Lesson button on a time slot's header.
                      <a
                        href={wholeClassHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        onClick={(event) => {
                          if (nativeDetail.enabled && preview === "motion" && transitionSource && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
                            const panel = refs.floating.current;
                            const handled = requestLessonOpening({
                              href: wholeClassHref, source: transitionSource, beforeNavigate: onClose,
                              returnFocus: lessonMenu.refs.domReference.current instanceof HTMLElement ? lessonMenu.refs.domReference.current : undefined,
                              identity: panel?.querySelector<HTMLElement>("[data-native-session-target]") ?? transitionSource.querySelector<HTMLElement>("[data-native-session-identity]"),
                              from: panel?.getBoundingClientRect() ?? transitionSource.getBoundingClientRect(),
                              tutor: session.tutor_name ?? "", slot: session.time_slot, date: session.session_date,
                              location: session.location ?? "", student: session.student_name ?? "", grade: session.grade, school: session.school,
                            });
                            if (handled) event.preventDefault();
                          }
                          setLessonChoiceOpen(false);
                          if (nativeDetail.enabled) transitionSource?.focus({ preventScroll: true });
                        }}
                        className={menuItem}
                      >
                        Whole class
                      </a>
                    )}
                    <Link
                      href={lessonHref(`/sessions/${session.id}?lesson=true`)}
                      role="menuitem"
                      onClick={(event) => {
                        setLessonChoiceOpen(false);
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                        if (nativeDetail.enabled && transitionSource && requestSingleLesson(session, transitionSource, {
                          panel: refs.floating.current,
                          returnFocus: lessonMenu.refs.domReference.current instanceof HTMLElement ? lessonMenu.refs.domReference.current : undefined,
                          beforeNavigate: onClose,
                        })) { event.preventDefault(); return; }
                        onNavigate?.();
                        onClose();
                      }}
                      className={menuItem}
                    >
                      This student only
                    </Link>
                  </div>
                </FloatingPortal>
              )}
            </div>
          );
        })()}

        {/* Compact quick views retain their existing shortcut hint. */}
        {!docked && !asSheet && <div className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-700 text-[11px] text-gray-500 dark:text-gray-400 text-center">
          <span className="font-mono">A</span>=Attended <span className="font-mono">N</span>=No Show <span className="font-mono">C</span>=CW <span className="font-mono">H</span>=HW <span className="font-mono">R</span>=Rate <span className="font-mono">E</span>=Edit
        </div>}
        </div>
        </div>
      </PopoverShell>
      </FloatingFocusManager>

      {/* Modals triggered by keyboard shortcuts */}
      {exerciseModalType && session && (
        <ExerciseModal
          session={session}
          exerciseType={exerciseModalType}
          isOpen={true}
          onClose={() => setExerciseModalType(null)}
        />
      )}

      {isRateModalOpen && session && (
        <RateSessionModal
          session={session}
          isOpen={true}
          onClose={() => setIsRateModalOpen(false)}
        />
      )}

      {isEditModalOpen && session && (
        <EditSessionModal
          session={session}
          isOpen={true}
          onClose={() => setIsEditModalOpen(false)}
        />
      )}
      {isExtensionModalOpen && extensionRequest && (
        <ExtensionRequestReviewModal
          request={extensionRequest}
          isOpen={true}
          onClose={() => {
            setIsExtensionModalOpen(false);
            setExtensionRequest(null);
          }}
          onApproved={() => {
            if (session) {
              updateSessionInCache({ ...session, extension_request_status: "Approved" });
            }
          }}
          onRejected={() => {
            if (session) {
              updateSessionInCache({ ...session, extension_request_status: "Rejected" });
            }
          }}
          adminTutorId={user?.id ?? 0}
          readOnly={!isAdmin}
        />
      )}
    </FloatingPortal>
  );
}
