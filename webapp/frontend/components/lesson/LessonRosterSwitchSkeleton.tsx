"use client";

import { FileStack, Users } from "lucide-react";
import { SegmentedSkeleton, type SegmentedOption } from "@/components/controls";

export const LESSON_ROSTER_OPTIONS: SegmentedOption<"by-student" | "by-file">[] = [
  { value: "by-student", label: "Students", icon: Users },
  { value: "by-file", label: "Files", icon: FileStack },
];

export function LessonRosterSwitchSkeleton() {
  return (
    <div className="flex items-center px-2 py-1.5">
      <SegmentedSkeleton options={LESSON_ROSTER_OPTIONS} value="by-student" />
    </div>
  );
}
