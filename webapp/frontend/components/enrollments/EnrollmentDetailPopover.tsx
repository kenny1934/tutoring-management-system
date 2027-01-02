"use client";

import { billingPaymentHref } from "@/lib/billing-workflow";
import { formatShortDate, formatMOP } from "@/lib/formatters";
import { TimeRangeInput } from "@/components/controls/TimeRangeInput";
import { normaliseTimeSlot, parseTimeRange, sameTimeSlot } from "@/lib/time-slots";

import { useMemo, useEffect, useState, useRef, memo, type ReactNode } from "react";
import { useEnrollmentSessions, useLocations, useTutors } from "@/lib/hooks";
import { departureLabel, isHomeBranch, pickableTutors, withCurrentTutor } from "@/lib/employment";
import { enrollmentsAPI } from "@/lib/api";
import Link from "next/link";
import { BillingSupplementPaymentButton } from "@/components/billing/BillingSupplementPaymentButton";
import { EnrollmentReceiptModal } from "@/components/billing/EnrollmentReceiptModal";
import { PaymentMethodBadge } from "@/components/payments/PaymentMethodBadge";

import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useDismiss,
  useInteractions,
  FloatingPortal,
} from "@floating-ui/react";
import { useAsSheet, usePopoverSheet, PopoverShell, fitToScreen } from "@/hooks/usePopoverSheet";
import { X, CreditCard, ExternalLink, Check, Edit2, CalendarX, XCircle, Copy, Share } from "lucide-react";
import { shareOrCopy, useCanShare } from "@/lib/share";
import { cn, formatError } from "@/lib/utils";
import { fetchSummerFeeMessage } from "@/lib/summer-fee-message-fetch";
import { useToast } from "@/contexts/ToastContext";
import { getTutorSortName } from "@/components/zen/utils/sessionSorting";
import { SessionStatusTag } from "@/components/ui/session-status-tag";
import { getDisplayPaymentStatus } from "@/lib/enrollment-utils";
import { PaymentStatusBadge } from "@/components/payments/PaymentStatusBadge";
import { getDisplayStatus } from "@/lib/session-status";
import { ScheduleChangeReviewModal } from "@/components/enrollments/ScheduleChangeReviewModal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { Enrollment, Tutor } from "@/types";
import { TutorLink } from "@/components/tutors/TutorLink";
import { useAuth } from "@/contexts/AuthContext";
import { GradeBadge } from "@/components/ui/grade-label";
import { Button, IconButton, Label, Select, buttonClasses } from "@/components/controls";

/** Stable empty list so a fetch in flight does not recompute the narrowing. */
const EMPTY_TUTORS: Tutor[] = [];

// Day options (short form)
const DAY_OPTIONS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// Time options based on day type
const WEEKDAY_TIMES = ["16:45 - 18:15", "18:25 - 19:55"];
const WEEKEND_TIMES = ["10:00 - 11:30", "11:45 - 13:15", "14:30 - 16:00", "16:15 - 17:45", "18:00 - 19:30"];

// Check if day is weekend
const isWeekend = (day: string) => day === "Sat" || day === "Sun" || day === "Saturday" || day === "Sunday";

// Get time options based on selected day
const getTimeOptions = (day: string) => (isWeekend(day) ? WEEKEND_TIMES : WEEKDAY_TIMES);

function fact(label: string, value: ReactNode) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-gray-600 dark:text-gray-400">{label}</span>
      <span className="min-w-0 break-words text-right text-gray-900 dark:text-gray-100">{value}</span>
    </div>
  );
}

function coverageDates({ first_lesson_date: first, effective_end_date: end }: Enrollment) {
  if (!first) return end ? "Ends " + formatShortDate(end) : null;
  if (!end) return "Starts " + formatShortDate(first);
  if (first === end) return formatShortDate(first);
  const start = formatShortDate(first);
  return (
    (first.slice(0, 4) === end.slice(0, 4) ? start.replace(/, \d{4}$/, "") : start) + " – " + formatShortDate(end)
  );
}

interface EnrollmentDetailPopoverProps {
  enrollment: Enrollment | null;
  isOpen: boolean;
  onClose: () => void;
  clickPosition: { x: number; y: number } | null;
  onNavigate?: () => void;
  onStatusChange?: () => void;
  zIndex?: number;
}

