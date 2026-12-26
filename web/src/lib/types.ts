export type Round = "jeopardy" | "double" | "final";

export interface Category {
  id: string;
  title: string;
  description: string;
  tags: string[];
  round?: Round;
  position?: number;
}

export interface BoardSummary {
  id: string; name: string; description: string; tags: string[];
  categories: number; clues: number;
}

export interface Clue {
  id: string;
  category_id: string;
  round: Round;
  value: number;
  question: string;
  answer: string;
  daily_double: boolean;
}

export interface BoardFull {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  categories: Category[];
  clues: Clue[];
}

export interface Player {
  id: string;
  name: string;
  color: string;
  key: string; // e.code, e.g. "KeyA"
  keyLabel: string; // human label
  score: number;
}

export const PLAYER_COLORS = [
  { name: "Rose", value: "#ff5470" },
  { name: "Teal", value: "#3ddad7" },
  { name: "Gold", value: "#ffcc57" },
  { name: "Mint", value: "#7cf29c" },
  { name: "Violet", value: "#b28bff" },
] as const;

export const DEFAULT_PLAYERS: Player[] = [
  { id: "p1", name: "Player 1", color: "#ff5470", key: "KeyA", keyLabel: "A", score: 0 },
  { id: "p2", name: "Player 2", color: "#3ddad7", key: "KeyF", keyLabel: "F", score: 0 },
  { id: "p3", name: "Player 3", color: "#ffcc57", key: "KeyL", keyLabel: "L", score: 0 },
];

export function keyLabelFor(code: string, key?: string): string {
  if (key && key.length === 1 && code !== "Space") return key.toUpperCase();
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return code.slice(6);
  if (code === "Space") return "Space";
  if (code === "Enter") return "Enter";
  if (code === "NumpadEnter") return "Enter";
  return code;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Validate and repair players loaded from localStorage. Returns null when unrecoverable. */
export function normalizePlayers(raw: unknown): Player[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 4) return null;
  const ids = new Set<string>();
  const keys = new Set<string>();
  const out: Player[] = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i] as Partial<Player> | null;
    if (!p || typeof p !== "object") return null;
    if (typeof p.id !== "string" || !p.id || ids.has(p.id)) return null;
    if (typeof p.key !== "string" || !p.key || keys.has(p.key)) return null;
    ids.add(p.id);
    keys.add(p.key);
    const name = typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 20) : `Player ${i + 1}`;
    const color = typeof p.color === "string" && HEX.test(p.color) ? p.color : PLAYER_COLORS[i % PLAYER_COLORS.length].value;
    const score = typeof p.score === "number" && Number.isFinite(p.score) ? Math.round(p.score) : 0;
    const keyLabel = typeof p.keyLabel === "string" && p.keyLabel ? p.keyLabel : keyLabelFor(p.key);
    out.push({ id: p.id, name, color, key: p.key, keyLabel, score });
  }
  return out;
}
