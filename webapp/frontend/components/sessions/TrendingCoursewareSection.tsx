"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, ChevronRight, ChevronUp, ExternalLink, Eye, Flame, Info, Loader2, TrendingUp, User } from "lucide-react";
import { useExerciseAddFeedback } from "./useExerciseAddFeedback";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/controls";
import type { CoursewarePopularity } from "@/types";
import { useCoursewarePopularity, useCoursewareUsageDetail } from "@/lib/hooks";
import { CopyPathButton } from "@/components/ui/copy-path-button";
import { PdfPreviewModal } from "@/components/ui/pdf-preview-modal";
import { getTrendingPath } from "@/lib/courseware-utils";
import { GradeLabel } from "@/components/ui/grade-label";

interface TrendingCoursewareSectionProps {
  exerciseType?: "CW" | "HW";
  grade?: string | null;
  school?: string | null;
  /** The location the tutor is working in. A usage row from another branch
   *  shows the student's name but does not link to them. */
  location?: string | null;
  /** Called with the file's path when the tutor clicks a trending row. */
  onAdd: (path: string) => void;
}

/**
 * The files other tutors have been assigning recently to students of the same
 * grade at the same school. The single-session exercise modal shows it for its
 * student, and the bulk modal shows it when everyone selected shares a school
 * and grade, since those two are all the list is looked up by.
 */
