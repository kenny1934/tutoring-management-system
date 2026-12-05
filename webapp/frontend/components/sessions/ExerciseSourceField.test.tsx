import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ExerciseSourceField } from "./ExerciseSourceField";

const path = String.raw`[Courseware]\Secondary\F2\Algebra\Linear equations\Practice worksheet.pdf`;

function Field({ initial = path, readOnly = false }: { initial?: string; readOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  return <ExerciseSourceField value={value} onChange={e => setValue(e.target.value)} readOnly={readOnly} />;
}

describe("filename-first exercise sources", () => {
  it("shows the filename and expands the complete, unchanged path", async () => {
    const user = userEvent.setup();
    render(<Field />);
    expect(screen.getByRole("button", { name: "Edit Practice worksheet.pdf" })).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByText(path)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy file or link" }));
    expect(await navigator.clipboard.readText()).toBe(path);
  });

  it("edits the original path and returns to a filename summary on blur", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.click(screen.getByRole("button", { name: "Edit Practice worksheet.pdf" }));
    const input = screen.getByRole("textbox", { name: "File or link" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue(path);
    fireEvent.change(input, { target: { value: "/worksheets/中文/Updated.pdf" } });
    await user.tab();
    expect(screen.getByRole("button", { name: "Edit Updated.pdf" })).toBeVisible();
  });

  it("immediately reveals the filename after a normal paste", async () => {
    const user = userEvent.setup();
    render(<Field initial="" />);
    await user.click(screen.getByRole("textbox"));
    await user.paste(path);
    expect(screen.getByRole("button", { name: "Edit Practice worksheet.pdf" })).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("waits for asynchronous drive-alias conversion without changing its result", async () => {
    let finish!: (value: string) => void;
    const conversion = new Promise<string>(resolve => { finish = resolve; });
    function Converted() {
      const [value, setValue] = useState("");
      return <ExerciseSourceField value={value} onChange={e => setValue(e.target.value)} onPaste={async e => {
        e.preventDefault();
        setValue(await conversion);
      }} />;
    }
    const user = userEvent.setup();
    render(<Converted />);
    await user.click(screen.getByRole("textbox"));
    await user.paste(String.raw`V:\Secondary\F2\Practice worksheet.pdf`);
    expect(screen.getByRole("textbox")).toHaveValue("");
    finish(path);
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Practice worksheet.pdf" })).toBeVisible());
    await user.click(screen.getByRole("button", { name: "Edit file or link" }));
    expect(screen.getByRole("textbox")).toHaveValue(path);
  });

  it("keeps URLs directly editable and allows an empty source to be entered", () => {
    const { unmount } = render(<Field initial="https://example.com/lesson?part=2" />);
    expect(screen.getByRole("textbox")).toHaveValue("https://example.com/lesson?part=2");
    unmount();
    render(<Field initial="" />);
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("allows read-only inspection and copying without exposing editing", async () => {
    const user = userEvent.setup();
    render(<Field readOnly />);
    expect(screen.queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Practice worksheet.pdf" }));
    expect(screen.getByText(path)).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("exposes selectable text if clipboard permission is denied", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("Denied"));
    render(<Field />);
    await user.click(screen.getByRole("button", { name: "Copy file or link" }));
    expect(screen.getByText(path)).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Select the path above to copy it.");
  });
});
