---
name: JEOPARDY! — Self-Hosted Game
description: A self-hosted broadcast-stage Jeopardy night for one shared screen, 2–4 keyboard buzzers, and an editable question bank.
colors:
  stage-blue: "#060ce9"
  studio-blue: "#04048a"
  midnight-indigo: "#01022b"
  spotlight-gold: "#ffcc57"
  spotlight-gold-hi: "#ffe08a"
  brass-dim: "#d7a94b"
  verify-green: "#15803d"
  strike-red: "#dc2626"
  ink-on-gold: "#05061f"
  stage-white: "#ffffff"
typography:
  display:
    fontFamily: "Bitter, Georgia, serif"
    fontSize: "3.75rem"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "0.02em"
  heading:
    fontFamily: "Bitter, Georgia, serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.15
  clue:
    fontFamily: "Bitter, Georgia, serif"
    fontSize: "2.25rem"
    fontWeight: 600
    lineHeight: 1.35
  value:
    fontFamily: "Oswald, Impact, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 600
    lineHeight: 1
  label:
    fontFamily: "Oswald, Impact, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.2em"
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "0.375rem"
  md: "0.5rem"
  lg: "0.75rem"
  xl: "1rem"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.spotlight-gold}"
    textColor: "{colors.ink-on-gold}"
    rounded: "{rounded.lg}"
    padding: "12px 32px"
    typography: "{typography.label}"
  button-primary-hover:
    backgroundColor: "{colors.spotlight-gold-hi}"
    textColor: "{colors.ink-on-gold}"
    rounded: "{rounded.lg}"
  button-ghost:
    backgroundColor: "#ffffff1a"
    textColor: "{colors.stage-white}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-correct:
    backgroundColor: "{colors.verify-green}"
    textColor: "{colors.stage-white}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
  button-wrong:
    backgroundColor: "{colors.strike-red}"
    textColor: "{colors.stage-white}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
  tile:
    backgroundColor: "{colors.stage-blue}"
    textColor: "{colors.spotlight-gold}"
    rounded: "{rounded.lg}"
    padding: "8px 24px"
    typography: "{typography.value}"
  board-panel:
    backgroundColor: "#ffffff0d"
    textColor: "{colors.stage-white}"
    rounded: "{rounded.xl}"
    padding: "16px"
  filter-chip:
    backgroundColor: "#ffffff1a"
    textColor: "{colors.stage-white}"
    rounded: "{rounded.full}"
    padding: "6px 12px"
  search-input:
    backgroundColor: "#ffffff1a"
    textColor: "{colors.stage-white}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
---

# Design System: JEOPARDY! — Self-Hosted Game

## Overview

**Creative North Star: "The Lit Studio Stage"**

The interface is a quiz-show soundstage shrunk into a living room: midnight-indigo walls, a saturated studio-blue playing field, and a single spotlight gold reserved for money, answers, and the one action that moves the show forward. It should read from a couch before anyone touches anything — huge dollar values, clear category headers, and a board that fills the stage rather than floating in it.

Drama is paced, not decorated. Tiles lift under a gold ring, clues land with a single flip, the round banner takes over the frame, and scores pop when the host marks a verdict. Everything else stays quiet: flat tonal panels with hairline borders, no glass, no chrome. The tone is a confident, warm host — showtime with a family-game-night smile, never an arcade cabinet and never a SaaS dashboard.

**Key Characteristics:**
- Couch-first scale: values and clue text are sized in `vw`/`dvh` so the board fits one shared screen at TV, laptop, and phone widths.
- One accent discipline: spotlight gold marks money, answers, focus, and primary action; studio blue carries the playfield; white carries reading copy.
- Lit, not glassy: depth comes from inset highlights, dark bottom edges, and cast shadows on physical surfaces, not from backdrop blur.
- Show cues over ambient motion: every animation marks a beat in the game (tile entrance, clue flip, score pop, round banner, buzz band).
- Host-tool precision: dense host controls stay ≥44px, announce state in text as well as color, and resolve in one click.

## Colors

A three-color stage — midnight indigo, studio blue, spotlight gold — with white for reading and two verdict colors that appear only as answers to a host mark.

### Primary
- **Studio Blue** (`#060ce9`): the playfield. Tile faces, the clue card gradient, wager panel highlights. Never used as page background.
- **Spotlight Gold** (`#ffcc57`): money, answers, brand wordmark, focus rings, and the single primary action per view. On blue it reads at 6.3:1; on indigo at 13.4:1.
- **Spotlight Gold Hi** (`#ffe08a`): primary-button hover and the first stop of the buzzer band gradient.

