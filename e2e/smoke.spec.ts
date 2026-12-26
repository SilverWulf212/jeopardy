import { test, expect, type Page } from "@playwright/test";

const ADMIN_TOKEN = process.env.E2E_ADMIN_TOKEN ?? "test-admin";

async function startGame(page: Page) {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
}

async function openClueAndArm(page: Page) {
  const tile = page.locator(".j-tile:not(:disabled)").first();
  const value = Number(((await tile.innerText()).match(/\$([\d,]+)/)?.[1] ?? "0").replace(/,/g, ""));
  await tile.click();
  await expect(page.getByTestId("clue-modal")).toBeVisible();
  await page.getByTestId("enable-buzzer").click();
  return value;
}

test("setup: how-to-play video, rules and board search", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "JEOPARDY!" })).toBeVisible();
  const video = page.getByTestId("howto-video");
  await expect(video).toBeVisible();
  await expect(video.locator("source")).toHaveAttribute("src", "/media/how-to-play.mp4");
  await expect(video).toHaveAttribute("poster", "/media/how-to-play-poster.jpg");
  await expect(video.locator("track")).toHaveAttribute("src", "/media/how-to-play.vtt");
  // the media files are really served
  for (const path of ["/media/how-to-play.mp4", "/media/how-to-play-poster.jpg", "/media/how-to-play.vtt"]) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(200);
  }
  // written 3-step directions + expandable rules
  await expect(page.getByText("Set the players", { exact: false })).toBeVisible();
  await page.getByText("Full rules, host controls & keyboard shortcuts").click();
  await expect(page.getByText("Host keyboard shortcuts")).toBeVisible();

  // board search narrows the list and clear filters restores it
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
  const allCount = await page.getByTestId("board-list").locator("button").count();
  expect(allCount).toBeGreaterThan(1);
  await page.getByLabel("Search boards").fill("Outer");
  await expect(page.getByText(/Showing \d+ of \d+ boards/)).toBeVisible();
  const narrowed = await page.getByTestId("board-list").locator("button").count();
  expect(narrowed).toBeLessThan(allCount);
  expect(narrowed).toBeGreaterThan(0);
  await page.getByLabel("Search boards").fill("zzzz-no-such-board");
  await expect(page.getByText(/No boards match/)).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  expect(await page.getByTestId("board-list").locator("button").count()).toBe(allCount);
});