export const EnrollmentDetailPopover = memo(function EnrollmentDetailPopover({
  enrollment,
  isOpen,
  onClose,
  clickPosition,
  onNavigate,
  onStatusChange,
  zIndex = 9999,
}: EnrollmentDetailPopoverProps) {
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

  const [receiptId, setReceiptId] = useState<string | null>(null);
  useEffect(() => {
    if (!isOpen) setReceiptId(null);
  }, [isOpen, enrollment?.id]);
  const recording = !!receiptId && receiptId === enrollment?.billing_payment_id && isOpen;
  const asSheet = useAsSheet();
  const { refs, floatingStyles, context } = useFloating({
    open: isOpen && !recording,
    onOpenChange: (open) => {
      if (!open) onClose();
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

  // On a phone the popover is a sheet along the bottom of the screen.
  const sheet = usePopoverSheet(asSheet, floatingStyles, onClose, zIndex);

  // Use setPositionReference for virtual references
  useEffect(() => {
    if (virtualReference) {
      refs.setPositionReference(virtualReference);
    }
  }, [virtualReference, refs]);

  // Fetch locations and tutors for editing
  const { data: allLocations = [] } = useLocations();
  // The whole roster. The dropdown narrows it below, but this enrollment may
  // already belong to somebody who has left, and their name has to come from
  // somewhere.
  const { data: allTutors = EMPTY_TUTORS } = useTutors();
  const { isReadOnly, isAdmin } = useAuth();
  const canWrite = isAdmin && !isReadOnly;

  // Filter locations (exclude "Various" placeholder)
  const locations = useMemo(() => allLocations.filter((loc) => loc !== "Various"), [allLocations]);

  // Action states
  const [markedAsPaid, setMarkedAsPaid] = useState(false);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const pane = useRef<HTMLDivElement>(null);
  const [heldHeight, setHeldHeight] = useState(0);
  const [actionError, setActionError] = useState("");
  const [editing, setIsEditingSchedule] = useState(false);
  const [editedDay, setEditedDay] = useState("");
  const [editedTime, setEditedTime] = useState("");
  const [editedLocation, setEditedLocation] = useState("");
  const [editedTutorId, setEditedTutorId] = useState<number | null>(null);
  const [isCustomTime, setIsCustomTime] = useState(false);
  const [savedSchedule, setSavedSchedule] = useState<{
    day: string;
    time: string;
    location: string;
    tutorId: number;
    tutorName: string;
  } | null>(null);

  // Schedule change modal state
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);

  // Confirmation dialog states
  const [confirmPayment, setConfirmPayment] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  // Let each dialog handle its own Escape and outside clicks.
  const dismiss = useDismiss(context, {
    enabled: !recording && !isScheduleModalOpen && !confirmPayment && !confirmCancel,
    outsidePress: !asSheet,
  });
  const { getFloatingProps } = useInteractions([dismiss]);

  // Copy fee message states
  const [isCopying, setIsCopying] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const canShare = useCanShare();
  const { showToast } = useToast();

  // Filter tutors by selected location. Only people who can still be given work
  // are offered, but whoever this enrollment is already assigned to is added
  // back, so a tutor who has left does not leave the field looking empty when
  // it is not.
  const filteredTutors = useMemo(() => {
    if (!editedLocation) return [];
    const offerable = pickableTutors(allTutors.filter((t) => isHomeBranch(t, editedLocation)));
    return [...withCurrentTutor(offerable, editedTutorId, allTutors)].sort((a, b) =>
      getTutorSortName(a.tutor_name).localeCompare(getTutorSortName(b.tutor_name)),
    );
  }, [allTutors, editedLocation, editedTutorId]);

  // Get time options based on current day
  const timeOptions = useMemo(() => getTimeOptions(editedDay), [editedDay]);

  useEffect(() => {
    setMarkedAsPaid(false);
    setActionError("");
    setConfirmPayment(false);
    setConfirmCancel(false);
    setIsEditingSchedule(false);
    setIsScheduleModalOpen(false);
    setSavedSchedule(null);
    setCopySuccess(false);
  }, [enrollment?.id, isOpen]);

  // Fetch sessions for this enrollment
  const {
    data: sessions = [],
    isLoading: sessionsLoading,
    error: sessionsError,
  } = useEnrollmentSessions(enrollment?.id);

  // Get upcoming sessions (today or future, limit to 2)
  const upcomingSessions = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return sessions
      .filter((s) => {
        const sessionDate = new Date(s.session_date + "T00:00:00");
        sessionDate.setHours(0, 0, 0, 0);
        return sessionDate >= today && s.session_status !== "Cancelled";
      })
      .sort(
        (a, b) =>
          a.session_date.localeCompare(b.session_date) ||
          normaliseTimeSlot(a.time_slot || "").localeCompare(normaliseTimeSlot(b.time_slot || "")),
      )
      .slice(0, 2);
  }, [sessions]);

  if (!isOpen || !enrollment) return null;

  const isPending = enrollment.payment_status === "Pending Payment";
  const receiptPaymentId = isPending && canWrite ? enrollment.billing_payment_id : null;
  const showMarkAsPaid = isPending && !markedAsPaid && canWrite && !enrollment.billing_payment_id;

  // Check if any sessions have been attended - cannot cancel if so
  const hasAttendedSessions = sessions.some(
    (s) => s.session_status === "Attended" || s.session_status === "Attended (Make-up)",
  );
  const showCancelButton =
    (enrollment.payment_status === "Pending Payment" || enrollment.payment_status === "Overdue") &&
    !markedAsPaid &&
    !hasAttendedSessions &&
    canWrite &&
    !sessionsLoading &&
    !sessionsError &&
    !enrollment.billing_payment_id;

  // Format date relative to today
  const formatSessionDate = (dateStr: string) => {
    const date = new Date(dateStr + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    if (date.toDateString() === today.toDateString()) return "Today";
    if (date.toDateString() === tomorrow.toDateString()) return "Tomorrow";
    return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  };

  const handleMarkAsPaid = async () => {
    if (!enrollment) return;
    if (!showMarkAsPaid) return;
    setActionError("");
    setMarkingPaid(true);
    try {
      await enrollmentsAPI.update(enrollment.id, { payment_status: "Paid" });
      setMarkedAsPaid(true);
      onStatusChange?.();
    } catch (err) {
      setActionError(formatError(err, "Could not confirm payment. Try again."));
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleCancelEnrollment = async () => {
    if (!enrollment) return;

    if (!showCancelButton) return;
    setActionError("");
    setIsCancelling(true);
    try {
      await enrollmentsAPI.cancel(enrollment.id);
      onStatusChange?.();
      onClose();
    } catch (err) {
      setActionError(formatError(err, "Could not cancel enrollment. Try again."));
    } finally {
      setIsCancelling(false);
    }
  };

  const currentSchedule = savedSchedule ?? {
    day: enrollment.assigned_day || "",
    time: enrollment.assigned_time || "",
    location: enrollment.location || "",
    tutorId: enrollment.tutor_id || 0,
    tutorName: enrollment.tutor_name || "",
  };
  const canEdit = canWrite && enrollment.payment_status !== "Cancelled";
  const isEditingSchedule = editing && canEdit;
  const selectedTutor = filteredTutors.find((tutor) => tutor.id === editedTutorId);
  const changed =
    editedDay !== currentSchedule.day ||
    !sameTimeSlot(editedTime, currentSchedule.time) ||
    editedLocation !== currentSchedule.location ||
    editedTutorId !== currentSchedule.tutorId;
  const scheduleReady =
    canEdit && changed && !!(editedDay && editedLocation && selectedTutor && parseTimeRange(editedTime));

  function startEditing() {
    // Keep the sheet anchored as the payment actions give way to the editor.
    setHeldHeight(pane.current?.offsetHeight ?? 0);
    const { day, time, location, tutorId } = currentSchedule;
    const slot = normaliseTimeSlot(time);
    setEditedDay(day);
    setEditedTime(slot);
    setEditedLocation(location);
    setEditedTutorId(tutorId || null);
    setIsCustomTime(!!slot && !getTimeOptions(day).includes(slot));
    setIsEditingSchedule(true);
  }

  const nextSchedule = selectedTutor && {
    day: editedDay,
    time: editedTime,
    location: editedLocation,
    tutorId: selectedTutor.id,
    tutorName: selectedTutor.tutor_name,
  };

  // Handle location change - reset tutor when location changes
  const handleLocationChange = (newLocation: string) => {
    setEditedLocation(newLocation);
    setEditedTutorId(null); // Reset tutor when location changes
  };

  // Handle day change - reset time if current time is not in new options
  const handleDayChange = (newDay: string) => {
    setEditedDay(newDay);
    const newOptions = getTimeOptions(newDay);
    if (!isCustomTime && editedTime && !newOptions.includes(editedTime)) {
      setEditedTime("");
    }
  };

  // Handle copy fee message
  const handleCopyFeeMessage = async () => {
    if (!enrollment?.id) return;
    setIsCopying(true);
    setCopySuccess(false);
    try {
      // Published Summer enrollments price via the summer config, so the
      // generic fee-message endpoint rejects them; build the summer message
      // from the application context instead.
      const message =
        enrollment.enrollment_type === "Summer" && enrollment.summer_application_id
          ? await fetchSummerFeeMessage(enrollment.summer_application_id)
          : (await enrollmentsAPI.getFeeMessage(enrollment.id, "zh", enrollment.lessons_paid)).message;
      if ((await shareOrCopy(message)) !== "copied") return;
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch (error) {
      console.error("Failed to copy fee message:", error);
      showToast(formatError(error, "Failed to copy fee message"), "error");
    } finally {
      setIsCopying(false);
    }
  };

  if (recording && receiptId && receiptPaymentId) {
    return (
      <EnrollmentReceiptModal
        key={receiptId}
        enrollment={enrollment}
        paymentId={receiptId}
        onCancel={() => setReceiptId(null)}
        onSaved={() => {
          setReceiptId(null);
          onStatusChange?.();
          onClose();
        }}
      />
    );
  }

  const feeStatus = markedAsPaid ? "Paid" : getDisplayPaymentStatus(enrollment);
  const showDueDate = feeStatus === "Unpaid" || feeStatus === "Overdue";
  const dates = coverageDates(enrollment);
  const method = enrollment.billing_payment_id ? enrollment.billing_payment_method : null;
  const openPayment = enrollment.billing_payment_id && !receiptPaymentId;
  const busy = markingPaid || isCancelling;

  function navigate(event: React.MouseEvent) {
    event.stopPropagation();
    onNavigate?.();
    onClose();
  }

  return (
    <FloatingPortal>
      <PopoverShell
        sheet={sheet}
        floatingRef={refs.setFloating}
        floatingProps={getFloatingProps()}
        className={cn(
          "bg-paper border-2 border-line-strong shadow-lg p-4",
          sheet.asSheet ? sheet.sheetClass : "paper-texture rounded-lg w-[min(324px,92vw)]",
        )}
        header={
          <>
            {/* Close button */}
            <IconButton
              label="Close"
              icon={X}
              size="sm"
              onClick={sheet.close}
              className="absolute top-2 right-2"
            />

            <div className="mb-2 pr-7">
              <div className="flex items-center gap-2 text-sm mb-0.5 [&>*:first-child]:shrink-0">
                <span className="font-semibold">{enrollment.school_student_id}</span>
                {enrollment.grade && (
                  <GradeBadge
                    className="text-xs px-1.5 py-0.5 rounded text-gray-800"
                    grade={enrollment.grade}
                    langStream={enrollment.lang_stream}
                  />
                )}
                {enrollment.school && (
                  <span
                    title={enrollment.school}
                    className="text-xs truncate bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded"
                  >
                    {enrollment.school}
                  </span>
                )}
              </div>
              <div className="break-words">
                {" "}
                <Link
                  href={`/students/${enrollment.student_id}`}
                  onClick={navigate}
                  className="text-lg font-bold text-gray-900 dark:text-gray-100 hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                >
                  {enrollment.student_name || "Unknown Student"}
                </Link>
              </div>
            </div>
          </>
        }
      >
        <div className="text-sm" ref={pane} style={{ minHeight: isEditingSchedule ? heldHeight : undefined }}>
          <div className="flex gap-2 items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              {enrollment.enrollment_type && (
                <span
                  className={cn(
                    "px-2 py-0.5 rounded text-xs font-medium",
                    enrollment.enrollment_type === "Trial"
                      ? "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300"
                      : enrollment.enrollment_type === "One-Time"
                        ? "bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300"
                        : enrollment.enrollment_type === "Summer"
                          ? "bg-orange-100 dark:bg-orange-900/50 text-orange-700 dark:text-orange-300"
                          : "bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300",
                  )}
                >
                  {enrollment.enrollment_type}
                </span>
              )}
              <span className="text-xs text-ink-subtle">#{enrollment.id}</span>
            </div>
            {!isEditingSchedule && canEdit && (
              <Button size="sm" icon={Edit2} disabled={busy} onClick={startEditing}>
                Edit schedule
              </Button>
            )}
          </div>
          {isEditingSchedule ? (
            <div className="space-y-2 p-2 bg-paper rounded-md border border-line-strong dark:border-line">
              {/* Day selector */}
              <div className="flex items-center gap-2">
                <Label htmlFor={`enrollment-${enrollment.id}-day`} className="mb-0 w-14 flex-shrink-0">
                  Day
                </Label>
                <div className="flex-1 min-w-0">
                  <Select
                    id={`enrollment-${enrollment.id}-day`}
                    size="sm"
                    value={editedDay}
                    onChange={(e) => handleDayChange(e.target.value)}
                  >
                    <option value="">Unscheduled</option>
                    {DAY_OPTIONS.map((day) => (
                      <option key={day} value={day}>
                        {day}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {/* Time selector - shows dropdown or custom input */}
              <div className="flex items-center gap-2">
                <Label htmlFor={`enrollment-${enrollment.id}-time`} className="mb-0 w-14 flex-shrink-0">
                  Time
                </Label>
                {isCustomTime ? (
                  <div className="flex-1 flex items-center gap-1">
                    <TimeRangeInput
                      id={`enrollment-${enrollment.id}-time`}
                      size="sm"
                      value={editedTime}
                      onChange={setEditedTime}
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsCustomTime(false);
                        setEditedTime("");
                      }}
                      className="text-[11px] text-accent-ink hover:underline whitespace-nowrap"
                    >
                      Back
                    </button>
                  </div>
                ) : (
                  <div className="flex-1 min-w-0">
                    <Select
                      id={`enrollment-${enrollment.id}-time`}
                      size="sm"
                      value={editedTime}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setIsCustomTime(true);
                          setEditedTime("");
                        } else {
                          setEditedTime(e.target.value);
                        }
                      }}
                    >
                      <option value="">Select time...</option>
                      {timeOptions.map((time) => (
                        <option key={time} value={time}>
                          {time}
                        </option>
                      ))}
                      <option value="__custom__">Other (custom)...</option>
                    </Select>
                  </div>
                )}
              </div>

              {/* Location selector from API */}
              <div className="flex items-center gap-2">
                <Label htmlFor={`enrollment-${enrollment.id}-location`} className="mb-0 w-14 flex-shrink-0">
                  Branch
                </Label>
                <div className="flex-1 min-w-0">
                  <Select
                    id={`enrollment-${enrollment.id}-location`}
                    size="sm"
                    value={editedLocation}
                    onChange={(e) => handleLocationChange(e.target.value)}
                  >
                    <option value="">None</option>
                    {locations.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {/* Tutor selector - filtered by location */}
              <div className="flex items-center gap-2">
                <Label htmlFor={`enrollment-${enrollment.id}-tutor`} className="mb-0 w-14 flex-shrink-0">
                  Tutor
                </Label>
                <div className="flex-1 min-w-0">
                  <Select
                    id={`enrollment-${enrollment.id}-tutor`}
                    size="sm"
                    value={editedTutorId || ""}
                    onChange={(e) => setEditedTutorId(e.target.value ? parseInt(e.target.value) : null)}
                    disabled={!editedLocation}
                  >
                    <option value="">{editedLocation ? "Select tutor..." : "Select location first"}</option>
                    {filteredTutors.map((tutor) => {
                      const departure = departureLabel(tutor);
                      return (
                        <option key={tutor.id} value={tutor.id}>
                          {departure ? `${tutor.tutor_name} (${departure.toLowerCase()})` : tutor.tutor_name}
                        </option>
                      );
                    })}
                  </Select>
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsEditingSchedule(false);
                  }}
                  className="flex-1"
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsScheduleModalOpen(true);
                  }}
                  disabled={!scheduleReady}
                  className="flex-1"
                >
                  Review changes
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              {fact(
                "Schedule",
                <span className="font-medium">
                  {currentSchedule.day && currentSchedule.time
                    ? currentSchedule.day + " " + normaliseTimeSlot(currentSchedule.time)
                    : "Unscheduled"}
                </span>,
              )}
              {fact("Branch", currentSchedule.location || "Unassigned")}
              {fact(
                "Tutor",
                <TutorLink tutorId={currentSchedule.tutorId} tutorName={currentSchedule.tutorName} />,
              )}
            </div>
          )}
          <div className="mt-1.5 space-y-1.5">
            {enrollment.lessons_paid != null && fact("Lessons", enrollment.lessons_paid)}
            {dates &&
              fact(
                "Dates",
                <>
                  {dates}
                  {(enrollment.deadline_extension_weeks ?? 0) > 0 &&
                    " (+" + enrollment.deadline_extension_weeks + "w)"}
                </>,
              )}
          </div>
          {enrollment.summer_unavailability_notes && (
            <div className="bg-amber-50 dark:bg-amber-900/25 p-2 rounded-lg mt-3 text-[13px]">
              <strong className="flex items-center gap-2">
                <CalendarX size={15} />
                Unavailable dates
              </strong>
              {enrollment.summer_unavailability_notes}
            </div>
          )}
          <section className="mt-3 border-t border-line pt-3">
            <h3 className="font-semibold mb-2">Upcoming sessions</h3>
            {sessionsLoading ? (
              "Loading…"
            ) : sessionsError ? (
              <p role="alert">Could not load sessions.</p>
            ) : upcomingSessions.length === 0 ? (
              <p className="text-ink-subtle">No upcoming sessions</p>
            ) : (
              <div className="space-y-1.5">
                {upcomingSessions.map((session) => (
                  <Link
                    key={session.id}
                    href={`/sessions/${session.id}`}
                    onClick={navigate}
                    className="flex items-center justify-between gap-2 bg-tint hover:bg-wash border border-line rounded-md px-2 py-1.5"
                  >
                    <div className="flex gap-2 items-center min-w-0">
                      <SessionStatusTag status={getDisplayStatus(session)} size="sm" iconOnly />
                      <span>
                        {formatSessionDate(session.session_date)}
                        {session.time_slot && (
                          <span className="ml-2 whitespace-nowrap tabular-nums">
                            {parseTimeRange(session.time_slot)?.start ?? session.time_slot.split(/\s*[-–]\s*/)[0]}
                          </span>
                        )}
                      </span>
                    </div>
                    <span className="text-right break-words min-w-0 text-gray-600 dark:text-gray-300">
                      {session.tutor_name}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
          {!isEditingSchedule && (
            <>
              <section className="mt-3 border-t border-line pt-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <strong className="font-semibold">Payment</strong>
                  <PaymentStatusBadge status={feeStatus} className="text-xs" />
                </div>
                {method && fact("Method", <PaymentMethodBadge method={method} size="md" />)}
                {enrollment.total_fee != null &&
                  !["Waived", "Cancelled"].includes(feeStatus) &&
                  fact(
                    "Enrollment fee",
                    <strong className="tabular-nums font-semibold">
                      {formatMOP(enrollment.total_fee, Number.isInteger(enrollment.total_fee) ? 0 : 2)}
                    </strong>,
                  )}
                {enrollment.is_new_student &&
                  enrollment.enrollment_type !== "Trial" &&
                  fact(
                    "New student",
                    enrollment.registration_fee
                      ? formatMOP(enrollment.registration_fee, 0) + " registration fee"
                      : "Yes",
                  )}
                {showDueDate &&
                  enrollment.payment_due_date &&
                  fact(
                    method === "autopay" ? "Debit window ends" : "Due",
                    formatShortDate(enrollment.payment_due_date),
                  )}
                {actionError && (
                  <p role="alert" className="text-red-700 dark:text-red-300">
                    {actionError}
                  </p>
                )}
                {canWrite && enrollment.billing_payment_id && feeStatus === "Partially paid" && (
                  <BillingSupplementPaymentButton
                    paymentId={enrollment.billing_payment_id}
                    studentId={enrollment.student_id}
                    enrollmentId={enrollment.id}
                    className="w-full"
                    primary
                    onChanged={onStatusChange}
                  />
                )}
                {receiptPaymentId && (
                  <Button
                    variant="primary"
                    icon={CreditCard}
                    className="w-full mt-3"
                    onClick={(event) => {
                      event.stopPropagation();
                      setReceiptId(receiptPaymentId);
                    }}
                  >
                    Record payment
                  </Button>
                )}
                {showMarkAsPaid && (
                  <Button
                    variant="primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmPayment(true);
                    }}
                    loading={markingPaid}
                    disabled={isCancelling}
                    icon={Check}
                    className="w-full"
                  >
                    Confirm payment
                  </Button>
                )}

                {!["Waived", "Cancelled"].includes(feeStatus) && !enrollment.billing_payment_id && (
                  <Button
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCopyFeeMessage();
                    }}
                    loading={isCopying}
                    icon={copySuccess ? Check : canShare ? Share : Copy}
                    iconClassName={cn(copySuccess && "text-green-700 dark:text-green-400")}
                    className="w-full"
                  >
                    {isCopying
                      ? "Getting the message..."
                      : copySuccess
                        ? "Copied!"
                        : canShare
                          ? "Share fee message"
                          : "Copy fee message"}
                  </Button>
                )}
              </section>
              <div className="flex flex-wrap gap-2 mt-2 [&>*]:flex-1 [&>*]:min-w-fit [&>*]:min-h-8 [&>*]:px-2">
                {openPayment && (
                  <Link
                    className={buttonClasses({ variant: "secondary", size: "sm" })}
                    href={billingPaymentHref(enrollment.student_id, enrollment.billing_payment_id)}
                    onClick={navigate}
                  >
                    <CreditCard size={14} aria-hidden />
                    Open payment
                  </Link>
                )}
                <Link
                  href={`/enrollments/${enrollment.id}`}
                  onClick={navigate}
                  className={buttonClasses({
                    variant: showMarkAsPaid || enrollment.billing_payment_id ? "secondary" : "primary",
                    size: "sm",
                  })}
                >
                  <ExternalLink size={14} aria-hidden />
                  {openPayment ? "View enrollment" : "View enrollment details"}
                </Link>
              </div>
              {showCancelButton && (
                <Button
                  size="sm"
                  variant="quiet"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmCancel(true);
                  }}
                  loading={isCancelling}
                  disabled={markingPaid}
                  icon={XCircle}
                  iconClassName="text-red-600 dark:text-red-400"
                  className="w-full text-red-700 dark:text-red-300"
                >
                  Cancel enrollment
                </Button>
              )}
            </>
          )}
        </div>

        {/* Confirm Payment Dialog */}
        <ConfirmDialog
          isOpen={confirmPayment && showMarkAsPaid}
          onConfirm={() => {
            setConfirmPayment(false);
            handleMarkAsPaid();
          }}
          onCancel={() => setConfirmPayment(false)}
          title="Confirm Payment"
          message="Are you sure you want to confirm payment for this enrollment?"
          confirmText="Confirm Payment"
          variant="default"
          loading={markingPaid}
        />

        {/* Confirm Cancel Dialog */}
        <ConfirmDialog
          isOpen={confirmCancel && showCancelButton}
          onConfirm={() => {
            setConfirmCancel(false);
            handleCancelEnrollment();
          }}
          onCancel={() => setConfirmCancel(false)}
          title="Cancel Enrollment"
          message="Are you sure you want to cancel this enrollment?"
          consequences={["All scheduled sessions will be cancelled"]}
          confirmText="Cancel Enrollment"
          variant="danger"
          loading={isCancelling}
        />

        {/* Schedule Change Review Modal */}
        {canEdit && nextSchedule && (
          <ScheduleChangeReviewModal
            isOpen={isScheduleModalOpen}
            onClose={() => setIsScheduleModalOpen(false)}
            enrollmentId={enrollment.id}
            currentSchedule={currentSchedule}
            newSchedule={nextSchedule}
            onSuccess={() => {
              setSavedSchedule(nextSchedule);
              setIsEditingSchedule(false);
              onStatusChange?.();
            }}
          />
        )}
      </PopoverShell>
    </FloatingPortal>
  );
});
