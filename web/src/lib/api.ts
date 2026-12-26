import type { BoardFull, BoardSummary, Category, Clue } from "./types";

const BASE = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

async function j<T>(res: Response): Promise<T> {
  const text = await res.text();
  let body: any = null;
  if (text) { try { body = JSON.parse(text); } catch { /* non-JSON body */ } }
  if (!res.ok) {
    const msg = (body && typeof body.error === "string" && body.error) || `API ${res.status}`;
    throw new ApiError(res.status, msg, body?.details);
  }
  return body as T;
}

export const adminToken = {
  get: () => { try { return sessionStorage.getItem("j-admin-token") ?? ""; } catch { return ""; } },
  set: (t: string) => { try { sessionStorage.setItem("j-admin-token", t); } catch {} },
};

function headers(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const t = adminToken.get();
  if (t) h["x-admin-token"] = t;
  return h;
}

export interface BoardPayload {
  name: string;
  description?: string;
  tags?: string[];
  jeopardy?: string[];
  double?: string[];
  final?: string;
}

export const api = {
  health: () => fetch(`${BASE}/api/health`).then((r) => j<{ ok: boolean; time: string }>(r)),
  voiceStatus: (): Promise<{ available: boolean; stt?: boolean; tts?: boolean }> =>
    fetch(`${BASE}/api/voice/status`).then((r) => j<{ available: boolean; stt?: boolean; tts?: boolean }>(r)),
  hostLockStatus: (boardId: string): Promise<{ locked: boolean }> =>
    fetch(`${BASE}/api/host-lock/${encodeURIComponent(boardId)}`).then((r) => j<{ locked: boolean }>(r)),
  setHostLock: (boardId: string, pin: string): Promise<{ ok: boolean; locked: boolean }> =>
    fetch(`${BASE}/api/host-lock/${encodeURIComponent(boardId)}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ pin }),
    }).then((r) => j<{ ok: boolean; locked: boolean }>(r)),
  unlockHost: (boardId: string, pin: string): Promise<{ ok: boolean }> =>
    fetch(`${BASE}/api/host-lock/${encodeURIComponent(boardId)}/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    }).then((r) => j<{ ok: boolean }>(r)),
  tags: (): Promise<string[]> => fetch(`${BASE}/api/tags`).then((r) => j<string[]>(r)),
  categories: (tag?: string, q?: string): Promise<Category[]> => {
    const p = new URLSearchParams();
    if (tag) p.set("tag", tag);
    if (q) p.set("q", q);
    const s = p.toString();
    return fetch(`${BASE}/api/categories${s ? `?${s}` : ""}`).then((r) => j<Category[]>(r));
  },
  createCategory: (title: string, description = "", tags: string[] = []) =>
    fetch(`${BASE}/api/categories`, {
      method: "POST", headers: headers(),
      body: JSON.stringify({ title, description, tags }),
    }).then((r) => j<Category>(r)),
  updateCategory: (id: string, title: string, description = "", tags: string[] = []) =>
    fetch(`${BASE}/api/categories/${id}`, {
      method: "PUT", headers: headers(),
      body: JSON.stringify({ title, description, tags }),
    }).then((r) => j<Category>(r)),
  deleteCategory: (id: string) =>
    fetch(`${BASE}/api/categories/${id}`, { method: "DELETE", headers: headers() }).then((r) => j<{ ok: boolean }>(r)),

  clues: (category_id?: string): Promise<Clue[]> =>
    fetch(`${BASE}/api/clues${category_id ? `?category_id=${category_id}` : ""}`).then((r) => j<Clue[]>(r)),
  createClue: (c: Omit<Clue, "id">) =>
    fetch(`${BASE}/api/clues`, {
      method: "POST", headers: headers(),
      body: JSON.stringify(c),
    }).then((r) => j<Clue>(r)),
  updateClue: (id: string, c: Omit<Clue, "id">) =>
    fetch(`${BASE}/api/clues/${id}`, {
      method: "PUT", headers: headers(),
      body: JSON.stringify(c),
    }).then((r) => j<Clue>(r)),
  deleteClue: (id: string) =>
    fetch(`${BASE}/api/clues/${id}`, { method: "DELETE", headers: headers() }).then((r) => j<{ ok: boolean }>(r)),

  boards: (tag?: string) =>
    fetch(`${BASE}/api/boards${tag ? `?tag=${encodeURIComponent(tag)}` : ""}`).then((r) => j<BoardSummary[]>(r)),
  board: (id: string): Promise<BoardFull> => fetch(`${BASE}/api/boards/${encodeURIComponent(id)}`).then((r) => j<BoardFull>(r)),
  createBoard: (b: BoardPayload) =>
    fetch(`${BASE}/api/boards`, {
      method: "POST", headers: headers(),
      body: JSON.stringify(b),
    }).then((r) => j<{ id: string; name: string }>(r)),
  updateBoard: (id: string, b: BoardPayload) =>
    fetch(`${BASE}/api/boards/${encodeURIComponent(id)}`, {
      method: "PUT", headers: headers(),
      body: JSON.stringify(b),
    }).then((r) => j<{ id: string; name: string }>(r)),
  deleteBoard: (id: string) =>
    fetch(`${BASE}/api/boards/${encodeURIComponent(id)}`, { method: "DELETE", headers: headers() }).then((r) => j<{ ok: boolean }>(r)),
};