test("clue flow: buzz, wrong penalty + lockout, steal, double-click resolves once", async ({ page }) => {
  await startGame(page);
  await expect(page.getByText(/^0\/\d+ played$/)).toBeVisible();

  const value = await openClueAndArm(page);
  expect(value).toBeGreaterThan(0);

  // Player 1 (A) buzzes, answers wrong: penalty applied, locked out, modal stays open
  await page.keyboard.press("a");
  await expect(page.getByTestId("clue-modal").getByText("Player 1 buzzed in")).toBeVisible();
  await page.keyboard.press("x");
  await expect(page.getByTestId("clue-modal")).toBeVisible();
  await expect(page.getByTestId("score-card-0")).toContainText("Player 1");
  await expect(page.getByTestId("score-card-0")).toContainText(`\u2212$${value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("score-card-0")).toContainText("LOCKED OUT");

  // stale buzzer key for locked-out player is ignored
  await page.keyboard.press("a");
  await expect(page.getByTestId("clue-modal").getByText("Player 1 buzzed in")).toHaveCount(0);

  // Player 2 (F) steals and is correct; double click must score only once
  await page.keyboard.press("f");
  await expect(page.getByTestId("clue-modal").getByText("Player 2 buzzed in")).toBeVisible();
  await page.getByTestId("mark-correct").evaluate((el: HTMLElement) => { el.click(); el.click(); });
  await expect(page.getByTestId("clue-modal")).toBeHidden();
  await expect(page.getByTestId("score-card-1")).toContainText(`$${value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("score-card-1")).not.toContainText("$" + (value * 2).toLocaleString("en-US"));
  await expect(page.locator(".j-tile[disabled]")).toHaveCount(1);
  await expect(page.getByText(/^1\/\d+ played$/)).toBeVisible();

  // played tile is still visible with an accessible "Played:" label
  const played = page.locator(".j-tile[disabled]").first();
  await expect(played).toHaveAttribute("aria-label", /^Played:/);
});

test("clue flow: everyone locked out reveals the answer and returns to the board", async ({ page }) => {
  await startGame(page);
  const value = await openClueAndArm(page);
  await page.keyboard.press("a");
  await page.keyboard.press("x");
  await page.keyboard.press("f");
  await page.keyboard.press("x");
  await page.keyboard.press("l");
  await page.keyboard.press("x");
  // all three locked out: answer + Return button shown, tile still unplayed until return
  await expect(page.getByTestId("all-locked")).toBeVisible();
  await expect(page.getByTestId("all-locked")).toContainText("Everyone is locked out");
  await expect(page.getByTestId("score-card-0")).toContainText(`\u2212$${value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("score-card-1")).toContainText(`\u2212$${value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("score-card-2")).toContainText(`\u2212$${value.toLocaleString("en-US")}`);
  await page.getByTestId("return-board").click();
  await expect(page.getByTestId("clue-modal")).toBeHidden();
  await expect(page.locator(".j-tile[disabled]")).toHaveCount(1);
});

test("daily double: wager validation, only wagering player answers", async ({ page }) => {
  await startGame(page);

  // find a daily double tile by opening tiles until the wager dialog shows
  const tiles = page.locator(".j-tile:not(:disabled)");
  const total = await tiles.count();
  let found = false;
  for (let i = 0; i < total; i++) {
    await tiles.nth(i).click();
    await expect(page.getByTestId("clue-modal")).toBeVisible();
    if (await page.getByTestId("wager-input").isVisible().catch(() => false)) { found = true; break; }
    await page.getByRole("button", { name: "Close clue" }).click();
    await expect(page.getByTestId("clue-modal")).toBeHidden();
  }
  expect(found, "seeded board should contain a Daily Double").toBe(true);

  const input = page.getByTestId("wager-input");
  const confirm = page.getByTestId("wager-confirm");
  await expect(confirm).toBeEnabled();
  await input.fill("999999");
  await expect(confirm).toBeDisabled();
  await expect(page.getByText(/Enter a whole dollar amount/)).toBeVisible();
  await input.fill("abc");
  await expect(confirm).toBeDisabled();
  await input.fill("400");
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // buzzers auto-arm after the read phase
  await expect(page.getByText(/BUZZ IN/)).toBeVisible({ timeout: 5000 });
  // Player 2 (F) cannot answer a Daily Double wagered by Player 1
  await page.keyboard.press("f");
  await expect(page.getByTestId("mark-correct")).toHaveCount(0);
  // Player 1 (A) buzzes and is correct: +$400
  await page.keyboard.press("a");
  await expect(page.getByTestId("mark-correct")).toBeVisible();
  await page.getByTestId("mark-correct").click();
  await expect(page.getByTestId("clue-modal")).toBeHidden();
  await expect(page.getByTestId("score-card-0")).toContainText("$400");
});

test("final jeopardy: invalid wagers blocked, all players marked, tie declared", async ({ page }) => {
  await startGame(page);
  await page.getByTestId("skip-final").click();
  await expect(page.getByRole("heading", { name: "FINAL JEOPARDY!" })).toBeVisible();

  const reveal = page.getByTestId("final-reveal");
  await expect(reveal).toBeDisabled();
  await page.getByTestId("final-wager-0").fill("999999");
  await expect(reveal).toBeDisabled();
  for (let i = 0; i < 3; i++) await page.getByTestId(`final-wager-${i}`).fill("0");
  await expect(reveal).toBeEnabled();
  await reveal.click();

  // clue + reveal-answer toggle works
  await page.getByRole("button", { name: "Reveal answer" }).click();
  await page.getByRole("button", { name: "Hide answer" }).waitFor();

  const crown = page.getByTestId("crown-winner");
  await expect(crown).toBeDisabled();
  for (let i = 0; i < 3; i++) {
    await page.getByTestId(`final-correct-${i}`).click();
    if (i < 2) await expect(crown).toBeDisabled();
  }
  await expect(crown).toBeEnabled();
  await crown.click();

  await expect(page.getByRole("heading", { name: "IT'S A TIE!" })).toBeVisible();
  await expect(page.getByText("Player 1 & Player 2 & Player 3")).toBeVisible();
});

test("corrupt localStorage is recovered without crashing", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("j-players", "{not valid json");
    localStorage.setItem("j-board-id", "does-not-exist");
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "JEOPARDY!" })).toBeVisible();
  await expect(page.getByTestId("player-name-0")).toHaveValue("Player 1");
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  // a board id that doesn't exist must not wedge the start button
  await page.getByText(/Showing \d+ of \d+ boards/).waitFor();
});

