"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, Eye, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/contexts/ToastContext";
import { ROLE_LABELS, listInWords, stripExtension } from "@/lib/curriculum-labels";
import { formatDayFirstDate, plural } from "@/lib/formatters";
import { iconHitArea, useCoarsePointer } from "@/hooks/useCoarsePointer";
import type { CurriculumFile } from "@/types";
import styles from "./CurriculumJourney.module.css";
import { CurriculumFileUsage } from "./CurriculumFileUsage";

interface CurriculumFileRowProps {
  file: CurriculumFile;
  onPreview: (file: CurriculumFile, source?: HTMLElement) => void;
  /** When set (the exercise modal case), the row leads with an add button —
   *  same shape as CurriculumPastPaperRow. */
  onAdd?: () => void;
  added?: boolean;
  /** School the list is scoped to; lights up the usage badge for files its
   *  own students have been assigned. */
  scopeSchool?: string | null;
  /** The student the work is being set for. Their own lines are highlighted
   *  when the usage list is opened. */
  studentId?: number | null;
}

// A partly done file can have a long page list, which would squeeze the file
// name out of the row. The badge shows the first few spans and the tooltip
// carries the full list.
const MAX_BADGE_SPANS = 2;

/** "1-4,9-14,20" written as a person would say it: "pages 1-4, 9-14 and 20". */
function pagesInWords(pages: string): string {
  const spans = pages.split(",");
  const noun = spans.length === 1 && !spans[0].includes("-") ? "page" : "pages";
  return `${noun} ${listInWords(spans)}`;
}

/** The badge that tells the tutor this student has had the file before.
 *  It says Done when some assignment covered the whole file. When every
 *  assignment covered only part of it, the badge shows those pages instead,
 *  with a dashed border, so a tutor can tell at a glance that there is more
 *  of the file left to set. */
function StudentDoneBadge({ file }: { file: CurriculumFile }) {
  const count = file.student_assigned_count ?? 0;
  const last = file.student_last_assigned
    ? new Date(file.student_last_assigned)
    : null;
  const history =
    plural(count, "time") +
    (file.student_last_assigned ? `, last on ${formatDayFirstDate(file.student_last_assigned)}` : "");
  const pages = file.student_pages_done;
  const spans = pages ? pages.split(",") : [];
  const label = pages
    ? `p${spans.slice(0, MAX_BADGE_SPANS).join(",")}${spans.length > MAX_BADGE_SPANS ? "…" : ""}`
    : "Done";
  return (
    <span
      className={cn(
        "text-[11px] px-1 py-px rounded bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0",
        pages && "border-dashed border-amber-300 dark:border-amber-700"
      )}
      title={
        pages
          ? `This student has done ${pagesInWords(pages)} of this file so far. It has been assigned to them ${history}.`
          : `Already assigned to this student ${history}`
      }
    >
      {label}
      {last
        ? ` · ${last.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
        : ""}
    </span>
  );
}

/** The badge cluster every file row shares: school, role, language, usage.
 *  When `onToggleUsage` is given, the usage count becomes a button that
 *  opens the list of lessons behind it. */
export function CurriculumFileBadges({
  file,
  scopeSchool,
  usageOpen = false,
  onToggleUsage,
}: {
  file: CurriculumFile;
  scopeSchool?: string | null;
  usageOpen?: boolean;
  onToggleUsage?: () => void;
}) {
  const coarse = useCoarsePointer();
  const schoolCount = file.school_assignment_count || 0;
  const schoolStudents = file.school_student_count || 0;
  const times = (n: number) => (n === 1 ? "time" : "times");
  const students = (n: number) => (n === 1 ? "student" : "students");
  const usageTitle =
    `Assigned ${file.assignment_count} ${times(file.assignment_count)} to ` +
    `${file.unique_student_count} ${students(file.unique_student_count)} across all schools` +
    (scopeSchool
      ? schoolCount > 0
        ? `, including ${schoolCount} ${times(schoolCount)} to ${schoolStudents} ${scopeSchool} ${students(schoolStudents)}`
        : `, none to ${scopeSchool} students yet`
      : "");
  return (
    <>
      {/* Student-scoped lists (the exercise modal) carry assignment history
          for the session's student; other lists omit the fields entirely. */}
      {(file.student_assigned_count ?? 0) > 0 && <StudentDoneBadge file={file} />}
      {file.school_code && (
        <span
          className={cn(
            "text-[11px] px-1 py-px rounded shrink-0",
            file.from_school
              ? "bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 font-medium"
              : "bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400"
          )}
          title={
            file.from_school
              ? "This school's own material"
              : `From ${file.school_code}'s materials`
          }
        >
          {file.school_code}
        </span>
      )}
      <span className="text-[11px] px-1 py-px rounded bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 shrink-0">
        {file.role ? ROLE_LABELS[file.role] || file.role : "Worksheet"}
      </span>
      {file.lang && (
        <span
          className="text-[11px] px-1 py-px rounded bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-400 shrink-0"
          title={file.lang === "e" ? "English version" : "Chinese version"}
        >
          {file.lang === "e" ? "EN" : "中"}
        </span>
      )}
      {file.assignment_count > 0 &&
        (onToggleUsage ? (
          // The outline and chevron mark it as the one badge that does
          // something, and the pointer cursor has to be asked for because
          // Tailwind's reset gives buttons the plain arrow.
          <button
            type="button"
            onClick={onToggleUsage}
            aria-expanded={usageOpen}
            className={cn(
              "inline-flex items-center gap-0.5 text-[11px] shrink-0 rounded border cursor-pointer transition-colors",
              coarse ? "px-1.5 py-0.5" : "px-1 py-px",
              schoolCount > 0
                ? "text-teal-700 dark:text-teal-400 font-medium border-teal-200 dark:border-teal-800"
                : "text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700",
              "hover:bg-teal-50 hover:border-teal-400 hover:text-teal-700 dark:hover:bg-teal-900/30 dark:hover:border-teal-600 dark:hover:text-teal-300",
              usageOpen &&
                "bg-teal-100 border-teal-400 text-teal-700 dark:bg-teal-900/40 dark:border-teal-600 dark:text-teal-300"
            )}
            title={`${usageTitle}. Click to see the students and lessons.`}
          >
            {file.assignment_count}×
            <ChevronDown
              className={cn("h-2.5 w-2.5 transition-transform", usageOpen && "rotate-180")}
            />
          </button>
        ) : (
          <span
            className={cn(
              "text-[11px] shrink-0",
              schoolCount > 0
                ? "text-teal-700 dark:text-teal-400 font-medium"
                : "text-gray-500"
            )}
            title={usageTitle}
          >
            {file.assignment_count}×
          </span>
        ))}
    </>
  );
}

