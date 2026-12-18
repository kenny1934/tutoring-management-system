"use client";

import type { IntakeStart } from "@/components/billing/BillingPreview";
import { EnrollmentFooter } from "@/components/billing/EnrollmentFooter";
import { ArrowLeft } from "lucide-react";
import { useState, useEffect, useMemo, useRef } from "react";
import { Modal } from "@/components/ui/modal";
import Link from "next/link";
import { billingErrorHref, billingPaymentHref } from "@/lib/billing-workflow";
import { billingAPI } from "@/lib/billing-api";
import { useAuth } from "@/contexts/AuthContext";
import { billingDraftAuthScope, billingDraftTutorId } from "@/components/billing/BillingDraftReview";
import type { BillingIntakeContext } from "@/types/billing";
import { BillingEnrollmentIntake } from "@/components/billing/BillingEnrollmentIntake";
import { useLocation } from "@/contexts/LocationContext";
import { useToast } from "@/contexts/ToastContext";
import {
  Calendar,
  Clock,
  MapPin,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Circle,
  RefreshCw,
  ClipboardList,
  X,
} from "lucide-react";
import { cn, formatError } from "@/lib/utils";
import useSWR from "swr";
import {
  enrollmentsAPI,
  studentsAPI,
  discountsAPI,
  EnrollmentCreate,
  EnrollmentPreviewResponse,
  RenewalDataResponse,
  TrialListItem,
} from "@/lib/api";
import type { Discount } from "@/types";
import { useActiveTutors, useCacheInvalidation } from "@/lib/hooks";
import { formatProposalDate, formatShortDate } from "@/lib/formatters";
import { WEEKDAY_TIME_SLOTS, WEEKEND_TIME_SLOTS, DAY_NAMES, MIN_LESSONS_FOR_DISCOUNT, minLessonsForDiscount, findStaffReferralDiscount, findDiscountByValue } from "@/lib/constants";
import { StudentInfoBadges } from "@/components/ui/student-info-badges";
import { StudentSearch } from "@/components/ui/student-search";
import { getTutorSortName } from "@/components/zen/utils/sessionSorting";
import type { Student } from "@/types";
import { isHomeBranch } from "@/lib/employment";
import { Button, Input, Select, Label, Segmented } from "@/components/controls";

const ENROLLMENT_TYPES = ["Regular", "Trial", "One-Time"] as const;

// Each type keeps its colour on a small dot, so the three can still be told
// apart at a glance once the choice sits in a calm segmented control.
const ENROLLMENT_TYPE_DOTS: Record<string, string> = {
  "Regular": "fill-green-600 text-green-600 dark:fill-green-400 dark:text-green-400",
  "Trial": "fill-blue-600 text-blue-600 dark:fill-blue-400 dark:text-blue-400",
  "One-Time": "fill-purple-600 text-purple-600 dark:fill-purple-400 dark:text-purple-400",
};

export interface CreateEnrollmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  renewFromId?: number | null;
  onSuccess?: () => void;
  onBusyChange?: (busy: boolean) => void;
  /** If false, renders without backdrop (for side-by-side layouts). Default: true */
  standalone?: boolean;
  /** If true, pre-selects Trial type and locks lessons to 1 */
  trialMode?: boolean;
  /** When converting a trial to regular, pre-fills student/tutor/schedule info */
  convertFromTrial?: TrialListItem;
  /** Pre-fill student (skips student search) - used from student detail page */
  prefillStudent?: Student;
  /** Pre-fill tutor ID - used from student detail page to carry over from latest enrollment */
  prefillTutorId?: number | null;
  /**
   * Start from a lesson taught but not in CSM yet, from the Renewals page.
   * The enrolment then begins on the day that lesson was taught, in its slot
   * and branch, with the tutor who taught it, so creating it fills that lesson
   * in. With renewFromId as well, these win over the renewal's suggestions,
   * because the taught lesson is when the student actually came.
   */
  fromTaughtLesson?: {
    student_id: number;
    tutor_id: number;
    lesson_date: string;
    time_slot: string | null;
    location: string | null;
  } | null;
}

function studentLocation(student: Student | null | undefined, fallback: string) {
  return [student?.home_location, fallback].find(value => value === 'MSA' || value === 'MSB') || 'MSA';
}

