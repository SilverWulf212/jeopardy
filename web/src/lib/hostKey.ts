import type { Round } from "./types";

function origin(): string {
  try {
    if (typeof window !== "undefined" && window.location?.origin) return window.location.origin;
  } catch { /* SSR / sandboxed */ }
  try {
    if (typeof location !== "undefined" && location.origin) return location.origin;
  } catch { /* SSR / sandboxed */ }
  return "";
}

/** Relative path to the host answer key for a board (no origin). */
export function hostKeyPath(boardId: string): string {
  return `/?host=${encodeURIComponent(boardId)}`;
}

/** Absolute URL to the host answer key on the current origin (falls back to a relative path). */
export function hostKeyUrl(boardId: string): string {
  return `${origin()}${hostKeyPath(boardId)}`;
}

export function hostRoundLabel(r: Round): string {
  if (r === "double") return "Double Jeopardy";
  if (r === "final") return "Final Jeopardy";
  return "Jeopardy";
}
