"use client";

import { List, CalendarDays, Calendar as CalendarIcon, Grid3x3 } from "lucide-react";
import { Segmented } from "@/components/controls/segmented";
import { useHaptic } from "@/lib/useHaptic";

export type ViewMode = "list" | "weekly" | "daily" | "monthly";

interface ViewSwitcherProps {
  currentView: ViewMode;
  onViewChange: (view: ViewMode) => void;
  compact?: boolean;
}

export function ViewSwitcher({ currentView, onViewChange, compact = false }: ViewSwitcherProps) {
  const haptic = useHaptic();
  const views: { mode: ViewMode; icon: typeof List; label: string }[] = [
    { mode: "list", icon: List, label: "List" },
    { mode: "weekly", icon: Grid3x3, label: "Week" },
    { mode: "daily", icon: CalendarIcon, label: "Day" },
    { mode: "monthly", icon: CalendarDays, label: "Month" },
  ];

  return (
    <Segmented
      appearance="expressive"
      label="Sessions view"
      className={compact ? undefined : "border border-line p-1"}
      size={compact ? "sm" : "md"}
      value={currentView}
      onChange={mode => { haptic.trigger("selection"); onViewChange(mode); }}
      options={views.map(({ mode, icon, label }) => ({
        value: mode,
        icon,
        label: compact ? <span className="sr-only sm:not-sr-only">{label}</span> : label,
      }))}
    />
  );
}
