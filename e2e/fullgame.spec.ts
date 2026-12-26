import { test, expect, type Page } from "@playwright/test";

/**
 * Full-game Auto Host smoke on a tiny synthetic board.
 *
 * The real `/api/boards` list stays untouched so Setup has a real board id.
 * Only `GET /api/boards/:id` is intercepted and answered with a 4-clue board
 * (2 Jeopardy clues, 1 Daily Double clue, 1 Final clue) stamped with the
 * requested board id. The game is then played end-to-end by two players with
 * Auto Host running unattended.
 */

const MONEY_MINUS = "\u2212";

function money(n: number): string {
  const abs = Math.abs(Math.round(n)).toLocaleString("en-US");
  return n < 0 ? `${MONEY_MINUS}$${abs}` : `$${abs}`;
}

const Q_PLUTO = "Which dwarf planet was reclassified in 2006?";
const Q_JUPITER = "Which planet is the largest in our solar system?";
const Q_MARS = "Which planet is known as the Red Planet?";
const Q_FINAL = "Which mountain is the highest peak above sea level?";

interface SyntheticClue {
  question: string;
  answer: string;
  typedAnswer: string;
  value: number;
  round: "jeopardy" | "double" | "final";
  dailyDouble: boolean;
  steal: boolean;
}

function stripJeopardyPrefix(answer: string): string {
  return answer
    .replace(/^(what|who|where|when)\s+(is|are|was|were)\s+/i, "")
    .replace(/[?.!]+$/, "")
    .trim();
}

const CLUES: SyntheticClue[] = [
  {
    question: Q_PLUTO,
    answer: "What is Pluto?",
    typedAnswer: stripJeopardyPrefix("What is Pluto?"),
    value: 200,
    round: "jeopardy",
    dailyDouble: false,
    steal: true,
  },
  {
    question: Q_JUPITER,
    answer: "What is Jupiter?",
    typedAnswer: stripJeopardyPrefix("What is Jupiter?"),
    value: 400,
    round: "jeopardy",
    dailyDouble: false,
    steal: false,
  },
  {
    question: Q_MARS,
    answer: "What is Mars?",
    typedAnswer: stripJeopardyPrefix("What is Mars?"),
    value: 400,
    round: "double",
    dailyDouble: true,
    steal: false,
  },
  {
    question: Q_FINAL,
    answer: "What is Mount Everest?",
    typedAnswer: stripJeopardyPrefix("What is Mount Everest?"),
    value: 0,
    round: "final",
    dailyDouble: false,
    steal: false,
  },
];

function syntheticBoard(boardId: string) {
  const now = "2026-12-26T00:00:00.000Z";
  const cat = (id: string, title: string, round: "jeopardy" | "double" | "final", position: number) => ({
    id,
    title,
    description: `Synthetic E2E category ${title}`,
    tags: ["e2e"],
    round,
    position,
    created_at: now,
  });
  const clue = (
    id: string,
    category_id: string,
    round: "jeopardy" | "double" | "final",
    value: number,
    question: string,
    answer: string,
    daily_double = false
  ) => ({
    id,
    category_id,
    round,
    value,
    question,
    answer,
    daily_double,
    created_at: now,
  });

  const catJ1 = "aaaaaaaa-0000-4000-8000-000000000001";
  const catJ2 = "aaaaaaaa-0000-4000-8000-000000000002";
  const catD1 = "aaaaaaaa-0000-4000-8000-000000000003";
  const catF1 = "aaaaaaaa-0000-4000-8000-000000000004";

  return {
    id: boardId,
    name: "Synthetic Space Sprint",
    description: "Tiny E2E board",
    tags: ["e2e"],
    created_at: now,
    categories: [
      cat(catJ1, "DWARF PLANETS", "jeopardy", 0),
      cat(catJ2, "SOLAR SYSTEM", "jeopardy", 1),
      cat(catD1, "SPACE MISSIONS", "double", 0),
      cat(catF1, "WORLD GEOGRAPHY", "final", 0),
    ],
    clues: [
      clue("bbbbbbbb-0000-4000-8000-000000000001", catJ1, "jeopardy", 200, Q_PLUTO, "What is Pluto?"),
      clue("bbbbbbbb-0000-4000-8000-000000000002", catJ2, "jeopardy", 400, Q_JUPITER, "What is Jupiter?"),
      clue("bbbbbbbb-0000-4000-8000-000000000003", catD1, "double", 400, Q_MARS, "What is Mars?", true),
      clue("bbbbbbbb-0000-4000-8000-000000000004", catF1, "final", 0, Q_FINAL, "What is Mount Everest?"),
    ],
  };
}

