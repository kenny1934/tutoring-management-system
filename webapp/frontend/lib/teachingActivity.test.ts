import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { recordFeatureEvents } from "@/lib/api";
import { useDailyActivity, useFeatureVisit } from "./teachingActivity";

vi.mock("@/lib/api", () => ({ recordFeatureEvents: vi.fn() }));

it("only sends categories on a new visit or re-entry", () => {
  const { rerender } = renderHook((id: number | null) => useFeatureVisit("student.profile", id), { initialProps: 3 as number | null });
  rerender(3);
  rerender(4);
  rerender(null);
  rerender(4);
  expect(recordFeatureEvents).toHaveBeenCalledTimes(3);
  expect(recordFeatureEvents).toHaveBeenCalledWith([{ event_key: "student.profile" }]);
});

it("counts a foreground return across Hong Kong midnight once", () => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-14T15:59:00Z"));
    renderHook(() => useDailyActivity(8));
    document.dispatchEvent(new Event("keydown"));
    expect(recordFeatureEvents).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-14T16:01:00Z"));
    document.dispatchEvent(new Event("pointerdown"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(recordFeatureEvents).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
