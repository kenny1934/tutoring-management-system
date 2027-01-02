import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AddStudentModal } from "./AddStudentModal";

const api = vi.hoisted(() => ({
  getSchools: vi.fn(),
  getNextId: vi.fn(),
  getSchoolInfo: vi.fn(),
  checkDuplicates: vi.fn(),
  create: vi.fn(),
}));
const location = vi.hoisted(() => ({
  selectedLocation: "All Locations",
  locations: ["All Locations", "MSA", "MSB"],
}));

vi.mock("@/lib/api", () => ({ studentsAPI: api }));
vi.mock("@/contexts/LocationContext", () => ({ useLocation: () => location }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/components/ui/modal", () => ({
  Modal: ({ title, children, footer }: { title: ReactNode; children: ReactNode; footer: ReactNode }) => (
    <>
      {title}
      {children}
      {footer}
    </>
  ),
}));

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("Add student", () => {
  beforeEach(() => {
    location.selectedLocation = "All Locations";
    vi.resetAllMocks();
    api.getSchools.mockResolvedValue(["Example School"]);
    api.getNextId.mockResolvedValue({ next_id: "9002" });
    api.checkDuplicates.mockResolvedValue({ duplicates: [] });
    api.create.mockResolvedValue({ student_name: "Alex", school_student_id: "9002" });
  });

  it("keeps the latest Location and ID when an older lookup finishes last", async () => {
    const first = pending<{ next_id: string }>();
    api.getNextId.mockReturnValueOnce(first.promise);
    render(<AddStudentModal isOpen onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "MSB" } });
    await screen.findByText("9002");
    await act(async () => first.resolve({ next_id: "9001" }));
    expect(screen.getByText("9002")).toBeVisible();
    expect(screen.getByLabelText("Location")).toHaveValue("MSB");
  });

  it("respects an explicit location and P6 from a prefilled application", async () => {
    location.selectedLocation = "MSB";
    render(<AddStudentModal isOpen onClose={vi.fn()} initialData={{ home_location: "MSA", grade: "P6" }} />);
    await screen.findByText("9002");
    expect(screen.getByLabelText("Location")).toHaveValue("MSA");
    expect(screen.getByLabelText("Grade")).toHaveValue("P6");
  });

  it("checks and saves the same main phone when the first row is empty", async () => {
    location.selectedLocation = "MSB";
    api.checkDuplicates.mockResolvedValue({
      duplicates: [
        {
          id: 1,
          student_name: "Jamie",
          school_student_id: "9001",
          match_reason: "Same phone number at this location",
        },
      ],
    });
    render(<AddStudentModal isOpen onClose={vi.fn()} initialData={{ student_name: "Alex" }} />);
    expect(screen.getByLabelText("Location")).toBeDisabled();
    fireEvent.click(screen.getByText("Add contact"));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone 2" }), {
      target: { value: " 60000000 " },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Same phone number");
    expect(api.checkDuplicates).toHaveBeenLastCalledWith("Alex", "MSB", "60000000");
    fireEvent.click(screen.getByText("Create separate student"));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: "60000000",
          contacts: [{ phone: "60000000", label: "" }],
        }),
      ),
    );
  });

  it("ignores a duplicate result from the previous location", async () => {
    const old = pending<{ duplicates: unknown[] }>();
    api.checkDuplicates.mockReturnValueOnce(old.promise).mockRejectedValueOnce(new Error("Offline"));
    render(<AddStudentModal isOpen onClose={vi.fn()} initialData={{ student_name: "Alex" }} />);
    await waitFor(() => expect(api.checkDuplicates).toHaveBeenCalledWith("Alex", "MSA", undefined));
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "MSB" } });
    await screen.findByText("Couldn’t check for duplicates.");
    await act(async () =>
      old.resolve({ duplicates: [{ id: 1, student_name: "Alex", match_reason: "Same name" }] }),
    );
    expect(screen.queryByText(/Possible duplicate/)).toBeNull();
    expect(screen.getByText("Create student")).toBeEnabled();
  });

  it("preserves a manual language choice while school info is loading", async () => {
    const info = pending<{ lang_stream: string }>();
    api.getSchoolInfo.mockReturnValue(info.promise);
    render(<AddStudentModal isOpen onClose={vi.fn()} initialData={{ student_name: "Alex" }} />);
    fireEvent.change(screen.getByPlaceholderText("Search or enter school name"), { target: { value: "Ex" } });
    fireEvent.click(await screen.findByText("Example School"));
    expect(api.getSchoolInfo).toHaveBeenCalledWith("Example School");
    fireEvent.click(screen.getByText("English"));
    await act(async () => info.resolve({ lang_stream: "C" }));
    fireEvent.click(screen.getByText("Create student"));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ lang_stream: "E" })),
    );
  });
});
