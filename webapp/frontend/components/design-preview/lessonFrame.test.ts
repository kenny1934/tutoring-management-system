import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelLessonFrameNavigation, connectLessonFrame, startLessonReveal } from "./lessonFrame";

const spring = vi.hoisted(() => vi.fn((from: number, to: number, options: {
  velocity: number; onUpdate: (value: number) => void; onComplete: () => void;
}) => ({ from, to, options, stop: vi.fn() })));

vi.mock("framer-motion", async importOriginal => ({
  ...await importOriginal<typeof import("framer-motion")>(),
  animate: spring,
}));

afterEach(() => { spring.mockClear(); vi.restoreAllMocks(); window.history.replaceState({}, "", "/"); });

describe("embedded lesson navigation requests", () => {
  it("uses the existing save guard for navigation, validates the sender and reports Stay to the host", () => {
    const parentDescriptor = Object.getOwnPropertyDescriptor(window, "parent")!;
    const parent = { postMessage: vi.fn() };
    Object.defineProperty(window, "parent", { configurable: true, value: parent });
    window.history.replaceState({}, "", "/sessions/lesson?lesson_frame=test-token");
    const stage = document.createElement("div"); document.body.append(stage);
    const navigation = document.createElement("nav");
    const notifications = document.createElement("div");
    notifications.setAttribute("data-lesson-frame-interactive", "");
    document.body.append(navigation, notifications);
    const exit = vi.fn(), navigate = vi.fn();
    const disconnect = connectLessonFrame(exit, stage, navigate);
    const send = (type: string, overrides: Partial<MessageEventInit> = {}) => window.dispatchEvent(new MessageEvent("message", {
      source: parent as unknown as Window, origin: window.location.origin, data: { type, token: "test-token" }, ...overrides,
    }));
    try {
      expect(navigation.inert).toBe(true);
      expect(notifications.inert).not.toBe(true);
      send("csm-wide-navigate-request", { source: window });
      send("csm-wide-navigate-request", { origin: "https://other.invalid" });
      send("csm-wide-navigate-request", { data: { type: "csm-wide-navigate-request", token: "wrong" } });
      expect(navigate).not.toHaveBeenCalled();
      send("csm-wide-navigate-request"); expect(navigate).toHaveBeenCalledOnce(); expect(exit).not.toHaveBeenCalled();
      send("csm-wide-exit-request"); expect(exit).toHaveBeenCalledOnce();
      cancelLessonFrameNavigation();
      expect(parent.postMessage).toHaveBeenCalledWith({ type: "csm-wide-navigation-cancelled", token: "test-token" }, window.location.origin);
      disconnect(); expect(navigation.inert).not.toBe(true); send("csm-wide-navigate-request"); expect(navigate).toHaveBeenCalledOnce();
    } finally { disconnect(); stage.remove(); navigation.remove(); notifications.remove(); Object.defineProperty(window, "parent", parentDescriptor); }
  });

  it("does not change a standalone lesson's app navigation", () => {
    window.history.replaceState({}, "", "/sessions/lesson?ui-preview=motion");
    const stage = document.createElement("div"); document.body.append(stage);
    const exit = vi.fn(); const disconnect = connectLessonFrame(exit, stage);
    expect(stage.inert).not.toBe(true);
    cancelLessonFrameNavigation(); expect(exit).not.toHaveBeenCalled();
    disconnect(); stage.remove();
  });
});

it("reverses the live lesson clip and only removes the workspace when the spring settles", () => {
  const surface = document.createElement("div");
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 500));
  const reveal = startLessonReveal(surface, { top: 120, right: 380, bottom: 170, left: 40 });
  const opening = spring.mock.results[0].value;
  const onClosed = vi.fn();
  try {
    opening.options.onUpdate(0.42);
    const visibleClip = surface.style.clipPath;

    reveal.close(onClosed);

    const closing = spring.mock.results[1].value;
    expect(opening.stop).toHaveBeenCalledOnce();
    expect(closing.from).toBe(0.42);
    expect(closing.to).toBe(0);
    expect(surface.style.clipPath).toBe(visibleClip);
    expect(onClosed).not.toHaveBeenCalled();

    closing.options.onComplete();
    expect(onClosed).toHaveBeenCalledOnce();
  } finally {
    reveal.dispose();
  }
});
