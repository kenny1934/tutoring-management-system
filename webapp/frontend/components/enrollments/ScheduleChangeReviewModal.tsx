"use client";

import { parseTimeRange, sameTimeSlot } from "@/lib/time-slots";
import { TimeRangeInput } from "@/components/controls/TimeRangeInput";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useSWRConfig } from "swr";
import { Modal } from "@/components/ui/modal";
import { PeriodSchedulePreview } from "./PeriodSchedulePreview";
import { useToast } from "@/contexts/ToastContext";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Calendar,
  CalendarDays,
  ArrowRight,
  Clock,
  MapPin,
  User,
  AlertCircle,
  XCircle,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  enrollmentsAPI,
  ScheduleChangeRequest,
  ScheduleChangePreviewResponse,
  UpdatableSession,
} from "@/lib/api";
import { billingToday } from "@/lib/billing-clock";
import { formatShortDate } from "@/lib/formatters";
import { Popover } from "@/components/ui/popover";
import { Button, Field, IconButton, Input, Label } from "@/components/controls";

interface ScheduleChangeReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  enrollmentId: number;
  currentSchedule: {
    day: string;
    time: string;
    location: string;
    tutorId: number;
    tutorName: string;
  };
  newSchedule: {
    day: string;
    time: string;
    location: string;
    tutorId: number;
    tutorName: string;
  };
  onSuccess: () => void;
}

