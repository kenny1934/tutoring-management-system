import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchAnswerFile, type AnswerSearchResult } from "@/lib/answer-file-utils";
import { createExercise } from "@/lib/exercise-utils";
import { fillExerciseAnswer } from "./exercise-answer-fill";
import { useExerciseAnswerSearch } from "./useExerciseAnswerSearch";

vi.mock("@/lib/answer-file-utils", () => ({ searchAnswerFile: vi.fn() }));
const found: AnswerSearchResult = { path: "[Center]\\ANS\\Worksheet_ANS.pdf", source: "mckb" };
const options = { source: "[Center]\\Worksheet.pdf", answerPath: "", autoSearch: true, readOnly: false, onFound: vi.fn() };
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); vi.mocked(searchAnswerFile).mockResolvedValue(null); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });

describe("automatic answer lookup", () => {
  it("debounces a worksheet source and fills it without requesting row expansion", async () => {
    vi.mocked(searchAnswerFile).mockResolvedValue(found);
    const { result } = renderHook(() => useExerciseAnswerSearch(options));
    expect(searchAnswerFile).not.toHaveBeenCalled();
    await advance();
    expect(options.onFound).toHaveBeenCalledWith(found, false);
    expect(result.current.searchState).toBe("found");
  });

  it.each([
    { answerPath: "Chosen.pdf" }, { readOnly: true }, { autoSearch: false },
    { source: "[Center]\\Still typing" }, { source: "https://example.com/file.pdf" },
  ])("does not auto-search an ineligible or manually answered row: %j", async (overrides) => {
    renderHook(() => useExerciseAnswerSearch({ ...options, ...overrides }));
    await advance();
    expect(searchAnswerFile).not.toHaveBeenCalled();
  });

  it("discards an old source result and cancels it when the source changes", async () => {
    let finish!: (answer: AnswerSearchResult | null) => void;
    vi.mocked(searchAnswerFile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { rerender } = renderHook(({ source }) => useExerciseAnswerSearch({ ...options, source }), { initialProps: { source: options.source } });
    await advance();
    const signal = vi.mocked(searchAnswerFile).mock.calls[0][1]!;
    rerender({ source: "[Center]\\Changed.pdf" });
    expect(signal.aborted).toBe(true);
    await act(async () => { finish(found); });
    expect(options.onFound).not.toHaveBeenCalled();
    await advance();
    expect(searchAnswerFile).toHaveBeenLastCalledWith("[Center]\\Changed.pdf", expect.any(AbortSignal));
  });

  it("preserves an answer chosen while a lookup is running", async () => {
    let finish!: (answer: AnswerSearchResult) => void;
    vi.mocked(searchAnswerFile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { rerender } = renderHook(({ answerPath }) => useExerciseAnswerSearch({ ...options, answerPath }), { initialProps: { answerPath: "" } });
    await advance();
    rerender({ answerPath: "Manual answer.pdf" });
    await act(async () => { finish(found); });
    expect(options.onFound).not.toHaveBeenCalled();
  });

  it("searches again if a source is changed and then restored before the next debounce", async () => {
    let finish!: (answer: AnswerSearchResult) => void;
    vi.mocked(searchAnswerFile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { rerender } = renderHook(({ source }) => useExerciseAnswerSearch({ ...options, source }), { initialProps: { source: options.source } });
    await advance();
    rerender({ source: "Temporary.pdf" });
    rerender({ source: options.source });
    await advance();
    expect(searchAnswerFile).toHaveBeenCalledTimes(2);
    await act(async () => { finish(found); });
    expect(options.onFound).not.toHaveBeenCalled();
  });

  it("honours an intentional clear but permits an explicit search afterwards", async () => {
    const { result, rerender } = renderHook(({ answerPath }) => useExerciseAnswerSearch({ ...options, answerPath }), { initialProps: { answerPath: "Chosen.pdf" } });
    act(() => result.current.suppressAuto());
    rerender({ answerPath: "" });
    await advance();
    expect(searchAnswerFile).not.toHaveBeenCalled();
    vi.mocked(searchAnswerFile).mockResolvedValue(found);
    await act(async () => { await result.current.search(); });
    expect(options.onFound).toHaveBeenCalledWith(found, true);
  });

  it("keeps missing and failed results retryable without repeated background requests", async () => {
    const { result, rerender } = renderHook(() => useExerciseAnswerSearch(options));
    await advance();
    expect(result.current.searchState).toBe("not_found");
    rerender(); await advance();
    expect(searchAnswerFile).toHaveBeenCalledTimes(1);
    vi.mocked(searchAnswerFile).mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await result.current.search(); });
    expect(result.current.searchState).toBe("error");
    expect(options.onFound).not.toHaveBeenCalled();
  });

  it("limits concurrent row lookups to two", async () => {
    const finishes: Array<(answer: AnswerSearchResult | null) => void> = [];
    vi.mocked(searchAnswerFile).mockImplementation(() => new Promise(resolve => { finishes.push(resolve); }));
    renderHook(() => {
      useExerciseAnswerSearch({ ...options, source: "One.pdf" });
      useExerciseAnswerSearch({ ...options, source: "Two.pdf" });
      useExerciseAnswerSearch({ ...options, source: "Three.pdf" });
    });
    await advance();
    expect(searchAnswerFile).toHaveBeenCalledTimes(2);
    await act(async () => { finishes[0](null); });
    expect(searchAnswerFile).toHaveBeenCalledTimes(3);
    await act(async () => { finishes[1](null); finishes[2](null); });
  });
});

it("applies answers by row identity and preserves custom answer pages", () => {
  const row = { ...createExercise("CW", options.source), page_start: "4", page_end: "6" };
  const filled = fillExerciseAnswer([row], row.clientId, options.source, found.path)[0];
  expect(filled).toMatchObject({ answer_pdf_name: found.path, answer_page_start: "4", answer_page_end: "6" });
  const manual = { ...row, answer_page_mode: "custom" as const, answer_complex_pages: "2,5" };
  expect(fillExerciseAnswer([manual], manual.clientId, options.source, found.path)[0]).toMatchObject({ answer_page_mode: "custom", answer_complex_pages: "2,5" });
  expect(fillExerciseAnswer([filled], row.clientId, options.source, "Other.pdf")[0]).toBe(filled);
  expect(fillExerciseAnswer([row], row.clientId, "Changed.pdf", found.path)[0]).toBe(row);
});