export function TrendingCoursewareSection({
  exerciseType,
  grade,
  school,
  location,
  onAdd,
}: TrendingCoursewareSectionProps) {
  const { add, added, announcement } = useExerciseAddFeedback(onAdd);
  const [trendingExpanded, setTrendingExpanded] = useState(false);
  const [trendingPreviewDoc, setTrendingPreviewDoc] = useState<{ path: string; title: string } | null>(null);
  const [detailItem, setDetailItem] = useState<CoursewarePopularity | null>(null);

  // Fetch trending courseware for this grade/school
  const { data: trendingData, isLoading: trendingLoading } = useCoursewarePopularity(
    "recent",
    exerciseType,
    grade ?? undefined,
    school ?? undefined
  );

  // Fetch usage details for expanded trending item
  const { data: usageDetails, isLoading: usageDetailsLoading } = useCoursewareUsageDetail(
    detailItem?.filename ?? null,
    'recent',
    10,
    undefined,
    grade ?? undefined,
    school ?? undefined
  );

  const handlePreviewTrending = useCallback((item: CoursewarePopularity) => {
    const path = getTrendingPath(item);
    if (path) setTrendingPreviewDoc({ path, title: item.filename });
  }, []);

  return (
    <>
      <span className="sr-only" role="status">{announcement}</span>
      {/* Trending Section - Loading Skeleton */}
      {trendingLoading && (
        <div className="border border-line rounded-lg overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 bg-paper">
            <div className="h-3.5 w-3.5 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
            <div className="h-3 w-24 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
            <div className="h-3 w-16 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
          </div>
        </div>
      )}

      {/* Compact Trending Section */}
      {!trendingLoading && trendingData && trendingData.length > 0 && (
        <div className="border border-line rounded-lg overflow-hidden">
          {/* Collapsible Header */}
          <button
            type="button"
            onClick={() => setTrendingExpanded(!trendingExpanded)}
            className={cn(
              "w-full flex items-center gap-2 px-3 py-2 text-left transition-colors",
              "bg-paper",
              "hover:bg-tint"
            )}
          >
            <TrendingUp className="h-3.5 w-3.5 text-accent-ink" />
            <span className="text-xs text-gray-600 dark:text-gray-300">
              Trending
              {grade && ` for ${grade}`}
              {school && ` @ ${school}`}
            </span>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              ({trendingData.length} popular)
            </span>
            {trendingExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-gray-500 ml-auto" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-gray-500 ml-auto" />
            )}
          </button>

          {/* Expanded Content */}
          {trendingExpanded && (
            <div className="border-t border-line max-h-64 overflow-y-auto">
              {trendingData.map((item, index) => {
                const firstPath = getTrendingPath(item);
                const isExpanded = detailItem?.filename === item.filename;
                return (
                  <div key={item.filename}>
                    <div
                      className={cn(
                        "flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer transition-colors",
                        "hover:bg-amber-50 dark:hover:bg-amber-900/20",
                        "border-b border-line/30",
                        added.has(firstPath) && "bg-wash",
                        isExpanded && "border-b-0 bg-amber-50/50 dark:bg-amber-900/10"
                      )}
                      onClick={() => add(firstPath)}
                      title={`Click to add ${item.filename} as new exercise`}
                    >
                      {added.has(firstPath) && <Check className="h-3 w-3 text-green-700 dark:text-green-400 shrink-0" />}
                      {!added.has(firstPath) && index < 3 && <Flame className="h-3 w-3 text-accent-ink shrink-0" />}
                      {!added.has(firstPath) && index >= 3 && <div className="w-3" />}
                      <span className="flex-1 truncate text-gray-700 dark:text-gray-300 text-xs">
                        {item.filename}
                      </span>
                      <span className="w-10 text-[11px] text-green-700 dark:text-green-400 shrink-0" aria-hidden="true">{added.has(firstPath) ? "Added" : ""}</span>
                      <span className="text-[11px] text-gray-500 dark:text-gray-400 shrink-0 flex items-center gap-1">
                        {item.assignment_count}×
                        <User className="h-2.5 w-2.5" />
                        {item.unique_student_count}
                      </span>
                      {/* Preview button */}
                      <IconButton label={`Preview ${item.filename}`} title="Preview PDF" icon={Eye} size="sm" onClick={event => { event.stopPropagation(); handlePreviewTrending(item); }} />
                      <div onClick={event => event.stopPropagation()}><CopyPathButton paths={item.normalized_paths} filename={item.filename} />
                      </div>
                      {/* Info/details button */}
                      <IconButton
                        label={isExpanded ? "Hide usage details" : "Show usage details"}
                        icon={isExpanded ? ChevronUp : Info}
                        iconClassName={isExpanded ? "text-accent-ink" : undefined}
                        size="sm"
                        aria-expanded={isExpanded}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDetailItem(isExpanded ? null : item);
                        }}
                      />
                    </div>
                    {/* Expandable usage details section */}
                    {isExpanded && (
                      <div className="px-3 py-2 border-b border-line/30 bg-gray-50 dark:bg-[#29241e]/50">
                        {usageDetailsLoading ? (
                          <div className="flex items-center gap-2 text-xs text-gray-500">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Loading usage details...
                          </div>
                        ) : usageDetails && usageDetails.length > 0 ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">
                              Recent sessions using this file:
                            </div>
                            <div className="text-xs space-y-0.5 max-h-24 overflow-y-auto">
                              {usageDetails.map((detail, i) => {
                                const displayId = detail.school_student_id
                                  ? `${detail.location}-${detail.school_student_id}`
                                  : detail.location;
                                // Check if user has access to this detail's location
                                const canAccessLocation = !location || location === detail.location;
                                return (
                                  <div
                                    key={`${detail.session_id}-${detail.exercise_id}-${i}`}
                                    className="flex items-center gap-1.5 text-gray-600 dark:text-gray-400 text-[11px]"
                                  >
                                    <span className="text-gray-500 dark:text-gray-400 w-16 shrink-0">
                                      {detail.session_date
                                        ? new Date(detail.session_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                                        : '-'}
                                    </span>
                                    {canAccessLocation ? (
                                      <Link
                                        href={`/students/${detail.student_id}`}
                                        target="_blank"
                                        className="truncate flex-1 text-accent-ink hover:underline"
                                        title={`${displayId} ${detail.student_name}`}
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        {detail.student_name}
                                      </Link>
                                    ) : (
                                      <span className="truncate flex-1 text-gray-500 dark:text-gray-400" title={detail.student_name}>
                                        {detail.student_name}
                                      </span>
                                    )}
                                    <span className="shrink-0 text-gray-500 dark:text-gray-400">
                                      <GradeLabel grade={detail.grade} />
                                    </span>
                                    <span className={cn(
                                      "shrink-0 px-1 rounded text-[11px]",
                                      detail.exercise_type === 'CW'
                                        ? "bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400"
                                        : "bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400"
                                    )}>
                                      {detail.exercise_type}
                                    </span>
                                    {canAccessLocation ? (
                                      <Link
                                        href={`/sessions/${detail.session_id}`}
                                        target="_blank"
                                        className="p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 shrink-0"
                                        title="Go to session"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <ExternalLink className="h-2.5 w-2.5 text-gray-500 hover:text-accent-ink" />
                                      </Link>
                                    ) : (
                                      <div className="p-0.5 shrink-0 w-3.5" />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-gray-500">
                            No usage details available
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PDF Preview Modal for trending items */}
      <PdfPreviewModal
        isOpen={!!trendingPreviewDoc}
        onClose={() => setTrendingPreviewDoc(null)}
        documentId={null}
        sourcePath={trendingPreviewDoc?.path}
        documentTitle={trendingPreviewDoc?.title}
      />
    </>
  );
}
