import { describe, it, expect } from "vitest";
import {
  weeklyClasses,
  studentCount,
  rosterMatcher,
  organiseClasses,
  rosterStatus,
  hasUnpaidFees,
  visibleSlotRows,
} from "./class-roster";
import type { RosterEnrollment } from "@/types";
const row = (id: number, patch: Partial<RosterEnrollment> = {}) =>
  ({
    id,
    student_id: 10,
    student_name: "Jamie Chan",
    school_student_id: "2048",
    home_location: "MSB",
    school: "TIS",
    tutor_name: "Avery",
    assigned_day: "Tue",
    assigned_time: "9:00-10:30",
    payment_status: "Paid",
    upcoming: false,
    ...patch,
  }) as RosterEnrollment;
describe("My students", () => {
  it("counts each student once and preserves both classes", () => {
    const rows = [row(1), row(2, { assigned_day: "Sun" })];
    expect(studentCount(rows)).toBe(1);
    expect(organiseClasses(rows, ["day"], "name", "asc").map(([key]) => key)).toEqual(["Sun", "Tue"]);
    expect(organiseClasses(rows, [], "name", "asc")[0][1]).toHaveLength(2);
  });
  it("matches branch IDs and quoted names, day, school and tutor together", () => {
    expect(rosterMatcher("ＭＳＢ-２０４８")(row(1))).toBe(true);
    expect(rosterMatcher("MSA 2048")(row(1))).toBe(false);
    expect(rosterMatcher('"Jamie Chan" tue tis ave')(row(1))).toBe(true);
    expect(rosterMatcher('"IS"')(row(1))).toBe(false);
  });
  it("keeps the unpaid filter independent of class dates and excludes waived", () => {
    const unpaid = row(1, { payment_status: "Pending Payment", upcoming: true });
    expect(rosterStatus(unpaid)).toBe("Unpaid");
    expect(rosterStatus({ ...unpaid, upcoming: false })).toBe("Unpaid");
    const late = { ...unpaid, payment_due_date: "2000-01-01" };
    expect(rosterStatus(late)).toBe("Overdue");
    expect(hasUnpaidFees(late)).toBe(true);
    expect(hasUnpaidFees(unpaid)).toBe(true);
    expect(hasUnpaidFees(row(2, { payment_status: "Partially Paid" }))).toBe(true);
    expect(hasUnpaidFees(row(3, { payment_status: "Waived" }))).toBe(false);
  });
  it("combines equivalent times and separates overlapping slots without losing invalid times", () => {
    const grid = weeklyClasses([
      row(1),
      row(2, { assigned_time: "09:00 - 10:30" }),
      row(3, { assigned_time: "10:00 - 11:00" }),
      row(4, { assigned_time: "11:00 - 12:00" }),
      row(5, { assigned_time: "bad" }),
    ]);
    expect(grid.first).toBe(9);
    expect(grid.days[2].map((s) => [s.rows.length, s.column, s.columns])).toEqual([
      [2, 0, 2],
      [1, 1, 2],
      [1, 0, 1],
    ]);
    expect(grid.unscheduled[0].id).toBe(5);
  });
  it("leaves a button in short slots and displays everyone when space permits", () => {
    expect(visibleSlotRows(4, 45)).toBe(0);
    expect(visibleSlotRows(5, 90)).toBe(1);
    expect(visibleSlotRows(2, 90)).toBe(2);
  });
});