### Secondary
- **Verify Green** (`#15803d`): correct-verdict button fills and positive score deltas (paired with a `+$` label, never color alone).
- **Strike Red** (`#dc2626`): wrong-verdict button fills; negative scores also use red borders and the textual `BELOW ZERO` chip.

### Neutral
- **Midnight Indigo** (`#01022b`): page base, sticky header, footer falloff. The body gradient runs `#02023a → #01022b → #000018`.
- **Studio Blue Deep** (`#04048a`): bottom of tile and clue-card gradients, category header base.
- **Brass Dim** (`#d7a94b`): warm glow shadows and secondary gold, never body text.
- **Ink on Gold** (`#05061f`): text and icons placed on a gold fill.
- **Stage White** (`#ffffff`): reading copy; secondary copy steps down through `white/80`, `white/75`, and `white/70`, all of which clear 4.5:1 on the indigo base (lowest, `white/70`, is 9.7:1).

### Tokens (single source of truth)
Every palette value lives in `web/src/styles/globals.css` as a hex variable plus an `--j-*-rgb` channel triplet. `web/tailwind.config.js` binds those channels to Tailwind names, so components use `text-gold`, `bg-gold/15`, `border-gold/60`, `bg-stage`, `bg-stage-deep`, `bg-stage-ink`, `text-gold-hi`, `bg-gold-ink`, `bg-verdict-correct`, `bg-verdict-wrong`, and `bg-timer` (the rose countdown/record accent). Hex literals belong only in `globals.css` and runtime color values that a library consumes (QR `color`, player color data, inline `style` accents passed as `var(--j-gold)`).

### Named Rules
**The Two-Color Stage Rule.** Blue is the set and gold is the light. Gold never covers a large surface, and gold is never spent on decoration when a white/10 tint or hairline will do. If everything glows, nothing does.

## Typography

**Display Font:** Bitter (self-hosted woff2, weights 600/700/800, Georgia fallback)
**Value & Label Font:** Oswald (self-hosted woff2, weights 500/600/700, Impact fallback)
**Body Font:** Inter (self-hosted woff2, weights 400/500/600, system-ui fallback)

**Character:** A classic game-show announcer voice — Bitter's sturdy serif carries the wordmark, clue copy, and verdicts; Oswald's condensed uppercase carries the money and the tracked section labels; Inter stays out of the spotlight and handles practical interface copy. All three are served locally so the show never waits on a network.

### Hierarchy
- **Display** (Bitter 800, `text-4xl` → `text-6xl` / clamp to 6rem, tracking-wide, gold with hard black drop shadow): the `JEOPARDY!` wordmark on Setup and the round banner. One per view.
- **Heading** (Bitter 700, `text-2xl`–`text-3xl`, snug): category name in the clue header, winner name, Final category.
- **Clue** (Bitter 600, `text-2xl` → `text-4xl` depending on viewport, `leading-snug`, wrap anywhere): the clue itself, centered on the blue card; Final clue uses the same voice.
- **Value** (Oswald 600, `min(3.8vw, 5.6dvh, 4rem)`, line-height 1, `tabular-nums` for running scores): dollar values on tiles and score cards.
- **Label** (Oswald 600, `text-sm`, uppercase, tracking 0.2–0.35em, gold): panel headers (`PLAYERS & BUZZERS`, `GAME BOARD`), `FINAL SCORES`, `DAILY DOUBLE` kickers, and the top-bar wordmark.
- **Body** (Inter 400–600, `text-sm`–`text-base`, `leading-snug`/`relaxed`, `white/75`–`white/85`): form labels, rule copy, buttons, status text.

### Named Rules
**The Announcer Rule.** Oswald facts (labels, values) never mix with Bitter sentences inside one element; Inter never appears at display size. When a new surface needs a title, choose the voice by role — heading, value, or label — rather than by size alone.

## Layout

A single centered column with a sticky stage-lighting header (`56px`, `bg-[#01022b]`, bottom hairline). Standard content caps at `max-w-6xl` (`72rem`); the live board widens to `max-w-[1700px]` and fills the viewport below the header as a flex column: Scorebar, round heading + host actions, then a flex-1 board grid. The board grid uses `min(64dvh, 540px)` as its default height and stretches to `100%`/`min-h 380px` on desktop so tiles share the remaining stage evenly.