export function CreateEnrollmentModal({
  isOpen,
  onClose,
  renewFromId,
  onSuccess,
  onBusyChange,
  standalone = true,
  trialMode = false,
  convertFromTrial: externalConvertFromTrial,
  prefillStudent,
  prefillTutorId,
  fromTaughtLesson,
}: CreateEnrollmentModalProps) {
  const { selectedLocation } = useLocation();
  const auth = useAuth();
  const { showToast, showError } = useToast();
  const { invalidateAfterEnrollmentCreate } = useCacheInvalidation();

  // Form state
  const branchStudent = useRef<number | null>(null);
  const [student, setStudent] = useState<Student | null>(null);
  const scheduleEdited = useRef(false);
  const authScope = billingDraftAuthScope(auth);
  const [chosenTrial, setChosenTrial] = useState<{ authScope: string; trial: TrialListItem } | null>(null);
  const chosenTrialMatches = !!chosenTrial && chosenTrial.authScope === authScope && isOpen
    && !trialMode && !renewFromId && !fromTaughtLesson
    && (!prefillStudent || prefillStudent.id === chosenTrial.trial.student_id)
    && (!student || student.id === chosenTrial.trial.student_id);
  const linkedTrial = !externalConvertFromTrial && chosenTrialMatches ? chosenTrial?.trial : undefined;
  const convertFromTrial = externalConvertFromTrial ?? linkedTrial;
  useEffect(() => { scheduleEdited.current = false; }, [isOpen, prefillStudent?.id, authScope]);
  const [tutorId, setTutorId] = useState<number | null>(null);
  const [assignedDay, setAssignedDay] = useState<string>("Mon");
  const [assignedTime, setAssignedTime] = useState<string>(WEEKDAY_TIME_SLOTS[0]);
  const [location, setLocation] = useState<string>(studentLocation(prefillStudent, selectedLocation));
  const [firstLessonDate, setFirstLessonDate] = useState<string>("");
  // Empty string is allowed transiently so the field can be cleared and retyped.
  const [lessonsPaid, setLessonsPaid] = useState<number | "">(6);
  const lessonsCount = typeof lessonsPaid === "number" ? lessonsPaid : 0;
  const [enrollmentType, setEnrollmentType] = useState<string>("Regular");
  const [discountId, setDiscountId] = useState<number | null>(null);
  const [isNewStudent, setIsNewStudent] = useState<boolean | null>(null);

  // Custom time state
  const [useCustomTime, setUseCustomTime] = useState(false);
  const [customTimeStart, setCustomTimeStart] = useState("");
  const [customTimeEnd, setCustomTimeEnd] = useState("");

  // Preview state
  const [preview, setPreview] = useState<EnrollmentPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [billingRedirect, setBillingRedirect] = useState<string | null>(null);

  // Renewal link state (for manual selection when not using Quick Renew)
  const [selectedRenewalLinkId, setSelectedRenewalLinkId] = useState<number | null>(null);

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [preparedIntake, setPreparedIntake] = useState<{ data: BillingIntakeContext; authScope: string } | undefined>();
  const intakeOperation = useRef<{ sourceKey: string; controller: AbortController } | null>(null);
  const intakeStart = useRef<IntakeStart>(null);
  // Only edits on the details step should reset the preview's weekly classes.
  const [startRevision, setStartRevision] = useState(0);
  function backToDetails() {
    const start = intakeStart.current;
    if (start) {
      setFirstLessonDate(start.date);
      if (start.weekday) setAssignedDay(start.weekday);
    }
    setIntakeOpen(false);
  }
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeCreated, setIntakeCreated] = useState(false);
  const working = isSubmitting || previewLoading || intakeBusy;
  useEffect(() => { onBusyChange?.(working); return () => onBusyChange?.(false); }, [working, onBusyChange]);
  const billingOptions = useSWR(isOpen && !trialMode ? 'billing-preview-options' : null, billingAPI.options);
  const newPolicyRegular = enrollmentType === 'Regular' && !!firstLessonDate && !!billingOptions.data
    && !!billingOptions.data.workflow_writes_available
    && firstLessonDate >= billingOptions.data.first_payment_from;
  const calendarRegularForm = newPolicyRegular || (enrollmentType === 'Regular' && !firstLessonDate
    && !!billingOptions.data?.workflow_writes_available && !!billingOptions.data.as_of
    && billingOptions.data.as_of >= billingOptions.data.first_payment_from);

  // Fetch tutors (only active teaching staff)
  const { data: tutors = [] } = useActiveTutors();

  // Fetch discounts
  const { data: discounts = [] } = useSWR<Discount[]>(
    isOpen ? 'discounts' : null,
    () => discountsAPI.getAll()
  );

  // Fetch renewal data if renewing.
  //
  // keepPreviousData is on globally, and this response fills the whole form:
  // the student, the tutor, the day, the time, the location, the first lesson
  // date and the lessons paid. /admin/renewals swaps renewFromId from its
  // quick-renew handler without unmounting the modal, so a stale read would
  // prefill the enrollment you renewed a moment ago.
  const { data: renewalData, isLoading: renewalLoading } = useSWR<RenewalDataResponse>(
    isOpen && renewFromId ? ["renewal-data", renewFromId] : null,
    () => enrollmentsAPI.getRenewalData(renewFromId!),
    { keepPreviousData: false }
  );

  const billingHref = renewalData?.billing_managed ? billingPaymentHref(renewalData.student_id) : billingRedirect;
  useEffect(() => setBillingRedirect(null), [student?.id, isOpen]);

  const trialScope = JSON.stringify([authScope, student?.id]);
  const checkTrials = !!auth.user && !auth.isGuest && isOpen && !!student && enrollmentType === 'Regular'
    && !trialMode && !renewFromId && !fromTaughtLesson && !convertFromTrial && !intakeOpen && !preview && !isSuccess;
  const attendedTrials = useSWR<TrialListItem[]>(checkTrials ? ['student-trials', trialScope] : null,
    () => enrollmentsAPI.getTrials({ student_id: student!.id, tutor_id: billingDraftTutorId(auth) }),
    { keepPreviousData: false });
  const eligibleTrials = (attendedTrials.error ? [] : attendedTrials.data ?? []).filter(trial => trial.student_id === student?.id
    && trial.enrollment_id > 0 && trial.session_id > 0 && trial.tutor_id > 0
    && (trial.session_status === 'Attended' || trial.session_status === 'Attended (Make-up)')
    && (trial.trial_status === 'pending' || trial.trial_status === 'attended')
    && trial.payment_status !== 'Cancelled' && !trial.subsequent_enrollment_id)
    .sort((a, b) => b.session_date.localeCompare(a.session_date) || b.session_id - a.session_id);
  const [trialChoice, setTrialChoice] = useState<{ scope: string; key: string } | null>(null);
  const selectedTrial = eligibleTrials.find(trial => trialChoice?.scope === trialScope
    && `${trial.enrollment_id}:${trial.session_id}` === trialChoice.key) ?? eligibleTrials[0];

  useEffect(() => {
    if (!chosenTrial || (!externalConvertFromTrial && chosenTrialMatches)) return;
    setChosenTrial(null);
    if (externalConvertFromTrial) return;
    // A changed student or staff scope must not inherit the trial link or credit.
    setStudent(prefillStudent ?? null);
    setSelectedRenewalLinkId(null); setDiscountId(null); setPreparedIntake(undefined);
    setIntakeOpen(false); setIntakeCreated(false); setPreview(null); setPreviewError(null);
    setTutorId(prefillTutorId ?? null); setFirstLessonDate('');
    setLocation(studentLocation(prefillStudent, selectedLocation));
    setUseCustomTime(false); setCustomTimeStart(''); setCustomTimeEnd('');
  }, [chosenTrial, chosenTrialMatches, externalConvertFromTrial, prefillStudent, prefillTutorId, selectedLocation]);

  // Type for day names from DAY_NAMES constant
  type DayName = typeof DAY_NAMES[number];

  // Available time slots based on selected day
  const availableTimeSlots = useMemo(() => {
    const dayIndex = DAY_NAMES.indexOf(assignedDay as DayName);
    // Sun=0, Sat=6 are weekend
    return dayIndex === 0 || dayIndex === 6 ? WEEKEND_TIME_SLOTS : WEEKDAY_TIME_SLOTS;
  }, [assignedDay]);

  // Effective time slot for API (custom or selected)
  const effectiveTimeSlot = useCustomTime
    ? `${customTimeStart} - ${customTimeEnd}`
    : assignedTime;

  // Validate custom time (end must be after start)
  const isCustomTimeValid = !useCustomTime || (
    customTimeStart && customTimeEnd && customTimeEnd > customTimeStart
  );

  // Reset form when modal opens/closes or renewFromId changes
  useEffect(() => {
    if (!isOpen) {
      // Reset on close
      setStudent(null);
      setChosenTrial(null);
      setTrialChoice(null);
      branchStudent.current = null;
      setTutorId(null);
      setAssignedDay("Mon");
      setAssignedTime(WEEKDAY_TIME_SLOTS[0]);
      setLocation(studentLocation(undefined, selectedLocation));
      setFirstLessonDate("");
      setLessonsPaid(6);
      setEnrollmentType("Regular");
      setDiscountId(null);
      setUseCustomTime(false);
      setCustomTimeStart("");
      setCustomTimeEnd("");
      setPreview(null);
      setPreviewError(null);
      setSelectedRenewalLinkId(null);
      setIsNewStudent(null);
      setIsSuccess(false);
      setIntakeOpen(false);
      setPreparedIntake(undefined);
      setPreviewLoading(false);
      setIntakeCreated(false);
    } else if (trialMode && !convertFromTrial && !renewFromId) {
      // Initialize trial mode on open (when not converting or renewing)
      setEnrollmentType("Trial");
      setLessonsPaid(1);
    }
  }, [isOpen, selectedLocation, trialMode, convertFromTrial, renewFromId]);

  // Pre-fill form from renewal data
  useEffect(() => {
    if (renewalData && isOpen) {
      let active = true;
      setStudent(null);
      studentsAPI.getById(renewalData.student_id).then((s) => { if (active) setStudent(s); }).catch(() => { if (active) setPreviewError('Could not load the student. Open the enrollment again.'); });
      setTutorId(renewalData.tutor_id);
      setAssignedDay(renewalData.assigned_day);
      setAssignedTime(renewalData.assigned_time);
      setLocation(renewalData.location);
      setFirstLessonDate(renewalData.suggested_first_lesson_date);
      setLessonsPaid(renewalData.previous_lessons_paid);
      setEnrollmentType(renewalData.enrollment_type);
      // Note: discount is NOT prefilled from renewal - always check student coupons instead
      return () => { active = false; };
    }
  }, [renewalData, isOpen]);

  // Pre-fill student from props (used from student detail page)
  useEffect(() => {
    if (prefillStudent && isOpen && !convertFromTrial && !renewFromId) {
      setStudent(prefillStudent);
      if (!fromTaughtLesson && branchStudent.current !== prefillStudent.id) {
        branchStudent.current = prefillStudent.id;
        setLocation(studentLocation(prefillStudent, selectedLocation));
      }
    }
  }, [prefillStudent, isOpen, convertFromTrial, renewFromId, fromTaughtLesson, selectedLocation]);

  // Pre-fill tutor from props (used from student detail page to carry over from latest enrollment)
  useEffect(() => {
    if (prefillTutorId && isOpen && !externalConvertFromTrial && !renewFromId) {
      setTutorId(prefillTutorId);
    }
  }, [prefillTutorId, isOpen, externalConvertFromTrial, renewFromId]);

  // Pre-fill from a lesson taught but not in CSM yet. When this is also a
  // renewal, it waits for the renewal data and then overrides it.
  useEffect(() => {
    if (!fromTaughtLesson || !isOpen) return;
    if (renewFromId && !renewalData) return;
    let active = true;
    if (!renewFromId) {
      setStudent(null);
      studentsAPI.getById(fromTaughtLesson.student_id).then((s) => { if (active) { setStudent(s); if (!fromTaughtLesson.location && (s.home_location === 'MSA' || s.home_location === 'MSB')) setLocation(s.home_location); } }).catch(() => { if (active) setPreviewError('Could not load the student. Open the enrollment again.'); });
    }
    setTutorId(fromTaughtLesson.tutor_id);
    setAssignedDay(DAY_NAMES[new Date(`${fromTaughtLesson.lesson_date}T00:00:00`).getDay()]);
    if (fromTaughtLesson.time_slot) setAssignedTime(fromTaughtLesson.time_slot);
    if (fromTaughtLesson.location) setLocation(fromTaughtLesson.location);
    setFirstLessonDate(fromTaughtLesson.lesson_date);
    return () => { active = false; };
  }, [fromTaughtLesson, isOpen, renewFromId, renewalData]);

  // Direct conversion entry points initialise their own source. The inline
  // shortcut updates the current form without clearing the selected student.
  useEffect(() => {
    if (externalConvertFromTrial && isOpen) {
      let active = true;
      // Fetch full student data
      setStudent(null);
      studentsAPI.getById(externalConvertFromTrial.student_id).then((s) => { if (active) setStudent(s); }).catch(() => { if (active) setPreviewError('Could not load the student. Open the trial again.'); });
      setTutorId(externalConvertFromTrial.tutor_id);
      setLocation(externalConvertFromTrial.location);
      // Parse day from session date
      const sessionDate = new Date(externalConvertFromTrial.session_date);
      setAssignedDay(DAY_NAMES[sessionDate.getDay()]);
      setAssignedTime(externalConvertFromTrial.time_slot);
      // Calculate next occurrence of this day after trial
      const nextDate = new Date(sessionDate);
      nextDate.setDate(nextDate.getDate() + 7); // Start with next week
      setFirstLessonDate(nextDate.toISOString().split('T')[0]);
      // Set as Regular enrollment
      setEnrollmentType("Regular");
      setLessonsPaid(6);
      // Link as renewal from the trial enrollment
      setSelectedRenewalLinkId(externalConvertFromTrial.enrollment_id);
      return () => { active = false; };
    }
  }, [externalConvertFromTrial, isOpen]);

  // Auto-select trial discount ($150) when converting from trial
  useEffect(() => {
    if (!convertFromTrial || !isOpen || discounts.length === 0) return;
    if (lessonsCount < MIN_LESSONS_FOR_DISCOUNT) return;

    // Find the "Trial to Enrollment" discount ($150)
    const trialDiscount = discounts.find(
      (d) => d.discount_name.toLowerCase().includes('trial') ||
        (d.discount_value && Math.abs(Number(d.discount_value) - 150) < 0.01)
    );
    if (trialDiscount) {
      setDiscountId(trialDiscount.id);
    }
  }, [convertFromTrial, isOpen, discounts, lessonsCount]);

  // Auto-select first tutor from location (only if not renewing/converting/prefilling and no tutor selected)
  useEffect(() => {
    if (!renewFromId && !convertFromTrial && !prefillTutorId && !tutorId && tutors.length > 0 && location && isOpen) {
      const newLocationTutors = tutors.filter((t) => isHomeBranch(t, location));
      if (newLocationTutors.length > 0) {
        setTutorId(newLocationTutors[0].id);
      }
    }
  }, [renewFromId, convertFromTrial, prefillTutorId, tutorId, tutors, location, isOpen]);

  // Auto-select discount based on student status (staff referral > student coupon)
  // Skip if converting from trial (uses special $150 trial discount instead)
  useEffect(() => {
    if (!student || !isOpen || convertFromTrial || discounts.length === 0) return;
    if (lessonsCount < MIN_LESSONS_FOR_DISCOUNT) return;

    // Priority 1: Staff Referral ($500 discount)
    if (student.is_staff_referral) {
      const staffDiscount = findStaffReferralDiscount(discounts);
      if (staffDiscount) {
        setDiscountId(staffDiscount.id);
        return; // Staff referral takes priority, don't check coupons
      }
    }

    // Priority 2: Check if student has available coupons
    let active = true;
    studentsAPI.getCoupon(student.id).then((couponData) => {
      if (!active) return;
      if (couponData.has_coupon && couponData.value) {
        // Find a discount matching the coupon value
        const matchingDiscount = findDiscountByValue(discounts, couponData.value);
        if (matchingDiscount) {
          setDiscountId(matchingDiscount.id);
        }
      }
    }).catch(() => {
      // Silently fail if coupon check fails
    });
    return () => { active = false; };
  }, [student, isOpen, convertFromTrial, discounts, lessonsCount]);

  // Clear the selected discount only if the lesson count is below that
  // discount's own minimum (per-2-lessons promos apply from 2 lessons).
  useEffect(() => {
    if (discountId === null) return;
    const selected = discounts.find((d) => d.id === discountId);
    if (lessonsCount < minLessonsForDiscount(selected)) {
      setDiscountId(null);
    }
  }, [lessonsCount, discountId, discounts]);

  // Auto-detect is_new_student when student is selected (skip for Trial enrollments)
  useEffect(() => {
    if (!student || !isOpen || enrollmentType === 'Trial') {
      setIsNewStudent(null);
      return;
    }

    let active = true;
    setIsNewStudent(null);
    enrollmentsAPI.getAll(student.id).then((enrollments) => {
      if (!active) return;
      const hasNonTrialEnrollment = enrollments.some(e => e.enrollment_type !== 'Trial' && e.payment_status !== 'Cancelled');
      setIsNewStudent(!hasNonTrialEnrollment);
    }).catch(() => {});
    return () => { active = false; };
  }, [student, isOpen, enrollmentType]);

  // Reset tutor when location changes if current tutor is not from new location
  useEffect(() => {
    if (tutorId && tutors.length > 0 && location) {
      const selectedTutor = tutors.find((t) => t.id === tutorId);
      if (selectedTutor && !isHomeBranch(selectedTutor, location)) {
        // Current tutor is from different location, reset to first tutor from new location
        const newLocationTutors = tutors.filter((t) => isHomeBranch(t, location));
        setTutorId(newLocationTutors.length > 0 ? newLocationTutors[0].id : null);
      }
    }
  }, [location, tutors, tutorId]);

  // Effective renewal link: prop takes priority, then manual selection
  const effectiveRenewalLinkId = renewFromId || selectedRenewalLinkId || undefined;

  // Build enrollment data for preview/submit
  const enrollmentData: EnrollmentCreate | null = useMemo(() => {
    if (!student || !tutorId || !firstLessonDate) return null;
    const fixedStudentId = convertFromTrial?.student_id ?? fromTaughtLesson?.student_id ?? prefillStudent?.id ?? renewalData?.student_id;
    if (fixedStudentId !== undefined && student.id !== fixedStudentId) return null;
    if (useCustomTime && !isCustomTimeValid) return null;
    if (typeof lessonsPaid !== "number" || lessonsPaid < 1) return null;
    return {
      student_id: student.id,
      tutor_id: tutorId,
      assigned_day: assignedDay,
      assigned_time: effectiveTimeSlot,
      location,
      first_lesson_date: firstLessonDate,
      lessons_paid: lessonsPaid,
      enrollment_type: enrollmentType,
      renewed_from_enrollment_id: effectiveRenewalLinkId,
      discount_id: discountId || undefined,
      is_new_student: isNewStudent ?? undefined,
    };
  }, [student, tutorId, assignedDay, effectiveTimeSlot, location, firstLessonDate, lessonsPaid, enrollmentType, effectiveRenewalLinkId, discountId, useCustomTime, isCustomTimeValid, isNewStudent, convertFromTrial?.student_id, fromTaughtLesson?.student_id, prefillStudent?.id, renewalData?.student_id]);

  const intakeSourceKey = JSON.stringify([isOpen, billingDraftAuthScope(auth), student?.id, tutorId, assignedDay, effectiveTimeSlot, location, firstLessonDate, enrollmentType, effectiveRenewalLinkId, convertFromTrial?.enrollment_id, convertFromTrial?.session_id]);
  const currentIntakeSource = useRef(intakeSourceKey); currentIntakeSource.current = intakeSourceKey;
  useEffect(() => {
    // A preview may start at the new source's commit before passive cleanup.
    // The old source must neither cancel that request nor clear its busy state.
    const operation = intakeOperation.current;
    if (operation?.sourceKey !== intakeSourceKey) setPreviewLoading(false);
    return () => {
      const pending = intakeOperation.current;
      if (pending?.sourceKey === intakeSourceKey) {
        pending.controller.abort();
        intakeOperation.current = null;
      }
    };
  }, [intakeSourceKey]);

  // Check if first lesson date matches selected day of week
  const dayMismatchWarning = useMemo(() => {
    if (!firstLessonDate || !assignedDay) return null;
    const date = new Date(firstLessonDate + 'T00:00:00'); // Ensure local timezone
    const actualDay = DAY_NAMES[date.getDay()];
    if (actualDay !== assignedDay) {
      return `Selected date is a ${actualDay}, but assigned day is ${assignedDay}`;
    }
    return null;
  }, [firstLessonDate, assignedDay]);

  // Preview sessions
  const handlePreview = async () => {
    if (!enrollmentData || billingHref || previewLoading) return;
    if (newPolicyRegular) {
      const key = intakeSourceKey;
      const abort = new AbortController();
      intakeOperation.current?.controller.abort();
      intakeOperation.current = { sourceKey: key, controller: abort };
      setPreviewLoading(true); setPreviewError(null);
      try {
        const context = await billingAPI.intakeContext(enrollmentData.student_id, {
          trial_enrollment_id: convertFromTrial?.enrollment_id, trial_session_id: convertFromTrial?.session_id, tutor_id: billingDraftTutorId(auth),
        }, abort.signal);
        if (abort.signal.aborted || currentIntakeSource.current !== key) return;
        if (context.student.id !== enrollmentData.student_id || (convertFromTrial && (context.trial?.enrollment_id !== convertFromTrial.enrollment_id || context.trial.session_id !== convertFromTrial.session_id))) throw new Error('The student or trial changed. Open the enrollment again.');
        setPreparedIntake({ data: context, authScope: billingDraftAuthScope(auth) }); setIntakeOpen(true);
      } catch (error) {
        if (!abort.signal.aborted && currentIntakeSource.current === key) setPreviewError(formatError(error, 'Could not prepare the enrollment preview.'));
      } finally {
        if (intakeOperation.current?.controller === abort) {
          intakeOperation.current = null;
          if (currentIntakeSource.current === key) setPreviewLoading(false);
        }
      }
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await enrollmentsAPI.preview(enrollmentData);
      setPreview(result);
    } catch (error: unknown) {
      setPreviewError(formatError(error, "Failed to preview enrollment"));
      setBillingRedirect(billingErrorHref(error));
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  // Create enrollment
  const handleSubmit = async () => {
    if (!enrollmentData || billingHref) return;

    if (preview?.conflicts && preview.conflicts.length > 0) {
      showToast("Cannot create enrollment: conflicts exist with existing sessions", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      await enrollmentsAPI.create(enrollmentData);
      // Invalidate caches so lists refresh with new enrollment
      invalidateAfterEnrollmentCreate({
        studentId: enrollmentData.student_id,
        location: enrollmentData.location,
      });
      showToast(`Enrollment created successfully`, "success");
      setIsSuccess(true);  // Show success screen instead of closing
    } catch (error: unknown) {
      showError(error, "Failed to create enrollment");
      setBillingRedirect(billingErrorHref(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const locationTutors = tutors
    .filter((t) => isHomeBranch(t, location))
    .sort((a, b) => getTutorSortName(a.tutor_name).localeCompare(getTutorSortName(b.tutor_name)));
  const hasConflicts = preview?.conflicts && preview.conflicts.length > 0;
  const hasWarnings = preview?.warnings && preview.warnings.length > 0;

  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const reviewing = intakeOpen && !billingHref && !intakeCreated;
  const titleText = externalConvertFromTrial
    ? "Convert Trial to Regular"
    : trialMode
      ? "New Trial Enrollment"
      : renewFromId
        ? "Renew Enrollment"
        : "New Enrollment";

  // Title with blue icon for trial mode
  const title = trialMode && !convertFromTrial ? (
    <div className="flex items-center gap-2">
      <div className="p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded-lg">
        <ClipboardList className="h-4 w-4 text-blue-600 dark:text-blue-400" />
      </div>
      <span>{titleText}</span>
    </div>
  ) : titleText;

  return (
    <Modal
      isOpen={isOpen}
      onClose={intakeBusy ? () => {} : onClose}
      title={reviewing && !externalConvertFromTrial && !renewFromId ? "New enrollment" : title}
      headerStart={reviewing && <Button size="sm" icon={ArrowLeft} aria-label="Back to enrollment details" disabled={intakeBusy} onClick={backToDetails}>Back</Button>}
      size="xl"
      standalone={standalone}
      footer={
        billingHref ? <Button onClick={onClose}>Close</Button> : reviewing ? <fieldset disabled={intakeBusy || previewLoading} className="min-w-0"><div ref={setFooter} /></fieldset> : intakeOpen ? (
          <div className="flex justify-end"><Button variant="primary" disabled={intakeBusy} onClick={() => { onSuccess?.(); onClose(); }}>Done</Button></div>
        ) : isSuccess ? (
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => { onSuccess?.(); onClose(); }}>
              Done
            </Button>
          </div>
        ) : preview ? (
          <div className="flex justify-end gap-3">
            <Button onClick={() => setPreview(null)}>
              Back
            </Button>
            <Button
              variant="primary"
              icon={CheckCircle2}
              loading={isSubmitting}
              onClick={handleSubmit}
              disabled={hasConflicts}
            >
              Create enrollment
            </Button>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button
              variant="primary"
              icon={Calendar}
              loading={previewLoading}
              onClick={handlePreview}
              disabled={!enrollmentData || (enrollmentType === 'Regular' && !billingOptions.data)}
            >
              {newPolicyRegular ? 'Preview fees' : 'Preview sessions'}
            </Button>
          </div>
        )
      }
    >
      <fieldset disabled={previewLoading} aria-busy={previewLoading} className="min-w-0">
      {preparedIntake && student && tutorId && <div hidden={!intakeOpen} inert={!intakeOpen}><EnrollmentFooter.Provider value={reviewing && !previewLoading ? footer : null}><BillingEnrollmentIntake
        studentId={student.id} initialContext={preparedIntake} trialEnrollmentId={convertFromTrial?.enrollment_id} trialSessionId={convertFromTrial?.session_id}
        startEditor={{ ref: intakeStart, revision: startRevision }} initialFirstLessonDate={firstLessonDate} initialSlots={[{ weekday: assignedDay as import('@/types/billing').BillingWeekday, time_slot: effectiveTimeSlot, location }]}
        initialIntakeSlots={[{ tutor_id: tutorId, renewed_from_enrollment_id: effectiveRenewalLinkId ?? null }]}
        onBusyChange={setIntakeBusy} onCreated={() => { setIntakeCreated(true); invalidateAfterEnrollmentCreate({ studentId: student.id, location }); }} /></EnrollmentFooter.Provider></div>}
      {billingHref ? <div className="space-y-3 py-4"><p className="text-sm">Review this student’s next enrollment in Billing.</p><Link className="text-sm font-medium text-accent-ink hover:underline" href={billingHref} onClick={onClose}>Open payment journey</Link></div> : intakeOpen ? null : isSuccess ? (
        /* Success Screen */
        <div className="flex flex-col items-center justify-center py-8 sm:py-12 gap-3 sm:gap-4">
          <CheckCircle2 className="h-10 w-10 sm:h-12 sm:w-12 text-green-700" />
          <div className="text-center space-y-2 sm:space-y-3">
            <p className="text-base sm:text-lg font-medium">Enrollment Created</p>

            {/* Student info with badges */}
            <div className="flex justify-center">
              <StudentInfoBadges
                student={{
                  student_id: student?.id,
                  student_name: student?.student_name || '',
                  school_student_id: student?.school_student_id,
                  grade: student?.grade,
                  lang_stream: student?.lang_stream,
                  school: student?.school,
                }}
              />
            </div>

            {/* Schedule summary */}
            <div className="flex items-center justify-center gap-2 text-sm text-foreground/60">
              <Calendar className="h-4 w-4" />
              <span>{assignedDay}</span>
              <span>·</span>
              <Clock className="h-4 w-4" />
              <span>{effectiveTimeSlot}</span>
            </div>

            {/* Sessions count */}
            <p className="text-sm text-foreground/60">
              {preview?.sessions.filter(s => !s.is_holiday).length || lessonsCount} sessions scheduled
            </p>
          </div>
        </div>
      ) : renewalLoading ? (
        <div className="text-center py-12">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-accent-ink" />
          <p className="mt-2 text-foreground/60">Loading renewal data...</p>
        </div>
      ) : !preview ? (
        /* Form */
        <div className="grid gap-4 md:grid-cols-2">
          {previewError && <p role="alert" className="md:col-span-2 text-sm text-red-700 dark:text-red-300">{previewError}</p>}
          {enrollmentType === 'Regular' && billingOptions.error && <div role="alert" className="md:col-span-2 space-y-2 text-sm"><p>Could not load the fee policy.</p><Button size="sm" onClick={() => billingOptions.mutate()}>Retry fee policy</Button></div>}
          {/* Trial Mode Banner */}
          {trialMode && !convertFromTrial && (
            <div className="md:col-span-2 flex items-center gap-2 px-3 py-2 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg text-blue-700 dark:text-blue-300 text-sm">
              <ClipboardList className="h-4 w-4 flex-shrink-0" />
              <span>Trial enrollment: 1 session will be generated</span>
            </div>
          )}

          {/* Student */}
          <div className="md:col-span-2">
            <Label>Student <span className="text-red-600">*</span></Label>
            <StudentSearch value={student} onChange={next => { scheduleEdited.current = false; setStudent(next); if (next) setLocation(studentLocation(next, selectedLocation)); }} disabled={!!renewFromId || !!convertFromTrial || !!prefillStudent || !!fromTaughtLesson} location={location} />
            {checkTrials && attendedTrials.error && <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-subtle"><span>Could not check attended trials.</span><Button size="sm" variant="quiet" onClick={() => { void attendedTrials.mutate(); }}>Retry trials</Button></div>}
            {(checkTrials || linkedTrial) && (linkedTrial || selectedTrial) && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-wash px-3 py-2">
              {!linkedTrial && eligibleTrials.length > 1 ? <div className="min-w-0 flex-1"><Label htmlFor="create-enrollment-attended-trial">Attended trial</Label><Select id="create-enrollment-attended-trial" disabled={!!attendedTrials.isValidating} value={`${selectedTrial.enrollment_id}:${selectedTrial.session_id}`} onChange={event => setTrialChoice({ scope: trialScope, key: event.target.value })}>
                {eligibleTrials.map(trial => <option key={`${trial.enrollment_id}:${trial.session_id}`} value={`${trial.enrollment_id}:${trial.session_id}`}>{formatProposalDate(trial.session_date)} {trial.time_slot} @ {trial.location} / {trial.tutor_name}</option>)}
              </Select></div> : <div className="min-w-0 text-xs"><p className="font-medium">Attended trial</p><p className="mt-0.5 text-ink-subtle">{formatProposalDate((linkedTrial || selectedTrial).session_date)} {(linkedTrial || selectedTrial).time_slot}</p><p className="text-ink-subtle">{(linkedTrial || selectedTrial).tutor_name} @ {(linkedTrial || selectedTrial).location}</p></div>}
              <div className="flex items-center gap-2">
              {linkedTrial && <span role="status" aria-label="Trial linked" className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-ink"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Linked</span>}
              <Button size="sm" variant={linkedTrial ? 'quiet' : 'secondary'} icon={linkedTrial ? X : RefreshCw} className={linkedTrial ? 'h-7 w-7 p-0' : undefined} title={linkedTrial ? 'Remove trial link' : undefined} aria-label={linkedTrial ? 'Remove trial link' : undefined} disabled={!linkedTrial && !!attendedTrials.isValidating} onClick={() => {
                if (linkedTrial) {
                  setChosenTrial(null); setSelectedRenewalLinkId(null); setDiscountId(null);
                  setPreparedIntake(undefined); setPreview(null); setPreviewError(null);
                  return;
                }
                if (attendedTrials.isValidating || attendedTrials.error) return;
                setChosenTrial({ authScope, trial: selectedTrial });
                setSelectedRenewalLinkId(selectedTrial.enrollment_id);
                if (!scheduleEdited.current) {
                  const date = new Date(`${selectedTrial.session_date}T00:00:00`);
                  setTutorId(selectedTrial.tutor_id); setLocation(selectedTrial.location);
                  setAssignedDay(DAY_NAMES[date.getDay()]); setAssignedTime(selectedTrial.time_slot);
                  date.setDate(date.getDate() + 7);
                  setFirstLessonDate(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`);
                  setUseCustomTime(false); setCustomTimeStart(''); setCustomTimeEnd('');
                  setLessonsPaid(6);
                }
                setEnrollmentType('Regular');
                setPreview(null); setPreviewError(null); setPreparedIntake(undefined); setIntakeOpen(false);
              }}>{linkedTrial ? <span className="sr-only">Remove</span> : 'Convert trial'}</Button>
              </div>
            </div>}
          </div>

          {/* Tutor */}
          <div>
            <Label htmlFor="create-enrollment-tutor">Tutor <span className="text-red-600">*</span></Label>
            <div className="relative">
              <Select
                id="create-enrollment-tutor"
                value={tutorId || ""}
                onChange={(e) => { scheduleEdited.current = true; setTutorId(e.target.value ? parseInt(e.target.value) : null); }}
              >
                <option value="">Select tutor...</option>
                {locationTutors.map((t) => (
                  <option key={t.id} value={t.id}>{t.tutor_name}</option>
                ))}
              </Select>
            </div>
          </div>

          {/* Location */}
          <div>
            <Label htmlFor="create-enrollment-location">Location</Label>
            <div className="relative">
              <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-subtle pointer-events-none z-10" aria-hidden="true" />
              <Select
                id="create-enrollment-location"
                value={location}
                onChange={(e) => { scheduleEdited.current = true; setLocation(e.target.value); }}
                className="pl-10"
              >
                <option value="MSA">MSA</option>
                <option value="MSB">MSB</option>
              </Select>
            </div>
          </div>

          {/* Day */}
          <div>
            <Label htmlFor="create-enrollment-day">Day of week</Label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-subtle pointer-events-none z-10" aria-hidden="true" />
              <Select
                id="create-enrollment-day"
                value={assignedDay}
                onChange={(e) => {
                  scheduleEdited.current = true;
                  const day = e.target.value;
                  setStartRevision(value => value + 1);
                  setAssignedDay(day);
                  const times: readonly string[] = day === 'Sat' || day === 'Sun' ? WEEKEND_TIME_SLOTS : WEEKDAY_TIME_SLOTS;
                  if (!useCustomTime && !times.includes(assignedTime)) setAssignedTime(times[0]);
                }}
                className="pl-10"
              >
                {DAY_NAMES.map((day) => (
                  <option key={day} value={day}>{day}</option>
                ))}
              </Select>
            </div>
          </div>

          {/* Time */}
          <div>
            <Label htmlFor={!useCustomTime ? "create-enrollment-time" : undefined}>Time slot</Label>
            {!useCustomTime ? (
              <div className="space-y-1">
                <div className="relative">
                  <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-subtle pointer-events-none z-10" aria-hidden="true" />
                  <Select
                    id="create-enrollment-time"
                    value={assignedTime}
                    onChange={(e) => { scheduleEdited.current = true; setAssignedTime(e.target.value); }}
                    className="pl-10"
                  >
                    {assignedTime && !(availableTimeSlots as readonly string[]).includes(assignedTime) && <option value={assignedTime}>{assignedTime}</option>}
                    {availableTimeSlots.map((slot) => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </Select>
                </div>
                <button
                  type="button"
                  onClick={() => { scheduleEdited.current = true; setUseCustomTime(true); }}
                  className="text-xs text-accent-ink hover:underline"
                >
                  Use custom time
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <Input
                    type="time"
                    value={customTimeStart}
                    onChange={(e) => setCustomTimeStart(e.target.value)}
                    aria-label="Start time"
                    aria-describedby={!isCustomTimeValid && customTimeStart && customTimeEnd ? "custom-time-error" : undefined}
                    aria-invalid={!isCustomTimeValid && customTimeStart && customTimeEnd ? "true" : undefined}
                    className={cn("flex-1", !isCustomTimeValid && "border-red-600 dark:border-red-500")}
                  />
                  <span className="text-foreground/50 text-center" aria-hidden="true">to</span>
                  <Input
                    type="time"
                    value={customTimeEnd}
                    onChange={(e) => setCustomTimeEnd(e.target.value)}
                    aria-label="End time"
                    aria-describedby={!isCustomTimeValid && customTimeStart && customTimeEnd ? "custom-time-error" : undefined}
                    aria-invalid={!isCustomTimeValid && customTimeStart && customTimeEnd ? "true" : undefined}
                    className={cn("flex-1", !isCustomTimeValid && "border-red-600 dark:border-red-500")}
                  />
                </div>
                {!isCustomTimeValid && customTimeStart && customTimeEnd && (
                  <p id="custom-time-error" className="text-xs text-red-600" role="alert">End time must be after start time</p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUseCustomTime(false);
                    setCustomTimeStart("");
                    setCustomTimeEnd("");
                  }}
                  className="text-xs text-accent-ink hover:underline"
                >
                  Use preset time slots
                </button>
              </div>
            )}
          </div>

          {/* First Lesson Date */}
          <div>
            {/* A day mismatch is only a warning, so the date's edge turns amber, not the red of an error. */}
            <Label htmlFor="create-enrollment-first-date">First lesson date <span className="text-red-600">*</span></Label>
            <Input
              id="create-enrollment-first-date"
              type="date"
              value={firstLessonDate}
              onChange={(e) => { scheduleEdited.current = true; setStartRevision(value => value + 1); setFirstLessonDate(e.target.value); }}
              required
              aria-required="true"
              aria-describedby={dayMismatchWarning ? "first-lesson-date-warning" : undefined}
              aria-invalid={dayMismatchWarning ? "true" : undefined}
              className="aria-[invalid=true]:border-amber-400 dark:aria-[invalid=true]:border-amber-500"
            />
            {dayMismatchWarning && (
              <div id="first-lesson-date-warning" className="flex items-center gap-1.5 mt-1.5 text-amber-700 dark:text-amber-400" role="alert">
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                <span className="text-xs">{dayMismatchWarning}</span>
              </div>
            )}
          </div>

          {/* Lessons Paid */}
          {!calendarRegularForm && <div>
            <Label htmlFor="create-enrollment-lessons">Number of lessons</Label>
            <Input
              id="create-enrollment-lessons"
              type="number" inputMode="numeric"
              min={1}
              max={52}
              value={lessonsPaid}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "") {
                  setLessonsPaid("");
                  return;
                }
                const n = parseInt(v, 10);
                setLessonsPaid(Number.isNaN(n) ? "" : n);
              }}
              onBlur={() => {
                if (lessonsPaid === "" || lessonsPaid < 1) setLessonsPaid(1);
              }}
            />
          </div>}

          {/* Discount */}
          {!calendarRegularForm && <div>
            <Label htmlFor="create-enrollment-discount">Discount</Label>
            <div className="relative">
              <Select
                id="create-enrollment-discount"
                value={discountId || ""}
                onChange={(e) => setDiscountId(e.target.value ? parseInt(e.target.value) : null)}
                className="truncate"
              >
                <option value="">No discount</option>
                {discounts.map((d) => (
                  <option key={d.id} value={d.id} disabled={lessonsCount < minLessonsForDiscount(d)}>
                    {d.discount_name}{d.discount_value ? ` ($${d.discount_value})` : ''}
                  </option>
                ))}
              </Select>
            </div>
            {lessonsCount < MIN_LESSONS_FOR_DISCOUNT && (
              <p className="mt-1.5 text-xs text-foreground/50">
                Most discounts apply only to enrollments of {MIN_LESSONS_FOR_DISCOUNT} lessons or more.
              </p>
            )}
          </div>}

          {/* New Student - not applicable to Trial enrollments */}
          {enrollmentType !== 'Trial' && !calendarRegularForm && (
            <div className="flex items-center">
              <label className="flex items-center gap-2 text-sm text-foreground/70 cursor-pointer pt-6">
                <input
                  type="checkbox"
                  checked={isNewStudent === true}
                  onChange={(e) => setIsNewStudent(e.target.checked)}
                  className="rounded border-field text-accent-ink focus:ring-primary"
                />
                New Student (+$100 reg fee)
              </label>
            </div>
          )}

          {/* Enrollment Type - hidden when in trial mode or converting from trial */}
          {!trialMode && !externalConvertFromTrial && (
            <div className="md:col-span-2">
              <Label>Enrollment type</Label>
              <Segmented
                label="Enrollment type"
                options={ENROLLMENT_TYPES.map((type) => ({
                  value: type,
                  label: type,
                  disabled: !!linkedTrial && type !== "Regular",
                  icon: Circle,
                  iconClassName: cn("h-2 w-2", ENROLLMENT_TYPE_DOTS[type]),
                }))}
                value={enrollmentType}
                onChange={(type) => {
                  setEnrollmentType(type);
                  if (type === "Regular") {
                    setLessonsPaid(6);
                  } else {
                    setLessonsPaid(1);
                  }
                }}
              />
            </div>
          )}
        </div>
      ) : (
        /* Preview Results */
        <div className="space-y-4">
          {/* Preview Error */}
          {previewError && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
                <AlertTriangle className="h-5 w-5" />
                <span className="font-medium">Preview Error</span>
              </div>
              <p className="mt-1 text-sm text-red-600 dark:text-red-400">{previewError}</p>
            </div>
          )}

          {/* Warnings */}
          {hasWarnings && (
            <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg p-3">
              <div className="flex items-center gap-2 text-orange-700 dark:text-orange-400 mb-1">
                <AlertTriangle className="h-4 w-4" />
                <span className="font-medium text-sm">Warnings</span>
              </div>
              <ul className="text-xs text-orange-700 dark:text-orange-400 space-y-0.5">
                {preview.warnings.map((warning, i) => (
                  <li key={i}>• {warning}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Conflicts */}
          {hasConflicts && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-400 mb-1">
                <AlertTriangle className="h-4 w-4" />
                <span className="font-medium text-sm">Conflicts - Cannot Create</span>
              </div>
              <ul className="text-xs text-red-600 dark:text-red-400 space-y-0.5">
                {preview.conflicts.map((conflict, i) => (
                  <li key={i}>
                    • {formatShortDate(conflict.session_date)} - Session with {conflict.existing_tutor_name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Renewal Link Selector (only when not using Quick Renew and potential links found) */}
          {!renewFromId && preview.potential_renewals && preview.potential_renewals.length > 0 && (
            <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-3">
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 mb-2">
                <RefreshCw className="h-4 w-4" />
                <span className="font-medium text-sm">Link as Renewal</span>
              </div>
              <p className="text-xs text-blue-600 dark:text-blue-400 mb-2">
                Found {preview.potential_renewals.length} recent enrollment(s) for this student.
              </p>
              <Select
                value={selectedRenewalLinkId || ""}
                onChange={(e) => setSelectedRenewalLinkId(e.target.value ? parseInt(e.target.value) : null)}
                aria-label="Link as renewal"
              >
                <option value="">None (create as new enrollment)</option>
                {preview.potential_renewals.map((renewal) => (
                  <option key={renewal.id} value={renewal.id}>
                    {renewal.tutor_name} • {renewal.lessons_paid} lessons • ended {formatShortDate(renewal.effective_end_date)}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {/* Session Preview Table */}
          <div className="border border-line rounded-lg overflow-hidden">
            <div className="px-3 py-2 border-b border-line bg-wash flex items-center justify-between">
              <span className="font-medium text-sm text-foreground">Session Preview</span>
              <span className="text-xs text-foreground/60">
                {preview.sessions.filter((s) => !s.is_holiday).length} sessions
              </span>
            </div>
            <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-wash sticky top-0">
                  <tr>
                    <th className="px-3 py-1.5 text-left font-medium text-foreground/70 text-xs">#</th>
                    <th className="px-3 py-1.5 text-left font-medium text-foreground/70 text-xs">Date</th>
                    <th className="px-3 py-1.5 text-left font-medium text-foreground/70 text-xs">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {preview.sessions.map((session, index) => (
                    <tr
                      key={index}
                      className={cn(
                        "text-xs",
                        session.is_holiday && "bg-yellow-50 dark:bg-yellow-900/10",
                        session.conflict && "bg-red-50 dark:bg-red-900/10"
                      )}
                    >
                      <td className="px-3 py-1.5 text-foreground/50">
                        {session.is_holiday ? "-" : preview.sessions.slice(0, index + 1).filter((s) => !s.is_holiday).length}
                      </td>
                      <td className="px-3 py-1.5 font-medium">
                        {formatProposalDate(session.session_date)}
                      </td>
                      <td className="px-3 py-1.5">
                        {session.is_holiday ? (
                          <span className="text-yellow-700 dark:text-yellow-400">
                            Holiday: {session.holiday_name}
                          </span>
                        ) : session.conflict ? (
                          <span className="text-red-600 dark:text-red-400">Conflict</span>
                        ) : (
                          <span className="text-green-700 dark:text-green-400 flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" /> OK
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-3 py-2 border-t border-line bg-wash">
              <span className="text-xs text-foreground/60">
                End date:{" "}
                <span className="font-medium text-foreground">
                  {new Date(preview.effective_end_date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                </span>
              </span>
            </div>
          </div>
        </div>
      )}
      </fieldset>
    </Modal>
  );
}
