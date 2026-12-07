"use client";

import type { InkSyncStatus } from "@/hooks/useAnnotations";
import { cn } from "@/lib/utils";

// Nothing shows while the lesson's ink is still loading.
const LABELS: Record<InkSyncStatus, string | null> = {
  loading: null,
  saved: "Ink saved",
  saving: "Saving ink…",
  waiting: "Ink pending",
  offline: "Ink offline",
  "save-error": "Ink not saved",
};

/** Where the lesson's ink stands with the server, in a word or two, for the lesson header. */
export function InkSaveStatus({ status, className }: { status: InkSyncStatus; className?: string }) {
  const label = LABELS[status];
  const needsAttention = status === "offline" || status === "save-error";
  return (
    <span role="status" className={cn(
      "select-none text-xs font-medium leading-tight",
      needsAttention ? "text-amber-200" : "text-white/90",
      className,
    )}>
      {label}
    </span>
  );
}
