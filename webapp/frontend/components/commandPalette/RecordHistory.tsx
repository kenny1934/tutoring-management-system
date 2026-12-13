"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useLocation } from "@/contexts/LocationContext";
import type { Enrollment, Session, Student } from "@/types";
import { formatSearchDate } from "./search-result-labels";

type Viewed = { type: "student"; data: Student } | { type: "session"; data: Session } | { type: "enrollment"; data: Enrollment };
type Visit = {
  type: Viewed["type"];
  id: number;
  title: string;
  subtitle: string;
  studentId: number;
  studentName?: string;
  at: number;
};

function describe(record: Viewed): Visit {
  const { id, student_name, school_student_id } = record.data;
  const detail = record.type === "student" ? ["Student", school_student_id, record.data.grade]
    : record.type === "session" ? ["Session", formatSearchDate(record.data.session_date), record.data.time_slot]
    : ["Enrolment", record.data.assigned_day, record.data.assigned_time, formatSearchDate(record.data.first_lesson_date)];
  return {
    type: record.type, id, at: Date.now(), title: student_name || school_student_id || `${detail[0]} ${id}`,
    subtitle: detail.filter(Boolean).join(" · "), studentName: student_name,
    studentId: record.type === "student" ? id : record.data.student_id,
  };
}

const empty: Visit[] = [];
type Snapshot = { scope: string; visits: Visit[]; page?: Visit };
const History = createContext<{ visits: Visit[]; page?: Visit; clear: () => void }>({ visits: empty, clear: () => {} });
const Remember = createContext<((record: Viewed, page: boolean) => void) | null>(null);
export const useRecordHistory = () => useContext(History);

// Only keep display labels in memory. A change of staff identity or centre
// discards them without remounting the page or losing an in-progress edit.
export function RecordHistoryProvider({ children }: { children: ReactNode }) {
  const { user, effectiveRole, isImpersonating, impersonatedTutor } = useAuth();
  const { selectedLocation } = useLocation();
  const scope = JSON.stringify([user?.id, effectiveRole, isImpersonating, impersonatedTutor?.id, selectedLocation]);
  const [state, setState] = useState<Snapshot>({ scope, visits: empty });
  if (state.scope !== scope) setState({ scope, visits: empty });
  const remember = useCallback((record: Viewed, page: boolean) => {
    const visit = describe(record);
    setState(previous => previous.scope !== scope ? previous : {
      scope, page: page ? visit : previous.page,
      visits: [visit, ...previous.visits.filter(v => v.type !== visit.type || v.id !== visit.id)].slice(0, 5),
    });
  }, [scope]);
  return <Remember.Provider value={user ? remember : null}>
    <History.Provider value={{ visits: state.visits, page: state.page, clear: () => setState(prev => ({ ...prev, visits: empty })) }}>
      {children}
    </History.Provider>
  </Remember.Provider>;
}

// Only a successfully opened detail counts. Hover previews and background
// refreshes should never move a record to the front of the list.
export function useRecordVisit(record: Viewed | null, source: "page" | "palette" = "page") {
  const remember = useContext(Remember);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!record || !remember) return;
    const key = record.type + record.data.id;
    if (last.current === key) return;
    last.current = key;
    remember(record, source === "page");
  }, [record, remember, source]);
}
