import type { RosterEnrollment } from "@/types";
import { DAY_NAME_TO_INDEX } from "@/lib/constants";
import { parseTimeRange, normaliseTimeSlot } from "@/lib/time-slots";
import { timeToMinutes } from "@/lib/calendar-utils";

export const groupLabels = {
  day: "Day",
  time_slot: "Time",
  grade_lang: "Grade",
  school: "School",
  payment_status: "Payment",
  tutor: "Tutor",
};
export type GroupOption = keyof typeof groupLabels;
export type SortOption = "name" | "student_id";
export type SortDirection = "asc" | "desc";

export function rosterStatus(row: RosterEnrollment) {
  if (row.payment_status === "Pending Payment") return row.upcoming ? "Unpaid" : "Overdue";
  if (row.payment_status === "Partially Paid") return "Partially paid";
  return row.payment_status;
}

export function hasUnpaidFees(row: RosterEnrollment) {
  return ["Overdue", "Unpaid", "Partially paid"].includes(rosterStatus(row));
}

export function studentCount(rows: RosterEnrollment[]) {
  return new Set(rows.map((row) => row.student_id)).size;
}

export function parseStudentSearch(input: string) {
  const term = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  const code = /^(MSA|MSB) ?-? ?(\d+)$/i.exec(term);
  return { lookup: code?.[2] ?? term, idBranch: code?.[1].toUpperCase() };
}

// Helper to escape special regex characters
const escapeRegex = (str: string): string => {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

// Multi-term AND search with quoted phrase support
// - Unquoted terms: partial match (e.g., "IS" matches "TIS", "Iris")
// - Quoted terms: exact word match (e.g., "IS" only matches "IS")
export function rosterMatcher(input: string) {
  const { lookup: searchTerm, idBranch } = parseStudentSearch(input);
  if (idBranch)
    return (row: RosterEnrollment) => row.home_location === idBranch && row.school_student_id === searchTerm;

  // Parse search term: extract quoted phrases and unquoted terms
  // Regex captures: "double quoted" | 'single quoted' | unquoted-word
  const tokenRegex = /"([^"]+)"|'([^']+)'|(\S+)/g;
  const terms: { text: string; exact: boolean }[] = [];

  let match;
  while ((match = tokenRegex.exec(searchTerm)) !== null) {
    const text = (match[1] || match[2] || match[3]).toLowerCase();
    const exact = !!(match[1] || match[2]); // true if quoted
    terms.push({ text, exact });
  }

  return (enrollment: RosterEnrollment) => {
    // Build searchable text from all fields
    const searchableText = [
      enrollment.student_name,
      enrollment.tutor_name,
      enrollment.school_student_id,
      enrollment.school,
      `${enrollment.grade || ""}${enrollment.lang_stream || ""}`,
      enrollment.assigned_day,
      enrollment.assigned_time,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    // ALL terms must match
    return terms.every(({ text, exact }) => {
      if (exact) {
        // Word boundary match: \b ensures whole word
        const regex = new RegExp(`\\b${escapeRegex(text)}\\b`, "i");
        return regex.test(searchableText);
      } else {
        // Partial match (current behavior)
        return searchableText.includes(text);
      }
    });
  };
}

// Group sorting priority
const GROUP_SORT_ORDER: Record<string, Record<string, number>> = {
  payment_status: {
    Overdue: 0,
    Unpaid: 1,
    "Partially paid": 2,
    Paid: 3,
    "": 99,
  },
  day: {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Unscheduled: 99,
  },
};

// Generate group key for an enrollment based on active groups
// Exported for use in MyStudentsWeeklyGrid for group filtering
export const getGroupKey = (enrollment: RosterEnrollment, activeGroups: GroupOption[]): string => {
  const parts: string[] = [];

  for (const group of activeGroups) {
    switch (group) {
      case "payment_status":
        parts.push(rosterStatus(enrollment));
        break;
      case "grade_lang":
        parts.push(`${enrollment.grade || ""}${enrollment.lang_stream || ""}`);
        break;
      case "school":
        parts.push(enrollment.school || "Unknown");
        break;
      case "day":
        // Normalize day name to short form
        const dayName = enrollment.assigned_day || "Unscheduled";
        const dayIndex = DAY_NAME_TO_INDEX[dayName];
        const normalizedDay =
          dayIndex !== undefined ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dayIndex] : "Unscheduled";
        parts.push(normalizedDay);
        break;
      case "time_slot":
        parts.push(normaliseTimeSlot(enrollment.assigned_time || "") || "Unscheduled");
        break;
      case "tutor":
        parts.push(enrollment.tutor_name || "Unknown");
        break;
    }
  }

  return parts.join("|") || "all";
};