/** One worksheet line: name, role/language badges, usage count, preview and copy. */
export function CurriculumFileRow({
  file,
  onPreview,
  onAdd,
  added = false,
  scopeSchool,
  studentId,
}: CurriculumFileRowProps) {
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const hitArea = iconHitArea(useCoarsePointer());

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(file.file_path);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Could not copy the path.", "error");
    }
  };

  return (
    <div>
      <div data-curriculum-file className={cn("flex items-center gap-1.5 group rounded px-1 py-0.5 hover:bg-teal-50/60 dark:hover:bg-teal-900/10", styles.fileRow)}>
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            title={added ? "Added. Add another copy" : "Add to the session"}
            aria-label={added ? "Added. Add another copy" : "Add to the session"}
            data-curriculum-add
            className={cn(
              hitArea,
              "rounded text-teal-700 hover:bg-teal-100 dark:hover:bg-teal-900/30 shrink-0"
            )}
          >
            {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          </button>
        )}
        {onAdd && <span className="w-10 shrink-0 text-[11px] text-green-700 dark:text-green-400" aria-hidden="true">{added ? "Added" : ""}</span>}
        {/* Name click previews: the row's biggest target does the safe,
            read-only thing; adding stays on the explicit plus button. */}
        <button
          type="button"
          className={cn("text-[11px] text-gray-700 dark:text-gray-300 truncate flex-1 cursor-pointer", styles.fileName)}
          title={file.file_path}
          onClick={event => onPreview(file, event.currentTarget)}
        >
          {stripExtension(file.file_basename)}
        </button>
        <div className={styles.fileBadges}>
        <CurriculumFileBadges
          file={file}
          scopeSchool={scopeSchool}
          usageOpen={usageOpen}
          onToggleUsage={() => setUsageOpen((open) => !open)}
        />
        </div>
        <button
          type="button"
          onClick={event => onPreview(file, event.currentTarget)}
          title="Preview this worksheet"
          data-curriculum-preview
          className={cn(
            hitArea,
            "rounded shrink-0 text-gray-500 hover:text-teal-700 hover:bg-teal-100 dark:hover:bg-teal-900/30 transition-colors"
          )}
        >
          <Eye className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={copyPath}
          title="Copy the file path to paste into an exercise"
          data-curriculum-copy
          className={cn(
            hitArea,
            "rounded shrink-0 transition-colors",
            copied
              ? "text-teal-700"
              : "text-gray-500 hover:text-teal-700 hover:bg-teal-100 dark:hover:bg-teal-900/30"
          )}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
      {usageOpen && (
        <CurriculumFileUsage file={file} scopeSchool={scopeSchool} studentId={studentId} />
      )}
    </div>
  );
}
