import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { z } from "zod";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { pool, query } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable("x-powered-by");
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// ---------- helpers ----------
const CategorySchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(""),
  tags: z.array(z.string().min(1).max(40)).max(10).optional().default([]),
});
const ClueSchema = z.object({
  category_id: z.string().uuid(),
  round: z.enum(["jeopardy", "double", "final"]).default("jeopardy"),
  value: z.number().int().min(0).max(10000),
  question: z.string().min(1),
  answer: z.string().min(1),
  daily_double: z.boolean().optional().default(false),
});
const BoardSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(""),
  tags: z.array(z.string().min(1).max(40)).max(10).optional().default([]),
  jeopardy: z.array(z.string().uuid()).max(6).optional(),
  double: z.array(z.string().uuid()).max(6).optional(),
  final: z.string().uuid().optional(),
});

function asyncHandler(fn: any) {
  return (req: any, res: any, next: any) => Promise.resolve(fn(req, res, next)).catch(next);
}

function normTags(tags: string[] | undefined): string[] {
  return [...new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

// Public can read/play. Writes require ADMIN_TOKEN. Fail closed in production.
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? "";
const IS_PROD = process.env.NODE_ENV === "production";
const tokenBuf = Buffer.from(ADMIN_TOKEN, "utf8");
function tokenMatches(given: unknown): boolean {
  if (typeof given !== "string" || !ADMIN_TOKEN) return false;
  const b = Buffer.from(given, "utf8");
  return b.length === tokenBuf.length && timingSafeEqual(b, tokenBuf);
}
function requireAdmin(req: any, res: any, next: any) {
  if (!ADMIN_TOKEN) {
    if (IS_PROD) return res.status(503).json({ error: "admin token not configured" });
    return next();
  }
  if (tokenMatches(req.headers["x-admin-token"])) return next();
  res.status(401).json({ error: "admin token required" });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/** Fixed-window in-memory limiter. Returns true while the caller is under the limit. */
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function underRateLimit(scope: string, key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateBuckets.size > 4000) {
    for (const [k, v] of rateBuckets) if (v.resetAt <= now) rateBuckets.delete(k);
  }
  const k = `${scope}:${key}`;
  const cur = rateBuckets.get(k);
  if (!cur || cur.resetAt <= now) {
    rateBuckets.set(k, { count: 1, resetAt: now + windowMs });
    return true;
  }
  cur.count += 1;
  return cur.count <= max;
}

app.get("/api/tags", asyncHandler(async (_req: any, res: any) => {
  const rows = await query<{ tag: string }>(
    `SELECT DISTINCT unnest(tags) AS tag FROM categories WHERE tags <> '{}'
     UNION SELECT DISTINCT unnest(tags) FROM boards WHERE tags <> '{}' ORDER BY 1`
  );
  res.json(rows.map((r) => r.tag));
}));

// ---------- health ----------
app.get("/api/health", asyncHandler(async (_req: any, res: any) => {
  await pool.query("SELECT 1");
  res.json({ ok: true, time: new Date().toISOString() });
}));

// ---------- categories ----------
app.get("/api/categories", asyncHandler(async (req: any, res: any) => {
  const { tag, q } = req.query as Record<string, string>;
  const conds: string[] = [];
  const params: any[] = [];
  if (tag) { params.push(tag.toLowerCase()); conds.push(`$${params.length} = ANY(tags)`); }
  if (q) { params.push(`%${q}%`); conds.push(`title ILIKE $${params.length}`); }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const rows = await query(`SELECT * FROM categories ${where} ORDER BY title ASC`, params);
  res.json(rows);
}));
app.post("/api/categories", requireAdmin, asyncHandler(async (req: any, res: any) => {
  const body = CategorySchema.parse(req.body);
  const rows = await query(
    "INSERT INTO categories (title, description, tags) VALUES ($1,$2,$3) RETURNING *",
    [body.title, body.description, normTags(body.tags)]
  );
  res.status(201).json(rows[0]);
}));
app.put("/api/categories/:id", requireAdmin, asyncHandler(async (req: any, res: any) => {
  const body = CategorySchema.parse(req.body);
  const rows = await query(
    "UPDATE categories SET title=$1, description=$2, tags=$3 WHERE id=$4 RETURNING *",
    [body.title, body.description, normTags(body.tags), req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: "not found" });
  res.json(rows[0]);
}));
app.delete("/api/categories/:id", requireAdmin, asyncHandler(async (req: any, res: any) => {
  await query("DELETE FROM categories WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));

// ---------- clues ----------
app.get("/api/clues", asyncHandler(async (req: any, res: any) => {
  const { category_id, round } = req.query as Record<string, string>;
  const conds: string[] = [];
  const params: any[] = [];
  if (category_id) { params.push(category_id); conds.push(`category_id=$${params.length}`); }
  if (round) { params.push(round); conds.push(`round=$${params.length}`); }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const rows = await query(`SELECT * FROM clues ${where} ORDER BY round, value ASC`, params);
  res.json(rows);
}));
app.post("/api/clues", requireAdmin, asyncHandler(async (req: any, res: any) => {
  const b = ClueSchema.parse(req.body);
  const rows = await query(
    "INSERT INTO clues (category_id, round, value, question, answer, daily_double) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    [b.category_id, b.round, b.value, b.question, b.answer, b.daily_double]
  );
  res.status(201).json(rows[0]);
}));
app.put("/api/clues/:id", requireAdmin, asyncHandler(async (req: any, res: any) => {
  const b = ClueSchema.parse(req.body);
  const rows = await query(
    "UPDATE clues SET category_id=$1, round=$2, value=$3, question=$4, answer=$5, daily_double=$6 WHERE id=$7 RETURNING *",
    [b.category_id, b.round, b.value, b.question, b.answer, b.daily_double, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: "not found" });
  res.json(rows[0]);
}));
app.delete("/api/clues/:id", requireAdmin, asyncHandler(async (req: any, res: any) => {
  await query("DELETE FROM clues WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));

// ---------- boards ----------
app.get("/api/boards", asyncHandler(async (req: any, res: any) => {
  const { tag } = req.query as Record<string, string>;
  const params: any[] = [];
  const where = tag ? `WHERE $1 = ANY(b.tags)` : "";
  if (tag) params.push(tag.toLowerCase());
  const rows = await query(
    `SELECT b.*,
       (SELECT COUNT(*)::int FROM board_categories bc WHERE bc.board_id=b.id) AS categories,
       (SELECT COUNT(*)::int FROM clues cl WHERE cl.category_id IN
         (SELECT category_id FROM board_categories WHERE board_id=b.id)) AS clues
      FROM boards b ${where} ORDER BY b.created_at DESC`,
    params
  );
  res.json(rows);
}));

app.get("/api/boards/:id", asyncHandler(async (req: any, res: any) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: "board not found" });
  const boards = await query("SELECT * FROM boards WHERE id=$1", [req.params.id]);
  if (!boards.length) return res.status(404).json({ error: "board not found" });
  const board = boards[0] as any;
  const cats = await query(
    `SELECT c.*, bc.round, bc.position FROM board_categories bc
     JOIN categories c ON c.id = bc.category_id
     WHERE bc.board_id=$1 ORDER BY bc.round, bc.position`,
    [board.id]
  );
  const clues = await query(
    `SELECT cl.* FROM clues cl WHERE cl.category_id IN
     (SELECT category_id FROM board_categories WHERE board_id=$1)
     ORDER BY cl.round, cl.value ASC`,
    [board.id]
  );
  res.json({ ...board, categories: cats, clues });
}));

app.post("/api/boards", requireAdmin, asyncHandler(async (req: any, res: any) => {
  const b = BoardSchema.parse(req.body);
  const rows = await query(
    "INSERT INTO boards (name, description, tags) VALUES ($1,$2,$3) RETURNING *",
    [b.name, b.description, normTags(b.tags)]
  );
  const board = rows[0] as any;
  const insertCat = async (ids: string[] | undefined, round: string) => {
    if (!ids) return;
    for (let i = 0; i < ids.length; i++) {
      await query(
        "INSERT INTO board_categories (board_id, category_id, round, position) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [board.id, ids[i], round, i]
      );
    }
  };
  await insertCat(b.jeopardy, "jeopardy");
  await insertCat(b.double, "double");
  if (b.final) {
    await query(
      "INSERT INTO board_categories (board_id, category_id, round, position) VALUES ($1,$2,$3,0) ON CONFLICT DO NOTHING",
      [board.id, b.final, "final"]
    );
  }
  res.status(201).json(board);
}));

app.put("/api/boards/:id", requireAdmin, asyncHandler(async (req: any, res: any, next: any) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: "board not found" });
  const b = BoardSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE boards SET name=$1, description=$2, tags=$3 WHERE id=$4 RETURNING *",
      [b.name, b.description, normTags(b.tags), req.params.id]
    );
    if (!updated.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "board not found" });
    }
    await client.query("DELETE FROM board_categories WHERE board_id=$1", [req.params.id]);
    const insertCat = async (ids: string[] | undefined, round: string) => {
      if (!ids) return;
      for (let i = 0; i < ids.length; i++) {
        await client.query(
          "INSERT INTO board_categories (board_id, category_id, round, position) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [req.params.id, ids[i], round, i]
        );
      }
    };
    await insertCat(b.jeopardy, "jeopardy");
    await insertCat(b.double, "double");
    if (b.final) {
      await client.query(
        "INSERT INTO board_categories (board_id, category_id, round, position) VALUES ($1,$2,$3,0) ON CONFLICT DO NOTHING",
        [req.params.id, b.final, "final"]
      );
    }
    await client.query("COMMIT");
    res.json(updated.rows[0]);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    next(e);
  } finally {
    client.release();
  }
}));

