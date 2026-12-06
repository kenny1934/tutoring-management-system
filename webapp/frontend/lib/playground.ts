import { isPlaygroundActivityUrl } from "./exercise-utils";

export const PLAYGROUND_ORIGIN = "https://playground.mathconcept.workers.dev";
export interface PlaygroundSelection { url: string; title: string }
export interface PlaygroundTopic {
  name_en: string | null;
  name_zh: string | null;
  codes: { code_space: string; code: string }[];
}
export interface PlaygroundContext {
  grades: string[];
  topics: PlaygroundTopic[];
  incomplete: boolean;
}

export function readPlaygroundSelection(data: unknown): PlaygroundSelection[] | null {
  if (!data || typeof data !== "object" || !("type" in data) || data.type !== "playground:select"
    || !("activities" in data) || !Array.isArray(data.activities)
    || !data.activities.length || data.activities.length > 150) return null;
  const seen = new Set<string>();
  const result: PlaygroundSelection[] = [];
  for (const item of data.activities) {
    if (!item || typeof item.url !== "string" || !isPlaygroundActivityUrl(item.url)
      || typeof item.title !== "string" || !item.title.trim() || item.title.length > 200) return null;
    const parsed = new URL(item.url);
    const url = `${PLAYGROUND_ORIGIN}${parsed.pathname.replace(/\/?$/, "/")}`;
    if (!seen.has(url)) { seen.add(url); result.push({ url, title: item.title.trim() }); }
  }
  return result;
}

/** Presentation parameters belong to the frame, never the saved exercise URL. */
export function playgroundFrameUrl(url: string, parentOrigin: string): string {
  const target = new URL(url);
  target.searchParams.set("embed", "csm");
  target.searchParams.set("parent_origin", parentOrigin);
  return target.href;
}