interface GameCtx {
  scores: number[];
  lastClue: SyntheticClue | null;
}

/** Play the clue currently open in the Auto Host modal until it resolves. */
async function playCurrentClue(
  page: Page,
  ctx: GameCtx,
  playerNames: string[],
  { checkScoreCards }: { checkScoreCards: boolean }
): Promise<SyntheticClue> {
  const modal = page.getByTestId("auto-host-modal");
  await expect(modal).toBeVisible({ timeout: 15000 });

  let wagerPlayerIdx: number | null = null;
  const wagerInput = page.getByTestId("auto-wager-input");
  if (await wagerInput.isVisible().catch(() => false)) {
    const heading = (await modal.locator("h2").first().innerText()).trim();
    const match = heading.match(/^Wager,\s*(.+)$/);
    expect(match, `unexpected wager heading: ${heading}`).toBeTruthy();
    const wagerName = match![1].trim();
    wagerPlayerIdx = playerNames.indexOf(wagerName);
    expect(wagerPlayerIdx, `wager player "${wagerName}" should be one of ${playerNames.join(", ")}`).toBeGreaterThanOrEqual(0);

    await wagerInput.fill("400");
    await expect(page.getByTestId("auto-wager-confirm")).toBeEnabled();
    await page.getByTestId("auto-wager-confirm").click();
  }

  // Reading phase: capture the clue text, then skip the read aloud.
  const skip = page.getByTestId("auto-skip-read");
  await expect(skip).toBeVisible({ timeout: 10000 });
  const question = ((await modal.locator("p.font-display").first().textContent()) ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const clue = CLUES.find((c) => c.question === question);
  expect(clue, `unexpected clue question: ${question}`).toBeTruthy();
  const found = clue!;
  if (found.dailyDouble) {
    expect(wagerPlayerIdx, "Daily Double must open on the wager phase").not.toBeNull();
  } else {
    expect(wagerPlayerIdx).toBeNull();
  }
  await skip.click();

  const answerInput = page.getByTestId("auto-answer-input");
  const submit = page.getByTestId("auto-answer-input-submit");
  const result = page.getByTestId("auto-result");
  const buzz = (i: number) => page.getByTestId(`auto-buzz-${i}`);
  const valueText = `$${found.value.toLocaleString("en-US")}`;

  if (found.dailyDouble) {
    // Only the wager target answers a Daily Double — no buzz stage.
    const idx = wagerPlayerIdx!;
    await expect(answerInput).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId(`auto-buzz-${idx}`)).toHaveCount(0);
    await expect(modal).toContainText(`${playerNames[idx]}, your answer`);
    await answerInput.fill(found.typedAnswer);
    await submit.click();
    await expect(result).toContainText(`+${valueText}`, { timeout: 5000 });
    ctx.scores[idx] += found.value;
    await expect(modal).toBeHidden({ timeout: 10000 });
  } else if (found.steal) {
    // Player 1 misses, locks out, and Player 2 steals correctly.
    await expect(buzz(0)).toBeVisible({ timeout: 10000 });
    await buzz(0).click();
    await expect(answerInput).toBeVisible({ timeout: 10000 });
    await answerInput.fill("wrong answer zzz");
    await submit.click();
    await expect(result).toContainText(new RegExp(`can steal`), { timeout: 5000 });
    await expect(result).toContainText(`${MONEY_MINUS}${valueText}`, { timeout: 1000 });
    ctx.scores[0] -= found.value;
    // Result auto-advances back to the buzz phase with Player 1 locked out.
    await expect(buzz(1)).toBeEnabled({ timeout: 10000 });
    await expect(buzz(0)).toBeDisabled();
    if (checkScoreCards) {
      await expect(page.getByTestId("score-card-0")).toContainText(money(ctx.scores[0]));
    }
    await buzz(1).click();
    await expect(answerInput).toBeVisible({ timeout: 10000 });
    await answerInput.fill(found.typedAnswer);
    await submit.click();
    await expect(result).toContainText(`+${valueText}`, { timeout: 5000 });
    ctx.scores[1] += found.value;
    await expect(modal).toBeHidden({ timeout: 10000 });
  } else {
    // Player 1 answers directly.
    await expect(buzz(0)).toBeVisible({ timeout: 10000 });
    await buzz(0).click();
    await expect(answerInput).toBeVisible({ timeout: 10000 });
    await answerInput.fill(found.typedAnswer);
    await submit.click();
    await expect(result).toContainText(`+${valueText}`, { timeout: 5000 });
    ctx.scores[0] += found.value;
    await expect(modal).toBeHidden({ timeout: 10000 });
  }

  if (checkScoreCards) {
    for (let i = 0; i < 2; i++) {
      await expect(page.getByTestId(`score-card-${i}`)).toContainText(money(ctx.scores[i]));
    }
  }
  ctx.lastClue = found;
  return found;
}

