import { describe, expect, it } from "vitest";
import { contactStatusForDate, daysBetween } from "./student-record-dates";

describe("student record dates", () => {
  it("uses school calendar days across midnight and year boundaries", () => {
    expect(daysBetween("2026-12-31T23:59", "2027-01-01T00:01")).toBe(1);
    expect(daysBetween("2026-12-31T23:59", "2026-12-31")).toBe(0);
  });

  it("uses inclusive branch thresholds, even for a late evening contact", () => {
    const settings = { contact_recent_days: 7, contact_warning_days: 14 };
    const status = (now: string) => contactStatusForDate("2026-12-01T23:15", now, settings);
    expect(status("2026-12-08")).toBe("Recent");
    expect(status("2026-12-09")).toBe("Been a While");
    expect(status("2026-12-15")).toBe("Been a While");
    expect(status("2026-12-16")).toBe("Contact Needed");
  });

  it("distinguishes missing history from pending branch settings", () => {
    expect(contactStatusForDate(undefined, "2026-12-30")).toBe("Never Contacted");
    expect(contactStatusForDate("2026-12-01", "2026-12-30")).toBeUndefined();
  });
});
