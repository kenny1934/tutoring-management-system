import { useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import type { UpcomingTestAlert } from "@/types";
import compact from "./SessionDetailPopover.module.css";
import workspace from "./SessionWorkspace.module.css";

const dateLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

interface Props {
  tests: UpcomingTestAlert[];
  loading?: boolean;
  docked: boolean;
}

export function SessionTests({ tests, loading, docked }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [syllabus, setSyllabus] = useState<string | null>(null);

  if (loading)
    return (
      <div className="pt-2 border-t border-line">
        <div className="h-3 w-16 animate-pulse bg-tint rounded" />
      </div>
    );
  if (!tests.length) return null;

  const ordered = docked ? tests : [...tests].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const more = tests.length - 1;
  return (
    <section
      aria-label="Upcoming tests"
      className={docked ? "pt-2 border-t border-gray-200 dark:border-gray-700" : compact.tests}
    >
      {docked && <h3 className={workspace.paneSectionTitle}>Upcoming tests</h3>}
      <div className={docked ? "mt-1.5 space-y-1.5 pl-4" : undefined}>
        {(docked || expanded ? ordered : ordered.slice(0, 1)).map((test) => {
          const open = syllabus === test.event_id;
          const kind = test.event_type.toLowerCase();
          return (
            <div key={test.event_id} className={docked ? "space-y-1" : compact.testRow}>
              <div className="flex items-center gap-1.5 text-xs">
                <span
                  className={cn(
                    "px-1 py-0.5 rounded text-[11px] font-medium text-white flex-shrink-0",
                    kind.includes("quiz")
                      ? "bg-green-500"
                      : kind.includes("exam")
                        ? "bg-purple-500"
                        : "bg-red-500",
                  )}
                >
                  {test.event_type}
                </span>
                {docked ? (
                  <>
                    <span className="truncate text-gray-700 dark:text-gray-300">{test.title}</span>
                    <span className="text-gray-500 ml-auto flex-shrink-0">{test.days_until}d</span>
                  </>
                ) : (
                  <time dateTime={test.start_date}>
                    {dateLabel.format(new Date(test.start_date + "T00:00:00"))}
                  </time>
                )}
                {test.description && (
                  <button
                    type="button"
                    aria-expanded={open}
                    title={open ? "Hide syllabus" : "Show syllabus"}
                    className={
                      docked ? "p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded flex-shrink-0" : "ml-auto"
                    }
                    onClick={() => setSyllabus(open ? null : test.event_id)}
                  >
                    {docked ? (
                      <Info className={cn("h-3 w-3", open ? "text-amber-700" : "text-gray-500")} />
                    ) : (
                      <>
                        Syllabus <ChevronDown size={13} />
                      </>
                    )}
                  </button>
                )}
              </div>
              {!docked && <p>{test.title}</p>}
              {open && test.description && (
                <p
                  className={
                    docked
                      ? "pl-5 text-[11px] text-gray-600 dark:text-gray-400 whitespace-pre-wrap bg-gray-50 dark:bg-gray-800/50 rounded p-1.5 max-h-24 overflow-y-auto"
                      : "text-xs text-ink-subtle whitespace-pre-wrap break-words mt-1"
                  }
                >
                  {test.description}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {!docked && more > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
            if (expanded && syllabus !== ordered[0].event_id) setSyllabus(null);
          }}
        >
          {expanded ? "Show fewer tests" : more + " more " + (more === 1 ? "test" : "tests")}
          <ChevronDown size={14} />
        </button>
      )}
    </section>
  );
}
