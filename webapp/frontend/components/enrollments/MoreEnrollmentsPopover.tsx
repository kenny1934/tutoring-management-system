"use client";

import { useState, useLayoutEffect } from "react";
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useDismiss,
  useInteractions,
  FloatingPortal,
} from "@floating-ui/react";
import { useAsSheet, usePopoverSheet, PopoverShell, fitToScreen } from "@/hooks/usePopoverSheet";
import { X } from "lucide-react";
import { EnrollmentDetailPopover } from "@/components/enrollments/EnrollmentDetailPopover";
import { cn } from "@/lib/utils";
import { TutorLink } from "@/components/tutors/TutorLink";
import { Users, ChevronRight } from "lucide-react";
import { IconButton } from "@/components/controls";

import { ClassTags, FeeBadge } from "@/components/students/MyStudentsList";
import { rosterStatus, studentCount } from "@/lib/class-roster";
import type { RosterEnrollment } from "@/types";
import styles from "@/components/students/Roster.module.css";
interface MoreEnrollmentsPopoverProps {
  enrollments: RosterEnrollment[];
  triggerRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  selected: Set<number>;
  isAllTutors: boolean;
  onStatusChange: () => void;
}
export function MoreEnrollmentsPopover({
  enrollments,
  triggerRef,
  onClose,
  selected,
  isAllTutors,
  onStatusChange,
}: MoreEnrollmentsPopoverProps) {
  const [enrollmentToShow, setEnrollmentToShow] = useState<RosterEnrollment | null>(null);
  const [clickPosition, setClickPosition] = useState<{ x: number; y: number } | null>(null);

  const asSheet = useAsSheet();
  const { refs, floatingStyles, context } = useFloating({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    middleware: [
      offset(8),
      flip({
        fallbackAxisSideDirection: "end",
        padding: 16,
      }),
      shift({
        padding: 16,
      }),
      !asSheet && fitToScreen(16, 630),
    ],
    whileElementsMounted: autoUpdate,
    placement: "bottom",
  });

  // On a phone the list is a sheet along the bottom of the screen.
  const sheet = usePopoverSheet(asSheet, floatingStyles, onClose);

  // Set reference in useLayoutEffect - runs synchronously after DOM mutations, before paint
  useLayoutEffect(() => {
    if (triggerRef.current) {
      refs.setReference(triggerRef.current);
    }
  }, [triggerRef, refs]);

  // A sheet leaves taps outside it to its own backdrop.
  const dismiss = useDismiss(context, {
    escapeKey: !enrollmentToShow,
    outsidePress: !asSheet && enrollmentToShow === null, // Disable when child popover is open
  });
  const { getFloatingProps } = useInteractions([dismiss]);

  const first = enrollments[0];
  const count = studentCount(enrollments);
  const sections = new Map<number, RosterEnrollment[]>();
  for (const row of enrollments) {
    const items = sections.get(row.tutor_id);
    if (items) items.push(row);
    else sections.set(row.tutor_id, [row]);
  }
  const ordered = [...sections.values()].sort((a, b) =>
    (a[0].tutor_name ?? "").localeCompare(b[0].tutor_name ?? ""),
  );
  return (
    <>
      <FloatingPortal>
        <PopoverShell
          sheet={sheet}
          floatingRef={refs.setFloating}
          floatingProps={getFloatingProps({ role: "dialog", "aria-label": "Class list" })}
          className={cn(
            styles.classDialog,
            "bg-paper shadow-xl border border-line-strong",
            sheet.asSheet ? sheet.sheetClass : "rounded-xl",
          )}
          header={
            <header className={styles.classHeader}>
              <div>
                <h3>
                  {first.assigned_day} <span>{first.assigned_time}</span>
                </h3>
                <div className={styles.summaryLine}>
                  <Users size={15} />
                  {count} {count === 1 ? "student" : "students"}
                  {!isAllTutors && <TutorLink tutorName={first.tutor_name} tutorId={first.tutor_id} />}
                </div>
              </div>
              <IconButton label="Close" icon={X} size="sm" onClick={sheet.close} />
            </header>
          }
        >
          <div className={styles.classList}>
            {ordered.map((items) => (
              <section key={items[0].tutor_id}>
                {isAllTutors && (
                  <h4>
                    <TutorLink tutorName={items[0].tutor_name} tutorId={items[0].tutor_id} />
                    <span>{studentCount(items)}</span>
                  </h4>
                )}
                <div className={styles.classGroup}>
                  {items.map((e) => {
                    const status = rosterStatus(e);

                    return (
                      <button
                        className={styles.classEntry}
                        key={e.id}
                        data-selected={selected.has(e.id)}
                        data-state={status}
                        onClick={(ev) => {
                          setClickPosition({ x: ev.clientX, y: ev.clientY });
                          setEnrollmentToShow(e);
                        }}
                      >
                        <span className={styles.classID}>{e.school_student_id}</span>
                        <strong>{e.student_name}</strong>
                        <FeeBadge row={e} className={styles.classStatus} />
                        <span className={styles.classTags}>
                          <ClassTags row={e} />
                        </span>
                        <ChevronRight className={styles.classArrow} size={16} />
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </PopoverShell>
      </FloatingPortal>

      {enrollmentToShow && (
        <EnrollmentDetailPopover
          enrollment={enrollmentToShow}
          isOpen={true}
          onClose={() => setEnrollmentToShow(null)}
          clickPosition={clickPosition}
          onStatusChange={onStatusChange}
        />
      )}
    </>
  );
}
