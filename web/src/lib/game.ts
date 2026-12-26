import type { BoardFull, Clue, Round } from "./types";

export function categoriesForRound(board: BoardFull, round: Round) {
  return board.categories
    .filter((c) => (c.round ?? "jeopardy") === round)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

export function cluesFor(board: BoardFull, categoryId: string, round: Round): Clue[] {
  return board.clues
    .filter((c) => c.category_id === categoryId && c.round === round)
    .sort((a, b) => a.value - b.value);
}

export function cluesForRound(board: BoardFull, round: Round): Clue[] {
  return board.clues.filter((c) => c.round === round);
}

/**
 * A round is only clear when it actually has clues and every one has been played.
 * (A category with zero clues must never auto-skip the whole round.)
 */
export function isBoardClear(board: BoardFull, round: Round, usedIds: Set<string>): boolean {
  const clues = cluesForRound(board, round);
  return clues.length > 0 && clues.every((c) => usedIds.has(c.id));
}

export function playedCount(board: BoardFull, round: Round, usedIds: Set<string>): number {
  return cluesForRound(board, round).filter((c) => usedIds.has(c.id)).length;
}

export function roundMaxClue(board: BoardFull, round: Round): number {
  const values = cluesForRound(board, round).map((c) => c.value);
  if (values.length) return Math.max(...values);
  return round === "double" ? 2000 : 1000;
}

export function applyScore(score: number, value: number, correct: boolean): number {
  return correct ? score + value : score - value;
}

/** Final Jeopardy: a player with a positive score may wager up to that score; otherwise up to the max clue. */
export function maxFinalWager(score: number, maxClue = 2000): number {
  return score > 0 ? Math.floor(score) : Math.max(0, Math.floor(maxClue));
}

/** Daily Double: up to the greater of the player's score or the round's max clue value. */
export function maxDailyDoubleWager(score: number, roundMax: number): number {
  return Math.max(Math.floor(score), Math.floor(roundMax), 0);
}

export function clampWager(wager: number, max: number): number {
  if (!Number.isFinite(wager)) return 0;
  return Math.min(Math.max(Math.floor(wager), 0), Math.max(0, Math.floor(max)));
}

/** Parse a typed wager ("$1,200", "400", ""). Returns null for anything that is not a whole dollar amount. */
export function parseWager(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function formatMoney(n: number): string {
  const abs = Math.abs(Math.round(n)).toLocaleString("en-US");
  return n < 0 ? `\u2212$${abs}` : `$${abs}`;
}

export function formatDelta(n: number): string {
  const abs = Math.abs(Math.round(n)).toLocaleString("en-US");
  return `${n < 0 ? "\u2212" : "+"}$${abs}`;
}
