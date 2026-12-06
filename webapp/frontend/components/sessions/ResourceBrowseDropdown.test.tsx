import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ResourceBrowseDropdown } from "./ResourceBrowseDropdown";

describe("Playground resource browsing", () => {
  it("opens the protected catalogue in a separate tab", () => {
    render(<ResourceBrowseDropdown />);
    fireEvent.click(screen.getByRole("button", { name: "Browse educational resources" }));
    const link = screen.getByRole("link", { name: /MathConcept Playground/ });
    expect(link).toHaveAttribute("href", "https://playground.mathconcept.workers.dev/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});


it("opens the integrated picker when its owner provides one", () => {
  const open = vi.fn();
  render(<ResourceBrowseDropdown onPlayground={open} />);
  fireEvent.click(screen.getByRole("button", { name: "Browse educational resources" }));
  fireEvent.click(screen.getByRole("link", { name: /MathConcept Playground/ }));
  expect(open).toHaveBeenCalledTimes(1);
});