- **Desktop / TV:** 6 category columns × 5 value rows, `0.5rem` gaps, equal-height tiles with `clamp`/`min(vw, dvh)` type so every tile reads from the couch. The TV view runs at 1920×1080 with no scroll on the board.
- **Tablet / small desktop:** board continues to fit the viewport; host actions wrap above it; panels stack in two columns at `md`.
- **Phone (≤640px):** board becomes a horizontal scroll-snap strip (`min-width: 680px`, `scroll-snap-type: x proximity`, edge padding) so tile type stays legible instead of shrinking to thumbnails. Clue opens as a bottom sheet pinned to the bottom edge with 1rem top corners and internal scrolling. Landscape phones under 480px tall switch the clue to a top-aligned, internally scrolling panel.
- **Spacing rhythm:** 4px base; 8px inside compact controls, 12px between inputs and chips, 16–20px panel padding, 24px between sections. Stacked panels use `gap-4`.
- **Safe areas:** viewport meta includes `viewport-fit=cover`; fixed overlays respect `100dvh` with a `1.5rem` buffer.

## Elevation & Depth

Depth is lighting on a physical set, not glass. The page sits on a midnight-indigo backdrop with two slow parallax light layers driven by pointer position (`--px`/`--py`) and disabled for touch pointers and `prefers-reduced-motion`.

Surfaces separate by tone first: panels are `white/5` on indigo with a `1px` `white/10` hairline; inset wells use `bg-black/25`. Raised objects get a lit top edge and a cast shadow — tiles combine `inset 0 2px 0 #ffffff44`, `inset 0 -3px 0 #00000066`, and `0 10px 30px #00000055`. Hover/focus lifts a tile `-5px` with a gold ring and soft gold glow. The clue card and Final card are the highest objects: a blue gradient, `2px` gold-tinted border, and `shadow-2xl`. Backdrop dimming is a flat `bg-black/80` scrim, never a blur.

### Shadow Vocabulary
- **Tile rest** (`inset 0 2px 0 #ffffff44, inset 0 -3px 0 #00000066, 0 10px 30px #00000055`): every playable dollar tile.
- **Tile lift** (`inset 0 2px 0 #ffffff55, inset 0 -3px 0 #00000066, 0 18px 44px #00000088, 0 0 0 2px #ffcc57, 0 0 28px #ffcc5755`): hover/focus over a live tile.
- **Round glow** (`0 4px 24px #ffcc5766, inset 0 1px 0 #ffffff88`): the gold buzz band.
- **Clue panel** (`shadow-2xl` plus `2px solid #ffcc57` at 100%/40% alpha): active clue on its dimmed scrim.

### Named Rules
**The Lit-Set Rule.** If an element is not something a contestant can pick up or a card currently in play, it stays flat and tonal. No decorative blur, no glass panels, no floating droplets. Gold glow is a state, not a resting surface.

## Shapes

Rounded geometry in three steps: 8px (`rounded-lg`) for inputs, key caps, small host controls and menu tabs; 12px (`rounded-xl`) for buttons, tiles, score cards, list rows, and wager wells; 16px (`rounded-2xl`) for content panels and the clue card (with phone bottom-sheet `1rem 1rem 0 0`). Filter chips and the buzz-band cue are full pills. Borders are structural: `2px` solid near-black around tiles and category headers, `1px` `white/10`–`white/15` hairlines on panels and inputs, `2px` gold on the active clue card. Icons come from one authored stroke set (`icons.tsx`), never emoji or a mismatched library.

## Components

### Buttons
- **Character:** confident, tactile show controls — gold for "go", ghost for supporting actions, colored only for verdicts.
- **Primary (`.j-btn-primary`)**: spotlight-gold fill, `gold-ink` text, 700 weight, `0.75rem` radius, lit with a 1px inset highlight, a 2px dark-gold bottom edge and a soft gold cast shadow; hover brightens to `gold-hi`, active sinks 2px and flattens the edge, disabled drops the shadow and dims to 40% with a not-allowed cursor. Used for Start Game, Reveal, Crown Winner, New Game, Save, Unlock, Lock in.
- **Ghost (`.j-btn-ghost`)**: `white/10` fill, `white/22` border, white text, `0.6rem` radius; hover lifts fill to `white/16` and border to `white/38`, active nudges down 1px. Used for header tabs, Skip to Final, Adjust Scores, Cancel, secondary dialog actions.
- **Correct / Wrong (`.j-btn-correct` / `.j-btn-wrong`)**: solid `verdict-correct` (`#15803d`) / `verdict-wrong` (`#dc2626`) fills with check/cross icons, text labels (`Correct`, `Wrong`), inset highlight and a darker 2px bottom edge. Host scoring and Final marking only.
- **Minimum size:** `min-h-11` (44px) on host and touch-dense controls, `min-h-12` on primary actions, `.tap44` for icon-only buttons.

