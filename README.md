# JEOPARDY! — Self-Hosted Clone

Single-repo, self-hosted Jeopardy game night: React board + Express API + PostgreSQL question bank, a human host with a phone answer key, a **no-human Auto Host**, and an optional CPU voice sidecar (Parakeet STT + Kokoro TTS). One command to run.

## Features

- **Human host** — read clues, buzzers with first-press-wins + 1200 ms lockout, ✓/✗ marking, Daily Double wagers, Final Jeopardy.
- **Host Answer Key** — `/?host=<boardId>` is a phone-friendly host-only page with questions and tap-to-reveal answers (round tabs, QR code from Setup / the game header). Optional server-side PIN: 4–8 digits, stored hashed per board, 15 failed unlocks/min/IP rate limit; the phone remembers the unlock for the session. A single-screen directions card in Setup explains the two-device setup.
- **Auto Host** — no human needed. Picks unplayed clues, reads them aloud (voice if available, otherwise on-screen caption), runs buzzers, judges typed or hold-to-talk spoken answers, handles wrong-answer penalties and steals, Daily Double wagers, and Final Jeopardy. Works solo (1 player) or versus (2–4 players).
- **Optional voice host** — CPU-only sidecar in `voice-host/`: NVIDIA Parakeet TDT 0.6B v3 int8 (STT) + Kokoro v1.0 (TTS), proxied through `/api/voice/*`. Without it the UI detects it is missing and Auto Host falls back to text/caption mode.
- **Manage question bank** — CRUD for categories, clues and boards, board builder, tags/search, optional admin token.
- **13 seeded boards** — Premiere Night + The Bible, Dinosaurs, Disney Animation, Harry Potter, World History, Human Body, Marvel Universe, Greek Mythology, Olympic Games, Presidents, Outer Space, Star Wars (6 categories per round + Final, Daily Doubles included).
- **30-second how-to-play film** — embedded at the top of Setup with poster + WebVTT captions, written 3-step strip and expandable rules.

## Quick start

```bash
cp .env.example .env
docker compose up --build
# → App: http://localhost:3001
# → API: http://localhost:3001/api/health
# → DB:  localhost:5432 (jeopardy / jeopardy)
```

Compose includes the `voice` service, but it is optional: with no models in `voice-host/models` it reports unavailable and the game runs in text mode. To skip building it entirely:

```bash
docker compose up --build db app
```

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_TOKEN` | empty | Required on `x-admin-token` for Manage writes. Empty = open in dev; **fails closed (503) when `NODE_ENV=production`**. Set a long random value on public deploys. |
| `POSTGRES_PASSWORD` | `jeopardy` | Compose DB password. Used on first init of the `pgdata` volume; rotating requires `ALTER USER jeopardy PASSWORD ...` (see `.env.example`). |
| `VOICE_HOST_URL` | `http://voice:8081` | Compose-internal URL of the voice sidecar. Unset/empty in local dev = voice disabled. |
| `VITE_UMAMI_URL` | unset | Optional Umami analytics script URL. Build-time (Docker build arg): rebuild the image to change it. |
| `VITE_UMAMI_WEBSITE_ID` | unset | Optional Umami website ID, paired with `VITE_UMAMI_URL`. |
| `DATABASE_URL` | `postgres://jeopardy:jeopardy@localhost:5432/jeopardy` | API database connection (local dev). |
| `PORT` | `3001` | API port. |

## Voice host setup (optional)

```bash
# 1. Fetch models (~1 GB) into voice-host/models (gitignored)
MODEL_DIR=./voice-host/models ./voice-host/fetch-models.sh
# 2. Start/rebuild the whole stack; compose mounts ./voice-host/models:/models:ro
docker compose up --build
```

`fetch-models.sh` skips files already present unless `FORCE=1`; `KOKORO_ONNX_SRC` / `VOICES_BIN_SRC` reuse local Kokoro files. Required layout: `kokoro-v1.0.onnx`, `voices-v1.0.bin`, and `parakeet/{encoder,decoder,joiner}.int8.onnx`, `tokens.txt`.

The `voice` service is CPU-only (`cpus: 4`, `mem_limit: 3g`), single-worker FastAPI on `:8081`, models load in the background at boot; `/health` returns 503 until ready. Only the app reaches it — nothing is published. API proxy endpoints:

- `GET /api/voice/status` → `{ available, stt, tts }`
- `POST /api/voice/tts` `{ text, voice?, speed? }` → `audio/wav`
- `POST /api/voice/stt` raw audio body → `{ text }`

See `voice-host/README.md` for the standalone API, tuning vars and the betawulf benchmark.

## Local dev

```bash
docker compose up db -d
cp .env.example .env              # API reads .env from api/ (or pass vars inline)
# terminal 1 — API on :3001 (tsx watch)
cd api && npm install && npm run dev
# terminal 2 — web on :5173 (vite, proxies /api → :3001)
cd web && npm install && npm run dev
```

Root scripts also exist: `bun run dev` (starts both), `bun run dev:api`, `bun run dev:web`, `bun run build`.

## Tests

```bash
# Unit tests (vitest) — 97 tests: judge 60, hostLines 17, game 13, host key 4, clue sources 3
cd web && npm test -- run

# Playwright e2e (start the app with ADMIN_TOKEN=test-admin, or use the live/new build)
E2E_URL=http://localhost:4174 npx playwright test
# default E2E_URL is http://localhost:5173; E2E_ADMIN_TOKEN overrides the default test-admin
```

