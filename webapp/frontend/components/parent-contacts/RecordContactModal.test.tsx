import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ParentCommunication } from "@/types";
import { RecordContactModal } from "./RecordContactModal";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ parentCommunicationsAPI: { update }, studentsAPI: {} }));
vi.mock("@/lib/hooks", () => ({ useActiveTutors: () => ({ data: [] }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { name: "Admin" }, isAdmin: true }) }));
vi.mock("swr", () => ({ default: () => ({ data: undefined }) }));

const contact = {
  id: 3,
  student_id: 1,
  student_name: "Student",
  tutor_id: 2,
  tutor_name: "Original tutor",
  contact_method: "WeChat",
  contact_type: "Progress Update",
  contact_date: "2026-12-30T00:15:36",
  brief_notes: "Call back",
  follow_up_needed: true,
  follow_up_date: "2027-01-02",
} as ParentCommunication;

it("clears notes and follow-up without changing author or rounding the recorded time", async () => {
  const close = vi.fn();
  render(<RecordContactModal isOpen editingContact={contact} preselectedStudentId={1} onClose={close} />);
  expect(screen.getByText("Original tutor")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "" } });
  fireEvent.click(screen.getByLabelText("Follow-up needed"));
  fireEvent.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(true));
  expect(update).toHaveBeenCalledWith(3, {
    contact_method: "WeChat",
    contact_type: "Progress Update",
    brief_notes: null,
    follow_up_needed: false,
    follow_up_date: null,
    contact_date: undefined,
  });
});

it("preserves an undated follow-up and sends the entered local time", async () => {
  const close = vi.fn();
  render(<RecordContactModal isOpen editingContact={contact} preselectedStudentId={1} onClose={close} />);
  fireEvent.change(screen.getByLabelText("Follow-up by"), { target: { value: "" } });
  fireEvent.change(document.getElementById("contact-time")!, { target: { value: "01:20" } });
  fireEvent.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(true));
  expect(update).toHaveBeenLastCalledWith(
    3,
    expect.objectContaining({
      follow_up_needed: true,
      follow_up_date: null,
      contact_date: "2026-12-30T01:20",
    }),
  );
});
