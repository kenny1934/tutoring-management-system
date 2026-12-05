import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useExerciseAddFeedback } from "./useExerciseAddFeedback";

afterEach(() => { cleanup(); vi.useRealTimers(); });
it("confirms several picks independently while retaining their paths and answer keys", () => {
  vi.useFakeTimers();
  const add = vi.fn();
  const { result } = renderHook(() => useExerciseAddFeedback(add));
  act(() => result.current.add("First.pdf", "First_ANS.pdf"));
  act(() => vi.advanceTimersByTime(900));
  act(() => result.current.add("Second.pdf"));
  expect(add.mock.calls).toEqual([["First.pdf", "First_ANS.pdf"], ["Second.pdf"]]);
  expect(result.current.added.size).toBe(2);
  act(() => vi.advanceTimersByTime(900));
  expect(result.current.added.has("First.pdf")).toBe(false);
  expect(result.current.added.has("Second.pdf")).toBe(true);
  expect(result.current.announcement).toBe("Added Second to exercises.");
});
it("lets an intentional repeated pick refresh its own acknowledgement", () => {
  vi.useFakeTimers();
  const add = vi.fn();
  const { result } = renderHook(() => useExerciseAddFeedback(add));
  act(() => result.current.add("Same.pdf"));
  act(() => vi.advanceTimersByTime(1200));
  act(() => result.current.add("Same.pdf"));
  act(() => vi.advanceTimersByTime(700));
  expect(result.current.added.has("Same.pdf")).toBe(true);
  expect(add).toHaveBeenCalledTimes(2);
});
