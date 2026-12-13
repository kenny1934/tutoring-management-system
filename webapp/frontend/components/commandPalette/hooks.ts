import { useCallback, useEffect, useState } from "react";
import { RECENT_SEARCHES_KEY, MAX_RECENT_SEARCHES } from "./types";

function read(key: string): string[] {
  try {
    const items: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (Array.isArray(items)) return items.filter(item => typeof item === "string").slice(0, MAX_RECENT_SEARCHES);
  } catch { /* Storage can be disabled. */ }
  return [];
}

export function useRecentSearches(scope: string) {
  const key = RECENT_SEARCHES_KEY + ":" + scope;
  const [history, setHistory] = useState(() => ({ key, items: read(key) }));
  if (history.key !== key) setHistory({ key, items: read(key) });

  useEffect(() => {
    // The old shared list has no owner, so it cannot safely be migrated.
    try { localStorage.removeItem(RECENT_SEARCHES_KEY); } catch {}
  }, []);
  useEffect(() => {
    try {
      if (history.items.length) sessionStorage.setItem(history.key, JSON.stringify(history.items));
      else sessionStorage.removeItem(history.key);
    } catch { /* Keep the in-memory list usable. */ }
  }, [history]);
  const saveRecentSearch = useCallback((term: string) => {
    setHistory(prev => ({ key: prev.key, items: [term, ...prev.items.filter(s => s.toLowerCase() !== term.toLowerCase())].slice(0, MAX_RECENT_SEARCHES) }));
  }, []);
  return {
    recentSearches: history.items, saveRecentSearch,
    clearRecentSearch: (term: string) => setHistory({ key, items: history.items.filter(s => s !== term) }),
    clearAllRecentSearches: () => setHistory({ key, items: [] }),
  };
}