### Chips (Filters & Status)
- **Style:** pill or small `rounded` badge; default `bg-white/10`–`white/15` with `border-white/15`; selected = solid spotlight gold with black text (`All` tag, active tab).
- **Status badges:** `10px` bold tracked uppercase, outlined in semantic color (`LEADER`/`TIED LEAD` gold, `BELOW ZERO` red, `LOCKED OUT` white/30, `BUZZED` gold fill with black text). Always contain words, never color alone.
- **Hit area:** filter chips use `min-h-9` with `px-3 py-1`; on touch layouts they grow to `min-h-11`.

### Cards / Panels
- **Corner style:** `1rem` radius (`1.5rem` for the Setup feature panel).
- **Background:** `bg-white/5` on indigo, with `bg-black/25`–`/40` for wells and nested rows; active board rows use solid `#060ce9`/spotlight gold border; winning score rows use `#ffcc57/10` with a `#ffcc57/60` border.
- **Border:** `1px` `white/10` hairline; error banners use `red-400/50` border on `red-950/40`.
- **Shadow:** none at rest — see The Lit-Set Rule.
- **Padding:** `p-4`–`p-5` for panels, `px-4 py-3` for list rows, `px-3 py-2.5` for score cards.

### Inputs / Fields
- **Style:** `bg-white/10`, `1px` `white/15` border, `0.5rem` radius, `py-2`, white text, placeholder at `white/65`. Search inputs sit behind a leading icon in a `pl-9` field. Wager inputs center a large Oswald value with `tabular-nums` on a light field.
- **Focus:** global `:focus-visible` outline `3px solid #ffcc57`, offset `2px`; inputs never lose the outline on keyboard focus.
- **Error:** inline `amber-200` helper text with `role="alert"` and a red-tinted container for blocking errors; the message names the fix ("Enter a wager up to $X").

### Navigation
- **Top bar:** sticky, solid `stage-ink` (never translucent over scrolling content) with a hairline bottom border and a soft drop shadow; 44px-tall controls fit a single row down to 390px (icon-only Help / sound with `aria-label` + `aria-pressed`). The gold Oswald wordmark is the home button (`aria-label="Jeopardy home"`). `Play` / `Manage` are gold-fill active tabs. Setup (contextual), Help and the sound toggle sit in one right-aligned group that wraps together below ~360px. `aria-current="page"` marks the active tab. A `.skip-link` jumps to `#main`.

### Signature: Board Tile & Clue Stage
- **Tile (`.j-tile`)**: blue gradient face with inset-lit top edge, `2px` near-black border, and oversized gold Oswald value carrying a hard black multi-direction text shadow. Playable tiles lift on hover with a gold ring; played tiles keep their space but turn into invisible disabled placeholders (the board composition never reflows). Category headers (`.j-cat`) use a darker blue gradient, centered Bitter text wrapped with `text-wrap: balance` and `overflow-wrap: anywhere`, and scale from `1.65vw`/`2.5dvh` down to `0.74rem` on phones.
- **Clue card:** blue gradient `rounded-2xl` panel with `2px` gold border; header strip carries category (gold tracked Oswald), value (Oswald, white), reveal toggle `(R)`, and close; body centers the Bitter clue with generous padding. The answer sits in a gold-outlined well labeled "Answer — visible to players". Daily Double uses an all-gold overlay panel with wager controls; the buzz state drops a full-width gold band ("BUZZ IN — Player 1 [A]…") and shows per-player buzz buttons plus host ✓/✗ pairs.

### Signature: Clue Card Surface (`.j-clue-card`)
The human clue modal, the Auto Host modal and the Final Jeopardy card share one surface: a `#0d0df7 → #03036e` blue gradient, gold-tinted 2px border, deep cast shadow. `.is-dd` swaps to the brighter Daily Double blue and full gold border; `.is-final` keeps the full gold border. Answers reveal with a single `.answer-in` slide and carry an optional Wikipedia citation row (`data-testid="clue-source"`, `min-h-11`, gold underlined link) whenever `clueSource(question)` resolves.

