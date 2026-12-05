"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getDisplayName } from "@/lib/exercise-utils";

/** Confirm each pick in place so tutors can keep choosing without losing their position. */
export function useExerciseAddFeedback(onAdd: (path: string, answerPath?: string) => void) {
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => { pending.forEach(clearTimeout); };
  }, []);
  const add = useCallback((path: string, answerPath?: string) => {
    if (answerPath === undefined) onAdd(path);
    else onAdd(path, answerPath);
    setAdded(previous => new Set(previous).add(path));
    setAnnouncement(`Added ${getDisplayName(path)} to exercises.`);
    clearTimeout(timers.current.get(path));
    timers.current.set(path, setTimeout(() => {
      timers.current.delete(path);
      setAdded(previous => { const next = new Set(previous); next.delete(path); return next; });
    }, 1800));
  }, [onAdd]);
  return { add, added, announcement };
}