test("auto host: full two-player game runs start-to-finish on a synthetic board", async ({ page }) => {
  test.setTimeout(90_000);

  let servedBoardId = "";
  await page.route(/\/api\/boards\/[^/?]+$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const url = new URL(route.request().url());
    const id = url.pathname.split("/").pop() ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return route.continue();
    servedBoardId = id;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(syntheticBoard(id)),
    });
  });

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
    // Keep Auto Host in deterministic text mode for the test.
    localStorage.setItem("j-auto-voice", "0");
  });
  await page.reload();

  await expect(page.getByRole("heading", { name: "JEOPARDY!", exact: true })).toBeVisible();
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  const boardId = await page.evaluate(() => localStorage.getItem("j-board-id"));
  expect(boardId, "real board id selected in Setup").toMatch(/^[0-9a-f-]{36}$/i);

  await page.getByTestId("host-mode-auto").click();
  await expect(page.getByTestId("host-mode-auto")).toHaveAttribute("aria-pressed", "true");

  // Two players (Setup starts with three).
  while ((await page.locator('[data-testid^="player-name-"]').count()) > 2) {
    await page.locator('button[aria-label^="Remove"]').last().click();
  }
  await expect(page.locator('[data-testid^="player-name-"]')).toHaveCount(2);
  const playerNames = [
    await page.getByTestId("player-name-0").inputValue(),
    await page.getByTestId("player-name-1").inputValue(),
  ];
  expect(playerNames).toEqual(["Player 1", "Player 2"]);

  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });

  // The synthetic board really came through the board-detail intercept,
  // using the same id Setup selected.
  expect(servedBoardId).toBe(boardId);
  await expect(page.getByTestId("auto-host-badge")).toContainText("AUTO HOST");
  await expect(page.locator(".j-tile")).toHaveCount(2);
  await expect(page.getByText("0/2 played", { exact: true })).toBeVisible();
  for (const i of [0, 1]) {
    await expect(page.getByTestId(`score-card-${i}`)).toContainText("$0");
  }

  const ctx: GameCtx = { scores: [0, 0], lastClue: null };

  // ---- Jeopardy round: 2 clues (random order) ----
  for (let played = 1; played <= 2; played++) {
    await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 15000 });
    const clue = await playCurrentClue(page, ctx, playerNames, { checkScoreCards: true });
    expect(clue.round).toBe("jeopardy");

    if (played < 2) {
      await expect(page.getByText(`${played}/2 played`, { exact: true })).toBeVisible();
      await expect(page.locator(".j-tile[disabled]")).toHaveCount(played);
      await expect(page.locator(".j-tile")).toHaveCount(2);
    }
  }
  // Jupiter (+400 to P1) and Pluto (-200 P1 / +200 P2) always net to 200 each.
  expect(ctx.scores).toEqual([200, 200]);

  // Round auto-switches to Double Jeopardy with a transition banner.
  await expect(page.locator(".round-banner")).toContainText("DOUBLE JEOPARDY!", { timeout: 10000 });
  await expect(page.getByRole("heading", { name: "DOUBLE JEOPARDY!", exact: true })).toBeVisible({
    timeout: 10000,
  });
  await expect(page.locator(".j-tile")).toHaveCount(1);
  await expect(page.getByText("0/1 played", { exact: true })).toBeVisible();

  // ---- Double Jeopardy: the single Daily Double clue ----
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 15000 });
  const ddClue = await playCurrentClue(page, ctx, playerNames, { checkScoreCards: false });
  expect(ddClue.round).toBe("double");
  expect(ddClue.dailyDouble).toBe(true);
  expect(ddClue.question).toBe(Q_MARS);
  // The auto host wagers $400 for the lowest scorer; either player may have
  // received it, but the table total rises by $400.
  expect([...ctx.scores].sort((a, b) => a - b)).toEqual([200, 600]);

  // ---- Final Jeopardy ----
  await expect(page.getByRole("heading", { name: "FINAL JEOPARDY!", exact: true })).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByText("WORLD GEOGRAPHY", { exact: true })).toBeVisible();
  await expect(page.getByTestId("final-wager-0")).toBeVisible();
  await expect(page.getByTestId("final-wager-1")).toBeVisible();
  const finalMainText = await page.locator("main").innerText();
  for (const s of ctx.scores) {
    expect(finalMainText).toContain(money(s));
  }

  const reveal = page.getByTestId("final-reveal");
  await expect(reveal).toBeDisabled();
  await page.getByTestId("final-wager-0").fill("100");
  await page.getByTestId("final-wager-1").fill("100");
  await expect(reveal).toBeEnabled();
  await reveal.click();

  await expect(page.getByText(Q_FINAL, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reveal answer" }).click();
  await expect(page.getByRole("button", { name: "Hide answer" })).toBeVisible();
  await expect(page.getByText("What is Mount Everest?", { exact: true })).toBeVisible();

  // Player 1 nails the final; Player 2 misses it.
  await page.getByTestId("final-answer-0").fill("Mount Everest");
  await page.getByTestId("final-answer-0-submit").click();
  await page.getByTestId("final-answer-1").fill("wrong final zzz");
  await page.getByTestId("final-answer-1-submit").click();

  await expect(page.getByText(/^CORRECT\b/)).toHaveCount(1);
  await expect(page.getByText(/^WRONG\b/)).toHaveCount(1);
  const crown = page.getByTestId("crown-winner");
  await expect(crown).toBeEnabled();
  await crown.click();

  const finalScores = [ctx.scores[0] + 100, ctx.scores[1] - 100];
  const top = Math.max(...finalScores);
  const winnerIdx = finalScores.indexOf(top);
  expect(finalScores.filter((s) => s === top)).toHaveLength(1);

  await expect(page.getByRole("heading", { name: "WINNER", exact: true })).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByRole("heading", { name: "IT'S A TIE!", exact: true })).toHaveCount(0);
  await expect(page.getByText("FINAL SCORES", { exact: true })).toBeVisible();
  const winnerText = await page.locator("main").innerText();
  expect(winnerText).toContain(playerNames[winnerIdx]);
  expect(winnerText).toContain(money(top));
  for (const s of finalScores) expect(winnerText).toContain(money(s));
});