### Signature: Host Mode Cards & Stage CTA Dock
Setup opens with two host-mode cards (Human Host / Auto Host) that behave like radio cards: each has a 32px gold icon tile (`IconUser` / `IconSparkle`), a gold `SELECTED` chip, and a short "who does what" line. The gold-bordered selected state is the only gold fill in the panel. Whenever the inline Start button scrolls out of view, a docked stage CTA slides to the bottom edge (`bg-stage-ink`, gold top hairline, `READY WHEN YOU ARE` + board name + `START GAME — <board>`); it is a sibling action (`start-game-dock`), never a duplicate of the inline `start-game` control.

### Signature: Round Banner
Every round opens with one marquee card: gold rule lines top and bottom, a `ROUND 1 OF 2` / `ROUND 2 OF 2` label, the round title in Oswald with a hard shadow, and a one-line Bitter subtitle over a soft gold wash. Human-hosted games get the Round 1 banner on Start; Round 2 always lands with the `sfx.dailyDouble()` sting and delays the Auto Host's next pick until the banner clears. Tiles ripple in left-to-right with a `--d` stagger (category headers first, then clues).

### Signature: Final Jeopardy Stage
Final is a title card, not a form: `THE FINAL ROUND` kicker, `FINAL JEOPARDY!` as the display `<h1>` in Bitter with the stage glow, the category as a tracked Oswald `<h2>`, then a four-step progress rail (`Wagers → Clue → Mark/Answers → Crown`) with `aria-current="step"`. Wagers list each player with a large Oswald value input and `$0 / Half / All-in` presets. After reveal, the clue sits on `.j-clue-card.is-final` with `Reveal answer` / `Hide answer` and the citation link.

**Auto Host Final is private-in-turn:** answers are entered one player at a time in fixed order behind a masked input (`type="password"`, `final-answer-N` + `final-answer-N-submit`). Each row shows `LOCKED IN` once submitted and `Up next — answer stays hidden` for players still waiting; no verdicts appear until every player has locked in. Then all rows flip to CORRECT/WRONG with delta readouts and host lines, and Crown unlocks. The status strip reads `PLAYER n OF N · <name>, your answer — hidden from the room`.

### Signature: Champion Stage
The Winner screen is a championship moment, not a results table. A single gold wash from the flies (`.champion-stage::before`), a gold crown medallion with two sparkle marks, the `CHAMPION` / `TIED AT THE TOP` kicker, `WINNER` or `IT'S A TIE!` as the `<h1>` in `.champion-name`, winner names in Bitter, and the winning score in oversized `.champion-score` Oswald — each element rising in with a `--d` stagger. The `FINAL SCORES` list follows with rank, winner/co-champion chip and gold border for the top score. No confetti, no particles, no looping motion.

### Signature: Host Answer Key (phone) & Casual Lock
The `/?host=<boardId>` route is a single-column phone-first page in the same stage language. It **fails closed**: the lock status is resolved before any board fetch, and a failed status check renders a "Couldn't check the host lock" card with Retry — never answers. The PIN gate, the error card and the key itself are each a `<main>`, and a successful unlock moves focus to the board-title `<h1>`. Copy is honest about the lock being casual (it stops scanning phones; a technical player could still call the public API). Round tabs are gold pills; each clue is a `<details>` row (`min-h-11` summary) with the question and a gold-outlined `ANSWER — …` block plus citation.

### Signature: Scorebar & Player Identity
- Score cards are dark glass-free tiles with a colored initial dot, player name, buzzer keycap badge, big Oswald tabular score, and stacked status chips. Leader gets a gold outlined `LEADER` chip; the buzzed player gets a gold ring and offset; locked-out players dim to 60%; negative scores turn the card red-tinted with a `BELOW ZERO` chip. Adjust mode injects `−$100` / `+$100` buttons at 44px minimum. Active buzz prompts flash a score delta in emerald or red with a 450ms pop.

