"use client";

import type { ReactNode } from "react";
import type { Session } from "@/types";
import { flattenSummerClusters, type FlatSessionRow } from "@/lib/summer-class-grouping";
import { cn } from "@/lib/utils";

type FlatRows = FlatSessionRow<Session>[];

/** Keep the same row tree and reading order as the workspace changes width. */
export function SessionTutorGroups({ sessions, columns, children }: {
  sessions: Session[];
  columns: number;
  children: (row: FlatRows[number], index: number, rows: FlatRows) => ReactNode;
}) {
  const rows = flattenSummerClusters(sessions);
  const groups: { key: string; name: string; identity: string; rows: { row: FlatRows[number]; index: number }[] }[] = [];
  const occurrences = new Map<string, number>();
  rows.forEach((row, index) => {
    const key = String(row.session.tutor_id ?? row.session.tutor_name ?? "unassigned");
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      group = { key, identity: `${key}-${occurrence}`, name: row.session.tutor_name || "Unassigned tutor", rows: [] };
      groups.push(group);
    }
    group.rows.push({ row, index });
  });
  const count = Math.min(columns, groups.length);
  return <div className={cn("session-tutor-groups", count > 1 && "session-tutor-columns")}
    style={count > 1 ? { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` } : undefined}>
    {groups.map((group) => <div key={group.identity} className="session-tutor-group">
      {count > 1 && <h4 className="mb-2 border-b border-line px-2 py-1 text-sm font-semibold">{group.name}</h4>}
      {group.rows.map(({ row, index }) => children(row, index, rows))}
    </div>)}
  </div>;
}
