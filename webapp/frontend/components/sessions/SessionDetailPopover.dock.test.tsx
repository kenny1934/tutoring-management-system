import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { Session } from "@/types";
import { SessionDetailPopover } from "./SessionDetailPopover";
import { NativeLessonPreview } from "@/components/design-preview/NativeLessonPreview";
import { LESSON_OPEN_EVENT, type LessonOpening } from "@/components/design-preview/lessonFrame";

const fixture = vi.hoisted(() => ({ readOnly: false, loading: false, canBrowse: false, role: "Admin", detail: undefined as unknown, attended: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: 1 }, effectiveRole: fixture.role, isReadOnly: fixture.readOnly }) }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/contexts/ConfirmContext", () => ({ useConfirmOpen: () => false }));
vi.mock("@/lib/hooks", () => ({ useSession: () => ({ data: fixture.detail, isLoading: fixture.loading }), preloadCurriculumSuggestions: () => {} }));
vi.mock("swr", async original => ({ ...await original<typeof import("swr")>(), default: () => ({ data: [], isLoading: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("./EditableLessonNumberBadge", () => ({ EditableLessonNumberBadge: () => null, useSaveLessonNumber: () => vi.fn() }));
vi.mock("@/components/homework/useHomeworkMarked", () => ({ useHomeworkMarked: () => vi.fn() }));
vi.mock("@/components/homework/HomeworkCheckList", () => ({ HomeworkCheckList: () => <div>Outstanding homework fixture</div> }));
vi.mock("@/lib/file-system", async original => ({
  ...await original<typeof import("@/lib/file-system")>(), isFileSystemAccessSupported: () => fixture.canBrowse,
}));
vi.mock("./EditSessionModal", () => ({ EditSessionModal: () => <div role="dialog" aria-label="Session editor" /> }));
vi.mock("./ExerciseModal", () => ({ ExerciseModal: function Editor() {
  const [draft, setDraft] = useState("");
  return <div role="dialog" aria-label="Worksheet editor"><input aria-label="Worksheet draft" value={draft} onChange={event => setDraft(event.target.value)} /></div>;
} }));
vi.mock("@/lib/api", async original => {
  const api = await original<typeof import("@/lib/api")>();
  return { ...api, sessionsAPI: { ...api.sessionsAPI, markAttended: fixture.attended } };
});
const session: Session = {
  id: 1, enrollment_id: 1, student_id: 2, student_name: "Student", tutor_id: 1, tutor_name: "Tutor", school_student_id: "1234",
  session_status: "Scheduled", session_date: "2026-10-16", time_slot: "16:45 - 18:15", location: "MSA", exercises: [],
};
const dockTarget = document.createElement("div");
afterEach(() => { fixture.readOnly = false; fixture.canBrowse = false; fixture.loading = false; fixture.role = "Admin"; fixture.detail = undefined; vi.clearAllMocks(); vi.restoreAllMocks(); });

it("shows open worksheet sections and direct lesson links for both scopes", () => {
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  const classwork = screen.getByRole("region", { name: "Classwork" });
  const homework = screen.getByRole("region", { name: "Homework" });
  expect(within(classwork).getByText("No classwork assigned.")).toBeVisible();
  expect(within(classwork).getByRole("button", { name: "Manage classwork" })).toBeVisible();
  expect(within(homework).getByRole("button", { name: "Manage homework" })).toBeVisible();
  const wholeClass = new URL(screen.getByRole("link", { name: "Whole class" }).getAttribute("href")!, "http://fixture.test");
  expect(wholeClass.pathname).toBe("/sessions/lesson");
  expect(wholeClass.searchParams.get("tutor_id")).toBe("1");
  expect(wholeClass.searchParams.get("date")).toBe("2026-10-16");
  expect(wholeClass.searchParams.get("lesson_session")).toBe("1");
  expect(screen.getByRole("link", { name: "This student" })).toHaveAttribute("href", expect.stringContaining("/sessions/1?lesson=true"));
  expect(screen.queryByRole("button", { name: "Lesson mode" })).not.toBeInTheDocument();
});

it("keeps an open editor and its draft when its action moves out of the dock", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  await user.click(screen.getByRole("button", { name: "Manage classwork" }));
  const input = screen.getByRole("textbox", { name: "Worksheet draft" });
  await user.type(input, "Pages 3 to 5");
  rerender(<SessionDetailPopover session={session} isOpen dockTarget={null} onClose={() => {}} clickPosition={null} />);
  expect(screen.getByRole("textbox", { name: "Worksheet draft" })).toBe(input);
  expect(input).toHaveValue("Pages 3 to 5");
});

it("shows the previous lesson and homework to check without opening a disclosure", () => {
  fixture.detail = { ...session, previous_session: { id: 9, session_date: "2026-10-09", exercises: [] }, homework_completion: [{ id: 1, completion_status: "Not Checked" }] };
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Recap", pressed: false }));
  expect(screen.getByRole("heading", { name: "Previous lesson" })).toBeVisible();
  expect(screen.getByText("Outstanding homework fixture")).toBeVisible();
});

it("keeps relocated attendance controls read-only", () => {
  fixture.readOnly = true;
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  const attended = screen.getByRole("button", { name: "Attended" });
  expect(attended).toBeDisabled();
  fireEvent.click(attended);
  expect(fixture.attended).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "View classwork" })).toBeEnabled();
});

it("does not surface attendance actions for another tutor's session", () => {
  fixture.role = "Tutor";
  render(<SessionDetailPopover session={{ ...session, tutor_id: 8 }} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.queryByRole("button", { name: "Attended" })).not.toBeInTheDocument();
});

it.each(["Cancelled", "Sick Leave - Pending Make-up", "Sick Leave - Make-up Booked"])("keeps lesson mode unavailable for %s", status => {
  render(<SessionDetailPopover session={{ ...session, session_status: status }} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.queryByRole("link", { name: "Whole class" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "This student" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View details" })).toBeInTheDocument();
});

it("uses detailed worksheet data only for the selected student", () => {
  const worksheet = { id: 1, session_id: 1, created_by: 1, exercise_type: "Classwork", pdf_name: "Current worksheet.pdf", page_start: 1, page_end: 2 };
  fixture.detail = { ...session, exercises: [worksheet] };
  const { rerender } = render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(within(screen.getByRole("region", { name: "Classwork" })).getByTitle("Current worksheet.pdf")).toBeVisible();
  rerender(<SessionDetailPopover session={{ ...session, id: 2 }} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.queryByTitle("Current worksheet.pdf")).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Classwork" })).getByText("No classwork assigned.")).toBeVisible();
});

it("shows loading feedback while worksheet details are still being fetched", () => {
  fixture.loading = true;
  const { rerender } = render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.getByText("Loading classwork…")).toBeVisible();
  expect(screen.queryByText("No classwork assigned.")).not.toBeInTheDocument();
  fixture.loading = false;
  rerender(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.getByText("No classwork assigned.")).toBeVisible();
});

it("keeps management controls mounted when print and download become available", () => {
  fixture.detail = { ...session, exercises: [{ id: 1, exercise_type: "Classwork", pdf_name: "Worksheet.pdf" }] };
  const { rerender } = render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  const manage = screen.getByRole("button", { name: "Manage classwork" });
  expect(screen.queryByTitle("Print All CW")).not.toBeInTheDocument();
  fixture.canBrowse = true;
  rerender(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.getByTitle("Print All CW")).toBeVisible();
  expect(screen.getByTitle("Download All CW")).toBeVisible();
  expect(screen.getByRole("button", { name: "Manage classwork" })).toBe(manage);
  expect(manage.closest("button")).toBe(manage);
});

it("closes Actions with Escape before closing the dock", () => {
  const close = vi.fn();
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={close} clickPosition={null} />);
  const trigger = screen.getByLabelText("More session actions");
  const disclosure = trigger.closest("details")!;
  disclosure.open = true;
  fireEvent.keyDown(trigger, { key: "Escape" });
  expect(disclosure.open).toBe(false);
  expect(close).not.toHaveBeenCalled();
});

it("dismisses More when a visible editor action opens an editor", async () => {
  const user = userEvent.setup();
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  const trigger = screen.getByLabelText("More session actions");
  const disclosure = trigger.closest("details")!;
  disclosure.open = true;
  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect(disclosure.open).toBe(false);
  expect(screen.getByRole("dialog", { name: "Session editor" })).toBeInTheDocument();
});

it("keeps rescheduling and editing visible without opening More", () => {
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={() => {}} clickPosition={null} />);
  expect(screen.getByRole("button", { name: "Reschedule" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
  const more = screen.getByLabelText("More session actions").closest("details")!;
  expect(more.open).toBe(false);
  expect(screen.getByRole("button", { name: "Sick" }).closest("details")).toBe(more);
});

it("closes More on an outside pointer press without closing the dock or consuming the click", () => {
  const close = vi.fn();
  const outsideClick = vi.fn();
  render(<><button onClick={outsideClick}>Outside control</button><SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={close} clickPosition={null} /></>);
  const trigger = screen.getByLabelText("More session actions");
  const more = trigger.closest("details")!;
  more.open = true;
  fireEvent.pointerDown(more.querySelector("div")!);
  expect(more.open).toBe(true);
  const outside = screen.getByRole("button", { name: "Outside control" });
  fireEvent.pointerDown(outside);
  expect(more.open).toBe(false);
  fireEvent.click(outside);
  expect(outsideClick).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});

it("uses the session-list student code format and puts it before the name", () => {
  const { rerender } = render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} showLocationPrefix onClose={() => {}} clickPosition={null} />);
  const code = screen.getByText("MSA-1234");
  const name = screen.getByRole("link", { name: "Student" });
  expect(code.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  rerender(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} showLocationPrefix={false} onClose={() => {}} clickPosition={null} />);
  expect(screen.getByText("1234")).toBeVisible();
  expect(screen.queryByText("MSA-1234")).not.toBeInTheDocument();
});

it.each(["Whole class", "This student"])("opens %s from the dock and restores its section, scroll and focus", async label => {
  vi.spyOn(window, "matchMedia").mockImplementation(query => ({ matches: query.includes("min-width") || query.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList));
  vi.spyOn(window.history, "back").mockImplementation(() => {});
  const main = document.createElement("main"); main.id = "main-content"; main.scrollTop = 140; document.body.append(main);
  vi.spyOn(main, "getBoundingClientRect").mockReturnValue({ left: 256, top: 0, right: 1440, bottom: 900, width: 1184, height: 900 } as DOMRect);
  const close = vi.fn();
  const navigate = vi.fn();
  function Scene() {
    const [source, setSource] = useState<HTMLDivElement | null>(null);
    return <NativeLessonPreview><div ref={setSource} data-testid="transition-row" data-native-session-row tabIndex={-1}>Session row</div>
      <SessionDetailPopover session={session} isOpen dockTarget={dockTarget} transitionSource={source} onClose={close} onNavigate={navigate} clickPosition={null} />
    </NativeLessonPreview>;
  }
  const view = render(<Scene />, { container: main });
  let opening: LessonOpening | undefined;
  const capture = (event: Event) => { opening = (event as CustomEvent<LessonOpening>).detail; };
  window.addEventListener(LESSON_OPEN_EVENT, capture);
  try {
    const pane = screen.getByRole("region", { name: "Session details" });
    const panelRect = { left: 960, top: 0, right: 1440, bottom: 900, width: 480, height: 900 } as DOMRect;
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(panelRect);
    fireEvent.click(screen.getByRole("button", { name: "Info", pressed: false }));
    const body = pane.querySelector<HTMLElement>("[data-session-detail-body]")!; body.scrollTop = 75;
    const opener = screen.getByRole("link", { name: label });
    fireEvent.click(opener);
    expect(opening?.from).toEqual(panelRect);
    expect(opening?.source).toBe(screen.getByTestId("transition-row"));
    expect(opening?.returnFocus).toBe(opener);
    expect(opening?.identity).toBe(pane.querySelector("[data-native-session-target]"));
    expect(close).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledOnce();
    const frame = screen.getByTitle(label === "Whole class" ? "Wide lesson workspace" : "Student lesson workspace") as HTMLIFrameElement;
    const url = new URL(frame.src);
    expect(url.pathname).toBe(label === "Whole class" ? "/sessions/lesson" : "/sessions/1");
    const token = url.searchParams.get("lesson_frame");
    act(() => {
      for (const type of ["csm-wide-ready", "csm-wide-closed"]) window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: window.location.origin, data: { type, token } }));
    });
    await waitFor(() => expect(screen.queryByTitle(frame.title)).not.toBeInTheDocument());
    expect(screen.getByRole("region", { name: "Session details" })).toBe(pane);
    expect(screen.getByRole("button", { name: "Info", pressed: true })).toBeVisible();
    expect(body.scrollTop).toBe(75);
    expect(main.scrollTop).toBe(140);
    expect(opener).toHaveFocus();
    expect(close).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener(LESSON_OPEN_EVENT, capture);
    view.unmount(); main.remove(); await Promise.resolve();
  }
});

it.each(["Whole class", "This student"])("leaves modified clicks on %s as native links", label => {
  const close = vi.fn(); const navigate = vi.fn(); const request = vi.fn();
  render(<SessionDetailPopover session={session} isOpen dockTarget={dockTarget} onClose={close} onNavigate={navigate} clickPosition={null} />);
  window.addEventListener(LESSON_OPEN_EVENT, request);
  const stopBrowserNavigation = (event: Event) => event.preventDefault();
  window.addEventListener("click", stopBrowserNavigation, { once: true });
  try {
    fireEvent.click(screen.getByRole("link", { name: label }), { ctrlKey: true });
    expect(request).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  } finally { window.removeEventListener(LESSON_OPEN_EVENT, request); window.removeEventListener("click", stopBrowserNavigation); }
});
