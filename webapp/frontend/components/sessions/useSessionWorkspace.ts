"use client";

import { useEffect, useRef, useState } from "react";

/** Measure the space after the app sidebar, including split-window resizing. */
export function useSessionWorkspace() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [dock, setDock] = useState(true);
  const [columns, setColumns] = useState(true);
  const [compact, setCompact] = useState(false);
  const [detailWidth, setDetailWidth] = useState(560);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("sessions-workspace") ?? "null");
      if (saved) {
        if (typeof saved.dock === "boolean") setDock(saved.dock);
        if (typeof saved.columns === "boolean") setColumns(saved.columns);
        if (typeof saved.compact === "boolean") setCompact(saved.compact);
        if (typeof saved.detailWidth === "number" && Number.isFinite(saved.detailWidth)) setDetailWidth(Math.max(480, Math.min(640, saved.detailWidth)));
      }
    } catch { /* A storage restriction must not prevent opening the register. */ }
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(node.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const save = (next: { dock?: boolean; columns?: boolean; compact?: boolean; detailWidth?: number }) => {
    const settings = { dock, columns, compact, detailWidth, ...next };
    settings.detailWidth = Math.max(480, Math.min(640, settings.detailWidth));
    setDock(settings.dock);
    setColumns(settings.columns);
    setCompact(settings.compact);
    setDetailWidth(settings.detailWidth);
    try { localStorage.setItem("sessions-workspace", JSON.stringify(settings)); } catch { /* Optional preference. */ }
  };

  return { ref, width, dock, columns, compact, detailWidth, save };
}
