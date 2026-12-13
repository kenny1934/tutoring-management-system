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
vi.mock("recharts", () => ({ ResponsiveContainer: () => <div>Daily chart</div>, ComposedChart: vi.fn(),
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
const mount = () => render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
  <StatisticsPage />
</SWRConfig>);
beforeEach(() => {
  mocks.allowed = true;
  mocks.fetch.mockReset().mockResolvedValue(report);
});

it("blocks unauthorised users before fetching", () => {
  mocks.allowed = false;
  mount();
  expect(screen.getByText(/Admin access required/)).toBeVisible();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("shows distinct staff, direct opens, source shares and the completed-search denominator", async () => {
  mount();
  await screen.findByText("Daily chart");
  expect(screen.getByText("Search opens").nextSibling).toHaveTextContent("10");
  expect(screen.getByText("Unique staff", { selector: "dt" }).nextSibling).toHaveTextContent("3");
  expect(screen.getByText("Suggestions used").nextSibling).toHaveTextContent("5");
  expect(screen.getByText("Searches with no results", { selector: "dt" }).nextSibling).toHaveTextContent("20%");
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
  mocks.fetch.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({
    ...report, daily: [], sources: { sidebar: 0, mobile: 0, keyboard: 0 }, staff: 0, returns: 0, dismissed: 0,
    selections: {}, results: { records: { matched: 0, empty: 0 }, courseware: { matched: 0, empty: 0 } },
  });
  mount();
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.getByText(/No search activity/)).toBeVisible());
  expect(screen.queryByText("0%")).toBeNull();
});
