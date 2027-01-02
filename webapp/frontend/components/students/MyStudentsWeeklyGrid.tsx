"use client";
import { useMemo, useRef, useState, useLayoutEffect } from "react";
import { AlertTriangle, HandCoins, Users } from "lucide-react";
import { MoreEnrollmentsPopover } from "@/components/enrollments/MoreEnrollmentsPopover";
import { TutorLink } from "@/components/tutors/TutorLink";
import { DAY_NAMES } from "@/lib/constants";
import { rosterStatus, studentCount, weeklyClasses, visibleSlotRows, type ClassSlot } from "@/lib/class-roster";
import type { RosterEnrollment } from "@/types";
import { ClassTags } from "./MyStudentsList";
import styles from "./Roster.module.css";

interface Interaction {
  selected: Set<number>;
  groupSelected: boolean;
  allTutors: boolean;
  onStatusChange: () => void;
  onOpen: (row: RosterEnrollment, event: React.MouseEvent) => void;
}

function Slot({
  slot,
  first,
  scale,
  selected,
  groupSelected,
  allTutors,
  onOpen,
  onStatusChange,
}: Interaction & { slot: ClassSlot; first: number; scale: number }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const height = (slot.end - slot.start) * scale;
  const { rows, column, columns } = slot;
  const shown = visibleSlotRows(rows.length, height - 4);
  const hidden = rows.slice(shown);
  const count = studentCount(rows);
  const label = rows[0].assigned_day + " " + rows[0].assigned_time;
  const matched = hidden.some((row) => selected.has(row.id));
  return (
    <div
      className={styles.stack}
      style={{
        top: 34 + (slot.start - first * 60) * scale,
        height,
        left: (100 * column) / columns + "%",
        width: 100 / columns + "%",
      }}
    >
      {rows.slice(0, shown).map((row) => {
        const status = rosterStatus(row);
        const description = [
          row.school_student_id,
          row.student_name,
          label,
          row.school,
          allTutors ? row.tutor_name : null,
          status,
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <div
            key={row.id}
            className={styles.slotWrap}
            data-chosen={selected.has(row.id)}
            data-match={!groupSelected || selected.has(row.id)}
          >
            <div className={styles.tile} data-long={(row.student_name?.length ?? 0) > 20} data-pay={status}>
              <div className={styles.tiletop}>
                <span>{row.school_student_id}</span>
                {allTutors && (
                  <TutorLink className={styles.tutorname} tutorName={row.tutor_name} tutorId={row.tutor_id} />
                )}
                {status === "Overdue" ? (
                  <AlertTriangle size={13} aria-label="Overdue" />
                ) : status === "Unpaid" ? (
                  <HandCoins size={13} aria-label="Unpaid" />
                ) : status === "Partially paid" ? (
                  <span className={styles.partial} aria-label="Partially paid">
                    Partial
                  </span>
                ) : null}
              </div>
              <strong>{row.student_name}</strong>
              <div className={styles.tilebadges}>
                <ClassTags row={row} />
              </div>
            </div>
            <button
              className={styles.rowAction}
              aria-label={description}
              title={description}
              onClick={(e) => onOpen(row, e)}
            />
          </div>
        );
      })}
      {hidden.length > 0 && (
        <>
          <button
            ref={trigger}
            className={styles.openSlot}
            data-highlight={matched}
            data-match={!groupSelected || matched}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={label + ", show all " + rows.length + " enrollments"}
            onClick={() => setOpen(!open)}
          >
            {shown ? (
              "+" + hidden.length + " more"
            ) : (
              <>
                <Users size={14} />
                {count} {count === 1 ? "student" : "students"}
              </>
            )}
          </button>
          {open && (
            <MoreEnrollmentsPopover
              triggerRef={trigger}
              onClose={() => setOpen(false)}
              selected={selected}
              enrollments={rows}
              isAllTutors={allTutors}
              onStatusChange={onStatusChange}
            />
          )}
        </>
      )}
    </div>
  );
}

export function MyStudentsWeeklyGrid({
  enrollments,
  isMobile,
  ...interaction
}: Interaction & { enrollments: RosterEnrollment[]; isMobile: boolean }) {
  const { days, unscheduled, first, last } = useMemo(() => weeklyClasses(enrollments), [enrollments]);
  const [height, resize] = useState(0);
  const [expanded, expand] = useState<number[]>([]);
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver(() => resize(node.clientHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const shortest = Math.min(60, ...days.flat().map((s) => s.end - s.start));
  const scale = Math.max(36 / 60, 36 / shortest, (height - 34) / hours.length / 60);
  const widths = days.map((slots, i) =>
    slots.length || expanded.includes(i)
      ? "minmax(" + Math.max(1, ...slots.map((s) => s.columns)) * 106 + "px,1fr)"
      : isMobile
        ? "0px"
        : "38px",
  );
  return (
    <>
      {unscheduled.length > 0 && (
        <div className={styles.unscheduled}>
          Unscheduled
          {unscheduled.map((row) => (
            <button key={row.id} onClick={(event) => interaction.onOpen(row, event)}>
              {row.school_student_id} {row.student_name}
            </button>
          ))}
        </div>
      )}
      <div className={styles.schedule} ref={container}>
        <div style={{ display: "grid", gridTemplateColumns: "54px " + widths.join(" "), minWidth: "min-content" }}>
          <div className={styles.hours}>
            <div className={styles.dayHeader} />
            {hours.map((h) => (
              <div className={styles.hour} key={h} style={{ height: 60 * scale }}>
                {h}:00
              </div>
            ))}
          </div>
          {days.map((slots, i) => (
            <div key={i} className={styles.day} style={{ visibility: widths[i] === "0px" ? "hidden" : undefined }}>
              {slots.length ? (
                <div className={styles.dayHeader}>
                  {DAY_NAMES[i]} <span>{studentCount(slots.flatMap((s) => s.rows))}</span>
                </div>
              ) : (
                <button
                  className={styles.dayHeader}
                  aria-expanded={expanded.includes(i)}
                  onClick={() => expand(expanded.includes(i) ? expanded.filter((d) => d !== i) : [...expanded, i])}
                >
                  {DAY_NAMES[i]}
                </button>
              )}
              {hours.map((h) => (
                <div key={h} className={styles.hour} style={{ height: 60 * scale }} />
              ))}
              {slots.map((slot) => (
                <Slot {...interaction} key={slot.key} slot={slot} first={first} scale={scale} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
