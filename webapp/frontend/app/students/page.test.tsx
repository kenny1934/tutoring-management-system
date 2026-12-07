import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import StudentsPage from "./page";

const fixture = vi.hoisted(() => ({
  request: "loading" as "loading" | "error" | "ready",
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => fixture.router, useSearchParams: () => fixture.params }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "All Locations" }) }));
vi.mock("@/lib/hooks", () => ({
  usePageTitle: () => {},
  useStudents: () => ({
    data: fixture.request === "ready" ? [] : undefined,
    error: fixture.request === "error" ? new Error("Students unavailable") : undefined,
    isLoading: fixture.request === "loading",
  }),
  useTutors: () => ({}),
  useStudent: () => ({}),
  useStudentSessions: () => ({}),
  useCalendarEvents: () => ({}),
}));
vi.mock("@/components/selectors/TutorSelector", () => ({ ALL_TUTORS: "all", TutorSelector: () => null }));
vi.mock("@/components/students/MyStudentsView", () => ({ MyStudentsView: () => <div>My students timetable</div> }));
vi.mock("@/components/students/AddStudentModal", () => ({ AddStudentModal: () => null }));

afterEach(() => {
  fixture.request = "loading";
  fixture.router.replace.mockClear();
});

it("keeps the view selector mounted and My students usable while All students is loading or unavailable", () => {
  const { rerender } = render(<StudentsPage />);
  const all = screen.getByRole("button", { name: "All", pressed: true });
  const my = screen.getByRole("button", { name: "My students", pressed: false });
  expect(screen.getByRole("status")).toHaveTextContent("Loading students");

  my.focus();
  fireEvent.click(my);
  expect(screen.getByRole("button", { name: "My students", pressed: true })).toBe(my);
  expect(my).toHaveFocus();
  expect(screen.getByText("My students timetable")).toBeInTheDocument();

  fixture.request = "error";
  rerender(<StudentsPage />);
  expect(screen.getByText("My students timetable")).toBeInTheDocument();
  fireEvent.click(all);
  expect(screen.getByRole("alert")).toHaveTextContent("Students unavailable");
  expect(screen.getByRole("button", { name: "All", pressed: true })).toBe(all);

  fixture.request = "ready";
  rerender(<StudentsPage />);
  expect(screen.getByText("No students found")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "All", pressed: true })).toBe(all);
});
