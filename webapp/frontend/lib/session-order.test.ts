import { describe, expect, it } from "vitest";
import { compareSessionChronology } from "./session-order";

describe("session chronology", () => {
  const early = { id: 1, session_date: "2026-12-08", time_slot: "15:00 - 16:30" };
  const late = { id: 2, session_date: "2026-12-08", time_slot: "16:45 - 18:15" };
  const nextWeek = { id: 3, session_date: "2026-12-15", time_slot: "9:00-10:30" };

  it("orders same-day lessons consistently regardless of API order", () => {
    for (const input of [[early, late, nextWeek], [nextWeek, late, early]]) {
      expect([...input].sort(compareSessionChronology)).toEqual([early, late, nextWeek]);
      expect([...input].sort((a, b) => compareSessionChronology(b, a))).toEqual([nextWeek, late, early]);
    }
  });

  it("compares single-digit legacy hours numerically", () => {
    const morning = { ...early, time_slot: "9:00-10:30" };
    expect(compareSessionChronology(morning, early)).toBeLessThan(0);
  });

  it("breaks identical slot ties by ID, including missing or legacy times", () => {
    for (const time_slot of ["15:00-16:30", "Various", null, undefined]) {
      expect(compareSessionChronology({ ...early, time_slot }, { ...late, time_slot })).toBeLessThan(0);
    }
  });
});
