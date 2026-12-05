"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { searchAnswerFile, type AnswerSearchResult } from "@/lib/answer-file-utils";

// A long list of worksheets should not start every lookup at once.
const queue: Array<() => void> = [];
let running = 0;
function drain() {
  while (running < 2 && queue.length) queue.shift()!();
}
function lookup(source: string, signal: AbortSignal): Promise<AnswerSearchResult | null> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      const index = queue.indexOf(start);
      if (index >= 0) { queue.splice(index, 1); reject(signal.reason); }
    };
    const start = async () => {
      running++;
      try {
        signal.throwIfAborted();
        resolve(await searchAnswerFile(source, signal));
      } catch (error) { reject(error); }
      finally { signal.removeEventListener("abort", abort); running--; drain(); }
    };
    signal.addEventListener("abort", abort, { once: true });
    queue.push(start);
    drain();
  });
}

type SearchState = "idle" | "searching" | "found" | "not_found" | "error";
export function useExerciseAnswerSearch({ source, answerPath, autoSearch, readOnly, onFound }: {
  source: string;
  answerPath: string;
  autoSearch: boolean;
  readOnly: boolean;
  onFound: (answer: AnswerSearchResult, manual: boolean) => void;
}) {
  const latest = useRef({ source, answerPath, autoSearch, readOnly, onFound });
  latest.current = { source, answerPath, autoSearch, readOnly, onFound };
  const [result, setResult] = useState<{ source: string; state: SearchState }>({ source: "", state: "idle" });
  const attempted = useRef<string | null>(null);
  const suppressed = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const search = useCallback(async (manual = true) => {
    const original = latest.current;
    if (!original.source || original.readOnly) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    attempted.current = original.source;
    setResult({ source: original.source, state: "searching" });
    try {
      const answer = await lookup(original.source, controller.signal);
      const current = latest.current;
      if (controller.signal.aborted || current.source !== original.source || current.answerPath || current.readOnly || (!manual && !current.autoSearch)) return;
      setResult({ source: original.source, state: answer ? "found" : "not_found" });
      if (answer) current.onFound(answer, manual);
    } catch {
      if (!controller.signal.aborted) setResult({ source: original.source, state: "error" });
    }
  }, []);

  useEffect(() => {
    if (!autoSearch || readOnly || answerPath || /^https?:\/\//i.test(source) || !/\.pdf["']?$/i.test(source.trim()) || attempted.current === source || suppressed.current === source) return;
    const timer = setTimeout(() => { void search(false); }, 500);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [source, answerPath, autoSearch, readOnly, search]);

  useEffect(() => () => {
    request.current?.abort();
    attempted.current = null;
  }, [source, answerPath, autoSearch, readOnly]);

  const suppressAuto = useCallback(() => {
    suppressed.current = latest.current.source;
    request.current?.abort();
  }, []);

  return { searchState: result.source === source ? result.state : "idle" as SearchState, search, suppressAuto };
}
