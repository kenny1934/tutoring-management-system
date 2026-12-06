"use client";

import { useRef } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { autoUpdate, flip, offset, shift, useDismiss, useFloating, useInteractions, useRole, FloatingFocusManager, FloatingPortal } from "@floating-ui/react";
import { Button, IconButton } from "@/components/controls";
import { useOverlayLayer } from "@/hooks/useOverlayLayer";
import styles from "./ExerciseModal.module.css";

interface ExerciseDeleteButtonProps {
  isPending: boolean;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

export function ExerciseDeleteButton({ isPending, onRequestDelete, onConfirmDelete, onCancelDelete }: ExerciseDeleteButtonProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { zIndex, isTopmost } = useOverlayLayer(isPending);
  const { refs, floatingStyles, context } = useFloating({
    open: isPending,
    onOpenChange: open => { if (!open) onCancelDelete(); },
    placement: "bottom-end",
    strategy: "fixed",
    middleware: [offset(8), flip({ fallbackPlacements: ["top-end"], flipAlignment: false }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const dismiss = useDismiss(context, {
    enabled: isTopmost,
    outsidePressEvent: "pointerdown",
    // Keep the veil mounted until its click is consumed, so the control
    // underneath cannot receive the same tap when confirmation closes.
    outsidePress: event => !(event.target instanceof Element && event.target.closest('[data-exercise-delete-veil]')),
  });
  const role = useRole(context, { role: "dialog" });
  const { getReferenceProps, getFloatingProps } = useInteractions([dismiss, role]);

  const row = refs.domReference.current?.closest<HTMLElement>('[data-exercise-row]');

  return <>
    {isPending && row && createPortal(
      <button type="button" tabIndex={-1} data-exercise-delete-veil=""
        aria-label="Cancel exercise deletion"
        className={styles.deleteVeil}
        onClick={event => { event.stopPropagation(); onCancelDelete(); }} />,
      row,
    )}
    <IconButton
      ref={refs.setReference}
      {...getReferenceProps()}
      label="Remove exercise"
      title="Remove exercise (Alt+Backspace)"
      icon={Trash2}
      tone="danger"
      onClick={isPending ? onCancelDelete : onRequestDelete}
      className={`min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden ${isPending ? styles.deleteTriggerActive : ""}`}
    />
    {isPending && <FloatingPortal>
      <FloatingFocusManager context={context} initialFocus={cancelRef}>
        <div ref={refs.setFloating} {...getFloatingProps()}
          data-exercise-delete-confirmation=""
          aria-label="Remove this exercise?"
          style={{ ...floatingStyles, zIndex }}
          className={`flex items-center gap-1 whitespace-nowrap rounded-lg border border-line bg-paper p-1 text-xs shadow-lg ${styles.deleteConfirmation}`}
          onKeyDown={event => {
            if (event.key !== "Escape") event.stopPropagation();
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") event.preventDefault();
          }}>
          <span className="px-1 text-red-600 dark:text-red-400">Delete?</span>
          <Button variant="danger" size="sm" onClick={onConfirmDelete} aria-label="Confirm delete"
            className="min-w-11 min-h-11 md:min-w-0 md:min-h-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden">Yes</Button>
          <Button ref={cancelRef} variant="quiet" size="sm" onClick={onCancelDelete} aria-label="Cancel delete"
            className="min-w-11 min-h-11 md:min-w-0 md:min-h-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden">No</Button>
        </div>
      </FloatingFocusManager>
    </FloatingPortal>}
  </>;
}
