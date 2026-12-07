import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TrialsPage from "./page";

const fixture = vi.hoisted(() => ({ loading: false }));

vi.mock("swr", async importOriginal => ({
  ...await importOriginal<typeof import("swr")>(),
  default: () => ({ data: [], isLoading: fixture.loading }),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => ({ selectedLocation: "All Locations" }) }));
vi.mock("@/hooks/usePopoverSheet", async importOriginal => ({
  ...await importOriginal<typeof import("@/hooks/usePopoverSheet")>(),
  useAsSheet: () => true,
}));
vi.mock("@/components/enrollments/CreateEnrollmentModal", () => ({ CreateEnrollmentModal: () => null }));
vi.mock("@/components/enrollments/EnrollmentDetailModal", () => ({ EnrollmentDetailModal: () => null }));
vi.mock("@/components/parent-contacts/RecordContactModal", () => ({ RecordContactModal: () => null }));

it("keeps phone column tabs mounted and uses the selected column's status colour", () => {
  render(<TrialsPage />);
  const tabs = within(screen.getByRole("tablist", { name: "Trial columns" }));
  const scheduled = tabs.getByRole("tab", { name: /Scheduled/, selected: true });
  const attended = tabs.getByRole("tab", { name: /Attended/, selected: false });

  attended.focus();
  fireEvent.click(attended);

  expect(tabs.getByRole("tab", { name: /Attended/, selected: true })).toBe(attended);
  expect(attended).toHaveFocus();
  expect(attended).toHaveClass("bg-amber-100");
  expect(tabs.getByRole("tab", { name: /Scheduled/, selected: false })).toBe(scheduled);
  expect(screen.getByText("Awaiting conversion decision")).toBeInTheDocument();
});

it("reserves the phone status tabs during loading without exposing them as controls", () => {
  fixture.loading = true;
  const { rerender } = render(<TrialsPage />);
  try {
    expect(screen.getByRole("status")).toHaveTextContent("Loading trials");
    expect(screen.queryByRole("tablist", { name: "Trial columns" })).not.toBeInTheDocument();
    expect(screen.getByText("Scheduled").closest('[aria-hidden="true"]')).toBeInTheDocument();
  } finally {
    fixture.loading = false;
  }
  rerender(<TrialsPage />);
  expect(within(screen.getByRole("tablist", { name: "Trial columns" })).getAllByRole("tab")).toHaveLength(4);
});
