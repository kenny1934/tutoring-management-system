"use client";
import { List, useDynamicRowHeight, type RowComponentProps } from "react-window";
import { Clock, ChevronRight } from "lucide-react";
import { TutorLink } from "@/components/tutors/TutorLink";
import { GradeBadge } from "@/components/ui/grade-label";
import { Badge } from "@/components/controls";
import { rosterStatus, getGroupLabel } from "@/lib/class-roster";
import type { RosterEnrollment } from "@/types";
import styles from "./Roster.module.css";

export function ClassTags({ row, allTutors = false }: { row: RosterEnrollment; allTutors?: boolean }) {
  return (
    <>
      <GradeBadge grade={row.grade} langStream={row.lang_stream} className={styles.gradepill} />
      {row.school && <span className={styles.schoolpill}>{row.school}</span>}
      {allTutors && <TutorLink className={styles.tutorname} tutorId={row.tutor_id} tutorName={row.tutor_name} />}
    </>
  );
}

export function FeeBadge({ row, className }: { row: RosterEnrollment; className: string }) {
  const status = rosterStatus(row);
  if (status === "Paid") return null;
  return (
    <Badge
      className={className}
      tone={status === "Overdue" ? "danger" : status === "Waived" ? "neutral" : "warning"}
    >
      {status}
    </Badge>
  );
}

type Shared = {
  selected: Set<number>;
  onOpen: (row: RosterEnrollment, event: React.MouseEvent) => void;
  allTutors: boolean;
};
const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
function ClassRow({ row, selected, onOpen, allTutors }: Shared & { row: RosterEnrollment }) {
  return (
    <div className={styles.personrow} data-chosen={selected.has(row.id)}>
      <span className={styles.identity}>
        <span className={styles.sid}>{row.school_student_id}</span>
        <strong>{row.student_name}</strong>
        <FeeBadge className={styles.paytag} row={row} />
      </span>
      <span className={styles.tags}>
        <ClassTags row={row} allTutors={allTutors} />
      </span>
      <span className={styles.lesson}>
        <Clock size={13} />
        {row.assigned_day && row.assigned_time ? (
          <>
            <b>{row.assigned_day}</b> {row.assigned_time}
          </>
        ) : (
          "Unscheduled"
        )}
        {row.upcoming && (
          <span>
            {row.first_lesson_date
              ? "From " + dates.format(new Date(row.first_lesson_date + "T12:00:00"))
              : "Start date not set"}
          </span>
        )}
      </span>
      <button
        className={styles.rowAction}
        aria-label={["Open", row.student_name, row.school_student_id, row.assigned_day, row.assigned_time].join(
          " ",
        )}
        onClick={(event) => onOpen(row, event)}
      >
        <ChevronRight size={16} className={styles.arrow} />
      </button>
    </div>
  );
}

function VirtualRow({ index, style, rows, ...props }: RowComponentProps<Shared & { rows: RosterEnrollment[] }>) {
  return (
    <div style={style}>
      <ClassRow {...props} row={rows[index]} />
    </div>
  );
}

export function MyStudentsList({
  groups,
  selectedGroup,
  onGroup,
  ...shared
}: Shared & {
  groups: [string, RosterEnrollment[]][];
  selectedGroup: string | null;
  onGroup: (key: string) => void;
}) {
  const height = useDynamicRowHeight({ defaultRowHeight: 72 });
  const flat = groups.length === 1 && groups[0][0] === "all" ? groups[0][1] : null;
  if (flat && flat.length > 50)
    return (
      <List
        className={styles.rosterItems}
        rowComponent={VirtualRow}
        rowHeight={height}
        rowCount={flat.length}
        rowProps={{ ...shared, rows: flat }}
      />
    );
  return (
    <div className={styles.rosterItems}>
      {groups.map(([key, rows]) => (
        <section key={key}>
          {key !== "all" && (
            <button className={styles.cluster} aria-pressed={selectedGroup === key} onClick={() => onGroup(key)}>
              {getGroupLabel(key)} <span>{rows.length}</span>
            </button>
          )}
          {rows.map((row) => (
            <ClassRow {...shared} row={row} key={row.id} />
          ))}
        </section>
      ))}
    </div>
  );
}