app.delete("/api/boards/:id", requireAdmin, asyncHandler(async (req: any, res: any) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: "board not found" });
  await query("DELETE FROM boards WHERE id=$1", [req.params.id]);
  res.json({ ok: true });
}));

// ---------- voice host proxy (optional CPU sidecar: Parakeet STT + Kokoro TTS) ----------
const VOICE_HOST_URL = (process.env.VOICE_HOST_URL ?? "").replace(/\/$/, "");
const voiceTimeout = (ms: number) => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ms) : undefined);

app.get("/api/voice/status", asyncHandler(async (_req: any, res: any) => {
  if (!VOICE_HOST_URL) return res.json({ available: false, stt: false, tts: false });
  try {
    const r = await fetch(`${VOICE_HOST_URL}/health`, { signal: voiceTimeout(2500) });
    if (!r.ok) return res.json({ available: false, stt: false, tts: false });
    const data: any = await r.json().catch(() => ({}));
    res.json({ available: !!data.ok, stt: !!data.stt, tts: !!data.tts });
  } catch {
    res.json({ available: false, stt: false, tts: false });
  }
}));

let ttsActive = 0;
let sttActive = 0;
const VOICE_MAX_ACTIVE = 2;

app.post("/api/voice/tts", asyncHandler(async (req: any, res: any) => {
  if (!VOICE_HOST_URL) return res.status(503).json({ error: "voice host not configured" });
  if (!underRateLimit("tts", String(req.ip ?? "unknown"), 30, 60_000)) {
    return res.status(429).json({ error: "too many voice requests, slow down" });
  }
  const { text, voice, speed } = req.body ?? {};
  if (typeof text !== "string" || !text.trim()) return res.status(400).json({ error: "text required" });
  if (text.length > 800) return res.status(400).json({ error: "text too long" });
  if (ttsActive >= VOICE_MAX_ACTIVE) return res.status(429).json({ error: "voice host is busy, try again" });
  ttsActive += 1;
  try {
    const r = await fetch(`${VOICE_HOST_URL}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice, speed }),
      signal: voiceTimeout(45000),
    });
    if (!r.ok) return res.status(502).json({ error: "tts failed" });
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader("Content-Type", r.headers.get("content-type") ?? "audio/wav");
    res.setHeader("Cache-Control", "no-store");
    res.send(buf);
  } catch {
    res.status(502).json({ error: "tts unavailable" });
  } finally {
    ttsActive -= 1;
  }
}));

app.post("/api/voice/stt", express.raw({ type: ["audio/*", "application/octet-stream"], limit: "3mb" }), asyncHandler(async (req: any, res: any) => {
  if (!VOICE_HOST_URL) return res.status(503).json({ error: "voice host not configured" });
  if (!underRateLimit("stt", String(req.ip ?? "unknown"), 30, 60_000)) {
    return res.status(429).json({ error: "too many voice requests, slow down" });
  }
  const body = req.body;
  if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: "audio required" });
  if (sttActive >= VOICE_MAX_ACTIVE) return res.status(429).json({ error: "voice host is busy, try again" });
  sttActive += 1;
  try {
    const r = await fetch(`${VOICE_HOST_URL}/stt`, {
      method: "POST",
      headers: { "Content-Type": req.headers["content-type"] || "audio/webm" },
      body,
      signal: voiceTimeout(30000),
    });
    if (!r.ok) return res.status(502).json({ error: "stt failed" });
    const data: any = await r.json().catch(() => ({}));
    res.json({ text: typeof data.text === "string" ? data.text : "" });
  } catch {
    res.status(502).json({ error: "stt unavailable" });
  } finally {
    sttActive -= 1;
  }
}));

// ---------- host key lock (optional per-board PIN for the phone answer key) ----------
// PINs are stored as salted scrypt hashes. Setting/clearing a PIN requires the admin token;
// checking status and unlocking are public (the unlock endpoint is rate-limited per IP+board).
const legacyPinHash = (boardId: string, pin: string) =>
  createHash("sha256").update(`jeopardy-host:${boardId}:${pin}`).digest("hex");
function makePinHash(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, Buffer.from(salt, "hex"), 32).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPinHash(stored: string, boardId: string, pin: string): boolean {
  if (stored.includes(":")) {
    const [salt, hash] = stored.split(":");
    if (!salt || !hash) return false;
    const given = scryptSync(pin, Buffer.from(salt, "hex"), 32);
    const expected = Buffer.from(hash, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
  const given = legacyPinHash(boardId, pin);
  return given.length === stored.length && timingSafeEqual(Buffer.from(given), Buffer.from(stored));
}
const PinBody = z.object({ pin: z.string().regex(/^\d{4,8}$/) });

app.get("/api/host-lock/:boardId", asyncHandler(async (req: any, res: any) => {
  if (!isUuid(req.params.boardId)) return res.status(400).json({ error: "invalid board id" });
  const rows = await query("SELECT 1 FROM host_locks WHERE board_id=$1", [req.params.boardId]);
  res.json({ locked: rows.length > 0 });
}));

app.put("/api/host-lock/:boardId", requireAdmin, asyncHandler(async (req: any, res: any) => {
  if (!isUuid(req.params.boardId)) return res.status(400).json({ error: "invalid board id" });
  const board = await query("SELECT id FROM boards WHERE id=$1", [req.params.boardId]);
  if (!board.length) return res.status(404).json({ error: "board not found" });
  const raw = req.body?.pin;
  if (raw === "" || raw === null || raw === undefined) {
    await query("DELETE FROM host_locks WHERE board_id=$1", [req.params.boardId]);
    return res.json({ ok: true, locked: false });
  }
  const parsed = PinBody.safeParse({ pin: raw });
  if (!parsed.success) return res.status(400).json({ error: "PIN must be 4-8 digits" });
  await query(
    `INSERT INTO host_locks (board_id, pin_hash) VALUES ($1,$2)
     ON CONFLICT (board_id) DO UPDATE SET pin_hash=EXCLUDED.pin_hash, updated_at=now()`,
    [req.params.boardId, makePinHash(parsed.data.pin)]
  );
  res.json({ ok: true, locked: true });
}));

app.post("/api/host-lock/:boardId/unlock", asyncHandler(async (req: any, res: any) => {
  if (!isUuid(req.params.boardId)) return res.status(400).json({ error: "invalid board id" });
  const key = `${String(req.ip ?? "unknown")}:${req.params.boardId}`;
  // Reserve an attempt BEFORE any await so parallel guesses cannot race past the limit.
  if (!underRateLimit("pin", key, 15, 60_000)) {
    return res.status(429).json({ ok: false, error: "too many attempts, wait a minute" });
  }
  const rows = await query("SELECT pin_hash FROM host_locks WHERE board_id=$1", [req.params.boardId]);
  if (!rows.length) return res.json({ ok: true });
  const pin = typeof req.body?.pin === "string" ? req.body.pin : "";
  const ok = pin.length <= 32 && verifyPinHash(String(rows[0].pin_hash), req.params.boardId, pin);
  if (!ok) return res.json({ ok: false });
  rateBuckets.delete(`pin:${key}`);
  res.json({ ok: true });
}));

// Unknown API routes get JSON, never the SPA shell.
app.use("/api", (_req: any, res: any) => {
  res.status(404).json({ error: "not found" });
});

// ---------- static (prod): serve web/dist ----------
// In docker we copy web build to ./public (see Dockerfile note). Also support ../web/dist locally.
const candidates = [
  path.join(__dirname, "../public"),
  path.join(__dirname, "../../web/dist"),
  path.join(process.cwd(), "public"),
];
const staticDir = candidates.find((p) => fs.existsSync(p) && fs.existsSync(path.join(p, "index.html")));
if (staticDir) {
  console.log(`[web] serving ${staticDir}`);
  // Hashed assets are immutable; the HTML shell must never cache (else
  // players run stale game code with old behavior).
  app.use("/assets", express.static(staticDir + "/assets", { maxAge: "1y", immutable: true }));
  app.use(express.static(staticDir, {
    index: false, maxAge: "1h",
    setHeaders: (res, p) => {
      if (p.endsWith("index.html") || p.endsWith("built-at.txt")) res.set("Cache-Control", "no-store");
    },
  }));
  app.get("*", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(staticDir, "index.html"));
  });
} else {
  console.log("[web] no static build found, API-only mode");
}

// ---------- error + boot ----------
app.use((err: any, _req: any, res: any, _next: any) => {
  if (err?.name === "ZodError") return res.status(400).json({ error: "validation", details: err.issues });
  const status = Number(err?.status ?? err?.statusCode);
  if (status === 413 || err?.type === "entity.too.large") return res.status(413).json({ error: "payload too large" });
  if (status === 400 || err?.type === "entity.parse.failed") return res.status(400).json({ error: "invalid request" });
  if (String(err?.message ?? "").includes("duplicate")) return res.status(409).json({ error: "duplicate" });
  console.error(err);
  res.status(500).json({ error: "internal" });
});

const PORT = Number(process.env.PORT ?? 3001);

async function waitForDb(retries = 20) {
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query("SELECT 1");
      console.log("[db] connected");
      return;
    } catch (e) {
      console.log(`[db] waiting… (${i + 1}/${retries})`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  console.error("[db] could not connect — API will still boot, /api/health will fail");
}
await waitForDb();
try {
  await pool.query("CREATE TABLE IF NOT EXISTS host_locks (board_id UUID PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE, pin_hash TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())");
} catch (e) {
  console.error("[db] host_locks table unavailable", e);
}
app.listen(PORT, () => console.log(`[api] listening on :${PORT}`));