export function ScheduleChangeReviewModal({
  isOpen,
  onClose,
  enrollmentId,
  currentSchedule,
  newSchedule,
  onSuccess,
}: ScheduleChangeReviewModalProps) {
  const { showToast } = useToast();
  const { mutate: refreshBilling } = useSWRConfig();

  const [effectiveDate, setEffectiveDate] = useState("");
  const [reason, setReason] = useState("");
  const [pastDatesConfirmed, setPastDatesConfirmed] = useState(false);
  const requestSerial = useRef(0);
  const submitRunning = useRef(false);
  const retry = useRef<{ body: string; key: string } | null>(null);

  // Preview state
  const [preview, setPreview] = useState<ScheduleChangePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Manual overrides: session_id -> { date?, time? }
  const [overrides, setOverrides] = useState<Record<number, { date?: string; time?: string }>>({});

  // Helper to get the effective date for a session (override or calculated)
  const getEffectiveDate = (session: UpdatableSession): string => {
    if (overrides[session.session_id]?.date) {
      return overrides[session.session_id].date!;
    }
    // Use shifted_date if present (holiday/collision shift), otherwise new_date
    return session.shifted_date || session.new_date;
  };

  // Helper to get the effective time for a session (override or calculated)
  const getEffectiveTime = (session: UpdatableSession): string => {
    if (overrides[session.session_id]?.time) {
      return overrides[session.session_id].time!;
    }
    return session.new_time_slot;
  };

  // Check if session has any override (date or time)
  const hasOverride = (sessionId: number): boolean => {
    const override = overrides[sessionId];
    return !!(override?.date || override?.time);
  };

  // Handle date override change
  const handleDateOverride = (sessionId: number, newDate: string) => {
    setOverrides(prev => ({
      ...prev,
      [sessionId]: { ...prev[sessionId], date: newDate }
    }));
  };

  // Clear all overrides for a session
  const clearOverride = (sessionId: number) => {
    setOverrides(prev => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
  };

  const fetchPreview = useCallback(async () => {
    const serial = ++requestSerial.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const request: ScheduleChangeRequest = {
        review_period: currentSchedule.day.slice(0, 3) !== newSchedule.day.slice(0, 3),
        ...(effectiveDate ? { effective_date: effectiveDate } : {}),
        assigned_day: newSchedule.day,
        assigned_time: newSchedule.time,
        location: newSchedule.location,
        tutor_id: newSchedule.tutorId,
      };
      const result = await enrollmentsAPI.previewScheduleChange(enrollmentId, request);
      if (serial === requestSerial.current) setPreview(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to preview schedule change";
      if (serial === requestSerial.current) setPreviewError(message);
    } finally {
      if (serial === requestSerial.current) setPreviewLoading(false);
    }
  }, [enrollmentId, currentSchedule.day, newSchedule.day, newSchedule.time, newSchedule.location, newSchedule.tutorId, effectiveDate]);

  useEffect(() => {
    setEffectiveDate(""); setReason(""); setOverrides({}); retry.current = null;
  }, [enrollmentId]);

  useEffect(() => {
    if (isOpen && enrollmentId) {
      void fetchPreview();
    } else {
      setPreview(null); setPreviewError(null); setOverrides({});
      setEffectiveDate(""); setReason("");
    }
    return () => { requestSerial.current += 1; };
  }, [isOpen, enrollmentId, fetchPreview]);

  // Handle applying changes (update sessions)
  const handleApplyChanges = async () => {
    if (submitRunning.current || !preview || previewLoading || previewError) return;
    const adjustment = preview.period_adjustment;
    if ((adjustment || needsPastConfirmation) && !reason.trim()) return;
    if (needsPastConfirmation && !pastDatesConfirmed) return;
    submitRunning.current = true;
    if (hasInvalidTime) { submitRunning.current = false; return; }
    setIsSubmitting(true);
    try {
      // Build date and time overrides from the combined state
      const dateOverrides: Record<number, string> = {};
      const timeOverrides: Record<number, string> = {};

      // A later effective date can exclude a lesson edited in the previous preview.
      const included = new Set(preview.updatable_sessions.map(session => session.session_id));
      Object.entries(overrides).forEach(([sessionId, override]) => {
        if (!included.has(Number(sessionId))) return;
        if (override.date) dateOverrides[Number(sessionId)] = override.date;
        if (override.time) timeOverrides[Number(sessionId)] = override.time;
      });

      const proof = JSON.stringify([adjustment?.review_hash, reason.trim(), pastDatesConfirmed]);
      if (retry.current?.body !== proof) retry.current = { body: proof, key: crypto.randomUUID() };
      const result = await enrollmentsAPI.applyScheduleChange(enrollmentId, {
        ...(!adjustment && effectiveDate ? { effective_date: effectiveDate } : {}),
        ...(needsPastConfirmation ? { acknowledge_past_dates: pastDatesConfirmed, reason: reason.trim() } : {}),
        ...(adjustment ? { effective_date: adjustment.effective_date,
          expected_adjustment_hash: adjustment.review_hash, idempotency_key: retry.current!.key,
          reason: reason.trim() } : {}),
        assigned_day: newSchedule.day,
        assigned_time: newSchedule.time,
        location: newSchedule.location,
        tutor_id: newSchedule.tutorId,
        apply_to_sessions: true,
        date_overrides: Object.keys(dateOverrides).length > 0 ? dateOverrides : undefined,
        time_overrides: Object.keys(timeOverrides).length > 0 ? timeOverrides : undefined,
      });
      if (adjustment) {
        await refreshBilling(key => Array.isArray(key) && (
          (key[0] === 'billing-payment' && key[2] === adjustment.payment_id)
          || ['billing-payments', 'billing-queue', 'billing-queue-counts', 'overdue-enrollments'].includes(key[0])
        )).catch(() => {});
      }
      showToast(result.message, "success");
      onSuccess();
      onClose();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to apply schedule change";
      showToast(message, "error");
    } finally {
      submitRunning.current = false;
      setIsSubmitting(false);
    }
  };

  // Handle keeping enrollment update only (no session changes)
  const handleKeepSessions = async () => {
    setIsSubmitting(true);
    try {
      const result = await enrollmentsAPI.applyScheduleChange(enrollmentId, {
        ...(!preview?.period_adjustment && effectiveDate ? { effective_date: effectiveDate } : {}),
        ...(needsPastConfirmation ? { acknowledge_past_dates: pastDatesConfirmed, reason: reason.trim() } : {}),
        assigned_day: newSchedule.day,
        assigned_time: newSchedule.time,
        location: newSchedule.location,
        tutor_id: newSchedule.tutorId,
        apply_to_sessions: false,
      });
      showToast(result.message, "success");
      onSuccess();
      onClose();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to update enrollment";
      showToast(message, "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Determine if there are updatable sessions
  const hasUpdatableSessions = preview?.updatable_sessions && preview.updatable_sessions.length > 0;
  const hasUnchangeableSessions = preview?.unchangeable_sessions && preview.unchangeable_sessions.length > 0;
  const hasConflicts = preview?.conflicts && preview.conflicts.length > 0;
  const hasWarnings = preview?.warnings && preview.warnings.length > 0;
  const reviewToday = preview?.as_of || billingToday();
  const selectedEffective = effectiveDate || preview?.period_adjustment?.effective_date || preview?.effective_date || reviewToday;
  const hasEarlierScheduled = preview?.unchangeable_sessions.some(session =>
    session.session_status === 'Scheduled' && session.session_date < selectedEffective);
  const targetDates = preview?.period_adjustment
    ? [...preview.period_adjustment.moves.map(move => move.date), ...preview.period_adjustment.added_dates]
    : (preview?.updatable_sessions ?? []).map(getEffectiveDate);
  const pastDates = [...new Set(targetDates.filter(day => day < reviewToday))].sort();
  const needsPastConfirmation = !!preview && (preview.period_adjustment?.requires_past_confirmation || selectedEffective < reviewToday || pastDates.length > 0);
  const backdateProof = JSON.stringify([enrollmentId, newSchedule, selectedEffective, targetDates, overrides, preview?.period_adjustment?.review_hash]);
  useEffect(() => { setPastDatesConfirmed(false); }, [backdateProof]);
  const hasInvalidTime = preview?.updatable_sessions.some(session => {
    const time = overrides[session.session_id]?.time;
    return time && !parseTimeRange(time);
  });
  const canApply = !!preview && preview.enrollment_id === enrollmentId && !previewLoading && !previewError && (!(preview.period_adjustment || needsPastConfirmation) || !!reason.trim()) && (!needsPastConfirmation || pastDatesConfirmed) && (preview?.can_apply ?? false) && !hasInvalidTime;

  // Format schedule change summary
  const changeSummary = useMemo(() => {
    const parts: string[] = [];
    if (currentSchedule.day !== newSchedule.day) {
      parts.push(`${currentSchedule.day} → ${newSchedule.day}`);
    }
    if (!sameTimeSlot(currentSchedule.time, newSchedule.time)) {
      parts.push(`${currentSchedule.time} → ${newSchedule.time}`);
    }
    if (currentSchedule.tutorId !== newSchedule.tutorId) {
      parts.push(`${currentSchedule.tutorName} → ${newSchedule.tutorName}`);
    }
    if (currentSchedule.location !== newSchedule.location) {
      parts.push(`${currentSchedule.location} → ${newSchedule.location}`);
    }
    return parts.join(", ");
  }, [currentSchedule, newSchedule]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Review schedule change"
      size="lg"
      footer={
        previewLoading ? null : previewError ? (
          <div className="flex justify-end gap-2">
            <Button onClick={() => { setEffectiveDate(""); void fetchPreview(); }}>Retry preview</Button>
            <Button onClick={onClose}>Close</Button>
          </div>
        ) : (
          <div className="flex justify-between items-center gap-3">
            <Button variant="quiet" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <div className="flex gap-3">
              {hasUpdatableSessions && !preview?.period_adjustment && (
                <Button onClick={handleKeepSessions} disabled={isSubmitting}>
                  Keep all sessions
                </Button>
              )}
              <Button
                variant="primary"
                onClick={handleApplyChanges}
                disabled={!canApply || isSubmitting}
                loading={isSubmitting}
                icon={CheckCircle2}
                // A conflict already greyed this button out, so it still reads as unavailable.
                className={cn(hasConflicts && "opacity-50 cursor-not-allowed")}
              >
                {hasUpdatableSessions || preview?.period_adjustment ? "Apply changes" : "Update enrollment"}
              </Button>
            </div>
          </div>
        )
      }
    >
      {preview?.enrollment_id === enrollmentId && (
        <Field label="Change effective from" id="schedule-effective-date" className="mb-4">
          <Input
            id="schedule-effective-date"
            type="date"
            value={selectedEffective}
            min={(preview.period_adjustment
              ? preview.period_adjustment.effective_date_min ?? preview.period_adjustment.coverage_from
              : preview.effective_date_min) || undefined}
            max={preview.period_adjustment?.coverage_through || preview.coverage_through || undefined}
            disabled={isSubmitting}
            onChange={event => setEffectiveDate(event.target.value)}
          />
        </Field>
      )}
      {previewLoading ? (
        <div className="text-center py-12">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-accent-ink" />
          <p className="mt-2 text-foreground/60">Analyzing schedule change impact...</p>
        </div>
      ) : previewError ? (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
          <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
            <AlertTriangle className="h-5 w-5" />
            <span className="font-medium">Preview Error</span>
          </div>
          <p className="mt-1 text-sm text-red-600 dark:text-red-400">{previewError}</p>
        </div>
      ) : preview ? (
        <div className="space-y-4">
          {/* Change Summary Header */}
          <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-3">
            <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300 text-sm">
              <Calendar className="h-4 w-4" />
              <span className="font-medium">Changing:</span>
              <span>{changeSummary}</span>
            </div>
          </div>

          {preview.period_adjustment && <section aria-label="Billing period adjustment" className="space-y-3 rounded border border-line p-3">
            <p className="text-sm">{preview.period_adjustment.previous_count !== preview.period_adjustment.new_count && <>{preview.period_adjustment.previous_count} → </>}{preview.period_adjustment.new_count} billed sessions · Billing ends {formatShortDate(preview.period_adjustment.coverage_through)}.</p>
            {preview.period_adjustment.first_lesson_date && preview.period_adjustment.previous_first_lesson_date && preview.period_adjustment.first_lesson_date !== preview.period_adjustment.previous_first_lesson_date && <p className="text-sm">Enrollment starts {formatShortDate(preview.period_adjustment.first_lesson_date)} (was {formatShortDate(preview.period_adjustment.previous_first_lesson_date)}).</p>}
            <PeriodSchedulePreview adjustment={preview.period_adjustment} time={newSchedule.time} tutorName={newSchedule.tutorName} />
            <Field label="Reason for the change" id="schedule-adjustment-reason"><Input id="schedule-adjustment-reason" maxLength={500} value={reason} disabled={isSubmitting} onChange={event => setReason(event.target.value)} /></Field>
          </section>}

          {needsPastConfirmation && <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-900/20">
            <p>{pastDates.length ? `Past session dates: ${pastDates.map(formatShortDate).join(', ')}.` : `The effective date, ${formatShortDate(selectedEffective)}, is in the past.`}</p>
            <label className="flex items-start gap-2"><input type="checkbox" checked={pastDatesConfirmed} disabled={isSubmitting} onChange={event => setPastDatesConfirmed(event.target.checked)} />I confirm the past dates are correct.</label>
            {!preview.period_adjustment && <Field label="Reason for the change" id="schedule-backdate-reason"><Input id="schedule-backdate-reason" maxLength={500} value={reason} disabled={isSubmitting} onChange={event => setReason(event.target.value)} /></Field>}
          </div>}

          {/* Conflicts */}
          {hasConflicts && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-400 mb-2">
                <XCircle className="h-4 w-4" />
                <span className="font-medium text-sm">Conflicts Found - Cannot Apply</span>
              </div>
              <ul className="text-xs text-red-600 dark:text-red-400 space-y-1">
                {preview.conflicts.map((conflict, i) => (
                  <li key={i}>
                    • {formatShortDate(conflict.session_date)} {conflict.time_slot} - Existing session with {conflict.existing_tutor_name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Warnings */}
          {hasWarnings && (
            <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-3">
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 mb-1">
                <AlertTriangle className="h-4 w-4" />
                <span className="font-medium text-sm">Warnings</span>
              </div>
              <ul className="text-xs text-amber-700 dark:text-amber-400 space-y-0.5">
                {preview.warnings.map((warning, i) => (
                  <li key={i}>• {warning}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Unchangeable Sessions */}
          {hasUnchangeableSessions && (
            <div className="border border-line rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-line bg-wash">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-ink-subtle" />
                  <span className="font-medium text-sm text-foreground">
                    Sessions left unchanged ({preview.unchangeable_sessions.length})
                  </span>
                </div>
              </div>
              {hasEarlierScheduled && (
                <p className="px-3 py-2 text-xs text-foreground/70">
                  To include earlier unchecked sessions, set “Change effective from” to the first date you want to change.
                </p>
              )}
              <div className="max-h-[150px] overflow-y-auto">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-line">
                    {preview.unchangeable_sessions.map((session) => (
                      <tr key={session.session_id} className="bg-wash/50">
                        <td className="px-3 py-1.5 font-medium">
                          {formatShortDate(session.session_date)}
                        </td>
                        <td className="px-3 py-1.5 text-foreground/60">
                          {session.time_slot}
                        </td>
                        <td className="px-3 py-1.5 text-foreground/60">
                          {session.tutor_name}
                        </td>
                        <td className="px-3 py-1.5">
                          <span className="text-ink-subtle italic">
                            {session.reason === 'Past date' ? 'Before effective date' : session.reason}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Updatable Sessions */}
          {hasUpdatableSessions ? (
            <div className="border border-line rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-line bg-green-50 dark:bg-green-900/20">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-green-400" />
                  <span className="font-medium text-sm text-green-700 dark:text-green-300">
                    Will Be Updated ({preview.updatable_sessions.length} sessions)
                  </span>
                </div>
              </div>
              <div className="max-h-[200px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-wash sticky top-0 z-[60]">
                    <tr>
                      <th className="px-3 py-1.5 text-left font-medium text-foreground/70">Current</th>
                      <th className="px-3 py-1.5 text-center font-medium text-foreground/70 w-8"></th>
                      <th className="px-3 py-1.5 text-left font-medium text-foreground/70">New</th>
                      <th className="px-3 py-1.5 text-left font-medium text-foreground/70">Tutor</th>
                      <th className="px-3 py-1.5 text-center font-medium text-foreground/70 w-16">Adjust</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.updatable_sessions.map((session) => {
                      const sessionHasOverride = hasOverride(session.session_id);
                      const effectiveDate = getEffectiveDate(session);
                      const effectiveTime = getEffectiveTime(session);
                      const hasTimeOverride = !!overrides[session.session_id]?.time;

                      return (
                        <tr
                          key={session.session_id}
                          className={cn(
                            session.is_holiday && !sessionHasOverride && "bg-amber-50/50 dark:bg-amber-900/10",
                            sessionHasOverride && "bg-blue-50/50 dark:bg-blue-900/10"
                          )}
                        >
                          <td className="px-3 py-1.5">
                            <div className="font-medium">{formatShortDate(session.current_date)}</div>
                            <div className="text-foreground/50">{session.current_time_slot}</div>
                          </td>
                          <td className="px-3 py-1.5 text-center">
                            <ArrowRight className="h-3 w-3 text-foreground/40 mx-auto" />
                          </td>
                          <td className="px-3 py-1.5">
                            {sessionHasOverride ? (
                              // Manual override display
                              <div>
                                <div className="font-medium line-through text-foreground/40">
                                  {formatShortDate(session.shifted_date || session.new_date)}
                                </div>
                                <div className="font-medium text-blue-600 dark:text-blue-400">
                                  {formatShortDate(effectiveDate)}
                                </div>
                                <div className={cn(
                                  "text-foreground/50",
                                  hasTimeOverride && "text-blue-600 dark:text-blue-400"
                                )}>
                                  {effectiveTime}
                                </div>
                                <div className="text-blue-600 text-[11px]">
                                  ✏️ Manual
                                </div>
                              </div>
                            ) : session.is_holiday ? (
                              // Holiday shift display
                              <div>
                                <div className="font-medium line-through text-foreground/40">
                                  {formatShortDate(session.new_date)}
                                </div>
                                <div className="font-medium text-amber-700 dark:text-amber-400">
                                  {formatShortDate(session.shifted_date || session.new_date)}
                                </div>
                                <div className="text-foreground/50">{session.new_time_slot}</div>
                                <div className="text-amber-700 text-[11px]">
                                  ⚠️ {session.holiday_name}
                                </div>
                              </div>
                            ) : (
                              // Normal date display
                              <div>
                                <div className="font-medium">{formatShortDate(session.new_date)}</div>
                                <div className="text-foreground/50">{session.new_time_slot}</div>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-1.5">
                            {session.current_tutor_name !== session.new_tutor_name ? (
                              <div className="flex items-center gap-1">
                                <span className="text-foreground/40 line-through">{session.current_tutor_name}</span>
                                <ArrowRight className="h-2.5 w-2.5 text-foreground/30" />
                                <span className="text-green-700 dark:text-green-400">{session.new_tutor_name}</span>
                              </div>
                            ) : (
                              <span>{session.new_tutor_name}</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <Popover
                                trigger={
                                  <IconButton
                                    label="Adjust date and time"
                                    icon={CalendarDays}
                                    size="sm"
                                    iconClassName={cn(sessionHasOverride && "text-blue-600 dark:text-blue-400")}
                                  />
                                }
                                content={
                                  <div className="space-y-3">
                                    <Field id={`override-date-${session.session_id}`} label="Override date">
                                      <Input
                                        type="date"
                                        size="sm"
                                        value={overrides[session.session_id]?.date || effectiveDate}
                                        onChange={(e) => handleDateOverride(session.session_id, e.target.value)}
                                        min={preview.effective_date_min || undefined}
                                        max={preview.coverage_through || undefined}
                                      />
                                    </Field>
                                    <div>
                                      <Label htmlFor={`override-time-${session.session_id}`}>
                                        Override time
                                      </Label>
                                      {(() => {
                                        const currentTime = overrides[session.session_id]?.time || session.new_time_slot;
                                        return (
                                          <TimeRangeInput
                                            id={`override-time-${session.session_id}`}
                                            size="sm"
                                            value={currentTime}
                                            onChange={(time) => setOverrides((previous) => ({
                                              ...previous,
                                              [session.session_id]: { ...previous[session.session_id], time },
                                            }))}
                                          />
                                        );
                                      })()}
                                    </div>
                                    {sessionHasOverride && (
                                      <button
                                        type="button"
                                        onClick={() => clearOverride(session.session_id)}
                                        className="w-full text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 pt-1 border-t border-line"
                                      >
                                        Reset to calculated
                                      </button>
                                    )}
                                  </div>
                                }
                                className="min-w-[200px]"
                              />
                              {sessionHasOverride && (
                                <IconButton
                                  label="Clear override"
                                  icon={X}
                                  size="sm"
                                  tone="danger"
                                  onClick={() => clearOverride(session.session_id)}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : !preview.period_adjustment && (
            <div className="bg-wash border border-line rounded-lg p-4 text-center">
              <CheckCircle2 className="h-8 w-8 text-green-700 mx-auto mb-2" />
              <p className="text-sm text-foreground/70">
                No future sessions need to be updated.
              </p>
              <p className="text-xs text-foreground/50 mt-1">
                Only the enrollment schedule will be changed.
              </p>
            </div>
          )}

          {/* Summary info */}
          {preview.updatable_sessions.length > 0 && (
            <div className="text-xs text-foreground/60 pt-2 border-t border-line space-y-1">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  <span>New time: {newSchedule.time}</span>
                </div>
                <div className="flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  <span>Location: {newSchedule.location}</span>
                </div>
                <div className="flex items-center gap-1">
                  <User className="h-3 w-3" />
                  <span>Tutor: {newSchedule.tutorName}</span>
                </div>
              </div>
              {Object.keys(overrides).length > 0 && (
                <div className="flex items-center gap-1 text-blue-600 dark:text-blue-400">
                  <CalendarDays className="h-3 w-3" />
                  <span>{Object.keys(overrides).length} session(s) with manual override</span>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
