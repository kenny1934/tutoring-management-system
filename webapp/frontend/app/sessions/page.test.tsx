import { act, fireEvent, render, screen } from "@testing-library/react";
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
  SessionDetailPopover: ({ returnFocusTo, dockTarget, session, onClose }: { onClose: () => void; returnFocusTo: HTMLElement; dockTarget?: HTMLElement; session: Session }) => <div role={dockTarget ? "region" : "dialog"} aria-label={dockTarget ? "Session details" : returnFocusTo.getAttribute("aria-label") ?? ""}>{session.student_name}<button onClick={onClose}>Close details</button></div>,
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
  vi.unstubAllGlobals();
  localStorage.removeItem("sessions-workspace");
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
  expect(await screen.findByRole("dialog", { name: "Open session for Student 1" })).toBeInTheDocument();
});

it("keeps selection, row identity and keyboard navigation while docking and changing columns", async () => {
  let width = 4864;
  const resizeCallbacks = new Set<() => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resizeCallbacks.add(callback); }
    observe() {} disconnect() {} unobserve() {}
  });
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-session-workspace") ? { ...measure.call(this), width } as DOMRect : measure.call(this);
  });
  sessions.rows = [1, 2, 3, 4].map(id => ({
    id, student_id: id, student_name: `Student ${id}`, tutor_id: id <= 2 ? 1 : 2, tutor_name: id <= 2 ? "Tutor One" : "Tutor Two",
    session_date: "2026-11-05", time_slot: "14:00 - 15:00", session_status: "Scheduled", enrollment_payment_status: "Paid",
  } as Session));
  const user = userEvent.setup();
  const { container } = render(<SessionsPage />);
  Object.defineProperty(container.querySelector('[data-native-scroll="sessions-list"]'), "scrollTo", { value: vi.fn() });
  const opener = screen.getByRole("button", { name: "Open session for Student 1" });
  const checkbox = screen.getByRole("checkbox", { name: "Select session for Student 1" });
  await user.click(checkbox);
  await user.click(opener);
  expect(await screen.findByRole("region", { name: "Session details" })).toHaveTextContent("Student 1");
  expect(screen.getByRole("heading", { name: "Tutor One" })).toBeInTheDocument();
  await user.keyboard("j");
  expect(screen.getByRole("region", { name: "Session details" })).toHaveTextContent("Student 2");
  await user.click(screen.getByRole("button", { name: "Tutor columns", pressed: true }));
  expect(screen.queryByRole("heading", { name: "Tutor One" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open session for Student 1" })).toBe(opener);
  expect(checkbox).toBeChecked();
  const resizer = screen.getByRole("separator", { name: "Resize session details" });
  resizer.focus();
  await user.keyboard("{End}");
  expect(resizer).toHaveAttribute("aria-valuenow", "640");
  await user.keyboard("{Home}");
  expect(resizer).toHaveAttribute("aria-valuenow", "480");
  act(() => { width = 1100; resizeCallbacks.forEach(callback => callback()); });
  expect(screen.queryByRole("complementary", { name: "Session details pane" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open session for Student 1" })).toBe(opener);
  expect(checkbox).toBeChecked();
  expect(screen.getByRole("dialog")).toHaveTextContent("Student 2");
  act(() => { width = 2300; resizeCallbacks.forEach(callback => callback()); });
  expect(screen.getByRole("region", { name: "Session details" })).toHaveTextContent("Student 2");
  expect(screen.getByRole("button", { name: "Tutor columns", pressed: false })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Close details" }));
  expect(screen.getByRole("button", { name: "Open session for Student 2" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Open session for Student 2" }));
  await user.click(screen.getByRole("button", { name: "The day after" }));
  expect(screen.queryByRole("region", { name: "Session details" })).not.toBeInTheDocument();
  expect(screen.getByText("Select a session to see its details.")).toBeInTheDocument();
});