test("structurally invalid localStorage is backed up before resetting", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("j-players", JSON.stringify({ bad: true })));
  await page.reload();
  await expect(page.getByRole("heading", { name: "JEOPARDY!" })).toBeVisible();
  await expect(page.getByTestId("player-name-0")).toHaveValue("Player 1");
  const backup = await page.evaluate(() => localStorage.getItem("j-players.bak"));
  expect(backup).toContain("bad");
});

test("board API failure shows inline error and recovers on retry", async ({ page }) => {
  await page.route("**/api/boards", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByText(/Couldn't load boards/)).toBeVisible();
  await expect(page.getByTestId("start-game")).toBeDisabled();
  await page.unroute("**/api/boards");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("start-game")).toBeEnabled();
});

test("manage: writes need the admin token, then category create/delete works", async ({ page }) => {
  const name = `E2E Test ${Date.now()}`;
  await page.goto("/");
  await page.getByRole("button", { name: /manage/i }).click();
  await expect(page.getByText("QUESTION BANK")).toBeVisible({ timeout: 15000 });

  // creating without the token must fail inline (not via alert) and open the token panel
  await page.getByLabel("Category title").fill(name);
  await page.getByRole("button", { name: "+ Add category" }).click();
  await expect(page.getByRole("alert")).toContainText(/Admin token/i, { timeout: 10000 });
  await page.locator("#admin-token").fill(ADMIN_TOKEN);
  await page.getByRole("button", { name: "Save token" }).click();

  await page.getByRole("button", { name: "+ Add category" }).click();
  await expect(page.getByText("Category added.")).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: new RegExp(name) }).first()).toBeVisible();

  // delete through the in-app confirm dialog
  await page.getByRole("button", { name: `Delete category ${name}` }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Delete this category?");
  await page.getByTestId("confirm-delete").click();
  await expect(page.getByText("Category deleted.")).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: new RegExp(name) })).toHaveCount(0);
});

test("API: delete without token is rejected; unknown API route is JSON 404", async ({ page }) => {
  const del = await page.request.delete("/api/categories/00000000-0000-0000-0000-000000000000");
  expect(del.status()).toBe(401);
  const delBad = await page.request.delete("/api/categories/00000000-0000-0000-0000-000000000000", {
    headers: { "x-admin-token": "definitely-wrong" },
  });
  expect(delBad.status()).toBe(401);
  const nope = await page.request.get("/api/definitely-not-a-route");
  expect(nope.status()).toBe(404);
  expect(nope.headers()["content-type"]).toContain("application/json");
  const health = await page.request.get("/api/health");
  expect(health.status()).toBe(200);
  expect((await health.json()).ok).toBe(true);
});

test("mobile 320px: no horizontal overflow on setup or board", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "JEOPARDY!" })).toBeVisible();
  const setupOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(setupOverflow).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
  const boardOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(boardOverflow).toBeLessThanOrEqual(1);
});

