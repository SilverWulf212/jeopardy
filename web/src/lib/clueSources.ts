import raw from "../data/clueSources.json";

export interface ClueSource {
  title: string;
  url: string;
}

const SOURCES = (raw ?? {}) as Record<string, { title?: string; url?: string } | undefined>;

/** Wikipedia citation for a clue, keyed by the clue's question text. */
export function clueSource(question: string | undefined | null): ClueSource | null {
  if (!question) return null;
  const hit = SOURCES[question];
  if (!hit || typeof hit.url !== "string" || !hit.url) return null;
  return { title: typeof hit.title === "string" && hit.title ? hit.title : "Wikipedia", url: hit.url };
}
