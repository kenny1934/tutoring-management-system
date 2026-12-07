import { animate, motionValue } from "framer-motion";
import { protectOverlayHistory } from "@/hooks/useBackToClose";

export const LESSON_DISMISS_OVERLAY_EVENT = "csm-native-lesson-dismiss-overlay";

/** An overlay above the lesson gets the first chance to answer the host's Back request. */
export function dismissLessonOverlay() {
  return !window.dispatchEvent(new Event(LESSON_DISMISS_OVERLAY_EVENT, { cancelable: true }));
}

export const LESSON_OPEN_EVENT = "csm-native-wide-lesson-open";
export const LESSON_FRAME_PARAMETER = "lesson_frame";

/** Local file frames have opaque message origins even when location.origin says file://. */
export function lessonFrameOrigin() {
  return window.location.protocol === "file:" ? "null" : window.location.origin;
}

export type LessonOpening = {
  href: string;
  kind?: "single" | "class";
  source: HTMLElement;
  /** A detail sheet can remain open while its row supplies the transition origin. */
  returnFocus?: HTMLElement | null;
  identity?: HTMLElement | null;
  from: Pick<DOMRect, "left" | "top" | "right" | "bottom">;
  tutor: string;
  slot: string;
  date: string;
  location: string;
  student?: string;
  grade?: string | null;
  school?: string | null;
  beforeNavigate?: () => void;
};

/** A mounted source page can accept the ordinary click; modified clicks keep their native link behaviour. */
export function requestLessonOpening(opening: LessonOpening) {
  const event = new CustomEvent<LessonOpening>(LESSON_OPEN_EVENT, { detail: opening, cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

export function lessonFrameToken() {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(LESSON_FRAME_PARAMETER);
}

/** The child asks its existing exit/ink guard before it tells the host it can close. */
export function connectLessonFrame(attemptExit: () => void, stage?: HTMLElement | null, attemptNavigation = attemptExit) {
  const token = lessonFrameToken();
  if (!token || window.parent === window) return () => {};
  // The host supplies the app navigation. Keep the child's cropped copy out of keyboard navigation.
  const outside: { el: HTMLElement; inert: boolean }[] = [];
  let branch = stage;
  while (branch?.parentElement) {
    const parent = branch.parentElement;
    for (const el of parent.children) {
      if (el === branch || !(el instanceof HTMLElement) || el.matches("script, style, [data-lesson-frame-interactive]")) continue;
      outside.push({ el, inert: el.inert }); el.inert = true;
    }
    if (parent === document.body) break;
    branch = parent;
  }
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== lessonFrameOrigin() || event.data?.token !== token) return;
    if (event.data.type === "csm-wide-exit-request") attemptExit();
    if (event.data.type === "csm-wide-navigate-request") attemptNavigation();
  };
  window.addEventListener("message", onMessage);
  window.parent.postMessage({ type: "csm-wide-ready", token }, lessonFrameOrigin() === "null" ? "*" : lessonFrameOrigin());
  return () => {
    window.removeEventListener("message", onMessage);
    outside.forEach(({ el, inert }) => { el.inert = inert; });
  };
}

export function cancelLessonFrameNavigation() {
  const token = lessonFrameToken();
  if (!token || window.parent === window) return;
  window.parent.postMessage({ type: "csm-wide-navigation-cancelled", token }, lessonFrameOrigin() === "null" ? "*" : lessonFrameOrigin());
}

export function closeLessonFrame() {
  const token = lessonFrameToken();
  if (!token || window.parent === window) return false;
  window.parent.postMessage({ type: "csm-wide-closed", token }, lessonFrameOrigin() === "null" ? "*" : lessonFrameOrigin());
  return true;
}

const pendingHistoryCleanup = new Map<string, object>();

/** Back asks the lesson to save; a lesson that needs confirmation remains mounted. */
export function guardLessonHistory(token: string, attemptExit: () => void) {
  const releaseOverlayHistory = protectOverlayHistory("csmWideLesson", token);
  const href = window.location.href;
  const push = () => window.history.pushState({ ...window.history.state, csmWideLesson: token }, "", href);
  let closing = false;
  // Strict Mode reconnects effects immediately. Reuse that lesson's existing
  // entry and cancel its pending cleanup instead of moving browser history.
  pendingHistoryCleanup.delete(token);
  if (window.history.state?.csmWideLesson !== token) push();
  const onBack = () => {
    if (closing || window.history.state?.csmWideLesson === token) return;
    push();
    attemptExit();
  };
  window.addEventListener("popstate", onBack);
  return () => {
    closing = true;
    window.removeEventListener("popstate", onBack);
    releaseOverlayHistory();
    const pending = {};
    pendingHistoryCleanup.set(token, pending);
    queueMicrotask(() => {
      if (pendingHistoryCleanup.get(token) !== pending) return;
      pendingHistoryCleanup.delete(token);
      if (window.location.href === href && window.history.state?.csmWideLesson === token) window.history.back();
    });
  };
}

const LESSON_SPRING = {
  type: "spring", stiffness: 420, damping: 41, mass: 1,
  restDelta: 0.001, restSpeed: 0.02,
} as const;

/** Drive both directions with one progress value so Back can retarget the visible clip. */
export function startLessonReveal(surface: HTMLElement, from: LessonOpening["from"]) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const originalClip = surface.style.clipPath;
  const progress = motionValue(reduced.matches ? 1 : 0);
  let animation: ReturnType<typeof animate> | undefined;
  let onClosed: (() => void) | undefined;
  const inset = (value: number, max: number) => Math.max(0, Math.min(value, max));
  function measureClip() {
    const rect = surface.getBoundingClientRect();
    return [
      inset(from.top - rect.top, rect.height), inset(rect.right - from.right, rect.width),
      inset(rect.bottom - from.bottom, rect.height), inset(from.left - rect.left, rect.width),
    ];
  }
  let edges = measureClip();

  function play(target: 0 | 1) {
    const initial = progress.get();
    const velocity = progress.getVelocity();
    animation?.stop();
    // A settled workspace may have resized. An interrupted opening must keep
    // its original clip geometry so the first closing frame matches.
    if (initial === 1) edges = measureClip();
    function paint(value: number) {
      progress.set(value);
      const remaining = 1 - Math.max(0, Math.min(value, 1));
      surface.style.clipPath = `inset(${edges.map(edge => `${edge * remaining}px`).join(" ")} round ${6 * remaining}px)`;
    }
    function complete() {
      progress.set(target);
      if (target === 1) surface.style.clipPath = originalClip;
      else {
        paint(0);
        const close = onClosed;
        onClosed = undefined;
        close?.();
      }
    }
    if (reduced.matches || (initial === target && velocity === 0)) {
      complete();
      return;
    }
    paint(initial);
    animation = animate(initial, target, { ...LESSON_SPRING, velocity, onUpdate: paint, onComplete: complete });
  }

  const onMotionChange = () => {
    if (reduced.matches) play(onClosed ? 0 : 1);
  };
  reduced.addEventListener("change", onMotionChange);
  play(1);

  return {
    close(complete: () => void) {
      onClosed = complete;
      play(0);
    },
    dispose() {
      onClosed = undefined;
      reduced.removeEventListener("change", onMotionChange);
      animation?.stop();
      surface.style.clipPath = originalClip;
    },
  };
}
