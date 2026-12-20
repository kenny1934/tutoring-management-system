import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDailyActivity, useFeatureVisit } from "./teachingActivity";

afterEach(() => vi.unstubAllGlobals());

function observeRequests() {
  const requests = vi.fn().mockImplementation(async () => Response.json({ recorded: 1 }));
  vi.stubGlobal("fetch", requests);
  return requests;
}

it("records one activity event on a normal signed-in visit", () => {
  const requests = observeRequests();
  renderHook(() => useDailyActivity(4));
  expect(requests).toHaveBeenCalledTimes(1);
  expect(requests).toHaveBeenCalledWith(expect.stringMatching(/\/events$/), expect.objectContaining({
    method: "POST", body: JSON.stringify({ events: [{ event_key: "staff.active" }] }),
  }));
});

it("does not send analytics from the read-only demo verifier", () => {
  vi.stubGlobal("__CSM_READ_ONLY_CHECK__", true);
  const requests = observeRequests();
  renderHook(() => useDailyActivity(4));
  renderHook(() => useFeatureVisit("student.profile", 8));
  renderHook(() => useFeatureVisit("lesson.open", 9));
  expect(requests).not.toHaveBeenCalled();
});
