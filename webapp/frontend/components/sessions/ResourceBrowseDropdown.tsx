"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { Compass, ExternalLink, ChevronDown } from "lucide-react";
import { buttonClasses } from "@/components/controls";

const RESOURCES = [
  {
    name: "MathConcept Playground",
    url: "https://playground.mathconcept.workers.dev/",
    color: "#ec0000",
    embed: true,
    linkFormat: "playground.mathconcept.workers.dev/activities/.../",
    hint: "Embeds activity inline",
  },
  {
    name: "YouTube",
    url: "https://www.youtube.com",
    color: "#ef4444",
    embed: true,
    linkFormat: "youtube.com/watch?v=...",
    hint: "Embeds video player inline",
  },
  {
    name: "Google Slides",
    url: "https://slides.google.com",
    color: "#eab308",
    embed: true,
    linkFormat: "docs.google.com/presentation/d/.../edit",
    hint: "Embeds slide viewer inline",
  },
  {
    name: "Google Docs",
    url: "https://docs.google.com",
    color: "#4285f4",
    embed: true,
    linkFormat: "docs.google.com/document/d/.../edit",
    hint: "Embeds document preview inline",
  },
  {
    name: "Desmos",
    url: "https://www.desmos.com/calculator",
    color: "#22c55e",
    embed: true,
    linkFormat: "desmos.com/calculator/...",
    hint: "Embeds interactive graph inline",
  },
  {
    name: "GeoGebra",
    url: "https://www.geogebra.org/materials",
    color: "#14b8a6",
    embed: true,
    linkFormat: "geogebra.org/m/...",
    hint: "Embeds interactive tool inline",
  },
  {
    name: "PhET",
    url: "https://phet.colorado.edu/en/simulations/filter?subjects=math-and-statistics",
    color: "#f97316",
    embed: true,
    linkFormat: "phet.colorado.edu/en/simulations/...",
    hint: "Embeds simulation inline",
  },
  {
    name: "Kahoot",
    url: "https://create.kahoot.it/discover",
    color: "#8b5cf6",
    embed: true,
    linkFormat: "create.kahoot.it/details/...",
    hint: "Embeds quiz preview card",
  },
  {
    name: "Polypad",
    url: "https://polypad.amplify.com",
    color: "#06b6d4",
    embed: true,
    linkFormat: "Paste the embed code or URL",
    hint: "Embeds interactive manipulatives inline",
  },
  {
    name: "Wayground",
    url: "https://wayground.com/admin/resource-library/curriculums/mathematics",
    color: "#ec4899",
    embed: false,
    linkFormat: "wayground.com/.../quiz/...",
    hint: "Opens in new tab",
  },
];

export function ResourceBrowseDropdown({ onPlayground }: { onPlayground?: () => void }) {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false); // controls mount/unmount with exit delay
  const [closing, setClosing] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const doClose = useCallback(() => {
    setClosing(true);
    setTimeout(() => {
      setOpen(false);
      setVisible(false);
      setClosing(false);
    }, 120);
  }, []);

  const toggle = useCallback(() => {
    if (open) {
      doClose();
    } else {
      setOpen(true);
      setVisible(true);
    }
  }, [open, doClose]);

  const updatePosition = useCallback(() => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const dropH = 420;
    const dropW = Math.min(320, window.innerWidth - 16);

    const top = rect.top > dropH
      ? rect.top - dropH - 4
      : rect.bottom + 4;

    let left = rect.right - dropW;
    if (left < 8) left = 8;
    if (left + dropW > window.innerWidth - 8) left = window.innerWidth - dropW - 8;

    setPos({ top, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handleClick = (e: MouseEvent) => {
      if (dropRef.current?.contains(e.target as Node)) return;
      if (btnRef.current?.contains(e.target as Node)) return;
      doClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") doClose();
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, updatePosition, doClose]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="true"
        className={`${buttonClasses({ variant: "secondary" })} gap-0.5 px-1.5 flex-shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:hidden`}
        title="Browse educational resources"
        aria-label="Browse educational resources"
      >
        <Compass className="h-4 w-4 text-accent-ink" />
        <ChevronDown className={`h-3 w-3 text-ink-subtle transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>

      {visible && pos && createPortal(
        <div
          ref={dropRef}
          className="fixed z-[9999] w-80 max-w-[calc(100vw-1rem)] bg-raised-2 border border-line rounded-lg shadow-xl overflow-hidden"
          style={{
            top: pos.top,
            left: pos.left,
            animation: closing
              ? "resource-dropdown-out 120ms ease-in forwards"
              : "resource-dropdown-in 150ms ease-out",
          }}
        >
          <div className="px-3 py-2 bg-tint border-b border-line">
            <p className="text-[11px] font-medium text-foreground">
              Browse resources
            </p>
            <p className="text-[11px] text-ink-subtle mt-0.5">
              Open a site, find content, copy the link, paste it here
            </p>
          </div>

          <div className="max-h-[320px] overflow-y-auto divide-y divide-line">
            {RESOURCES.map((r) => (
              <a
                key={r.name}
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  if (r.name === "MathConcept Playground" && onPlayground) {
                    event.preventDefault();
                    btnRef.current?.focus();
                    onPlayground();
                  }
                  doClose();
                }}
                className="flex items-center gap-2.5 px-3 py-2 hover:bg-wash transition-colors group"
              >
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: r.color }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-foreground">
                      {r.name}
                    </span>
                    <ExternalLink className="h-2.5 w-2.5 text-ink-subtle opacity-0 group-hover:opacity-100 transition-opacity" />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                    <code className="text-[11px] text-ink-subtle truncate">
                      {r.linkFormat}
                    </code>
                    <span className="text-[11px] text-ink-subtle flex-shrink-0">
                      &middot; {r.hint}
                    </span>
                  </div>
                </div>
              </a>
            ))}
          </div>

          <div className="px-3 py-1.5 border-t border-line bg-tint">
            <p className="text-[11px] text-ink-subtle text-center">
              Any URL works. Unsupported sites open in a new tab.
            </p>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
