import Link from "next/link";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Student } from "@/types";
import { StudentInfoEditor, useStudentInfoEditor } from "./StudentInfoEditor";

const student: Student = {
  id: 1,
  student_name: "Avery Lau",
  phone: "0000 0000",
  grade: "F2",
  school: "Example",
};
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function setup(record = student) {
  const persist = vi.fn().mockResolvedValue(undefined);
  const saved = vi.fn();
  function Profile({
    allow = true,
    visible = true,
    data = record,
  }: {
    allow?: boolean;
    visible?: boolean;
    data?: Student;
  }) {
    const editor = useStudentInfoEditor(data, allow, persist, saved);
    if (!visible) return null;
    return (
      <>
        <StudentInfoEditor section="personal" revision={0} editor={editor}>
          Name
        </StudentInfoEditor>
        <StudentInfoEditor section="academic" schools={["Example School"]} revision={0} editor={editor}>
          School
        </StudentInfoEditor>
        <Link href="/billing/students/1">Payment journey</Link>
      </>
    );
  }
  return { persist, saved, ...render(<Profile />), Profile };
}

describe("Student information editing", () => {
  it("sends only the changed name for legacy phone-only records", async () => {
    const { persist, saved } = setup({ ...student, contacts: [] });
    click("Edit personal info");
    expect(screen.getByLabelText("Main phone")).toHaveValue(student.phone);
    expect(button("Save")).toBeDisabled();
    change("Student name *", "  ");
    fireEvent.blur(screen.getByLabelText("Student name *"));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name");
    expect(button("Save")).toBeDisabled();
    change("Student name *", "Avery Chen");
    click("Save");
    await waitFor(() => expect(saved).toHaveBeenCalledWith("personal"));
    expect(persist).toHaveBeenCalledWith({ student_name: "Avery Chen" });
  });
  it("requires complete contact rows and promotes the next contact when the first is removed", async () => {
    const { persist, saved } = setup();
    click("Edit personal info");
    click("Add contact");
    expect(button("Save")).toBeDisabled();
    change("Phone", "1111 2222");
    click("Remove contact 1");
    expect(screen.getByLabelText("Main phone")).toHaveValue("1111 2222");
    click("Save");
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(persist).toHaveBeenCalledWith({ contacts: [{ phone: "1111 2222", label: "" }] });
  });
  it("preserves a failed edit and lets staff retry it", async () => {
    const { persist, saved } = setup();
    persist.mockRejectedValueOnce(new Error("Save failed"));
    click("Edit academic info");
    change("Grade", "F3");
    click("Save");
    expect(await screen.findByRole("alert")).toHaveTextContent("Save failed");
    expect(screen.getByLabelText("Grade")).toHaveValue("F3");
    click("Save");
    await waitFor(() => expect(saved).toHaveBeenCalledWith("academic"));
    expect(persist).toHaveBeenLastCalledWith({ grade: "F3" });
  });
  it("retains drafts across tabs and confirms dirty navigation and cancellation", () => {
    const { rerender, Profile, persist } = setup();
    click("Edit personal info");
    click("Cancel");
    click("Edit personal info");
    change("Student name *", "Changed");
    rerender(<Profile visible={false} />);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    rerender(<Profile />);
    expect(screen.getByLabelText("Student name *")).toHaveValue("Changed");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(fireEvent.click(screen.getByRole("link"))).toBe(false);
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
    click("Cancel");
    click("Keep editing");
    expect(screen.getByLabelText("Student name *")).toHaveValue("Changed");
    click("Cancel");
    click("Discard");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });
  it("does not expose a draft to another student or an unauthorised role", () => {
    const { rerender, Profile } = setup();
    click("Edit personal info");
    change("Student name *", "Draft");
    rerender(<Profile data={{ ...student, id: 2 }} />);
    expect(screen.queryByDisplayValue("Draft")).toBeNull();
    click("Edit academic info");
    expect(screen.queryByRole("option", { name: "P6" })).toBeNull();
    rerender(<Profile allow={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<Profile data={{ ...student, grade: "P6" }} />);
    click("Edit academic info");
    expect(screen.getByLabelText("Grade")).toHaveValue("P6");
  });
  it("closes school suggestions before asking whether to discard the draft", () => {
    setup();
    click("Edit academic info");
    const school = screen.getByLabelText("School");
    fireEvent.change(school, { target: { value: "Ex" } });
    expect(button("Example School")).toBeVisible();
    fireEvent.keyDown(school, { key: "Escape" });
    expect(screen.queryByText("Discard changes?")).toBeNull();
    fireEvent.keyDown(school, { key: "Escape" });
    expect(screen.getByText("Discard changes?")).toBeVisible();
    const keep = button("Keep editing");
    fireEvent.click(keep);
    expect(keep).not.toBeInTheDocument();
    expect(school).toHaveValue("Ex");
  });
});
