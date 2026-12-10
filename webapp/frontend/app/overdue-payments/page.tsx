"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import styles from "./overdue-payments.module.css";
import { BatchSelectionReview } from "@/components/billing/BatchSelectionReview";
import { BillingSupplementPaymentButton } from "@/components/billing/BillingSupplementPaymentButton";
import { BillingWorkflowLink } from "@/components/billing/BillingWorkflowLink";
import { PaymentMethodBadge } from "@/components/payments/PaymentMethodBadge";
import { BillingPaymentBatchModal } from "@/components/billing/BillingPaymentBatchModal";
import { billingDraftAuthScope } from "@/components/billing/BillingDraftReview";
import { billingToday } from '@/lib/billing-clock';
import { billingAPI } from "@/lib/billing-api";
import { overduePaymentFamily, overduePaymentTarget } from "@/lib/overdue-payment-selection";
import type { PaymentBatchTarget } from "@/lib/billing-payment-batch";
import { useSearchParams } from "next/navigation";
import { useLocation } from "@/contexts/LocationContext";
import { useRole } from "@/contexts/RoleContext";
import { useTutors, usePageTitle, useOverdueEnrollments, useDebouncedValue, useFilteredList } from "@/lib/hooks";
import { useToast } from "@/contexts/ToastContext";
import { PageSurface } from "@/components/layout/PageSurface";
import { PageTransition, StickyNote } from "@/lib/design-system";
import { TutorSelector, type TutorValue, ALL_TUTORS } from "@/components/selectors/TutorSelector";
import { enrollmentsAPI } from "@/lib/api";
import {
  EarlyBirdDeadlineDialog,
  earlyBirdDetail,
  type AffectedApp,
  type EarlyBirdDeadlineDetail,
} from "@/components/summer/EarlyBirdDeadlineDialog";
import { AlertTriangle, Loader2, DollarSign, Calendar, Eye, Check, Search, X, MessageSquareShare, CreditCard } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/utils";
import useSWR, { mutate } from "swr";
import type { OverdueEnrollment, Enrollment } from "@/types";
import { AdminPageGuard } from "@/components/auth/AdminPageGuard";
import { EnrollmentDetailPopover } from "@/components/enrollments/EnrollmentDetailPopover";
import { useAuth } from "@/contexts/AuthContext";
import SendToWecomModal from "@/components/wecom/SendToWecomModal";
import { isHomeBranch } from "@/lib/employment";
import { Badge, Button, IconButton, Input, Label, PageHeader } from "@/components/controls";

// Urgency levels
type UrgencyLevel = 'critical' | 'high' | 'medium' | 'new' | 'dueSoon';

interface UrgencyConfig {
  label: string;
  sectionLabel: string;
  min: number;
  max: number;
  bgColor: string;
  borderColor: string;
  textColor: string;
  badgeBg: string;
}

const URGENCY_LEVELS: Record<UrgencyLevel, UrgencyConfig> = {
  critical: {
    label: '30+ days',
    sectionLabel: '30+ days overdue',
    min: 30,
    max: Infinity,
    bgColor: 'bg-red-50 dark:bg-red-900/20',
    borderColor: 'border-red-200 dark:border-red-800',
    textColor: 'text-red-600 dark:text-red-400',
    badgeBg: 'bg-red-100 dark:bg-red-900/40',
  },
  high: {
    label: '15-30 days',
    sectionLabel: '15-30 days overdue',
    min: 15,
    max: 29,
    bgColor: 'bg-orange-50 dark:bg-orange-900/20',
    borderColor: 'border-orange-200 dark:border-orange-800',
    textColor: 'text-orange-700 dark:text-orange-400',
    badgeBg: 'bg-orange-100 dark:bg-orange-900/40',
  },
  medium: {
    label: '8-14 days',
    sectionLabel: '8-14 days overdue',
    min: 8,
    max: 14,
    bgColor: 'bg-amber-50 dark:bg-amber-900/20',
    borderColor: 'border-amber-200 dark:border-amber-800',
    textColor: 'text-amber-700 dark:text-amber-400',
    badgeBg: 'bg-amber-100 dark:bg-amber-900/40',
  },
  new: {
    label: '1-7 days',
    sectionLabel: '1-7 days overdue',
    min: 1,
    max: 7,
    bgColor: 'bg-yellow-50 dark:bg-yellow-900/20',
    borderColor: 'border-yellow-200 dark:border-yellow-800',
    textColor: 'text-yellow-700 dark:text-yellow-400',
    badgeBg: 'bg-yellow-100 dark:bg-yellow-900/40',
  },
  dueSoon: {
    label: 'Due soon',
    sectionLabel: 'Starting this week',
    min: -7,
    max: 0,
    bgColor: 'bg-blue-50 dark:bg-blue-900/20',
    borderColor: 'border-blue-200 dark:border-blue-800',
    textColor: 'text-blue-600 dark:text-blue-400',
    badgeBg: 'bg-blue-100 dark:bg-blue-900/40',
  },
};

function getUrgencyLevel(daysOverdue: number): UrgencyLevel {
  if (daysOverdue >= 30) return 'critical';
  if (daysOverdue >= 15) return 'high';
  if (daysOverdue >= 8) return 'medium';
  if (daysOverdue >= 1) return 'new';
  return 'dueSoon';
}

const OVERDUE_SEARCH_FIELDS: (keyof OverdueEnrollment)[] = ['student_name', 'school_student_id', 'tutor_name', 'grade'];

