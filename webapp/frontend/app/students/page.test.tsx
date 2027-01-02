import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import StudentsPage from "./page";

const fixture = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  query: vi.fn(),
  request: "loading" as "loading" | "error" | "ready",
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => fixture.router, useSearchParams: () => fixture.params }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "All Locations" }) }));
vi.mock("@/lib/api", () => ({
  studentsAPI: { getSchools: async () => ["PCMS", "SHCC"] },
  summerAPI: { getPreGradeWindow: async () => ({ start: null, end: null }) },
}));
vi.mock("@/lib/hooks", () => ({
  usePageTitle: () => {},
  useStudents: (...args: unknown[]) => {
    fixture.query(...args);
    return {
      data: fixture.request === "ready" ? fixture.rows : undefined,
      error: fixture.request === "error" ? new Error("Students unavailable") : undefined,
      isLoading: fixture.request === "loading",
    };
  },
  useTutors: () => ({ data: [{ id: 2, tutor_name: "Lucas" }] }),
  useStudent: () => ({}),
  useStudentSessions: () => ({}),
  useCalendarEvents: () => ({}),
}));
vi.mock("@/components/selectors/TutorSelector", () => ({ ALL_TUTORS: "all", TutorSelector: () => null }));
vi.mock("@/components/students/MyStudentsView", () => ({
  MyStudentsView: () => <div>My students timetable</div>,
}));
vi.mock("@/components/students/AddStudentModal", () => ({ AddStudentModal: () => null }));

afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  fixture.rows = [];
  fixture.params = new URLSearchParams();
  fixture.query.mockClear();
  fixture.request = "loading";
  fixture.router.replace.mockClear();
});

it("keeps the view selector mounted and My students usable while All students is loading or unavailable", async () => {
  const { rerender } = render(<StudentsPage />);
  await act(async () => {});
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

function student(id: number, school = "PCMS") {
  return {
    id,
    school_student_id: String(id),
    student_name: "Jamie Chan",
    grade: "F2",
    home_location: "MSB",
    school,
    enrollment_count: 1,
  };
}

async function show(query = "", rows: Record<string, unknown>[] = [student(2048)]) {
  fixture.request = "ready";
  fixture.rows = rows;
  fixture.params = new URLSearchParams(query);
  const view = render(<StudentsPage />);
  await act(async () => {});
  return view;
}

it("links same-name students separately and offers a separate preview button", async () => {
  await show("search=Jamie", [student(2048), student(2046, "SHCC")]);
  expect(screen.getByRole("link", { name: /2048.*Jamie Chan.*PCMS/ })).toHaveAttribute("href", "/students/2048");
  expect(screen.getByRole("link", { name: /2046.*Jamie Chan.*SHCC/ })).toHaveAttribute("href", "/students/2046");
  expect(screen.getByRole("button", { name: "Preview Jamie Chan 2048" }).closest("a")).toBeNull();
});

it("keeps ID and permitted phone matches separate, without showing phone numbers", async () => {
  await show("search=2048", [student(2048), { ...student(2045), contacts: [{ phone: "00002048" }] }]);
  expect(screen.getByRole("heading", { name: /Student ID 1/ })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /Phone 1/ })).toBeInTheDocument();
  expect(screen.queryByText("00002048")).toBeNull();
});

it("waits for Chinese composition, withholds stale links and starts on the first page", async () => {
  await show("page=2");
  vi.useFakeTimers();
  const input = screen.getByRole("textbox", { name: "Search students" });
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: " 梁 " } });
  fireEvent.keyDown(input, { key: "Enter" });
  act(() => vi.advanceTimersByTime(400));
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ search: undefined, offset: 50 });
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.compositionEnd(input);
  act(() => vi.advanceTimersByTime(300));
  expect(fixture.query).toHaveBeenLastCalledWith(expect.objectContaining({ search: "梁", offset: 0 }), {
    keepPreviousData: false,
  });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue("");
  expect(fixture.query.mock.lastCall?.[0].search).toBeUndefined();
});

it("submits the latest term immediately and clears the field without losing filters", async () => {
  await show("grade=F2");
  const input = screen.getByRole("textbox", { name: "Search students" });
  fireEvent.change(input, { target: { value: "Jam" } });
  fireEvent.change(input, { target: { value: "Jamie" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ search: "Jamie", grade: "F2" });
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(input).toHaveFocus();
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ search: undefined, grade: "F2" });
});

it("removes dashboard filters individually or together and keeps search and sort", async () => {
  await show("grade=F2&school=PCMS&search=Jamie&lang_stream=E&tutor_id=3&sort=name_asc&page=2", []);
  expect(screen.getByRole("button", { name: "More filters (2 active)" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remove PCMS" }));
  expect(screen.queryByRole("button", { name: "Remove PCMS" })).toBeNull();
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ school: undefined, tutor_id: 3, offset: 0 });
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByRole("button", { name: "More filters" })).toBeInTheDocument();
  expect(fixture.router.replace).toHaveBeenLastCalledWith("/students?search=Jamie&sort=name_asc", {
    scroll: false,
  });
});

