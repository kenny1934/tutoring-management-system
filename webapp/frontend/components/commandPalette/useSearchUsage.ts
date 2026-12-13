import { useCallback, useEffect, useRef, type RefObject } from "react";
import { recordFeatureEvents } from "@/lib/api";
import type { SearchOrigin } from "@/contexts/CommandPaletteContext";
import type { ResultItem } from "./types";

type Selection = Exclude<ResultItem["type"], "more"> | "courseware" | "suggestion";

// Only fixed categories cross the API boundary. No search text, route,
// filter values or record identifiers belong in these events.
export function useSearchUsage(isOpen: boolean, origin: RefObject<SearchOrigin | null>) {
  const opening = useRef<{ token: string; selected: boolean } | null>(null);
  const restoring = useRef(false);
  useEffect(() => {
    const place = origin.current;
    if (isOpen && place && opening.current?.token !== place.token) {
      const source = restoring.current ? "return" : !place.anchor ? "keyboard"
        : place.source?.closest("[data-sidebar-panel]") ? "sidebar" : "mobile";
      restoring.current = false;
      opening.current = { token: place.token, selected: false };
      recordFeatureEvents([{ event_key: `search.open.${source}` }]);
    } else if (!isOpen && opening.current) {
      if (!opening.current.selected) recordFeatureEvents([{ event_key: "search.dismissed" }]);
      opening.current = null;
    }
  }, [isOpen, origin]);
  const select = useCallback((category: Selection) => {
    if (!opening.current) return;
    opening.current.selected = true;
    recordFeatureEvents([{ event_key: `search.select.${category}` }]);
  }, []);
  return { select, restoring };
}

// Count a settled response once, even if the surrounding list rerenders.
export function useSearchOutcome(area: "records" | "courseware", request: string, settled: boolean, empty: boolean) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!settled || last.current === request) return;
    last.current = request;
    recordFeatureEvents([{ event_key: `search.results.${area}.${empty ? "empty" : "matched"}` }]);
  }, [area, request, settled, empty]);
}