test("cache headers: shell no-store, hashed assets immutable", async ({ page }) => {
  const shell = await page.request.get("/");
  expect(shell.headers()["cache-control"]).toContain("no-store");
  const html = await shell.text();
  const asset = html.match(/\/assets\/index-[^"]+\.js/)?.[0];
  expect(asset).toBeTruthy();
  const js = await page.request.get(asset!);
  expect(js.headers()["cache-control"]).toContain("immutable");
});

// ---------- Host key (human host on a phone) ----------

async function clearHostLock(page: Page, boardId: string) {
  const res = await page.request.put(`/api/host-lock/${boardId}`, {
    headers: { "x-admin-token": ADMIN_TOKEN },
    data: { pin: "" },
  });
  expect(res.ok(), `clear host lock for ${boardId}`).toBeTruthy();
}

async function hostUrlAndBoardId(page: Page): Promise<{ url: string; boardId: string }> {
  const url = (await page.getByTestId("host-url").innerText()).trim();
  const boardId = new URL(url).searchParams.get("host") ?? "";
  expect(url).toMatch(/\/\?host=[0-9a-f-]{8,}/i);
  expect(boardId).toBeTruthy();
  return { url, boardId };
}

test("host key: one-screen guide, QR, PIN lock and answer reveal", async ({ page, browser }) => {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("host-mode-human")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("PLAYING FROM ONE SCREEN?")).toBeVisible();
  await expect(page.getByTestId("host-qr")).toBeVisible();
  const { url, boardId } = await hostUrlAndBoardId(page);
  await clearHostLock(page, boardId);

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const hp = await phone.newPage();
  try {
    // Save a server-side PIN for this board.
    await page.getByTestId("host-pin-admin").fill(ADMIN_TOKEN);
    await page.getByTestId("host-pin-setup").fill("2468");
    await page.getByTestId("host-pin-save").click();
    await expect(page.getByTestId("host-pin-msg")).toContainText("PIN saved");

    // Open the answer key on a "phone" (fresh browser context, no local state).
    await hp.goto(url);
    await expect(hp.getByTestId("host-pin-input")).toBeVisible({ timeout: 10000 });
    await hp.getByTestId("host-pin-input").fill("0000");
    await hp.getByTestId("host-pin-unlock").click();
    await expect(hp.getByText("Wrong PIN.")).toBeVisible();
    await hp.getByTestId("host-pin-input").fill("2468");
    await hp.getByTestId("host-pin-unlock").click();
    await expect(hp.getByTestId("host-key-page")).toBeVisible({ timeout: 15000 });
    await expect(hp.getByText("Host only — keep this screen away from players.")).toBeVisible();

    // Answers are hidden inside collapsed rows until tapped.
    const firstClue = hp.locator('[data-testid^="host-clue-"]').first();
    await expect(firstClue).toBeVisible();
    await expect(firstClue).not.toHaveAttribute("open", /.*/);
    await firstClue.locator("summary").click();
    await expect(firstClue).toContainText("ANSWER");

    // Round tabs switch to Final Jeopardy.
    await hp.getByRole("button", { name: "Final Jeopardy" }).click();
    await expect(hp.locator('[data-testid^="host-clue-"]').first()).toContainText("ANSWER");

    // The phone remembers the unlocked session across reloads, not the PIN gate.
    await hp.reload();
    await expect(hp.getByTestId("host-key-page")).toBeVisible({ timeout: 15000 });

    // PIN is stored server-side: clear it again from Setup.
    await page.getByTestId("host-pin-setup").fill("");
    await page.getByTestId("host-pin-save").click();
    await expect(page.getByTestId("host-pin-msg")).toContainText("PIN cleared");
  } finally {
    await clearHostLock(page, boardId);
    await phone.close();
  }
});

test("host key: works at 320px without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
  const { url, boardId } = await hostUrlAndBoardId(page);
  await clearHostLock(page, boardId);
  try {
    await page.goto(url);
    await expect(page.getByTestId("host-key-page")).toBeVisible({ timeout: 15000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const setupOverflow = await (async () => {
      await page.goto("/");
      await page.evaluate(() => {
        localStorage.setItem("j-host-mode", "auto");
      });
      await page.reload();
      await expect(page.getByTestId("host-mode-auto")).toHaveAttribute("aria-pressed", "true");
      return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    })();
    expect(setupOverflow).toBeLessThanOrEqual(1);
  } finally {
    await clearHostLock(page, boardId);
  }
});

// ---------- Auto host (no human) ----------

/** Keep auto-host tests deterministic: only the Daily Double test enables Daily Doubles. */
async function disableDailyDoubles(page: Page) {
  await page.route(/\/api\/boards\/[^/?]+$/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    for (const c of json.clues ?? []) c.daily_double = false;
    await route.fulfill({ response: res, json });
  });
}

async function startAutoGame(page: Page, playerCount: number) {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("host-mode-auto").click();
  await expect(page.getByTestId("host-mode-auto")).toHaveAttribute("aria-pressed", "true");
  while ((await page.locator('[data-testid^="player-name-"]').count()) > playerCount) {
    await page.locator('button[aria-label^="Remove Player"]').first().click();
  }
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
}

async function visibleClue(page: Page): Promise<{ answer: string; value: number; question: string }> {
  const question = (await page.locator('[data-testid="auto-host-modal"] p.font-display').first().innerText()).trim();
  const boardId = await page.evaluate(() => localStorage.getItem("j-board-id"));
  const res = await page.request.get(`/api/boards/${boardId}`);
  const board = await res.json();
  const clue = board.clues.find((c: { question: string }) => c.question === question);
  expect(clue, `no clue found for: ${question}`).toBeTruthy();
  return {
    question,
    value: clue.value,
    answer: String(clue.answer).replace(/^(what|who|where|when)\s+(is|are|was|were)\s+/i, ""),
  };
}

test("auto host: solo game runs without a human host", async ({ page }) => {
  await disableDailyDoubles(page);
  await startAutoGame(page, 1);
  await expect(page.getByTestId("auto-host-badge")).toContainText("AUTO HOST");
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await page.getByTestId("auto-skip-read").click();
  await expect(page.getByTestId("auto-answer-input")).toBeVisible();

  // Correct answer scores the solo player.
  const first = await visibleClue(page);
  await page.getByTestId("auto-answer-input").fill(first.answer);
  await page.getByTestId("auto-answer-input-submit").click();
  await expect(page.getByTestId("auto-result")).toBeVisible();
  await expect(page.getByTestId("score-card-0")).toContainText(`$${first.value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("auto-host-modal")).toBeHidden({ timeout: 5000 });

  // Next clue opens automatically; a wrong answer subtracts and reveals the answer.
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await page.getByTestId("auto-skip-read").click();
  const second = await visibleClue(page);
  await page.getByTestId("auto-answer-input").fill("definitely wrong zzz");
  await page.getByTestId("auto-answer-input-submit").click();
  await expect(page.getByTestId("auto-result")).toContainText("The answer was:");
  const net = first.value - second.value;
  await expect(page.getByTestId("score-card-0")).toContainText(
    net < 0 ? `\u2212$${Math.abs(net).toLocaleString("en-US")}` : `$${net.toLocaleString("en-US")}`
  );
});

test("auto host: versus buzz, lockout and steal", async ({ page }) => {
  await disableDailyDoubles(page);
  await startAutoGame(page, 3);
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await page.getByTestId("auto-skip-read").click();
  await expect(page.getByText("BUZZ IN!")).toBeVisible();
  await page.getByTestId("auto-buzz-0").click();
  const clue = await visibleClue(page);
  await page.getByTestId("auto-answer-input").fill("totally wrong zzz");
  await page.getByTestId("auto-answer-input-submit").click();
  await expect(page.getByTestId("auto-result")).toContainText("can steal");
  await expect(page.getByTestId("auto-buzz-0")).toBeDisabled({ timeout: 6000 });
  await page.getByTestId("auto-buzz-1").click();
  await page.getByTestId("auto-answer-input").fill(clue.answer);
  await page.getByTestId("auto-answer-input-submit").click();
  await expect(page.getByTestId("auto-result")).toContainText(`+$${clue.value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("score-card-0")).toContainText(`\u2212$${clue.value.toLocaleString("en-US")}`);
  await expect(page.getByTestId("score-card-1")).toContainText(`$${clue.value.toLocaleString("en-US")}`);
});

test("auto host: Daily Double wager validation and scoring", async ({ page }) => {
  await page.route(/\/api\/boards\/[^/?]+$/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    for (const c of json.clues ?? []) if (c.round === "jeopardy") c.daily_double = true;
    await route.fulfill({ response: res, json });
  });
  await startAutoGame(page, 1);
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId("auto-wager-input")).toBeVisible();
  const confirm = page.getByTestId("auto-wager-confirm");
  await expect(confirm).toBeEnabled();
  await page.getByTestId("auto-wager-input").fill("999999");
  await expect(confirm).toBeDisabled();
  await page.getByTestId("auto-wager-input").fill("400");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await page.getByTestId("auto-skip-read").click();
  const clue = await visibleClue(page);
  await page.getByTestId("auto-answer-input").fill(clue.answer);
  await page.getByTestId("auto-answer-input-submit").click();
  await expect(page.getByTestId("auto-result")).toContainText("+$400");
  await expect(page.getByTestId("score-card-0")).toContainText("$400");
});

