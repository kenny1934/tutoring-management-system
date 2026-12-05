"use client";

import { Clipboard, Copy, Trash2 } from "lucide-react";
import { Button, CountBadge, IconButton } from "@/components/controls";
import type { ExerciseClipboardData } from "@/lib/exercise-utils";
import { cn } from "@/lib/utils";
import styles from "./ExerciseModal.module.css";

export function ExerciseSelectionBar({ total, selected, clipboard, readOnly = false, busy = false, onToggleAll, onCopy, onPaste, onDelete }: {
  total: number;
  selected: number;
  clipboard: ExerciseClipboardData | null;
  readOnly?: boolean;
  busy?: boolean;
  onToggleAll: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDelete: () => void;
}) {
  if (!total && (!clipboard || readOnly)) return null;
  const copyLabel = selected ? `Copy ${selected} selected exercise${selected === 1 ? "" : "s"}` : "Copy all exercises";
  return (
    <div className={cn(styles.selectionRow, readOnly && styles.readOnlySelection)}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {total > 0 && <label className={styles.selectAll} title={selected === total ? "Deselect all" : "Select all"}>
          <input type="checkbox" checked={selected === total} disabled={busy} onChange={onToggleAll}
            ref={node => { if (node) node.indeterminate = selected > 0 && selected < total; }} className="h-4 w-4 shrink-0 accent-primary" />
          <span>Select all</span>
        </label>}
        <span className="text-xs text-ink-subtle" aria-live="polite">{selected > 0 && `${selected} selected`}</span>
      </div>
      <div className={styles.selectionActions} role="group" aria-label="Copy and paste exercises">
        {total > 0 && <IconButton size="sm" icon={Copy} label={copyLabel} title={`${copyLabel} (Ctrl+C)`} onClick={onCopy} disabled={busy}
          iconClassName="text-accent-ink" className="border border-line-strong bg-field-fill" />}
        {clipboard && !readOnly && <Button variant="secondary" size="sm" icon={Clipboard} iconClassName="text-accent-ink" className="px-1.5" onClick={onPaste} disabled={busy}
          aria-label={`Paste ${clipboard.exercises.length} exercise${clipboard.exercises.length === 1 ? "" : "s"}`} title={`Paste from ${clipboard.sourceStudentName || "clipboard"} (Ctrl+V)`}>
          <CountBadge count={clipboard.exercises.length} tone="neutral" />
        </Button>}
        {selected > 0 && !readOnly && <IconButton size="sm" icon={Trash2} tone="danger" iconClassName="text-red-600 dark:text-red-400" className="ml-2 border border-line bg-field-fill"
          label={`Delete ${selected} selected exercise${selected === 1 ? "" : "s"}`} title="Delete selected exercises (Alt+Backspace)" disabled={busy} onClick={onDelete} />}
      </div>
    </div>
  );
}
