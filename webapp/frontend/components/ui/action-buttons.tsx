"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { updateSessionInCache, removeSessionFromCache } from "@/lib/session-cache";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/contexts/ToastContext";
import { useAuth } from "@/contexts/AuthContext";
import { useHaptic } from "@/lib/useHaptic";
import type { ActionConfig, ActionButtonsProps } from "@/lib/actions/types";
import type { Session } from "@/types";
import { sessionActions } from "@/lib/actions";
import { ApiError, sessionsAPI } from "@/lib/api";
import { preloadCurriculumSuggestions } from "@/lib/hooks";
import { EditSessionModal } from "@/components/sessions/EditSessionModal";
import { ExtensionRequestModal } from "@/components/sessions/ExtensionRequestModal";
import { ExerciseModal } from "@/components/sessions/ExerciseModal";
import { ExerciseHoverCard } from "@/components/sessions/ExerciseHoverCard";
import { RateSessionModal } from "@/components/sessions/RateSessionModal";
import { ScheduleMakeupModal } from "@/components/sessions/ScheduleMakeupModal";
import { MakeupMessageModal } from "@/components/sessions/MakeupMessageModal";
import { formatMakeupMessage } from "@/lib/makeup-message";
import { shareOrCopy } from "@/lib/share";

// Size configurations for buttons
const sizeClasses = {
  sm: "px-1 py-0.5 text-[11px]",
  md: "px-2 py-2 text-xs sm:px-1.5 sm:py-0.5 sm:text-[11px]",
} as const;

// Plain bordered buttons, the same as the shared secondary button: the action's
// colour is on its icon only, so a row of them stays calm and the session's
// status strip is the colour that stands out.
const ACTION_BASE =
  "flex items-center gap-1 rounded border border-line-strong bg-field-fill font-medium text-gray-800 dark:text-gray-200 transition-colors";

// On a phone a labelled button puts its label under the icon, in small type,
// as a phone's own toolbars do. A tooltip says what an icon means on a
// computer, but a phone never shows one, so without the label a tutor has to
// learn the icons.
const PHONE_LABELLED = "max-sm:min-w-11 max-sm:flex-col max-sm:justify-center max-sm:gap-0.5 max-sm:px-1.5 max-sm:py-1.5";
const LABEL = "max-sm:text-[10px] max-sm:leading-none";

const iconSizeClasses = {
  sm: "h-2.5 w-2.5",
  md: "h-4 w-4 sm:h-3 sm:w-3",
} as const;

/**
 * Generic action buttons component that renders action buttons from configuration.
 * Use this component to display consistent action buttons across all entity views.
 *
 * @example
 * // Session actions with labels
 * <ActionButtons
 *   actions={sessionActions}
 *   item={session}
 *   size="md"
 *   showLabels
 * />
 *
 * @example
 * // Compact session actions (icons only)
 * <ActionButtons
 *   actions={sessionActions}
 *   item={session}
 *   size="sm"
 * />
 */