it("only offers Next when a following student exists, without skipping that student", async () => {
  const rows = Array.from({ length: 50 }, (_, i) => student(1000 + i));
  const { rerender } = await show("", rows);
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  fixture.rows = [...rows, student(1050)];
  rerender(<StudentsPage />);
  expect(screen.queryByText("1050")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ offset: 50, limit: 51 });
});

it("restores a profile return only to the same result list", async () => {
  const first = await show("search=Jamie");
  const scroller = () => screen.getByRole("heading", { name: "Students" }).closest(".overflow-y-auto")!;
  scroller().scrollTop = 230;
  const save = () => {
    const link = screen.getByRole("link");
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
  };
  save();
  first.unmount();
  const second = await show("search=Jamie");
  expect(scroller().scrollTop).toBe(230);
  save();
  second.unmount();
  await show("", [student(2012)]);
  expect(scroller().scrollTop).toBe(0);
});

it.each([
  ["Grade", "F1"],
  ["School", "PCMS"],
])("toggles %s once per row click even if native label activation is cancelled", async (filter, option) => {
  await show("", []);
  fireEvent.click(screen.getByRole("button", { name: filter }));
  const row = screen.getByRole("checkbox", { name: option });
  const text = screen.getByText(option);
  text.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(text);
  expect(row).toBeChecked();
  expect(screen.getByRole("button", { name: "Remove " + option })).toBeInTheDocument();
  fireEvent.click(text);
  expect(row).not.toBeChecked();
  expect(screen.queryByRole("button", { name: "Remove " + option })).toBeNull();
});

it("combines school and grade choices with a current tutor and participation", async () => {
  await show("school=PCMS&grade=F2&page=3");
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("School");
  fireEvent.change(screen.getByLabelText("Find a school"), { target: { value: "sh" } });
  expect(screen.queryByRole("checkbox", { name: "PCMS" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "SHCC" }));
  click("School");
  click("Grade");
  fireEvent.click(screen.getByRole("checkbox", { name: "F3" }));
  fireEvent.keyDown(screen.getByRole("checkbox", { name: "F3" }), { key: "Escape" });
  expect(screen.getByRole("button", { name: "Grade" })).toHaveTextContent(/^Grade$/);
  expect(screen.getByRole("button", { name: "School" })).toHaveTextContent(/^School$/);
  click("More filters");
  click("Paused");
  fireEvent.change(screen.getByLabelText("Current tutor"), { target: { value: "2" } });
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({
    grades: ["F2", "F3"],
    schools: ["PCMS", "SHCC"],
    current_tutor_id: 2,
    tutor_id: undefined,
    participation: "Paused",
    offset: 0,
    include_overview: true,
  });
  expect(fixture.router.replace.mock.lastCall?.[0]).toContain(
    "grade=F2&grade=F3&school=PCMS&school=SHCC&current_tutor_id=2&participation=Paused",
  );
  click("Clear filters");
  expect(fixture.router.replace.mock.lastCall?.[0]).toBe("/students");
});

it("restores repeated URL filters and shows both tutors", async () => {
  await show(
    "grade=F2&grade=F3&school=PCMS&school=SHCC&current_tutor_id=2&academic_stream=Arts&participation=Active",
    [
      {
        ...student(2048),
        overview: { participation: "Active", classes: [{ tutor_name: "Avery" }, { tutor_name: "Lucas" }] },
      },
    ],
  );
  expect(screen.getByText("Avery, Lucas")).toBeInTheDocument();
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({
    grades: ["F2", "F3"],
    schools: ["PCMS", "SHCC"],
    academic_stream: "Arts",
    current_tutor_id: 2,
    participation: "Active",
  });
});

it.each(["MSB 1383", "msb1383", "MSB-1383", "ｍｓｂ　１３８３", "MSB - 1383"])(
  "looks up the complete branch code %s while keeping the typed search",
  async (term) => {
    await show(new URLSearchParams({ search: term, grade: "F2" }).toString(), [student(1383)]);
    expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ search: "1383", id_branch: "MSB", grade: "F2" });
    expect(screen.getByLabelText("Search students")).toHaveValue(term);
    expect(screen.getByRole("heading", { name: "Student ID 1" })).toBeInTheDocument();
    expect(
      new URL(fixture.router.replace.mock.lastCall?.[0], "https://example.test").searchParams.get("search"),
    ).toBe(term);
  },
);

it("separates exact IDs at two branches from partial IDs and permitted phone matches", async () => {
  await show("search=1383", [
    student(1383),
    { ...student(1384), school_student_id: "1383", home_location: "MSA" },
    student(13830),
    { ...student(2045), phone: "00001383" },
  ]);
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({
    search: "1383",
    id_branch: undefined,
    rank_id_matches: true,
  });
  expect(screen.getByRole("heading", { name: "Student ID 2" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Other IDs 1" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Phone 1" })).toBeInTheDocument();
  expect(screen.queryByText("00001383")).toBeNull();
});

it("normalises extra spaces and leaves names containing a branch prefix searchable", async () => {
  await show("search=Jamie+++Chan");
  expect(fixture.query.mock.lastCall?.[0].search).toBe("Jamie Chan");
  const input = screen.getByLabelText("Search students");
  fireEvent.change(input, { target: { value: "MSA Chan" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(fixture.query.mock.lastCall?.[0]).toMatchObject({ search: "MSA Chan", id_branch: undefined });
});