// Generate display label for a group
export const getGroupLabel = (groupKey: string): string => {
  if (groupKey === "all" || !groupKey) return "";
  const parts = groupKey.split("|");
  return parts.join(" › ");
};

// Compare group keys for sorting
export const compareGroupKeys = (keyA: string, keyB: string, activeGroups: GroupOption[]): number => {
  const partsA = keyA.split("|");
  const partsB = keyB.split("|");

  for (let i = 0; i < activeGroups.length; i++) {
    const group = activeGroups[i];
    const valA = partsA[i] || "";
    const valB = partsB[i] || "";

    const order = GROUP_SORT_ORDER[group];
    if (order) {
      const orderA = order[valA] ?? 50;
      const orderB = order[valB] ?? 50;
      if (orderA !== orderB) return orderA - orderB;
    } else {
      // Alphabetical for grade_lang, school
      const cmp = valA.localeCompare(valB);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
};

export function organiseClasses(
  rows: RosterEnrollment[],
  options: GroupOption[],
  sort: SortOption,
  direction: SortDirection,
) {
  const groups = new Map<string, RosterEnrollment[]>();
  for (const row of rows) {
    const key = getGroupKey(row, options);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const field = sort === "name" ? "student_name" : "school_student_id";
  for (const group of groups.values()) {
    group.sort((a, b) => {
      const compare = (a[field] ?? "").localeCompare(b[field] ?? "");
      return compare * (direction === "asc" ? 1 : -1) || a.id - b.id;
    });
  }
  return [...groups.entries()].sort(([a], [b]) => compareGroupKeys(a, b, options));
}

export type ClassSlot = {
  key: string;
  start: number;
  end: number;
  rows: RosterEnrollment[];
  column: number;
  columns: number;
};

// Each set of overlapping times shares a column count. Classes with the
// same hours stay together, even if their stored times have different spacing.
function arrangeDay(slots: ClassSlot[]) {
  slots.sort((a, b) => a.start - b.start || a.end - b.end);
  let block: ClassSlot[] = [];
  let ends: number[] = [];
  let until = -1;
  for (const slot of slots) {
    if (slot.start >= until) {
      block = [];
      ends = [];
    }
    const free = ends.findIndex((end) => end <= slot.start);
    slot.column = free < 0 ? ends.length : free;
    ends[slot.column] = slot.end;
    until = Math.max(until, slot.end);
    block.push(slot);
    for (const item of block) item.columns = ends.length;
  }
  return slots;
}

export function weeklyClasses(rows: RosterEnrollment[]) {
  const days = Array.from({ length: 7 }, () => new Map<string, ClassSlot>());
  const unscheduled: RosterEnrollment[] = [];
  let first = 10,
    last = 20;
  for (const row of rows) {
    const day = DAY_NAME_TO_INDEX[row.assigned_day ?? ""];
    const time = parseTimeRange(row.assigned_time ?? "");
    if (!time || !days[day]) {
      unscheduled.push(row);
      continue;
    }
    const start = timeToMinutes(time.start),
      end = timeToMinutes(time.end);
    first = Math.min(first, Math.floor(start / 60));
    last = Math.max(last, Math.ceil(end / 60));
    const key = day + "-" + start + "-" + end;
    const slot = days[day].get(key);
    if (slot) slot.rows.push(row);
    else days[day].set(key, { key, start, end, rows: [row], column: 0, columns: 1 });
  }
  return { days: days.map((day) => arrangeDay([...day.values()])), unscheduled, first, last };
}

export function visibleSlotRows(total: number, height: number) {
  if (total <= Math.max(1, Math.floor((height - 2) / 34))) return total;
  // Reserve room for a separate, clickable count below the names.
  return Math.max(0, Math.floor((height - 32) / 34));
}
