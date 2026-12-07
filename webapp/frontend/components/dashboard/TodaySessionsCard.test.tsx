import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/types";
import { TodaySessionsCard } from "./TodaySessionsCard";

const fixture = vi.hoisted(() => ({
  sessions: [] as Session[],
  minute: 14 * 60 + 30,
  phone: false,
  error: undefined as Error | undefined,
  retry: vi.fn(),
}));

vi.mock("@/lib/hooks", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/hooks")>(),
  useSessions: () => ({ data: fixture.sessions, isLoading: false, error: fixture.error, mutate: fixture.retry }),
  useProposalsInDateRange: () => ({}),
  useNowMinutes: () => fixture.minute,
}));
vi.mock("next/navigation", async importOriginal => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useRouter: () => ({ prefetch: () => {} }),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isReadOnly: true }) }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "All Locations" }) }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: () => {} }) }));
vi.mock("@/hooks/usePopoverSheet", async importOriginal => ({
  ...await importOriginal<typeof import("@/hooks/usePopoverSheet")>(),
  useAsSheet: () => fixture.phone,
}));
vi.mock("@/lib/hooks/useSummerPreGradeWindow", () => ({ useSummerPreGradeWindow: () => false }));
vi.mock("@/components/ui/action-buttons", () => ({ SessionActionButtons: () => null }));
vi.mock("@/components/homework/HomeworkCountsProvider", () => ({
  HomeworkCountsProvider: ({ children }: { children: React.ReactNode }) => children,
  useHomeworkCounts: () => ({}),
}));
vi.mock("@/components/homework/HomeworkCheckBadge", () => ({ HomeworkCheckBadge: () => null }));

function session(id: number, time_slot: string, fields: Partial<Session> = {}): Session {
  return {
    id,
    student_id: id,
    student_name: `Student ${id}`,
    tutor_id: 1,
    tutor_name: "Example Tutor",
    session_date: "2026-12-07",
    time_slot,
    session_status: "Scheduled",
    enrollment_payment_status: "Paid",
    ...fields,
  } as Session;
}

beforeEach(() => {
  fixture.minute = 14 * 60 + 30;
  fixture.phone = false;
  fixture.error = undefined;
  fixture.sessions = [
    session(1, "12:00 - 13:00"),
    session(2, "13:00 - 14:00", { session_status: "Attended" }),
    session(3, "14:00 - 15:00"),
    session(4, "15:00 - 16:00", { session_status: "Cancelled" }),
    session(5, "16:00 - 17:00", { enrollment_payment_status: "Cancelled" }),
    session(6, "17:00 - 18:00", { tutor_id: 2 }),
  ];
  vi.stubGlobal("CSS", { escape: (value: string) => value });
});

afterEach(() => vi.unstubAllGlobals());

describe("Today’s sessions Now indicator", () => {
  it("marks the current slot in the scrolling list", () => {
    render(<TodaySessionsCard />);
    const now = screen.getByText("Now");

    expect(now.closest("[data-slot]")).toHaveAttribute("data-slot", "14:00 - 15:00");
    expect(now.closest("[data-native-scroll]")).toHaveAttribute("data-native-scroll", "dashboard-sessions");
    expect(screen.queryByRole("button", { name: /Go to (current|next) slot/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select session for Student 3", pressed: false })).toBeInTheDocument();
  });

  it("marks the time before the next slot during a gap and clears it after the final slot", () => {
    fixture.sessions = fixture.sessions.filter(lesson => lesson.id !== 3);
    const { rerender } = render(<TodaySessionsCard />);

    expect(screen.queryByText("Now")).not.toBeInTheDocument();
    expect(screen.getByText("14:30").closest("[data-slot]")).toHaveAttribute("data-slot", "15:00 - 16:00");

    fixture.minute = 18 * 60;
    rerender(<TodaySessionsCard />);
    expect(screen.queryByText("18:00", { exact: true })).not.toBeInTheDocument();
  });

  it("keeps the earlier unmarked count and expansion on phones", () => {
    fixture.phone = true;
    render(<TodaySessionsCard isMobile />);
    const earlier = screen.getByRole("button", { name: /2 earlier lessons.*1 not marked yet/i });
    expect(earlier).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("12:00 - 13:00")).not.toBeInTheDocument();
    fireEvent.click(earlier);
    expect(earlier).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("12:00 - 13:00")).toBeInTheDocument();
  });
});