## Motion & Sound Cues
Motion marks a beat in the show and then stops. Cue vocabulary (all in `globals.css`, all collapsed by `prefers-reduced-motion`):
- **Tile ripple** — `.board-enter > *` `tileIn` with a per-cell `--d` delay (cats 45ms apart, clues ripple 45ms per row + 22ms per column from a 160ms lead-in).
- **Clue flip** — `.clue-flip` rotateX + scale on every clue card (human, Auto Host, Final).
- **Answer reveal** — `.answer-in` drops the answer well in with a 280ms ease-out.
- **Buzz band** — `.buzz-band` gold gradient glows three times while buzzers are live.
- **Result pop** — `.result-pop` / `.rise-in` (60–500ms cubic-bezier(.16,1,.3,1)) for Auto Host results, Final rows, Champion elements and Setup cards.
- **Round banner** — `bannerIn` on the title, `ruleIn` on the marquee rules, plus a single gold wash.
- **Champion wash** — `washIn` scales one gold cone down from the top; nothing loops.
- **Score change** — the changed score card takes a 2px ring (emerald for `+`, red for `−`), the score delta sits in a tinted Oswald pill, both pop with `score-pop` and clear after 1.6s; `LEADER` only appears once someone is above $0.

Sound (`web/src/lib/sound.ts`, WebAudio synth, muted by the header toggle): `start` (opening fanfare for Start Game), `select` (tile picked), `stealOpen` (buzzers open — also used when Auto Host opens buzzers), `buzz`, `correct`, `wrong`, `lockout`, `stealOpen`, `dailyDouble` (Daily Double wager phase + Round 2 banner), `tick` (last five seconds of an Auto Host answer), `timeUp`, `final` (Final reveal), `win` (Champion screen). Auto Host fires the same correct/wrong/lockout/steal cues as a human host; the countdown bar turns `timer` rose under 5s and each second ticks.

## Do's and Don'ts

### Do:
- **Do** keep dollar values and clue text scaled from viewport units (`min(3.8vw, 5.6dvh, 4rem)` for tile values) so a 1920×1080 TV and a 390px phone both read from the couch.
- **Do** reserve spotlight gold for money, answers, focus, and the one primary action; use `white/10` tints and `white/10`–`white/15` hairlines for every other separation.
- **Do** state game status in words as well as color: `LEADER`, `TIED LEAD`, `BELOW ZERO`, `BUZZED`, `LOCKED OUT`, ✓/✗ buttons, "Answer — visible to players".
- **Do** serve fonts locally (already in `web/public/fonts`) so the show never depends on a network request; keep `font-display: swap`.
- **Do** honor `prefers-reduced-motion` (global animation/transition collapse and parallax off) and skip pointer parallax on coarse pointers.
- **Do** keep touch targets at least 44px for host and game controls (`min-h-11`, `min-h-12`, `.tap44`, all header buttons, inputs, `details > summary`) and preserve keyboard escape paths (`Esc` closes, focus returns to the invocation trigger). On phones keep the header to one row at 390px and let Setup/Help/Mute wrap as one right-aligned group below 360px — never strand a single utility button on its own row.
- **Do** keep `.j-clue-card`, `.j-btn-*`, `.round-banner*`, `.champion-*`, `.rise-in` and the color tokens as the only way to build a new surface; a new screen should inherit the stage, not restyle it.
- **Do** keep Auto Final answers masked and sequential, reveal verdicts only after the last lock-in, and hide the Host Key behind a fail-closed lock check.
- **Do** cite answers through `clueSource(question)` only when it returns a source — never guess a URL, never block the answer on it.
- **Do** prefer solid `bg-stage-ink` for sticky bars and headers over alpha blends, so scrolled content never ghosts through.

### Don't:
- **Don't** introduce generic SaaS surfaces — no left sidebar, no stat-card dashboards, no white cards on gray, no purple gradients, no identical icon-card grids.
- **Don't** use Blur/backdrop-filter glass panels or gradient text; emphasis comes from weight, size, and the gold/blue contrast.
- **Don't** set Inter at display sizes or Oswald for sentences; the announcer voice is Bitter, the money/label voice is Oswald, and Inter stays in body copy.
- **Don't** let color alone carry a game state; a verdict must include a word, icon, or label.
- **Don't** replace authored SVG icons with emoji or a second icon library.
- **Don't** add ambient looping decoration beyond the authored cues (tile entrance, clue flip, round banner, score pop, buzz band); no background video, no flickering neon, no particle fields.
- **Don't** animate layout properties; transforms, opacity, colors, and shadows only, with exponential ease-out (`cubic-bezier(.16, 1, .3, 1)` or equivalent).
