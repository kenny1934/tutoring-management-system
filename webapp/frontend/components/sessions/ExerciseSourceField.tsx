"use client";

import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes } from "react";
import { Check, ChevronDown, ChevronRight, Copy, FileText, Pencil } from "lucide-react";
import { IconButton } from "@/components/controls";
import { cn } from "@/lib/utils";
import { isUrl, getDisplayName } from "@/lib/exercise-utils";
import styles from "./ExerciseSourceField.module.css";

interface ExerciseSourceFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "size"> {
  value: string;
  label?: string;
  onActivate?: () => void;
}

/** A source keeps its original value; the filename and folders are display only. */
export const ExerciseSourceField = forwardRef<HTMLInputElement, ExerciseSourceFieldProps>(function ExerciseSourceField(
  { value, label = "File or link", className, onPaste, onFocus, onBlur, onActivate, readOnly, ...props }, ref,
) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [copyError, setCopyError] = useState(false);
  const pastedValue = useRef<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const summary = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const url = isUrl(value);
  const clean = value.replace(/^["']|["']$/g, "");
  const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  const filename = clean.slice(slash + 1) || clean;
  const folders = slash >= 0 ? clean.slice(0, slash + 1) : "";
  const folderParts = folders.split(/[/\\]/).filter(Boolean);
  const folderSummary = `${folderParts.length > 3 ? "… / " : ""}${folderParts.slice(-3).join(" / ")}`;
  // Composed worksheet sources encode two files rather than a filesystem path.
  const composed = value.startsWith("parallel:");
  const name = composed ? getDisplayName(value) : filename;
  const showInput = !value || editing || url || !!props["aria-invalid"];

  useEffect(() => {
    if (pastedValue.current !== null && value !== pastedValue.current) {
      pastedValue.current = null;
      setEditing(false);
      requestAnimationFrame(() => summary.current?.focus());
    }
  }, [value]);

  function edit() {
    setEditing(true);
    requestAnimationFrame(() => { input.current?.focus(); });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      setCopyError(false);
    } catch {
      setExpanded(true);
      setCopyError(true);
    }
  }

  return (
    <div className="min-w-0 flex-1 space-y-1" onFocusCapture={onActivate}>
      {showInput ? (
        <input
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          {...props}
          ref={(node) => {
            input.current = node;
            if (typeof ref === "function") ref(node);
            else if (ref) ref.current = node;
          }}
          value={value}
          readOnly={readOnly}
          aria-label={label}
          className={className}
          onFocus={onFocus}
          onPaste={(event) => {
            if (readOnly) { event.preventDefault(); return; }
            pastedValue.current = value;
            onPaste?.(event);
          }}
          onBlur={(event) => { setEditing(false); onBlur?.(event); }}
        />
      ) : (
        <div className={cn(styles.summary, "border border-field bg-field-fill rounded", props["aria-invalid"] && "border-red-500")}>
          <FileText className="h-4 w-4 shrink-0 text-accent-ink" aria-hidden="true" />
          <button ref={summary} type="button" className={styles.filename} onClick={readOnly ? () => setExpanded(!expanded) : edit} title={name} aria-label={readOnly ? name : `Edit ${name}`}>
            {name}
          </button>
          {!readOnly && <IconButton icon={Pencil} label={`Edit ${label.toLowerCase()}`} size="sm" onClick={edit} />}
        </div>
      )}
      {value && !url && (
        <div className={styles.pathbar}>
          <button type="button" className={styles.folders} onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls={id} aria-label={expanded ? "Hide full path" : "Show full path"} title={expanded ? "Hide full path" : "Show full path"}>
            {expanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
            <span className={styles.folderText}>{composed ? "Paired worksheets" : folderSummary || "Full path"}</span>
            <span className="shrink-0">{expanded ? "Hide" : "Path"}</span>
          </button>
          <IconButton icon={copiedValue === value ? Check : Copy} label={`Copy ${label.toLowerCase()}`} size="sm" onClick={copy} />
        </div>
      )}
      {expanded && value && !url && (
        <div id={id} className="rounded border border-line bg-wash p-2 text-xs text-gray-800 dark:text-gray-200">
          <p className={styles.fullPath}>{value}</p>
          {copyError && <p role="status" className="mt-1 text-ink-subtle">Select the path above to copy it.</p>}
        </div>
      )}
    </div>
  );
});
