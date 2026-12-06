"use client";

import { ReactNode, RefObject, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useOverlayLayer } from "@/hooks/useOverlayLayer";
import { IconButton } from "@/components/controls";
import { useAsSheet } from "@/hooks/usePopoverSheet";
import { useBackToClose } from "@/hooks/useBackToClose";
import { cn } from "@/lib/utils";
import styles from "./CurriculumJourney.module.css";
import previewStyles from "./CurriculumModalShell.module.css";

/**
 * Dialog focus management shared by the curriculum overlays (modal shell,
 * PDF preview): take focus on open, hand it back to the opener on close,
 * and keep Tab cycling inside the panel. Returns the keydown handler to
 * put on the panel.
 */
export function useDialogFocus(panelRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panelRef.current?.focus({ preventScroll: true });
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, [panelRef]);
  return (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const root = panelRef.current;
    if (!root) return;
    const focusables = Array.from(root.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])'
    )).filter(element => !element.hasAttribute('disabled') && element.getClientRects().length > 0);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === root)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };
}

interface CurriculumModalShellProps {
  ariaLabel: string;
  /** aria-label for the close button ("Close worksheet list"). */
  closeLabel: string;
  /** Header row contents (icon, title, spinner); the shell adds the close
   *  button after them. */
  header: ReactNode;
  /** Compact recovery/actions beside the title, without an extra toolbar row. */
  headerActions?: ReactNode;
  /** Muted one-liner pinned under the header. */
  subtitle?: ReactNode;
  /** Rows pinned between the subtitle and the scrollable body. */
  beforeBody?: ReactNode;
  /** While a CurriculumPdfPreview is stacked on top, Escape closes only the
   *  preview (its own handler does that); this panel stays put. */
  previewOpen?: boolean;
  onClose: () => void;
  children: ReactNode;
  inspector?: boolean;
  wide?: boolean;
  immersive?: boolean;
  bodyRef?: RefObject<HTMLDivElement | null>;
}

/**
 * The dialog scaffolding shared by the curriculum portal modals (topic
 * worksheets, revision pack): overlay and panel at z-[10000] — above the
 * shared ui/modal shell at 9999, below CurriculumPdfPreview at 10010 — with
 * focus capture/restore, Tab trapping, and Escape-unless-preview semantics.
 */
export function CurriculumModalShell({
  ariaLabel,
  closeLabel,
  header,
  headerActions,
  subtitle,
  beforeBody,
  previewOpen = false,
  onClose,
  children,
  inspector = false,
  wide = false,
  immersive = false,
  bodyRef,
}: CurriculumModalShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const trapTab = useDialogFocus(panelRef);
  const onPhone = useAsSheet();
  useBackToClose(onPhone, onClose);

  // In the overlay stack so that a lesson's detail popover, opened from the
  // usage list under a file row in here, can take Escape for itself. The
  // shell keeps its fixed z-index, which already sits it where it needs to be.
  const { isTopmost } = useOverlayLayer(true);

  // Capture phase: the exercise modal swallows bubbling Escapes with its own
  // capture listener, so this one must sit at the same level to be heard (it
  // defers to us via the data-curriculum-overlay marker below).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !previewOpen && isTopmost) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, previewOpen, isTopmost]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      data-curriculum-overlay=""
      className={cn("fixed inset-0 z-[10000] flex items-center justify-center p-3 sm:p-6 bg-black/50", inspector && styles.inspectorBackdrop, immersive && previewStyles.immersive)}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        onKeyDown={trapTab}
        className={cn("bg-paper border-2 border-line-strong rounded-lg shadow-xl w-full max-w-lg max-h-[75vh] flex flex-col overflow-hidden focus:outline-none", inspector && styles.inspectorPanel, wide && "max-w-5xl h-[85dvh] max-h-[calc(100dvh-1rem)]")}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center gap-2 px-4 py-2.5 border-b border-line-strong/40 dark:border-line-strong/60 bg-gradient-to-r from-teal-50 to-paper dark:from-teal-900/20">
          <div data-curriculum-topic-heading={inspector ? "inspector" : undefined} className={styles.inspectorHeading}>{header}</div>
          {headerActions}
          <IconButton icon={X} size="sm" label={closeLabel} onClick={onClose}
            className={cn("ml-auto", headerActions && "pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden")} />
        </header>

        {subtitle && (
          <p className="px-4 py-1.5 text-[11px] text-ink-subtle border-b border-line-strong/20 dark:border-line-strong/30">
            {subtitle}
          </p>
        )}

        {beforeBody && <div className={previewStyles.toolbar}>{beforeBody}</div>}

        <div ref={bodyRef} data-curriculum-list-scroll className="flex-1 min-h-0 overflow-y-auto"><div className={wide ? "h-full flex flex-col min-h-0" : "flow-root"}>{children}</div></div>
      </div>
    </div>,
    document.body
  );
}

/** The server never returns more than this many files per topic. */
const SERVER_FILE_CAP = 200;

/** The "Show N more" / "Show fewer" pair under one section's list. Each
 *  click reveals another chunk of that section only; expanded sections can
 *  be collapsed back to their default size. */
export function CurriculumShowMoreFiles({
  shown,
  total,
  chunk,
  expanded,
  loading,
  onShowMore,
  onShowFewer,
}: {
  shown: number;
  total: number;
  chunk: number;
  expanded: boolean;
  loading?: boolean;
  onShowMore: () => void;
  onShowFewer: () => void;
}) {
  const moreAvailable = shown < Math.min(total, SERVER_FILE_CAP);
  if (!moreAvailable && !expanded) return null;
  return (
    <div className="mt-1.5 flex items-center gap-3 text-[11px]">
      {moreAvailable && (
        <button
          type="button"
          onClick={onShowMore}
          disabled={loading}
          className="text-teal-700 dark:text-teal-400 hover:underline disabled:opacity-60 disabled:hover:no-underline"
        >
          {loading ? "Loading…" : `Show ${Math.min(chunk, total - shown)} more`}
        </button>
      )}
      {!moreAvailable && total > shown && (
        <span className="text-gray-500">
          Showing the first {shown} of {total} files.
        </span>
      )}
      {expanded && (
        <button
          type="button"
          onClick={onShowFewer}
          className="text-ink-subtle hover:underline"
        >
          Show fewer
        </button>
      )}
    </div>
  );
}
