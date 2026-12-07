import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Session } from "@/types";
import SessionsPage from "./page";

const { sessions, params, retry } = vi.hoisted(() => ({
  sessions: { weekly: "ready" as "loading" | "error" | "ready", rows: [] as Session[] },
  params: new URLSearchParams("view=list&date=2026-11-05"),
  retry: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useSearchParams: () => params, useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isGuest: true }) }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "All Locations" }) }));
vi.mock("@/contexts/RoleContext", () => ({ useRole: () => ({ viewMode: "center-view" }) }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/contexts/CommandPaletteContext", () => ({ useCommandPalette: () => ({ isOpen: false }) }));
vi.mock("@/components/homework/HomeworkCountsProvider", () => ({
  HomeworkCountsProvider: ({ children }: { children: React.ReactNode }) => children,
  useHomeworkCounts: () => ({}),
}));
vi.mock("@/components/homework/HomeworkCheckBadge", () => ({ HomeworkCheckBadge: () => null }));
vi.mock("@/components/ui/action-buttons", () => ({ SessionActionButtons: () => null }));
vi.mock("@/components/sessions/SessionDetailPopover", () => ({
  SessionDetailPopover: ({ returnFocusTo }: { returnFocusTo: HTMLElement }) => <div role="dialog" aria-label={returnFocusTo.getAttribute("aria-label") ?? ""} />,
}));
vi.mock("@/components/sessions/WeeklyGridView", () => ({ WeeklyGridView: () => <div>Week grid fixture</div> }));
vi.mock("@/components/sessions/DailyGridView", () => ({ DailyGridView: () => <div>Day grid fixture</div> }));
vi.mock("@/components/sessions/ProposalDetailModal", () => ({ ProposalDetailModal: () => null }));
vi.mock("@/lib/hooks", () => {
  const empty = {};
  return {
    useSessions: (filters: { from_date?: string }) => ({
      data: sessions.rows,
      isLoading: !!filters.from_date && sessions.weekly === "loading",
      error: filters.from_date && sessions.weekly === "error" ? new Error("Week unavailable") : undefined,
      mutate: retry,
    }),
    usePageTitle: () => {},
    useTutors: () => empty,
    useEmploymentOverrun: () => empty,
    useUnlistedLessons: () => empty,
    useProposalsInDateRange: () => empty,
    useProposalsForOriginalSessions: () => empty,
    useNowMinutes: () => 0,
    preloadCurriculumSuggestions: () => {},
  };
});

afterEach(() => {
  sessions.weekly = "ready";
  sessions.rows = [];
  vi.restoreAllMocks();
  retry.mockClear();
  window.history.replaceState({}, "", "/");
});

it("preserves the view switcher and its focus across List, cold Week, errors and calendar results", async () => {
  const { rerender } = render(<SessionsPage />);
  const list = screen.getByRole("button", { name: "List", pressed: true });
  const week = screen.getByRole("button", { name: "Week", pressed: false });

  sessions.weekly = "loading";
  week.focus();
  fireEvent.click(week);
  expect(screen.getByRole("status")).toHaveTextContent("Loading sessions");
  expect(screen.getByRole("button", { name: "Week", pressed: true })).toBe(week);
  expect(week).toHaveFocus();

  sessions.weekly = "error";
  rerender(<SessionsPage />);
  expect(screen.getByText(/Week unavailable/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Week", pressed: true })).toBe(week);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();

  sessions.weekly = "ready";
  rerender(<SessionsPage />);
  expect(await screen.findByText("Week grid fixture")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Week", pressed: true })).toBe(week);

  fireEvent.click(screen.getByRole("button", { name: "Day" }));
  expect(await screen.findByText("Day grid fixture")).toBeInTheDocument();
  fireEvent.click(list);
  expect(screen.getByRole("button", { name: "List", pressed: true })).toBe(list);
});

it("supports J/K and lets Enter and Space operate the focused disclosure, checkbox or session button", async () => {
  const user = userEvent.setup();
  sessions.rows = [1, 2].map(id => ({
    id, student_id: id, student_name: `Student ${id}`, tutor_id: 1, tutor_name: "Tutor",
    session_date: "2026-11-05", time_slot: "14:00 - 15:00", session_status: "Scheduled", enrollment_payment_status: "Paid",
  } as Session));
  const { container } = render(<SessionsPage />);
  Object.defineProperty(container.querySelector('[data-native-scroll="sessions-list"]'), "scrollTo", { value: vi.fn() });

  const opener = screen.getByRole("button", { name: "Open session for Student 1" });
  const toggle = screen.getByRole("button", { name: "14:00 - 15:00", expanded: true });
  const checkbox = screen.getByRole("checkbox", { name: "Select session for Student 2" });
  await user.keyboard("j");
  expect(opener.closest("[data-native-session-row]")).toHaveFocus();
  await user.keyboard("k");
  expect(checkbox.closest("[data-native-session-row]")).toHaveFocus();

  checkbox.focus();
  await user.keyboard(" ");
  expect(checkbox).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Select all sessions in 14:00 - 15:00" })).toBePartiallyChecked();

  toggle.focus();
  await user.keyboard("{Enter}");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toHaveAttribute("inert");
  await user.keyboard("{Enter}");
  expect(toggle).toHaveAttribute("aria-expanded", "true");

  screen.getByRole("button", { name: "Open session for Student 1" }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "Open session for Student 1" })).toBeInTheDocument();
});
