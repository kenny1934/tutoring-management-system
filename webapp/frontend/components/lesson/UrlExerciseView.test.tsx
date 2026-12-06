import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UrlExerciseView } from "./UrlExerciseView";

const theme = vi.hoisted(() => ({ value: "light" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: theme.value }) }));

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const DOC = "https://docs.google.com/document/d/abc123/edit";
/** A YouTube channel has no single video to embed. */
const CHANNEL = "https://www.youtube.com/channel/UCabc";

describe("UrlExerciseView", () => {
  it("embeds a link it can show, titled with the exercise's name", () => {
    render(<UrlExerciseView url={VIDEO} title="Circle theorems video" isMobile={false} />);
    const frame = screen.getByTitle("Circle theorems video");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("src", "https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(screen.queryByText("Open in app")).toBeNull();
  });

  it("offers to open the link in its own app on a phone", () => {
    render(<UrlExerciseView url={VIDEO} title="Circle theorems video" isMobile />);
    expect(screen.getByRole("link", { name: "Open in app" })).toHaveAttribute("href", VIDEO);
  });

  it("says how to get access to a Google Doc", () => {
    render(<UrlExerciseView url={DOC} title="Notes" isMobile={false} />);
    expect(screen.getByText("Can't see the file? Ask the owner to share it with you.")).toBeInTheDocument();
  });

  it("offers a new tab for a link it can't embed", () => {
    render(<UrlExerciseView url={CHANNEL} title="Channel" isMobile={false} />);
    expect(screen.queryByTitle("Channel")).toBeNull();
    expect(screen.getByText("This resource cannot be embedded directly.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in new tab" })).toHaveAttribute("href", CHANNEL);
  });

  it("puts the buttons it's given in a bar above the link", () => {
    render(
      <UrlExerciseView url={VIDEO} title="Video" isMobile={false} toolbarStart={<button>Leave focus mode</button>} />,
    );
    expect(screen.getByRole("button", { name: "Leave focus mode" })).toBeInTheDocument();
  });
});


describe("Playground sign-in recovery", () => {
  it.each([false, true])("offers sign-in and reload with mobile=%s", isMobile => {
    const url = "https://playground.mathconcept.workers.dev/activities/base-ten/";
    render(<UrlExerciseView url={url} title="Base-ten blocks" isMobile={isMobile} />);
    const original = screen.getByTitle("Base-ten blocks");
    expect(new URL(original.getAttribute("src")!).searchParams.get("embed")).toBe("csm");
    const link = screen.getByRole("link", { name: "Open Playground" });
    expect(link).toHaveAttribute("href", url);
    expect(link).toHaveAttribute("target", "_blank");
    fireEvent.click(screen.getByRole("button", { name: "Reload activity" }));
    expect(screen.getByTitle("Base-ten blocks")).not.toBe(original);
    expect(new URL(screen.getByTitle("Base-ten blocks").getAttribute("src")!).pathname).toBe("/activities/base-ten/");
  });
});


it("updates the embedded theme without replacing the live activity", () => {
  const url = "https://playground.mathconcept.workers.dev/activities/base-ten/";
  const { rerender } = render(<UrlExerciseView url={url} title="Blocks" isMobile={false} />);
  const original = screen.getByTitle("Blocks") as HTMLIFrameElement;
  const post = vi.spyOn(original.contentWindow!, "postMessage");
  theme.value = "dark";
  rerender(<UrlExerciseView url={url} title="Blocks" isMobile={false} />);
  expect(screen.getByTitle("Blocks")).toBe(original);
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "csm:context", theme: "dark" }), "https://playground.mathconcept.workers.dev");
  theme.value = "light";
});