47 Playwright e2e tests in 6 specs (`smoke`, `voice`, `api`, `fullgame`, `manage`, `a11y`): setup/film/search, clue flow, steals, Daily Double, Final, Manage CRUD/builder/auth, cache headers, mobile overflow, Host Answer Key (QR + PIN + 320px + fail-closed), Auto Host (solo, versus buzz/steal, Daily Double, private sequential Final/tie, full synthetic two-player game start-to-finish), voice path (mocked TTS/mic/skip-cancel), API edge cases and accessibility. GitHub Actions runs unit + e2e on every push/PR (`.github/workflows/ci.yml`).

## How Auto Host works

Pick **Auto host** in Setup, choose 1 player (solo) or 2–4 players, then Start Game.

1. **Pick** — when the board is idle, the auto host opens a random unplayed clue from the current round. Rounds advance automatically when all clues are played (you can still click a tile yourself or use **End round — Skip to Final**).
2. **Read aloud** — the clue is spoken via Kokoro TTS when voice is available and enabled, otherwise shown as a timed caption. `Skip reading` jumps ahead; `Esc` does not close the modal (the auto host owns the flow).
3. **Buzz** — versus only: first buzzer key (or on-screen button) wins; solo goes straight to the answer box.
4. **Answer** — 20-second countdown. Type an answer, or hold the mic button to speak (shown when the voice host is available; Parakeet STT). Enter/Submit sends it.
5. **Judge** — `judgeAnswer()` decides correct/incorrect, then a result card with a random host line from `hostLines.ts` plays: answer-bearing verdicts hold 4.5 s, steal hand-offs 1.7 s.
6. **Score / steal** — correct adds the value; wrong subtracts it and locks that player out, then the remaining players buzz to steal (wrong answers keep the lockout). If everyone is locked out, the clue ends and reveals the answer. Daily Double: lowest-score player starts (switchable), wager 0..max(score, round max), only that player answers, no steal. Final: each player enters a wager, the clue is spoken, players answer privately one at a time (masked input; verdicts stay hidden until everyone locks in), then the winner screen crowns a champion (ties declared).

### Judge (`web/src/lib/judge.ts`)

1. **Exact** — case-insensitive match on the expected answer (or extra `acceptable` answers passed in code).
2. **Normalize** — lowercase, strip diacritics/smart quotes/outer punctuation, expand contractions, drop possessives, strip leading `what/who/where/when is/are/was/were`, remove articles `a/an/the`, tokenize.
3. **Fuzzy tokens** — ignore stop words (`of the and in at to on a an`) and single-letter tokens; token match allows Damerau-Levenshtein distance ≤ 1 for 4–7 char words, ≤ 2 for 8+ chars. Correct when all significant expected tokens are present with no extra significant tokens, or when the given tokens are a prefix of the expected tokens (e.g. surname only).

## Game flow (human host)

1. **Setup**: pick Human host or Auto host. 1–4 players, name + color + buzzer key (click “Set” → press a key, conflict-checked). Pick board. Human host also gets the QR/PIN single-screen card.
2. **Board**: click a value → clue modal → READ → BUZZ (first key wins, lockout) → answer → Correct/Incorrect → score.
3. **Daily Double**: wager screen, no buzzer, that player only.
4. **Double Jeopardy**: 2× values, then **Final Jeopardy**: wagers → reveal → winner.

**Buzzer keys** — Default: P1=`A`, P2=`F`, P3=`L`, P4=`Enter`. Reassignable anytime in Setup or score bar. Stored in localStorage. First-press-wins with 1200 ms lockout for losers after a wrong answer.

**Host shortcuts** — `R` reveal · `C` correct · `X` wrong · `N` no one · `Space` arm · `Esc` close.

## What's inside

- `web/` — React 19 + Vite + Tailwind. Board, clue modal, Auto Host modal, Host Answer Key page, Manage UI, self-hosted fonts in `web/public/fonts`, served media in `web/public/media`.
- `api/` — Node + Express + `pg` (run with `tsx`). CRUD for categories/clues/boards, `/api/voice/*` proxy, `/api/host-lock/*` PIN endpoints, serves `web/dist` in production.
- `db/` — `init.sql` schema (incl. `host_locks`) + `seed.sql` and 12 topical seed files.
- `voice-host/` — FastAPI CPU voice sidecar (Parakeet STT + Kokoro TTS).
- `video/` — HyperFrames how-to-play film source. `video/build.sh` regenerates audio, renders, encodes H.264/AAC and writes `web/public/media/how-to-play.mp4`, `-poster.jpg`, `.vtt` (`--reuse` skips re-render). Renders/assets live in `video/renders/` and `video/assets/`.
- `e2e/` — Playwright suite (`playwright.config.ts` at repo root).

## API

- `GET /api/health`
- `GET /api/tags`
- `GET/POST /api/categories` · `PUT/DELETE /api/categories/:id`
- `GET/POST /api/clues` (`?category_id=&round=`) · `PUT/DELETE /api/clues/:id`
- `GET/POST /api/boards` · `GET /api/boards/:id` (nested categories+clues) · `PUT/DELETE /api/boards/:id`
- `GET /api/voice/status` · `POST /api/voice/tts` · `POST /api/voice/stt`
- `GET/PUT /api/host-lock/:boardId` (`{ pin: "1234" | "" }`) · `POST /api/host-lock/:boardId/unlock` (`{ pin }`)

Write routes require `x-admin-token` when `ADMIN_TOKEN` is set. Validation is zod in `api/src/index.ts`.
