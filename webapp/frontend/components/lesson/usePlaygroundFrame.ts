"use client";

import { useCallback, useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { PLAYGROUND_ORIGIN } from "@/lib/playground";

/** Send theme changes without recreating the live activity. */
export function usePlaygroundFrame(enabled: boolean, context?: unknown) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { resolvedTheme } = useTheme();
  const send = useCallback(() => {
    if (enabled) frame.current?.contentWindow?.postMessage({
      type: "csm:context", version: 1,
      theme: resolvedTheme === "dark" ? "dark" : "light", context,
    }, PLAYGROUND_ORIGIN);
  }, [enabled, resolvedTheme, context]);
  useEffect(() => {
    if (!enabled) return;
    const receive = (event: MessageEvent) => {
      if (event.origin === PLAYGROUND_ORIGIN && event.source === frame.current?.contentWindow
        && event.data?.type === "playground:ready") send();
    };
    window.addEventListener("message", receive);
    send();
    return () => window.removeEventListener("message", receive);
  }, [enabled, send]);
  return { frame, send };
}
