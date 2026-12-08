import { parseTimeRange } from "./time-slots";

type DatedSession = {
  id: number;
  session_date: string;
  time_slot?: string | null;
};

/** Compare the full lesson time, with a stable order for identical slots. */
export function compareSessionChronology(a: DatedSession, b: DatedSession): number {
  const dateOrder = a.session_date.localeCompare(b.session_date);
  if (dateOrder) return dateOrder;
  const startA = parseTimeRange(a.time_slot ?? "")?.start ?? "";
  const startB = parseTimeRange(b.time_slot ?? "")?.start ?? "";
  return startA.localeCompare(startB) || a.id - b.id;
}