export function ActionButtons<T>({
  actions,
  item,
  size = "md",
  showLabels = false,
  userRole,
  onAction,
  className,
}: ActionButtonsProps<T>) {
  // Filter actions by visibility and optionally by role
  const visibleActions = actions.filter((action) => {
    // Check visibility condition
    if (!action.isVisible(item)) return false;

    // Check role permission if userRole is provided
    if (userRole && !action.allowedRoles.includes(userRole)) return false;

    return true;
  });

  if (visibleActions.length === 0) return null;

  const handleClick = (
    e: React.MouseEvent,
    action: ActionConfig<T>
  ) => {
    e.stopPropagation(); // Prevent card click events

    if (!action.api.enabled) {
      // Action not yet implemented - could show a toast here
      return;
    }

    onAction?.(action.id, item);
  };

  return (
    <div className={cn("flex flex-wrap gap-1.5", className)} onClick={(e) => e.stopPropagation()}>
      {visibleActions.map((action) => {
        const Icon = action.icon;
        const isEnabled = action.api.enabled;
        const label = showLabels
          ? action.shortLabel || action.label
          : undefined;

        return (
          <button
            key={action.id}
            disabled={!isEnabled}
            onClick={(e) => handleClick(e, action)}
            className={cn(
              ACTION_BASE,
              sizeClasses[size],
              label && size === "md" && PHONE_LABELLED,
              isEnabled ? "hover:bg-tint" : "cursor-not-allowed opacity-50"
            )}
            title={isEnabled ? action.label : "Coming soon"}
          >
            <Icon className={cn(iconSizeClasses[size], action.iconColorClass ?? action.colorClass)} />
            {label && <span className={size === "md" ? LABEL : "hidden sm:inline"}>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Session-specific action buttons with built-in modal handling.
 * Handles the Edit action by opening the EditSessionModal.
 */
interface SessionActionButtonsProps {
  session: Session;
  size?: "sm" | "md";
  showLabels?: boolean;
  userRole?: "tutor" | "admin" | "super_admin";
  currentTutorId?: number;  // For propose mode in ScheduleMakeupModal
  onAction?: (actionId: string, session: Session) => void;
  onLoadingChange?: (sessionId: number, isLoading: boolean, actionId?: string) => void;
  loadingActionId?: string | null;  // External loading state from parent (keyboard shortcuts)
  disablePushRight?: boolean;  // Disable right-alignment of pushRight actions (for popovers/mobile)
  /** Optional destinations for controls; dialogs retain their existing owner. */
  actionTargets?: Record<string, HTMLElement | null>;
  waitForPointer?: boolean;
  actionLabels?: Record<string, string>;
  hideActions?: string[];  // Action IDs to hide (e.g. hide CW/HW/Rate on resolved session cards)
  /**
   * Show only this many buttons, then a More button that calls onMore, where
   * the rest can be found (the lesson's details, say). Leave it out to show
   * every button. When only one button would be left over, it's shown rather
   * than swapped for More.
   */
  maxVisible?: number;
  onMore?: (e: React.MouseEvent) => void;
  className?: string;
}

export function SessionActionButtons({
  session,
  size = "md",
  showLabels = false,
  userRole,
  currentTutorId,
  onAction,
  onLoadingChange,
  loadingActionId,
  disablePushRight,
  hideActions,
  actionTargets,
  waitForPointer,
  actionLabels,
  maxVisible,
  onMore,
  className,
}: SessionActionButtonsProps) {
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [exerciseModalType, setExerciseModalType] = useState<"CW" | "HW" | null>(null);
  const [isRateModalOpen, setIsRateModalOpen] = useState(false);
  const [isMakeupModalOpen, setIsMakeupModalOpen] = useState(false);
  const [isExtensionModalOpen, setIsExtensionModalOpen] = useState(false);
  const [isMakeupMsgOpen, setIsMakeupMsgOpen] = useState(false);
  const [copiedMakeupMsg, setCopiedMakeupMsg] = useState(false);
  const [confirmCancelMakeup, setConfirmCancelMakeup] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const { showToast } = useToast();
  const { user, effectiveRole, isReadOnly, impersonatedTutor } = useAuth();
  const haptic = useHaptic();

  // Combine internal loadingAction with external loadingActionId
  const effectiveLoadingAction = loadingActionId || loadingAction;

  // Filter actions by visibility and role (uses effectiveRole from context, respects impersonation)
  const visibilityContext = { userId: impersonatedTutor?.id ?? user?.id, effectiveRole: effectiveRole || userRole };
  const visibleActions = sessionActions.filter((action) => {
    if (hideActions?.includes(action.id)) return false;
    if (!action.isVisible(session, visibilityContext)) return false;
    // Use effectiveRole from context, or fallback to userRole prop if provided
    const roleToCheck = effectiveRole || userRole;
    // Supervisor can see actions that Admin can see (but they'll be disabled)
    if (roleToCheck === "Supervisor") {
      return action.allowedRoles.includes("Admin") || action.allowedRoles.includes("Super Admin");
    }
    if (roleToCheck && !action.allowedRoles.includes(roleToCheck as typeof action.allowedRoles[number])) return false;
    return true;
  });

  // Check if session has CW/HW exercises (for active indicator)
  const hasCW = session.exercises?.some(
    (ex) => ex.exercise_type === "Classwork" || ex.exercise_type === "CW"
  ) ?? false;
  const hasHW = session.exercises?.some(
    (ex) => ex.exercise_type === "Homework" || ex.exercise_type === "HW"
  ) ?? false;
  const hasRating = !!(session.performance_rating || session.notes);

  if (visibleActions.length === 0) return null;

  // Hovering or focusing the CW/HW button is the earliest sign the exercise
  // modal is about to open, so its School Progress section starts loading
  // here. Read-only viewers never see that section, so nothing is fetched
  // for them.
  const warmExerciseModal = () => {
    if (!isReadOnly) preloadCurriculumSuggestions(session);
  };

  const handleClick = async (
    e: React.MouseEvent,
    action: ActionConfig<Session>
  ) => {
    e.stopPropagation();

    // Special handling for edit action
    if (action.id === "edit") {
      setIsEditModalOpen(true);
      return;
    }

    // Special handling for CW/HW actions - open exercise modal
    if (action.id === "cw") {
      setExerciseModalType("CW");
      return;
    }
    if (action.id === "hw") {
      setExerciseModalType("HW");
      return;
    }

    // Special handling for rate action - open rate modal
    if (action.id === "rate") {
      setIsRateModalOpen(true);
      return;
    }

    // Special handling for schedule-makeup action - open makeup modal
    if (action.id === "schedule-makeup") {
      setIsMakeupModalOpen(true);
      return;
    }

    // Special handling for request-extension action - open modal immediately (modal fetches data)
    if (action.id === "request-extension") {
      setIsExtensionModalOpen(true);
      return;
    }

    // Special handling for copy-makeup-msg action
    if (action.id === "copy-makeup-msg") {
      const isMobileScreen = window.innerWidth < 640;
      if (isMobileScreen) {
        haptic.trigger("light");
        // On a phone the message goes straight to the share sheet (or is
        // copied where there isn't one), skipping the modal, which had
        // stacking context issues there.
        try {
          const msg = formatMakeupMessage(session, 'zh');
          if ((await shareOrCopy(msg)) !== "copied") return;
          showToast("Message copied!");
          setCopiedMakeupMsg(true);
          setTimeout(() => setCopiedMakeupMsg(false), 1000);
        } catch {
          showToast("Failed to copy", "error");
        }
      } else {
        setIsMakeupMsgOpen(true);
      }
      return;
    }

    // Special handling for cancel-makeup action - show confirm dialog
    if (action.id === "cancel-makeup") {
      setConfirmCancelMakeup(true);
      return;
    }

    if (!action.api.enabled) {
      return;
    }

    // Immediate haptic for inline API actions (attended, no-show, reschedule, etc.)
    haptic.trigger("medium");

    // Handle "attended" action with API call
    if (action.id === "attended") {
      setLoadingAction("attended");
      onLoadingChange?.(session.id, true, "attended");
      try {
        const updatedSession = await sessionsAPI.markAttended(session.id);
        updateSessionInCache(updatedSession);
        showToast("Session marked as attended", "success");
        onAction?.("attended", updatedSession);
      } catch (error) {
        showToast("Failed to mark as attended", "error");
      } finally {
        setLoadingAction(null);
        onLoadingChange?.(session.id, false);
      }
      return;
    }

    // Handle "no-show" action with API call
    if (action.id === "no-show") {
      setLoadingAction("no-show");
      onLoadingChange?.(session.id, true, "no-show");
      try {
        const updatedSession = await sessionsAPI.markNoShow(session.id);
        updateSessionInCache(updatedSession);
        showToast("Session marked as no show", "success");
        onAction?.("no-show", updatedSession);
      } catch (error) {
        showToast("Failed to mark as no show", "error");
      } finally {
        setLoadingAction(null);
        onLoadingChange?.(session.id, false);
      }
      return;
    }

    // Handle "reschedule" action with API call
    if (action.id === "reschedule") {
      setLoadingAction("reschedule");
      onLoadingChange?.(session.id, true, "reschedule");
      try {
        const updatedSession = await sessionsAPI.markRescheduled(session.id);
        updateSessionInCache(updatedSession);
        showToast("Session marked as rescheduled", "success");
        onAction?.("reschedule", updatedSession);
      } catch (error) {
        showToast("Failed to mark as rescheduled", "error");
      } finally {
        setLoadingAction(null);
        onLoadingChange?.(session.id, false);
      }
      return;
    }

    // Handle "sick-leave" action with API call
    if (action.id === "sick-leave") {
      setLoadingAction("sick-leave");
      onLoadingChange?.(session.id, true, "sick-leave");
      try {
        const updatedSession = await sessionsAPI.markSickLeave(session.id);
        updateSessionInCache(updatedSession);
        showToast("Session marked as sick leave", "success");
        onAction?.("sick-leave", updatedSession);
      } catch (error) {
        showToast("Failed to mark as sick leave", "error");
      } finally {
        setLoadingAction(null);
        onLoadingChange?.(session.id, false);
      }
      return;
    }

    // Handle "weather-cancelled" action with API call
    if (action.id === "weather-cancelled") {
      setLoadingAction("weather-cancelled");
      onLoadingChange?.(session.id, true, "weather-cancelled");
      try {
        const updatedSession = await sessionsAPI.markWeatherCancelled(session.id);
        updateSessionInCache(updatedSession);
        showToast("Session marked as weather cancelled", "success");
        onAction?.("weather-cancelled", updatedSession);
      } catch (error) {
        showToast("Failed to mark as weather cancelled", "error");
      } finally {
        setLoadingAction(null);
        onLoadingChange?.(session.id, false);
      }
      return;
    }

    // Handle "undo" action - show confirmation dialog
    if (action.id === "undo") {
      setConfirmUndo(true);
      return;
    }

    onAction?.(action.id, session);
  };

  const handleSave = (sessionId: number, updates: Partial<Session>) => {
    onAction?.("edit-saved", session);
  };

  const handleCancelMakeup = async () => {
    setLoadingAction("cancel-makeup");
    onLoadingChange?.(session.id, true, "cancel-makeup");

    try {
      // Determine which session ID to pass to API
      // For "Make-up Class" sessions, use own ID
      // For "Make-up Booked" sessions, use rescheduled_to_id
      const makeupSessionId = session.session_status === "Make-up Class"
        ? session.id
        : session.rescheduled_to_id;

      if (!makeupSessionId) {
        showToast("Cannot find linked make-up session", "error");
        return;
      }

      const originalSession = await sessionsAPI.cancelMakeup(makeupSessionId);

      // Update cache
      removeSessionFromCache(makeupSessionId);
      updateSessionInCache(originalSession);

      showToast("Make-up cancelled", "success");
      onAction?.("cancel-makeup", originalSession);
    } catch (error) {
      showToast("Failed to cancel make-up", "error");
    } finally {
      setLoadingAction(null);
      onLoadingChange?.(session.id, false);
    }
  };

  const handleUndo = async () => {
    setLoadingAction("undo");
    onLoadingChange?.(session.id, true, "undo");
    try {
      const updatedSession = await sessionsAPI.undoStatus(session.id);
      updateSessionInCache(updatedSession);

      const redoToken = updatedSession.redo_token;
      if (updatedSession.undone_from_status && redoToken) {
        const undoneFromStatus = updatedSession.undone_from_status;
        const sessionId = session.id;
        showToast(
          `Reverted to ${updatedSession.session_status}`,
          "success",
          {
            label: "Undo",
            onClick: async () => {
              try {
                const redoneSession = await sessionsAPI.redoStatus(sessionId, undoneFromStatus, redoToken);
                updateSessionInCache(redoneSession);
                showToast("Status restored", "success");
              } catch (error) {
                showToast(error instanceof ApiError && error.status === 409 ? error.message : "Failed to restore status", "error");
              }
            },
          }
        );
      } else {
        showToast("Status reverted", "success");
      }
      onAction?.("undo", updatedSession);
    } catch (error) {
      showToast(error instanceof ApiError && error.status === 409 ? error.message : "Failed to undo status", "error");
    } finally {
      setLoadingAction(null);
      onLoadingChange?.(session.id, false);
    }
  };

  return (
    <>
      <div className={cn("flex flex-wrap gap-1.5", className)} onClick={(e) => e.stopPropagation()}>
        {(() => {
          const trimmed = maxVisible !== undefined && onMore !== undefined && visibleActions.length > maxVisible + 1;
          const shownActions = trimmed ? visibleActions.slice(0, maxVisible) : visibleActions;
          const firstPushRightIdx = disablePushRight ? -1 : shownActions.findIndex(a => a.pushRight);
          return [...shownActions.map((action, idx) => {
          const Icon = action.icon;
          // Edit, CW, HW, Rate, Schedule-makeup, Request-extension, Cancel-makeup actions are always enabled (open modals/dialogs)
          const isEnabled = ["edit", "cw", "hw", "rate", "schedule-makeup", "request-extension", "cancel-makeup", "copy-makeup-msg", "undo"].includes(action.id) || action.api.enabled;
          const isLoading = effectiveLoadingAction === action.id;
          const label = showLabels
            ? actionLabels?.[action.id] || action.shortLabel || action.label
            : undefined;
          // Check if this action has active content (CW/HW assigned, or rating/notes)
          const isActive = action.id === "cw" ? hasCW : action.id === "hw" ? hasHW : action.id === "rate" ? hasRating : false;
          // Actions that open view-friendly modals (Supervisor can open but save is disabled inside)
          const isViewableAction = ["cw", "hw", "rate", "schedule-makeup"].includes(action.id);
          const isDisabledByReadOnly = isReadOnly && !isViewableAction;
          const iconColor = action.id === 'copy-makeup-msg' && copiedMakeupMsg
            ? 'text-green-600 dark:text-green-400'
            : action.iconColorClass ?? action.colorClass;
          const opensExerciseModal = action.id === "cw" || action.id === "hw";

          const button = (
            <button
              data-command={action.id}
              disabled={isDisabledByReadOnly || !isEnabled || isLoading}
              onClick={(e) => handleClick(e, action)}
              onPointerEnter={opensExerciseModal ? warmExerciseModal : undefined}
              onFocus={opensExerciseModal ? warmExerciseModal : undefined}
              className={cn(
                ACTION_BASE,
                sizeClasses[size],
                label && size === "md" && PHONE_LABELLED,
                isDisabledByReadOnly
                  ? "cursor-not-allowed opacity-40"
                  : isEnabled && !isLoading
                    ? "hover:bg-tint"
                    : "cursor-not-allowed opacity-50",
                isActive && !isDisabledByReadOnly && "ring-1 ring-green-400 ring-offset-1 ring-offset-paper"
              )}
              // The CW and HW buttons get a hover card listing what is assigned,
              // so a native tooltip there would just pop up on top of it.
              title={opensExerciseModal ? undefined : isDisabledByReadOnly ? "Read-only access" : isLoading ? "Processing..." : isEnabled ? action.label : "Coming soon"}
              aria-label={actionLabels?.[action.id] ? `${actionLabels[action.id]} ${action.id === "cw" ? "classwork" : action.id === "hw" ? "homework" : "session"}` : opensExerciseModal ? action.label : undefined}
            >
              <Icon className={cn(iconSizeClasses[size], isLoading && "animate-pulse", iconColor)} />
              {label && <span className={size === "md" ? LABEL : "hidden sm:inline"}>{isLoading ? "..." : label}</span>}
            </button>
          );

          const target = actionTargets?.[action.id] ?? actionTargets?.default;
          const control = (
            <React.Fragment key={action.id}>
              {idx === firstPushRightIdx && !target && <div className="ml-auto" />}
              {opensExerciseModal && !target ? (
                <ExerciseHoverCard waitForPointer={waitForPointer} exercises={session.exercises} type={action.id === "cw" ? "CW" : "HW"}>
                  {button}
                </ExerciseHoverCard>
              ) : button}
            </React.Fragment>
          );
          return target ? createPortal(control, target, action.id) : control;
          }), trimmed && (
            <button
              key="more"
              type="button"
              onClick={onMore}
              className={cn(ACTION_BASE, sizeClasses[size], showLabels && size === "md" && PHONE_LABELLED, "hover:bg-tint")}
              aria-label="More actions for this lesson"
            >
              <MoreHorizontal className={cn(iconSizeClasses[size], "text-ink-subtle")} />
              {showLabels && <span className={size === "md" ? LABEL : "hidden sm:inline"}>More</span>}
            </button>
          )];
        })()}
      </div>

      {/* Edit Session Modal - conditionally rendered to prevent N+1 enrollment API calls */}
      {isEditModalOpen && (
        <EditSessionModal
          session={session}
          isOpen={true}
          onClose={() => setIsEditModalOpen(false)}
          onSave={handleSave}
        />
      )}

      {/* Exercise Modal for CW/HW */}
      {exerciseModalType && (
        <ExerciseModal
          session={session}
          exerciseType={exerciseModalType}
          isOpen={true}
          onClose={() => setExerciseModalType(null)}
          readOnly={isReadOnly}
        />
      )}

      {/* Rate Session Modal - conditionally rendered for performance */}
      {isRateModalOpen && (
        <RateSessionModal
          session={session}
          isOpen={true}
          onClose={() => setIsRateModalOpen(false)}
          readOnly={isReadOnly}
        />
      )}

      {/* Schedule Makeup Modal */}
      {isMakeupModalOpen && (
        <ScheduleMakeupModal
          session={session}
          isOpen={isMakeupModalOpen}
          onClose={() => setIsMakeupModalOpen(false)}
          proposerTutorId={currentTutorId}
          readOnly={isReadOnly}
        />
      )}

      {/* Extension Request Modal */}
      {isExtensionModalOpen && (currentTutorId || session.tutor_id) && (
        <ExtensionRequestModal
          session={session}
          isOpen={isExtensionModalOpen}
          onClose={() => setIsExtensionModalOpen(false)}
          onRequestSubmitted={() => {
            setIsExtensionModalOpen(false);
            showToast("Extension request submitted successfully", "success");
          }}
          tutorId={(currentTutorId || session.tutor_id)!}
          isProactive={true}
        />
      )}

      {/* Make-up Message Modal */}
      {isMakeupMsgOpen && (
        <MakeupMessageModal
          session={session}
          isOpen={true}
          onClose={() => setIsMakeupMsgOpen(false)}
          usePortal={!!actionTargets || !disablePushRight}
        />
      )}

      {/* Cancel Make-up Confirm Dialog */}
      <ConfirmDialog
        isOpen={confirmCancelMakeup}
        onConfirm={() => {
          setConfirmCancelMakeup(false);
          handleCancelMakeup();
        }}
        onCancel={() => setConfirmCancelMakeup(false)}
        title="Cancel Make-up Session"
        message="Cancel this make-up? The make-up session will be deleted and the original session will return to 'Pending Make-up' status."
        confirmText="Cancel Make-up"
        variant="danger"
        loading={loadingAction === "cancel-makeup"}
      />

      {/* Undo Status Confirm Dialog */}
      <ConfirmDialog
        isOpen={confirmUndo}
        onConfirm={() => {
          setConfirmUndo(false);
          handleUndo();
        }}
        onCancel={() => setConfirmUndo(false)}
        title="Undo Status Change"
        message={`Revert session status from "${session.session_status}" to "${session.previous_session_status}"?`}
        confirmText="Undo"
        variant="warning"
        loading={loadingAction === "undo"}
      />
    </>
  );
}
