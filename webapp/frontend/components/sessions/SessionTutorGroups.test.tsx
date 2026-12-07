import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Session } from "@/types";
import { SessionTutorGroups } from "./SessionTutorGroups";

function Draft({ name }: { name: string }) {
  const [value, setValue] = useState("");
  return <input aria-label={name} value={value} onChange={event => setValue(event.target.value)} />;
}

it("preserves another tutor's draft when an earlier group disappears and columns change", () => {
  const sessions = [1, 2].map(id => ({ id, tutor_id: id, tutor_name: `Tutor ${id}` } as Session));
  const children = ({ session }: { session: Session }) => <Draft key={session.id} name={session.tutor_name!} />;
  const { rerender } = render(<SessionTutorGroups sessions={sessions} columns={2}>{children}</SessionTutorGroups>);
  const draft = screen.getByRole("textbox", { name: "Tutor 2" });
  fireEvent.change(draft, { target: { value: "Unsaved lesson notes" } });
  rerender(<SessionTutorGroups sessions={sessions.slice(1)} columns={1}>{children}</SessionTutorGroups>);
  expect(screen.getByRole("textbox", { name: "Tutor 2" })).toBe(draft);
  expect(draft).toHaveValue("Unsaved lesson notes");
});