test("auto host: Final Jeopardy answers are judged and a tie can be crowned", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("host-mode-auto").click();
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
  // Race the auto host to the Final screen (the button is behind the modal once it opens).
  await page.getByTestId("skip-final").click({ timeout: 1200 });
  await expect(page.getByTestId("final-reveal")).toBeVisible();

  for (let i = 0; i < 3; i++) await page.getByTestId(`final-wager-${i}`).fill("200");
  await page.getByTestId("final-reveal").click();

  const boardId = await page.evaluate(() => localStorage.getItem("j-board-id"));
  const board = await (await page.request.get(`/api/boards/${boardId}`)).json();
  const finalClue = board.clues.find((c: { round: string }) => c.round === "final");
  const answer = String(finalClue.answer).replace(/^(what|who|where|when)\s+(is|are|was|were)\s+/i, "");

  await page.getByTestId("final-answer-0").fill(answer);
  await page.getByTestId("final-answer-0-submit").click();
  await page.getByTestId("final-answer-1").fill("wrong answer zzz");
  await page.getByTestId("final-answer-1-submit").click();
  await page.getByTestId("final-answer-2").fill(answer);
  await page.getByTestId("final-answer-2-submit").click();

  const crown = page.getByTestId("crown-winner");
  await expect(crown).toBeEnabled();
  // Match only each player's result line (not ancestor cards or host commentary).
  await expect(page.getByText(/^CORRECT\b/)).toHaveCount(2);
  await expect(page.getByText(/^WRONG\b/)).toHaveCount(1);
  await crown.click();
  await expect(page.getByRole("heading", { name: "IT'S A TIE!" })).toBeVisible();
  await expect(page.getByText("Player 1 & Player 3")).toBeVisible();
});

test("API: voice status degrades cleanly when no voice host is configured", async ({ page }) => {
  const res = await page.request.get("/api/voice/status");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(typeof body.available).toBe("boolean");
  const tts = await page.request.post("/api/voice/tts", { data: { text: "hello" } });
  expect([503, 200]).toContain(tts.status());
  const stt = await page.request.post("/api/voice/stt", {
    headers: { "content-type": "audio/webm" },
    data: Buffer.from("not audio"),
  });
  expect([503, 400, 502]).toContain(stt.status());
});
