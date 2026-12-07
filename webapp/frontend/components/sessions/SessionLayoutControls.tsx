"use client";

import { Columns3, PanelRight, Rows3 } from "lucide-react";
import { SegmentedShape } from "@/components/controls/segmented";
import { cn } from "@/lib/utils";

/** Independent layout choices with the same geometry as the view selector. */
export function SessionLayoutControls({ compact, columns, dock, showColumns, onChange }: {
  compact: boolean;
  columns: boolean;
  dock: boolean;
  showColumns: boolean;
  onChange: (next: { compact?: boolean; columns?: boolean; dock?: boolean }) => void;
}) {
  const options = [
    { key: "compact" as const, label: "Compact", name: "Compact rows", icon: Rows3, selected: compact },
    ...(showColumns ? [{ key: "columns" as const, label: "Tutors", name: "Tutor columns", icon: Columns3, selected: columns }] : []),
    { key: "dock" as const, label: "Details", name: "Dock details", icon: PanelRight, selected: dock },
  ];
  return <div data-session-layout role="group" aria-label="List layout" className="inline-flex shrink-0 gap-0.5 rounded-full bg-tint p-0.5">
    {options.map(({ key, label, name, icon: Icon, selected }, index) => <button
      type="button" key={key} aria-label={name} aria-pressed={selected} title={name}
      onClick={() => onChange({ [key]: !selected })}
      className={cn("group relative isolate inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium active:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        selected ? "text-primary-foreground" : "text-foreground")}
    >
      <SegmentedShape selected={selected} first={index === 0} last={index === options.length - 1} radius={14} />
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {label}
    </button>)}
  </div>;
}