export default function OverduePaymentsPage() {
  usePageTitle("Overdue payments");

  const searchParams = useSearchParams();
  const urgencyFilter = searchParams.get('urgency') as UrgencyLevel | null;

  const { selectedLocation } = useLocation();
  const { viewMode } = useRole();
  const auth = useAuth();
  const { isReadOnly, isAdmin } = auth;
  const { data: tutors = [] } = useTutors();
  const { showToast } = useToast();

  const [selectedTutorId, setSelectedTutorId] = useState<TutorValue>(ALL_TUTORS);
  const [isMobile, setIsMobile] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 300);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [markingPaidId, setMarkingPaidId] = useState<number | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedEnrollment, setSelectedEnrollment] = useState<OverdueEnrollment | null>(null);
  const [paymentDate, setPaymentDate] = useState(() => billingToday());
  const [showWecom, setShowWecom] = useState(false);
  // Enrollment detail popover (opened from the row "View" button).
  const [popoverEnrollment, setPopoverEnrollment] = useState<OverdueEnrollment | null>(null);
  const [popoverPosition, setPopoverPosition] = useState<{ x: number; y: number } | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [selectionFamily, setSelectionFamily] = useState<ReturnType<typeof overduePaymentFamily>>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [paymentBatch, setPaymentBatch] = useState<{ scope: string; targets: PaymentBatchTarget[] } | null>(null);
  const batchTrigger = useRef<HTMLButtonElement | null>(null);
  // Early-bird guard: recording a Summer payment after the deadline would strip
  // the discount. `deadlineBlock` drives the single-payment confirm, `batchBlocked`
  // the batch confirm (rows the batch skipped).
  const [deadlineBlock, setDeadlineBlock] = useState<EarlyBirdDeadlineDetail | null>(null);
  const [batchBlocked, setBatchBlocked] = useState<AffectedApp[]>([]);

  // Pagination limits per urgency section
  const [sectionLimits, setSectionLimits] = useState<Record<UrgencyLevel, number>>({
    critical: 10,
    high: 10,
    medium: 10,
    new: 10,
    dueSoon: 10,
  });

  // Determine effective location
  const effectiveLocation = useMemo(() => {
    return selectedLocation && selectedLocation !== "All Locations" ? selectedLocation : undefined;
  }, [selectedLocation]);

  // Determine effective tutor ID for API calls
  const effectiveTutorId = useMemo(() => {
    if (viewMode === 'my-view' && tutors.length > 0) {
      const filteredTutors = effectiveLocation
        ? tutors.filter(t => isHomeBranch(t, effectiveLocation))
        : tutors;
      if (typeof selectedTutorId === 'number') return selectedTutorId;
      if (filteredTutors.length > 0) return filteredTutors[0].id;
    }
    if (selectedTutorId === ALL_TUTORS) return undefined;
    if (typeof selectedTutorId === 'number') return selectedTutorId;
    return undefined;
  }, [selectedTutorId, viewMode, tutors, effectiveLocation]);

  // Fetch overdue enrollments
  const { data: overdueEnrollments = [], isLoading, mutate: mutateOverdue } = useOverdueEnrollments(
    effectiveLocation,
    effectiveTutorId
  );

  const batchScope = JSON.stringify([billingDraftAuthScope(auth), isReadOnly, effectiveLocation, effectiveTutorId, urgencyFilter]);
  const selectablePayment = useCallback((row: OverdueEnrollment) => {
    const family = overduePaymentFamily(row);
    return !!family && (!selectionFamily || family === selectionFamily);
  }, [selectionFamily]);
  const { data: billingOptions } = useSWR(isAdmin && overdueEnrollments.some(row => row.billing_payment_id) ? 'billing-preview-options' : null, billingAPI.options);
  useEffect(() => { setCheckedIds(new Set()); setSelectionFamily(null); setPaymentBatch(null); }, [batchScope]);
  useEffect(() => { if (!checkedIds.size) setSelectionFamily(null); }, [checkedIds.size]);
  useEffect(() => {
    const available = new Set(overdueEnrollments.filter(row => overduePaymentFamily(row) === selectionFamily).map(row => row.id));
    setCheckedIds(previous => [...previous].some(id => !available.has(id)) ? new Set([...previous].filter(id => available.has(id))) : previous);
  }, [overdueEnrollments, selectionFamily]);

  // Auto-select tutor for my-view mode
  useEffect(() => {
    if (viewMode === 'my-view' && tutors.length > 0) {
      const filteredTutors = effectiveLocation
        ? tutors.filter(t => isHomeBranch(t, effectiveLocation))
        : tutors;
      if (filteredTutors.length > 0 && selectedTutorId === ALL_TUTORS) {
        setSelectedTutorId(filteredTutors[0].id);
      }
    }
  }, [tutors, effectiveLocation, viewMode, selectedTutorId]);

  // Detect mobile
  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Reset pagination when filters change
  useEffect(() => {
    setSectionLimits({
      critical: 10,
      high: 10,
      medium: 10,
      new: 10,
      dueSoon: 10,
    });
  }, [effectiveLocation, effectiveTutorId, debouncedSearch]);

  // Search filter (applied before urgency grouping so counts update)
  const searchFilteredEnrollments = useFilteredList(
    overdueEnrollments,
    debouncedSearch,
    OVERDUE_SEARCH_FIELDS
  );

  // Group enrollments by urgency level
  const enrollmentsByUrgency = useMemo(() => {
    const grouped: Record<UrgencyLevel, OverdueEnrollment[]> = {
      critical: [],
      high: [],
      medium: [],
      new: [],
      dueSoon: [],
    };
    for (const enrollment of searchFilteredEnrollments) {
      const level = getUrgencyLevel(enrollment.days_overdue);
      grouped[level].push(enrollment);
    }
    return grouped;
  }, [searchFilteredEnrollments]);

  // Filter by URL param if present
  const filteredEnrollmentsByUrgency = useMemo(() => {
    if (!urgencyFilter || !URGENCY_LEVELS[urgencyFilter]) {
      return enrollmentsByUrgency;
    }
    // Show only the filtered urgency level
    const filtered: Record<UrgencyLevel, OverdueEnrollment[]> = {
      critical: [],
      high: [],
      medium: [],
      new: [],
      dueSoon: [],
    };
    filtered[urgencyFilter] = enrollmentsByUrgency[urgencyFilter];
    return filtered;
  }, [enrollmentsByUrgency, urgencyFilter]);

  // Count by urgency level
  const urgencyCounts = useMemo(() => ({
    critical: enrollmentsByUrgency.critical.length,
    high: enrollmentsByUrgency.high.length,
    medium: enrollmentsByUrgency.medium.length,
    new: enrollmentsByUrgency.new.length,
    dueSoon: enrollmentsByUrgency.dueSoon.length,
  }), [enrollmentsByUrgency]);

  // Count only actual overdue (not due soon)
  const overdueCount = useMemo(() =>
    urgencyCounts.critical + urgencyCounts.high + urgencyCounts.medium + urgencyCounts.new,
  [urgencyCounts]);

  // Open payment modal
  const handleMarkPaid = useCallback((enrollment: OverdueEnrollment) => {
    if (enrollment.billing_payment_id) return;
    setSelectedEnrollment(enrollment);
    setPaymentDate(billingToday());
    setShowPaymentModal(true);
  }, []);

  // Open the enrollment detail popover anchored at the click position.
  const handleView = useCallback((enrollment: OverdueEnrollment, e: React.MouseEvent) => {
    setPopoverPosition({ x: e.clientX, y: e.clientY });
    setPopoverEnrollment(enrollment);
  }, []);

  // The popover expects a full Enrollment; the overdue row carries a compatible
  // subset, including the actual payment status for additional tuition.
  const popoverEnrollmentObj = useMemo<Enrollment | null>(() => {
    const e = popoverEnrollment;
    if (!e) return null;
    return {
      id: e.id,
      student_id: e.student_id,
      tutor_id: e.tutor_id,
      assigned_day: e.assigned_day,
      assigned_time: e.assigned_time,
      location: e.location,
      lessons_paid: e.lessons_paid,
      first_lesson_date: e.first_lesson_date,
      payment_status: e.payment_status ?? 'Pending Payment',
      billing_managed: e.billing_managed,
      billing_payment_id: e.billing_payment_id,
      billing_payment_method: e.billing_payment_method,
      enrollment_type: e.enrollment_type ?? undefined,
      student_name: e.student_name,
      tutor_name: e.tutor_name,
      grade: e.grade,
      school_student_id: e.school_student_id,
      payment_deadline: e.payment_deadline,
      locked_discount_code: e.locked_discount_code,
      locked_discount_amount: e.locked_discount_amount,
      discount_override_code: e.discount_override_code,
      discount_override_reason: e.discount_override_reason,
      total_fee: e.total_fee,
    };
  }, [popoverEnrollment]);

  // Submit payment
  const handleSubmitPayment = useCallback(async () => {
    if (!selectedEnrollment || selectedEnrollment.billing_payment_id) return;

    setMarkingPaidId(selectedEnrollment.id);
    try {
      await enrollmentsAPI.update(selectedEnrollment.id, {
        payment_status: 'Paid',
        payment_date: paymentDate,
      });

      // Revalidate data
      mutateOverdue();
      mutate(['dashboard-stats']);

      showToast(`Payment recorded for ${selectedEnrollment.student_name}`, "success");
      setShowPaymentModal(false);
      setSelectedEnrollment(null);
    } catch (error) {
      // A post-deadline Summer payment is blocked so we don't silently strip the
      // early-bird discount; open the confirm dialog instead of erroring.
      const detail = earlyBirdDetail(error);
      if (detail) {
        setDeadlineBlock(detail);
      } else {
        showToast("Failed to record payment", "error");
      }
    } finally {
      setMarkingPaidId(null);
    }
  }, [selectedEnrollment, paymentDate, mutateOverdue, showToast]);

  // Resolve the single-payment block: re-send with the real on-time date (keeps
  // the discount) or with acknowledge_discount_loss (records today, drops it).
  const resolveDeadline = useCallback(async (extra: { payment_date?: string; acknowledge_discount_loss?: boolean }) => {
    if (!selectedEnrollment || selectedEnrollment.billing_payment_id) return;
    setMarkingPaidId(selectedEnrollment.id);
    try {
      await enrollmentsAPI.update(selectedEnrollment.id, {
        payment_status: 'Paid',
        payment_date: paymentDate,
        ...extra,
      });
      mutateOverdue();
      mutate(['dashboard-stats']);
      showToast(`Payment recorded for ${selectedEnrollment.student_name}`, "success");
      setDeadlineBlock(null);
      setShowPaymentModal(false);
      setSelectedEnrollment(null);
    } catch {
      showToast("Failed to record payment", "error");
    } finally {
      setMarkingPaidId(null);
    }
  }, [selectedEnrollment, paymentDate, mutateOverdue, showToast]);

  // Batch selection helpers
  const toggleCheck = useCallback((id: number) => {
    const row = overdueEnrollments.find(item => item.id === id);
    if (!row || !selectablePayment(row) || isReadOnly || !isAdmin) return;
    if (!checkedIds.size) setSelectionFamily(overduePaymentFamily(row));
    setCheckedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [overdueEnrollments, selectablePayment, isReadOnly, isAdmin, checkedIds.size]);

  const clearChecked = useCallback(() => { setCheckedIds(new Set()); setSelectionFamily(null); }, []);

  const isAllSectionChecked = useCallback((items: OverdueEnrollment[]) =>
    items.filter(selectablePayment).length > 0 && items.filter(selectablePayment).every(e => checkedIds.has(e.id)),
  [checkedIds, selectablePayment]);

  const isSomeSectionChecked = useCallback((items: OverdueEnrollment[]) =>
    items.some(e => checkedIds.has(e.id)),
  [checkedIds]);

  const toggleSectionCheck = useCallback((items: OverdueEnrollment[]) => {
    setCheckedIds(prev => {
      const next = new Set(prev);
      items = items.filter(selectablePayment);
      const allChecked = items.length > 0 && items.every(e => prev.has(e.id));
      if (allChecked) items.forEach(e => next.delete(e.id));
      else items.forEach(e => next.add(e.id));
      return next;
    });
  }, [selectablePayment]);

  const showCheckboxes = checkedIds.size > 0;

  // Batch confirm payment
  const handleBatchMarkPaid = useCallback(async () => {
    if (checkedIds.size === 0 || !isAdmin || isReadOnly) return;
    const selected = overdueEnrollments.filter(row => checkedIds.has(row.id));
    if (selected.length !== checkedIds.size) { clearChecked(); return; }
    if (selectionFamily === 'combined' && selected.every(row => overduePaymentFamily(row) === 'combined')) {
      setPaymentBatch({ scope: batchScope, targets: selected.map(overduePaymentTarget) });
      return;
    }
    if (selectionFamily !== 'legacy' || !selected.every(row => overduePaymentFamily(row) === 'legacy')) {
      clearChecked(); void mutateOverdue();
      showToast("These payments changed. Select them again.", "info");
      return;
    }
    setBatchLoading(true);
    try {
      const ids = Array.from(checkedIds);
      // Optimistic: remove from SWR cache immediately
      const swrKey = ['overdue-enrollments', effectiveLocation || 'all', effectiveTutorId || 'all'];
      const idsToRemove = new Set(checkedIds);
      mutate(swrKey, (current: OverdueEnrollment[] | undefined) =>
        current?.filter(e => !idsToRemove.has(e.id)), false
      );
      clearChecked();

      try {
        const result = await enrollmentsAPI.batchMarkPaid(ids);
        // Summer rows the batch skipped to avoid stripping their discount get
        // surfaced in a confirm dialog (they reappear in the list on revalidate).
        const blocked = result.early_bird_blocked ?? [];
        if (blocked.length > 0) {
          setBatchBlocked(blocked.map((b) => ({
            id: b.enrollment_id,
            studentName: b.student_name,
            detail: b.detail,
          })));
          showToast(
            `${result.count} confirmed, ${blocked.length} need a discount decision`,
            "info",
          );
        } else if (result.count < ids.length) {
          showToast(`${result.count} confirmed, ${ids.length - result.count} failed`, "info");
        } else {
          showToast(`${result.count} payment${result.count !== 1 ? 's' : ''} confirmed`, "success");
        }
      } finally {
        mutateOverdue();
        mutate(['dashboard-stats']);
      }
    } catch (error) {
      showToast(`Failed to confirm payments: ${error instanceof Error ? error.message : "Unknown error"}`, "error");
      mutateOverdue();
    } finally {
      setBatchLoading(false);
    }
  }, [checkedIds, effectiveLocation, effectiveTutorId, clearChecked, mutateOverdue, showToast, overdueEnrollments, isAdmin, isReadOnly, batchScope, selectionFamily]);

  // Confirm the early-bird loss for every batch-blocked row: mark paid today,
  // drop the discount. Re-sends with acknowledge so the backend proceeds.
  const resolveBatchDrop = useCallback(async () => {
    if (batchBlocked.length === 0) return;
    setBatchLoading(true);
    try {
      const ids = batchBlocked.map((b) => b.id);
      await enrollmentsAPI.batchMarkPaid(ids, { acknowledgeDiscountLoss: true });
      showToast(`${ids.length} marked paid, discount dropped`, "success");
      setBatchBlocked([]);
    } catch (error) {
      showToast(`Failed to confirm payments: ${error instanceof Error ? error.message : "Unknown error"}`, "error");
    } finally {
      setBatchLoading(false);
      mutateOverdue();
      mutate(['dashboard-stats']);
    }
  }, [batchBlocked, mutateOverdue, showToast]);

  return (
    <PageSurface>
      <AdminPageGuard accessDeniedMessage="Admin access required to view overdue payments">
      <PageTransition>
        <div className={cn("min-h-full min-w-0", checkedIds.size > 0 && "pb-32")}>
          <div className="flex flex-col gap-3 p-4 sm:p-6 xl:p-8">
            {/* Toolbar: the page header and search stay stuck to the top. The
                background is solid so rows don't show through as they scroll. */}
            <div className="sticky top-0 z-30 surface-bar pt-1">
              <PageHeader
                icon={AlertTriangle}
                title="Overdue payments"
                titleExtra={urgencyFilter && URGENCY_LEVELS[urgencyFilter] && (
                  <Link
                    href="/overdue-payments"
                    className={cn(
                      "px-2 py-0.5 text-xs font-medium rounded-full flex items-center gap-1",
                      URGENCY_LEVELS[urgencyFilter].badgeBg,
                      URGENCY_LEVELS[urgencyFilter].textColor
                    )}
                  >
                    {URGENCY_LEVELS[urgencyFilter].label}
                    <span className="text-[11px]">×</span>
                  </Link>
                )}
                actions={
                  <>
                    <Badge tone={overdueCount > 0 ? "danger" : "success"} className="px-2 py-1 text-xs">
                      {overdueCount} overdue
                    </Badge>
                    {isAdmin && overdueCount > 0 && (
                      <Button
                        size="sm"
                        icon={MessageSquareShare}
                        onClick={() => setShowWecom(true)}
                        title="Send overdue payment reminder to WeCom"
                        aria-label="Send overdue payment reminder to WeCom"
                      >
                        <span className="hidden sm:inline">WeCom</span>
                      </Button>
                    )}
                  </>
                }
              >
                {/* Tutor Selector (center-view only) */}
                {viewMode === 'center-view' && (
                  <TutorSelector
                    value={selectedTutorId}
                    onChange={setSelectedTutorId}
                    location={effectiveLocation}
                    showAllTutors
                  />
                )}
              </PageHeader>

              {/* Search input */}
              <div className="mt-2 relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 h-4 w-4 text-gray-500" aria-hidden="true" />
                <Input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by student, ID, tutor, or grade..."
                  enterKeyHint="search" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  aria-label="Search overdue enrollments"
                  className="pl-9 pr-8"
                />
                {searchQuery && (
                  <button
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-[#3d3628]"
                  >
                    <X className="h-4 w-4 text-gray-500" />
                  </button>
                )}
              </div>
            </div>

            {/* Main content */}
            <div className={cn("space-y-4 min-w-0", styles.container)}>
              {/* Urgency Stats Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                {(['critical', 'high', 'medium', 'new', 'dueSoon'] as UrgencyLevel[]).map((level) => {
                  const config = URGENCY_LEVELS[level];
                  const count = urgencyCounts[level];
                  // An empty bucket is good news, so it stays neutral. The
                  // severity tint only shows when there's something in it.
                  const empty = count === 0;
                  return (
                    <div
                      key={level}
                      className={cn(
                        "rounded-lg border p-3 text-center",
                        empty ? "bg-paper border-line" : [config.bgColor, config.borderColor]
                      )}
                    >
                      <div className={cn("text-2xl font-bold", empty ? "text-ink-subtle" : config.textColor)}>
                        {count}
                      </div>
                      <div className="text-sm text-muted-foreground">{config.label}</div>
                    </div>
                  );
                })}
              </div>

              {isLoading ? (
                <div className="flex items-center justify-center py-20">
                  <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
              ) : overdueEnrollments.length === 0 ? (
                <StickyNote icon={DollarSign} color="green">
                  <p className="text-lg font-medium">All payments are up to date!</p>
                  <p className="text-muted-foreground">
                    No overdue payments found for the current filters.
                  </p>
                </StickyNote>
              ) : searchFilteredEnrollments.length === 0 ? (
                <StickyNote icon={Search} color="yellow">
                  <p className="text-lg font-medium">No results found</p>
                  <p className="text-muted-foreground">
                    No overdue enrollments match &quot;{debouncedSearch}&quot;
                  </p>
                  <button
                    onClick={() => setSearchQuery("")}
                    className="mt-2 text-sm text-accent-ink hover:underline"
                  >
                    Clear search
                  </button>
                </StickyNote>
              ) : (
                <>
                  {/* Overdue Enrollments by Urgency Level */}
                  {(['critical', 'high', 'medium', 'new', 'dueSoon'] as UrgencyLevel[]).map((level) => {
                    const enrollments = filteredEnrollmentsByUrgency[level];
                    if (enrollments.length === 0) return null;
                    const visibleEnrollments = enrollments.slice(0, sectionLimits[level]);
                    const config = URGENCY_LEVELS[level];
                    const isDueSoon = level === 'dueSoon';

                    return (
                      <div
                        key={level}
                        className={cn(
                          "bg-raised rounded-xl border shadow-sm overflow-hidden",
                          config.borderColor,
                          !isMobile && "paper-texture"
                        )}
                      >
                        <div className={cn(
                          "px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2",
                          config.bgColor,
                          config.borderColor
                        )}>
                          <h2 className={cn("font-medium flex items-center gap-2", config.textColor)}>
                            {isDueSoon ? <Calendar className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                            {config.sectionLabel}
                          </h2>
                          <div className="flex items-center gap-3">
                          {showCheckboxes && <label className={cn(styles.sectionSelect, "items-center gap-2 text-xs")}>
                            <input type="checkbox" checked={isAllSectionChecked(visibleEnrollments)}
                              disabled={!visibleEnrollments.some(selectablePayment) || isReadOnly}
                              ref={el => { if (el) el.indeterminate = isSomeSectionChecked(visibleEnrollments) && !isAllSectionChecked(visibleEnrollments); }}
                              onChange={() => toggleSectionCheck(visibleEnrollments)}
                              aria-label={`Select displayed enrollments in ${config.sectionLabel}`} className="h-4 w-4 rounded border-gray-300" />
                            Select shown
                          </label>}
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-xs font-medium",
                            config.badgeBg,
                            config.textColor
                          )}>
                            {enrollments.length}
                          </span>
                          </div>
                        </div>

                        {/* Table */}
                        <div className="min-w-0">
                          <table className={cn("w-full text-sm", styles.table)}>
                            <thead className="bg-muted/50">
                              <tr>
                                <th className="px-2 py-3 w-8">
                                  {showCheckboxes && (
                                    <input
                                      type="checkbox"
                                      checked={isAllSectionChecked(visibleEnrollments)}
                                      disabled={!visibleEnrollments.some(selectablePayment) || isReadOnly}
                                      ref={el => { if (el) el.indeterminate = isSomeSectionChecked(visibleEnrollments) && !isAllSectionChecked(visibleEnrollments); }}
                                      onChange={() => toggleSectionCheck(visibleEnrollments)}
                                      aria-label={`Select every enrollment in ${config.sectionLabel}`}
                                      className="h-4 w-4 rounded border-gray-300 cursor-pointer"
                                    />
                                  )}
                                </th>
                                <th className="px-4 py-3 text-left font-medium w-20">ID#</th>
                                <th className="px-4 py-3 text-left font-medium min-w-[120px]">Student</th>
                                <th className="px-4 py-3 text-left font-medium w-16">Grade</th>
                                <th className="px-4 py-3 text-left font-medium min-w-[100px]">Tutor</th>
                                <th className="px-4 py-3 text-left font-medium w-28">Schedule</th>
                                <th className="px-4 py-3 text-left font-medium w-28">Deadline</th>
                                <th className="px-4 py-3 text-center font-medium w-16">Days</th>
                                <th className="px-4 py-3 text-center font-medium w-16">Lessons</th>
                                <th className="px-4 py-3 text-right font-medium w-24">Fee</th>
                                <th className="px-4 py-3 text-right w-36"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                              {visibleEnrollments.map((enrollment) => (
                                <OverdueRow
                                  key={enrollment.id}
                                  enrollment={enrollment}
                                  onMarkPaid={handleMarkPaid}
                                  isMarking={markingPaidId === enrollment.id}
                                  urgencyConfig={config}
                                  showLocationPrefix={selectedLocation === "All Locations"}
                                  readOnly={isReadOnly}
                                  isChecked={checkedIds.has(enrollment.id)}
                                  onToggleCheck={toggleCheck}
                                  selectionDisabled={!selectablePayment(enrollment)}
                                  showCheckbox={showCheckboxes}
                                  onView={handleView}
                                />
                              ))}
                            </tbody>
                            {enrollments.length > sectionLimits[level] && (
                              <tfoot>
                                <tr>
                                  <td colSpan={11} className="px-4 py-2 text-center">
                                    <button
                                      onClick={() => setSectionLimits(prev => ({
                                        ...prev,
                                        [level]: prev[level] + 10
                                      }))}
                                      className="text-sm font-medium text-accent-ink hover:underline"
                                    >
                                      Show {Math.min(10, enrollments.length - sectionLimits[level])} more...
                                    </button>
                                  </td>
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Payment Modal */}
        {showPaymentModal && selectedEnrollment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/50" onClick={() => setShowPaymentModal(false)} />
            <div className={cn(
              "relative bg-paper rounded-xl shadow-xl max-w-md w-full min-w-0 max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:p-6",
              "border-2 border-line-strong",
              "paper-texture"
            )}>
              <h3 className="text-lg font-semibold mb-2">Record Payment</h3>
              <p className="text-muted-foreground mb-4">
                Mark payment as received for <strong>{selectedEnrollment.student_name}</strong>
              </p>

              <div className="mb-4">
                <Label htmlFor="overdue-payment-date">Payment date</Label>
                <Input
                  id="overdue-payment-date"
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>

              <div className="flex justify-end gap-3">
                <Button onClick={() => setShowPaymentModal(false)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  onClick={handleSubmitPayment}
                  loading={markingPaidId !== null}
                >
                  Confirm payment
                </Button>
              </div>
            </div>
          </div>
        )}
        {/* Batch Action Bar */}
        <AnimatePresence>
          {checkedIds.size > 0 && (
            <motion.div
              initial={{ y: 100, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 100, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 30 }}
              className="fixed bottom-[calc(1rem+var(--app-bottom-inset))] sm:bottom-[calc(1.5rem+var(--app-bottom-inset))] left-4 right-4 md:left-[calc(var(--sidebar-width,72px)+1rem)] md:mx-auto md:w-fit md:max-w-[calc(100vw-var(--sidebar-width,72px)-2rem)] z-40"
            >
              <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 px-3 py-2 sm:px-4 sm:py-3 bg-white dark:bg-gray-800 rounded-xl shadow-xl border border-gray-200 dark:border-gray-700">
                <span className="text-sm font-medium text-foreground">
                  {checkedIds.size} selected
                </span>
                <BatchSelectionReview key={batchScope} items={overdueEnrollments.filter(row => checkedIds.has(row.id)).map(row => ({
                  key: String(row.id), name: row.student_name, studentNumber: row.school_student_id,
                  detail: [row.grade, row.assigned_day, row.assigned_time].filter(Boolean).join(" · "),
                  visible: filteredEnrollmentsByUrgency[getUrgencyLevel(row.days_overdue)].slice(0, sectionLimits[getUrgencyLevel(row.days_overdue)]).some(item => item.id === row.id),
                }))} onRemove={key => toggleCheck(Number(key))} />
                <div className="w-px h-6 bg-gray-200 dark:bg-gray-700 hidden sm:block" />
                <Button
                  ref={batchTrigger}
                  variant="primary"
                  icon={CreditCard}
                  onClick={handleBatchMarkPaid}
                  loading={batchLoading}
                  disabled={isReadOnly}
                  title={isReadOnly ? "Read-only access" : undefined}
                >
                  {selectionFamily === 'combined' ? 'Record payments' : 'Confirm payment'}
                </Button>
                <IconButton icon={X} label="Clear selection" onClick={clearChecked} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </PageTransition>

      {isAdmin && !isReadOnly && paymentBatch?.scope === batchScope && <BillingPaymentBatchModal key={batchScope}
        targets={paymentBatch.targets} action="paid" writesAvailable={!!billingOptions?.workflow_writes_available} trigger={batchTrigger}
        onChanged={() => { void mutateOverdue(); void mutate(['dashboard-stats']); }} onClose={completedIds => {
          setPaymentBatch(null);
          const completed = new Set(completedIds);
          setCheckedIds(previous => new Set([...previous].filter(id => !paymentBatch.targets.some(target => completed.has(target.paymentId) && overdueEnrollments.some(row => row.id === id && row.billing_payment_id === target.paymentId)))));
          requestAnimationFrame(() => (batchTrigger.current ?? searchInputRef.current)?.focus());
        }} />}

      {/* WeCom Send Modal */}
      <SendToWecomModal
        isOpen={showWecom}
        onClose={() => setShowWecom(false)}
        initialContent={`Payment Reminder: There are currently ${overdueCount} overdue enrollment(s) requiring follow-up. Please check the overdue payments page for details.`}
      />

      {/* Enrollment detail popover (opened from a row's View button) */}
      <EnrollmentDetailPopover
        enrollment={popoverEnrollmentObj}
        isOpen={popoverEnrollment !== null}
        onClose={() => setPopoverEnrollment(null)}
        clickPosition={popoverPosition}
        onStatusChange={() => {
          mutateOverdue();
          mutate(['dashboard-stats']);
        }}
      />

      {deadlineBlock && selectedEnrollment && (
        <EarlyBirdDeadlineDialog
          open
          busy={markingPaidId === selectedEnrollment.id}
          apps={[{
            id: selectedEnrollment.id,
            studentName: selectedEnrollment.student_name,
            detail: deadlineBlock,
          }]}
          onEnterDate={(iso) => resolveDeadline({ payment_date: iso })}
          onDropAll={() => resolveDeadline({ acknowledge_discount_loss: true })}
          onCancel={() => setDeadlineBlock(null)}
        />
      )}

      {batchBlocked.length > 0 && (
        <EarlyBirdDeadlineDialog
          open
          apps={batchBlocked}
          busy={batchLoading}
          onDropAll={resolveBatchDrop}
          onCancel={() => setBatchBlocked([])}
        />
      )}
      </AdminPageGuard>
    </PageSurface>
  );
}

/** Small inline badge under the student name showing the Summer discount
 *  tier currently in effect. Hidden for Regular enrollments. Override rows
 *  use a distinct color so admins see at a glance that the tier was
 *  manually pinned. */
function TierBadge({ enrollment }: { enrollment: OverdueEnrollment }) {
  const code = enrollment.discount_override_code || enrollment.locked_discount_code;
  if (!code || code === "NONE") return null;
  const isOverride = !!enrollment.discount_override_code;
  return (
    <div className="mt-0.5">
      <span
        className={cn(
          "inline-block px-1.5 py-0.5 rounded text-[11px] font-mono font-medium",
          isOverride
            ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
            : "bg-[#f5e6d3] text-accent-ink dark:bg-[#3d2e1e]"
        )}
        title={
          isOverride
            ? `Override: ${enrollment.discount_override_reason ?? ""}`
            : undefined
        }
      >
        {isOverride && "⟲ "}{code}
        {enrollment.locked_discount_amount ? ` −$${enrollment.locked_discount_amount}` : ""}
      </span>
    </div>
  );
}

// Overdue Row Component
function OverdueRow({
  enrollment,
  onMarkPaid,
  isMarking,
  urgencyConfig,
  showLocationPrefix,
  readOnly = false,
  isChecked,
  onToggleCheck,
  showCheckbox,
  selectionDisabled = false,
  onView,
}: {
  enrollment: OverdueEnrollment;
  onMarkPaid: (enrollment: OverdueEnrollment) => void;
  isMarking: boolean;
  urgencyConfig: UrgencyConfig;
  showLocationPrefix: boolean;
  readOnly?: boolean;
  isChecked: boolean;
  onToggleCheck: (id: number) => void;
  showCheckbox: boolean;
  selectionDisabled?: boolean;
  onView: (enrollment: OverdueEnrollment, e: React.MouseEvent) => void;
}) {
  const schedule = useMemo(() => {
    if (enrollment.assigned_day && enrollment.assigned_time) {
      return `${enrollment.assigned_day} ${enrollment.assigned_time}`;
    }
    return enrollment.assigned_day || enrollment.assigned_time || "-";
  }, [enrollment.assigned_day, enrollment.assigned_time]);

  return (
    <tr className="group hover:bg-tint/50 transition-colors">
      {/* Checkbox */}
      <td data-label="" className="px-2 py-3">
        <div className={cn(
          "flex items-center justify-center transition-opacity",
          showCheckbox ? "opacity-100" : "[@media(hover:hover)]:opacity-0 group-hover:opacity-100"
        )}>
          <input
            type="checkbox"
            checked={isChecked}
            disabled={readOnly || selectionDisabled || (!!enrollment.billing_payment_id && enrollment.billing_payment_method !== 'manual')}
            title={enrollment.billing_supplement_amount ? "Record additional tuition individually." : enrollment.billing_payment_id && enrollment.billing_payment_method !== 'manual' ? "Record this collection through the Autopay list." : selectionDisabled ? "Clear selection to choose a different payment workflow." : undefined}
            onChange={() => onToggleCheck(enrollment.id)}
            aria-label={`Select ${enrollment.student_name}`}
            className="h-4 w-4 rounded border-gray-300 cursor-pointer"
          />
        </div>
      </td>
      {/* ID */}
      <td data-label="ID#" className="px-4 py-3 font-mono text-xs whitespace-nowrap">
        {showLocationPrefix && enrollment.location && `${enrollment.location}-`}{enrollment.school_student_id || "-"}
      </td>
      {/* Name */}
      <td data-label="Student" className="px-4 py-3 font-medium whitespace-nowrap">
        <Link
          href={`/students/${enrollment.student_id}`}
          className="hover:text-accent-ink hover:underline"
        >
          {enrollment.student_name}
        </Link>
        <TierBadge enrollment={enrollment} />
        {enrollment.billing_payment_id && <div className="mt-1"><PaymentMethodBadge method={enrollment.billing_payment_method ?? null} /></div>}
      </td>
      {/* Grade */}
      <td data-label="Grade" className="px-4 py-3">{enrollment.grade || "-"}</td>
      {/* Tutor */}
      <td data-label="Tutor" className="px-4 py-3 whitespace-nowrap">{(enrollment.billing_payment_line_count ?? 0) > 1 ? "See payment" : enrollment.tutor_name || "-"}</td>
      {/* Schedule */}
      <td data-label="Schedule" className="px-4 py-3 text-xs whitespace-nowrap">{(enrollment.billing_payment_line_count ?? 0) > 1 ? `${enrollment.billing_payment_line_count} weekly classes` : schedule}</td>
      {/* First Lesson — or payment_deadline for Summer tiers */}
      <td data-label="Deadline" className="px-4 py-3 text-xs">
        {enrollment.billing_payment_due_date ? enrollment.billing_payment_due_date : enrollment.payment_deadline && enrollment.deadline_source === "payment_deadline" ? (
          <span className="flex flex-col">
            <span className="font-medium text-accent-ink">{enrollment.payment_deadline}</span>
            <span className="text-[11px] text-muted-foreground">lesson {enrollment.first_lesson_date}</span>
          </span>
        ) : (
          enrollment.first_lesson_date
        )}
      </td>
      {/* Days Overdue / Until */}
      <td data-label="Days" className="px-4 py-3 text-center whitespace-nowrap">
        <span className={cn(
          "px-2 py-0.5 rounded-full text-xs font-medium inline-block",
          urgencyConfig.badgeBg,
          urgencyConfig.textColor
        )}>
          {enrollment.days_overdue === 0
            ? "Today"
            : enrollment.days_overdue < 0
            ? `in ${Math.abs(enrollment.days_overdue)}d`
            : enrollment.days_overdue}
        </span>
      </td>
      {/* Lessons Paid */}
      <td data-label="Lessons" className="px-4 py-3 text-center font-medium">
        {enrollment.billing_payment_lesson_count ?? enrollment.lessons_paid}
      </td>
      {/* Fee — total tuition from the fee message */}
      <td data-label="Fee" className="px-4 py-3 text-right font-medium whitespace-nowrap">
        {(enrollment.billing_payment_total_fee ?? enrollment.total_fee) != null ? `$${(enrollment.billing_payment_total_fee ?? enrollment.total_fee)!.toLocaleString()}` : "-"}
      </td>
      {/* Actions */}
      <td data-label="" className="px-4 py-3 text-right whitespace-nowrap">
        <div className="flex items-center justify-end gap-2 flex-nowrap">
          {enrollment.billing_payment_id && !!enrollment.billing_supplement_amount ? <BillingSupplementPaymentButton paymentId={enrollment.billing_payment_id} studentId={enrollment.student_id} /> : enrollment.billing_payment_id ? <BillingWorkflowLink studentId={enrollment.student_id} paymentId={enrollment.billing_payment_id} /> : <Button
            size="sm"
            icon={Check}
            iconClassName="text-green-600 dark:text-green-400"
            onClick={() => onMarkPaid(enrollment)}
            loading={isMarking}
            disabled={readOnly}
            title={readOnly ? "Read-only access" : undefined}
          >
            Confirm payment
          </Button>}
          <Button size="sm" variant="quiet" icon={Eye} onClick={(e) => onView(enrollment, e)}>
            View
          </Button>
        </div>
      </td>
    </tr>
  );
}
