import { createRef } from "react";
import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SessionActionMotion } from "./SessionActionMotion";
import styles from "./SessionDetailPopover.module.css";

const surface = createRef<HTMLDivElement>();
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");

function setup(reduced = false) {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  return { animate, cancel };
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

function lesson(status: string, id = 1) {
  return (
    <div ref={surface}>
      <span className={styles.entireStatus}>{status}</span>
      <div className={styles.commands}>
        <button data-command={status === "Scheduled" ? "attended" : "undo"}>{status}</button>
      </div>
      <SessionActionMotion key={id} surface={surface} status={status} />
    </div>
  );
}

it("only animates a status change on the same lesson and cancels interrupted transitions", () => {
  const { animate, cancel } = setup();
  const view = render(lesson("Scheduled"));
  view.rerender(lesson("Scheduled"));
  view.rerender(lesson("Attended", 2));
  expect(animate).not.toHaveBeenCalled();
  view.rerender(lesson("Scheduled", 2));
  expect(animate).toHaveBeenCalledTimes(2);
  view.rerender(lesson("Attended", 2));
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(animate).toHaveBeenCalledTimes(4);
  view.unmount();
  expect(cancel).toHaveBeenCalledTimes(4);
});

it("updates immediately with reduced motion", () => {
  const { animate } = setup(true);
  const view = render(lesson("Scheduled"));
  view.rerender(lesson("Attended"));
  expect(animate).not.toHaveBeenCalled();
  expect(view.getByRole("button").textContent).toBe("Attended");
});
