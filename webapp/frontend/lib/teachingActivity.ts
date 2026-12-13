import { useEffect, useRef } from "react";
import { recordFeatureEvents } from "@/lib/api";

type Visit = "lesson.open" | "student.profile" | "report.generated" | "courseware.preview";

// The identity stays local. Revalidation and Strict Mode effects should
// never send a second visit while the same record remains on screen.
export function useFeatureVisit(event: Visit, identity: number | null) {
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (identity === null) {
      last.current = null;
      return;
    }
    const visible = () => {
      if (document.hidden || last.current === identity) return;
      last.current = identity;
      recordFeatureEvents([{ event_key: event }]);
    };
    visible();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [event, identity]);
}

const hkDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hong_Kong" });

export function useDailyActivity(userId?: number) {
  useEffect(() => {
    if (!userId) return;
    let last = "";
    const visit = () => {
      if (document.hidden) return;
      const today = hkDay.format(new Date());
      if (last === today) return;
      last = today;
      recordFeatureEvents([{ event_key: "staff.active" }]);
    };
    visit();
    // An already-open tab can cross midnight. Only count it again on use.
    document.addEventListener("visibilitychange", visit);
    document.addEventListener("pointerdown", visit, true);
    document.addEventListener("keydown", visit, true);
    return () => {
      document.removeEventListener("visibilitychange", visit);
      document.removeEventListener("pointerdown", visit, true);
      document.removeEventListener("keydown", visit, true);
    };
  }, [userId]);
}
