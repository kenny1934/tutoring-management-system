import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SWRConfig } from "swr";
import StatisticsPage from "./page";
import type { SearchUsage } from "./SearchReport";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), allowed: true }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({
  user: { id: 4 }, effectiveRole: mocks.allowed ? "Supervisor" : "Tutor", canViewAdminPages: mocks.allowed,
}) }));
vi.mock("@/lib/api", () => ({ fetchAPI: mocks.fetch }));
vi.mock("@/lib/hooks", () => ({ usePageTitle: vi.fn() }));
vi.mock("recharts", () => ({ ResponsiveContainer: () => <div>Daily chart</div>, ComposedChart: vi.fn(), BarChart: vi.fn(),
  XAxis: vi.fn(), YAxis: vi.fn(), CartesianGrid: vi.fn(), Bar: vi.fn(), Line: vi.fn(), Tooltip: vi.fn() }));

const report: SearchUsage = {
  tracking_start: "2026-12-13", daily: [
    { day: "2026-12-13", opens: 4, staff: 2 }, { day: "2026-12-14", opens: 6, staff: 3 },
  ],
  staff: 3, sources: { sidebar: 6, mobile: 1, keyboard: 3 }, returns: 2, dismissed: 4,
  selections: { student: 10, suggestion: 5 }, results: {
    records: { matched: 8, empty: 2 }, courseware: { matched: 0, empty: 0 },
  },
};
const teaching = {
  eligible: 10, school_start: "2026-12-13", tracking_start: "2026-12-14",
  daily: report.daily.map(row => ({ day: row.day, active: 3, shown: 8, expanded: 5 })),
  sessions: { attended: 20, homework: 8, classwork: 14, annotated: 1, rated: 5, notes: 2, reviewed: 4 },
  actions: { "lesson.open": 7, "search.open": 10, "school_progress.worksheet": 6 },
  staff: { "staff.active": 3, "lesson.open": 2 },
};
const choose = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const mount = () => render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
  <StatisticsPage />
</SWRConfig>);
beforeEach(() => {
  mocks.allowed = true;
  mocks.fetch.mockReset().mockImplementation(async url => url.includes("search-usage") ? report : teaching);
});

it("blocks unauthorised users before fetching", () => {
  mocks.allowed = false;
  mount();
  expect(screen.getByText(/Admin access required/)).toBeVisible();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("shows distinct staff, direct opens, source shares and the completed-search denominator", async () => {
  mount();
  choose("Search");
  await screen.findByText("Daily chart");
  expect(screen.getByText("Search opens").nextSibling).toHaveTextContent("10");
  expect(screen.getByText("Unique staff", { selector: "dt" }).nextSibling).toHaveTextContent("3");
  expect(screen.getByText("Suggestions used").nextSibling).toHaveTextContent("5");
  expect(screen.getByText("No results", { selector: "dt" }).nextSibling).toHaveTextContent("20%");
  expect(screen.getByText("Desktop sidebar").nextSibling).toHaveTextContent("60%");
  expect(screen.getByText(/No searches/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText(/Tracking began/)).toBeVisible());
  fireEvent.click(screen.getByRole("button", { name: "Table" }));
  expect(within(screen.getByRole("table")).getByRole("row", { name: "14 Dec 2026 6 3" })).toBeVisible();
  for (const days of [30, 90, 7]) {
    fireEvent.click(screen.getByRole("button", { name: days + " days" }));
    await waitFor(() => expect(mocks.fetch).toHaveBeenLastCalledWith("/events/search-usage?days=" + days));
  }
});

it("can retry after an error and distinguishes no activity from a zero result rate", async () => {
  mocks.fetch.mockResolvedValueOnce(teaching).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({
    ...report, daily: [], sources: { sidebar: 0, mobile: 0, keyboard: 0 }, staff: 0, returns: 0, dismissed: 0,
    selections: {}, results: { records: { matched: 0, empty: 0 }, courseware: { matched: 0, empty: 0 } },
  });
  mount();
  choose("Search");
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.getByText(/No search activity/)).toBeVisible());
  expect(screen.queryByText("0%")).toBeNull();
});

it("uses the teaching roster, limits active days and keeps the view across reports", async () => {
  mount();
  expect((await screen.findByText("Active teaching staff", { selector: "dt" })).nextSibling).toHaveTextContent("3 / 10");
  await waitFor(() => expect(screen.getByRole("row", { name: "Lesson Mode opens 7 2 20%" })).toBeVisible());
  expect(screen.getByText("Teaching staff · All centres")).toBeVisible();
  choose("Table");
  expect(screen.queryByRole("row", { name: /13 Dec/ })).toBeNull();
  choose("Teaching");
  expect(screen.getByText("With homework").nextSibling).toHaveTextContent("40%");
  choose("School Progress");
  expect(screen.getByText("Worksheets selected").nextSibling).toHaveTextContent("6");
  expect(screen.getByRole("row", { name: "13 Dec 2026 8 5" })).toBeVisible();
  choose("30 days");
  await waitFor(() => expect(mocks.fetch).toHaveBeenLastCalledWith("/events/teaching-usage?days=30"));
  choose("Search");
  expect(await screen.findByRole("row", { name: "14 Dec 2026 6 3" })).toBeVisible();
});

it("loads names on demand for the selected feature and day, then discards them on close", async () => {
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  try {
    const detail = { total: 7, base: null, previous: 4, previous_base: null, staff: [
        { name: "Alex", active_days: 2 }, { name: "Zoe", active_days: 1 },
      ], groups: { "Days used per person": { "1": 1, "2": 1 } }, daily: [] };
    mocks.fetch.mockImplementation(async url => url.includes("statistic?") ? detail : teaching);
    mount();
    const row = await screen.findByRole("row", { name: "Lesson Mode opens 7 2 20%" });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(within(row).getByRole("button", { name: "2" }));
    await waitFor(() => expect(screen.getByText("Alex")).toBeVisible());
    expect(mocks.fetch).toHaveBeenLastCalledWith("/events/statistic?days=7&metric=lesson.open", expect.objectContaining({ cache: "no-store" }));
    choose("Breakdown");
    expect(screen.getByText("Previous 7 days")).toBeVisible();
    choose("2 days · 1 staff");
    expect(screen.getByText("Alex").closest("li")).toHaveTextContent("2 days");
    expect(screen.queryByText("Zoe")).toBeNull();
    choose("Show all staff");
    expect(screen.getByText("Zoe").closest("li")).toHaveTextContent("1 day");
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    choose("Close breakdown");
    expect(screen.queryByRole("dialog")).toBeNull();
    choose("Table");
    fireEvent.click(within(screen.getByRole("region", { name: "Daily counts" })).getByRole("button", { name: "3" }));
    expect(mocks.fetch).toHaveBeenLastCalledWith("/events/statistic?days=7&metric=staff.active&day=2026-12-14", expect.anything());
    await screen.findByText("Alex");
    choose("Close breakdown");
  } finally {
    Object.assign(proto, { showModal, close });
  }
});
