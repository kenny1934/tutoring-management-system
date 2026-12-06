"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { getStudentIdDisplay } from "@/lib/lesson-utils";
import { isPreviewExercise } from "@/lib/summer-courseware-session";
import { GradeBadge } from "@/components/ui/grade-label";
import type { StudentExerciseEntry } from "./LessonWideMode";
import { WithSchoolIfItFits } from "./SchoolBadge";

interface StudentStripProps {
  /** The worksheet on screen, which says whose it is. */
  entry: StudentExerciseEntry;
  /** The one-based position in the current navigation mode. */
  position: { index: number; total: number } | null;
  navigation?: "student" | "file";
  fileCopies?: readonly StudentExerciseEntry[];
  onCopySelect?: (copy: StudentExerciseEntry) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  selectedLocation: string;
  /** Shown before the Previous arrow. In focus mode, that's the Students button. */
  start?: ReactNode;
  /** Shown after the Next arrow. In focus mode, that's the way out of it. */
  end?: ReactNode;
  /** Said under the name in place of the count, such as for a student not in CSM yet. */
  caption?: string;
}

/**
 * For the words on buttons at the strip's ends. They only show while the
 * strip is at least 720px wide, so on a narrow pane those buttons keep to
 * their icons and the student's name keeps its room.
 */
export const stripLabel = "hidden @[720px]/strip:inline";

const arrowClass =
  "flex-none w-11 h-11 grid place-items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-primary " +
  "text-[#6b4c30] dark:text-[#d4a574] hover:bg-[#e8d4b8] dark:hover:bg-[#3a3228] " +
  "disabled:text-[#d4c4a8] dark:disabled:text-[#3a3228] disabled:hover:bg-transparent";

/** The worksheet owner and navigation above the lesson viewer. */
export function StudentStrip({
  entry, position, navigation, fileCopies, onCopySelect, onPrevious, onNext, selectedLocation, start, end, caption,
}: StudentStripProps) {
  const preview = isPreviewExercise(entry.exercise);
  const studentId = preview ? null : getStudentIdDisplay(entry.session, selectedLocation);

  const scope = navigation ?? "student";
  const scopeLabel = scope === "file" ? "File" : "Student";
  const previousKey = scope === "file" ? "K" : "Shift+Tab";
  const nextKey = scope === "file" ? "J" : "Tab";
  const canPickCopy = fileCopies && fileCopies.length > 1 && onCopySelect;

  return (
    <div
      data-native-student-strip
      className={cn(
        "@container/strip flex min-w-0 items-center gap-0.5 px-1 py-1 flex-none sm:gap-2 sm:px-2",
        "border-b border-[#d4c4a8] dark:border-[#3a3228] bg-[#f5efe5] dark:bg-[#1e1a14]",
      )}
    >
      {start}
      <button type="button" onClick={onPrevious} disabled={!onPrevious} className={arrowClass}
        aria-label={`Previous ${scope}`} title={`Previous ${scope} (${previousKey})`}>
        <ChevronLeft className="h-6 w-6" />
      </button>

      <div className="flex-1 min-w-0 flex flex-col items-center leading-tight">
        <WithSchoolIfItFits
          school={preview ? null : entry.session.school}
          lineClass="h-6"
          className="max-w-full justify-center gap-x-1 @[420px]/strip:gap-x-2"
          badgeClassName="text-xs leading-4 py-0.5"
        >
          {studentId && (
            <span data-native-strip-id className="hidden flex-none text-sm font-mono text-ink-subtle dark:text-[#8a7a60] @[420px]/strip:inline">{studentId}</span>
          )}
          <span className={cn(
            "relative flex min-w-0 items-center gap-0.5 rounded text-[#4a3520] dark:text-[#e8d4b8]",
            canPickCopy && "hover:bg-[#e8d4b8] focus-within:ring-2 focus-within:ring-primary dark:hover:bg-[#3a3228]",
          )}>
            <span className="truncate text-lg font-bold" aria-live="polite" title={entry.studentName}>
              {entry.studentName}
            </span>
            {canPickCopy && (
              <>
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                <select
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  aria-label="Student copy"
                  value={entry.exercise.id}
                  onChange={event => {
                    const copy = fileCopies.find(item => item.exercise.id === Number(event.target.value));
                    if (copy) onCopySelect(copy);
                  }}
                >
                  {fileCopies.map(copy => {
                    const id = getStudentIdDisplay(copy.session, selectedLocation);
                    const { page_start: start, page_end: end } = copy.exercise;
                    const pages = start && end && end !== start ? ` · pp. ${start}–${end}` : start ? ` · p. ${start}` : "";
                    return (
                      <option key={copy.exercise.id} value={copy.exercise.id}>
                        {copy.studentName}{id ? ` · ${id}` : ""}{pages}
                      </option>
                    );
                  })}
                </select>
              </>
            )}
          </span>
          {!preview && entry.grade && (
            <GradeBadge
              className="hidden flex-none rounded px-1.5 py-0.5 text-xs font-medium text-gray-800 @[420px]/strip:inline"
              grade={entry.grade}
              langStream={entry.langStream}
            />
          )}
        </WithSchoolIfItFits>
        {/* The count keeps its line even when it's empty, so the strip's height never changes. */}
        <span className="flex min-h-4 max-w-full gap-1 text-xs text-ink-subtle tabular-nums dark:text-[#8a7a60]" aria-live="polite">
          {studentId && <span data-native-strip-id-sub className="hidden min-w-0 truncate">{studentId}</span>}
          <span className="min-w-0 shrink-0 whitespace-nowrap">
            {navigation && `${scopeLabel}${position ? " " : ""}`}
            {position ? `${position.index} of ${position.total}` : caption ?? ""}
          </span>
        </span>
      </div>

      <button type="button" onClick={onNext} disabled={!onNext} className={arrowClass}
        aria-label={`Next ${scope}`} title={`Next ${scope} (${nextKey})`}>
        <ChevronRight className="h-6 w-6" />
      </button>
      {end}
    </div>
  );
}
