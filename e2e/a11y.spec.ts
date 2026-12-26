import { test, expect, type Page } from "@playwright/test";

/**
 * Accessibility regression checks. DOM-only on purpose: no network, no axe
 * dependency, deterministic against the production preview server.
 */

async function reset(page: Page) {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
}

async function startGame(page: Page) {
  await reset(page);
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
}

async function expectNoOverflow(page: Page, label: string) {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const doc = document.documentElement;
          const body = document.body;
          return Math.max(doc.scrollWidth, body.scrollWidth) - window.innerWidth;
        }),
      { message: `${label}: horizontal overflow (px)`, timeout: 3000 }
    )
    .toBeLessThanOrEqual(1);
}

async function expectHeading(page: Page, label: string) {
  const headings = page.locator("h1:visible, h2:visible, h3:visible, h4:visible, h5:visible, h6:visible");
  await expect(headings.first(), `${label}: at least one visible heading`).toBeVisible();
  const names = await headings.evaluateAll((els) =>
    els
      .map((el) => (el.getAttribute("aria-label") || el.textContent || "").trim())
      .filter(Boolean)
  );
  expect(names.length, `${label}: headings must have accessible text`).toBeGreaterThan(0);
}

async function expectMainLandmark(page: Page, label: string) {
  await expect(page.locator("main"), `${label}: main landmark`).toHaveCount(1);
}

async function expectAccessibleButtons(page: Page, label: string) {
  const nameless = await page.evaluate(() => {
    const nameOf = (el: Element) => {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return aria.trim();
      const labelledby = el.getAttribute("aria-labelledby");
      if (labelledby) {
        const t = labelledby
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .trim();
        if (t) return t;
      }
      const txt = (el as HTMLElement).innerText?.trim();
      if (txt) return txt;
      const title = el.getAttribute("title");
      if (title && title.trim()) return title.trim();
      return "";
    };
    return Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
      })
      .filter((el) => el.getAttribute("aria-hidden") !== "true")
      .filter((el) => !nameOf(el))
      .map((el) => el.outerHTML.slice(0, 140));
  });
  expect(nameless, `${label}: buttons without an accessible name`).toEqual([]);
}

async function expectLabeledFields(page: Page, label: string) {
  const unlabeled = await page.evaluate(() => {
    return Array.from(document.querySelectorAll("input, select, textarea"))
      .filter((el) => {
        const input = el as HTMLInputElement;
        if (input.type === "hidden") return false;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        if (r.width === 0 || r.height === 0 || s.visibility === "hidden" || s.display === "none") return false;
        if (el.getAttribute("aria-label")?.trim()) return false;
        const labelledby = el.getAttribute("aria-labelledby");
        if (
          labelledby &&
          labelledby.split(/\s+/).some((id) => (document.getElementById(id)?.textContent ?? "").trim())
        ) {
          return false;
        }
        if (input.labels && input.labels.length > 0) {
          const text = Array.from(input.labels).map((l) => (l.textContent ?? "").trim()).join(" ");
          if (text) return false;
        }
        if (el.getAttribute("title")?.trim()) return false;
        if (el.getAttribute("placeholder")?.trim()) return false;
        return true;
      })
      .map((el) => el.outerHTML.slice(0, 140));
  });
  expect(unlabeled, `${label}: form fields without a label`).toEqual([]);
}

async function expectTouchTargets(
  page: Page,
  selector: string,
  label: string,
  min: { width?: number; height?: number } = { height: 44 }
) {
  const minW = (min.width ?? 0) - 0.5;
  const minH = (min.height ?? 0) - 0.5;
  const tooSmall = await page.evaluate(
    ({ selector: sel, minW: w, minH: h }) => {
      return Array.from(document.querySelectorAll(sel))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          if (r.width === 0 || r.height === 0 || s.visibility === "hidden" || s.display === "none") return false;
          if (r.width <= 1 && r.height <= 1) return false; // sr-only
          return r.height < h || r.width < w;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${el.tagName.toLowerCase()}:${(el.textContent || "").trim().slice(0, 24)} (${Math.round(r.width)}x${Math.round(r.height)})`;
        });
    },
    { selector, minW, minH }
  );
  expect(tooSmall, `${label}: touch targets below 44px`).toEqual([]);
}

async function expectHeadingControls(page: Page, label: string) {
  await expectHeading(page, label);
  await expectAccessibleButtons(page, label);
  await expectLabeledFields(page, label);
  await expectNoOverflow(page, label);
}

test("setup (human): heading, landmarks, labels, touch targets, no overflow", async ({ page }) => {
  await reset(page);
  await expectHeadingControls(page, "setup human");
  await expectMainLandmark(page, "setup human");
  // header wordmark + nav + mute controls, disclosure rows and inputs are >= 44px
  await expectTouchTargets(page, "header button", "setup header", { width: 44, height: 44 });
  await expectTouchTargets(page, "details > summary", "setup rules summary", { height: 44 });
  await expectTouchTargets(page, "main input:not([type=checkbox]):not([type=radio])", "setup inputs", { height: 44 });
});

test("setup (auto host): heading, labels, touch targets, no overflow", async ({ page }) => {
  await reset(page);
  await page.getByTestId("host-mode-auto").click();
  await expect(page.getByTestId("host-mode-auto")).toHaveAttribute("aria-pressed", "true");
  await expectHeadingControls(page, "setup auto");
  await expectMainLandmark(page, "setup auto");
  await expectTouchTargets(page, "header button", "setup auto header", { width: 44, height: 44 });
  await expectTouchTargets(page, "details > summary", "setup auto rules summary", { height: 44 });
});

test("setup: keyboard-only path reaches Start Game and launches the board", async ({ page }) => {
  await reset(page);
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  let reached = false;
  for (let i = 0; i < 250; i++) {
    await page.keyboard.press("Tab");
    const activeTestId = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
    if (activeTestId === "start-game") {
      reached = true;
      break;
    }
  }
  expect(reached, "Tab order should reach the Start Game button").toBe(true);
  // focused control has a visible accessible name
  const name = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText ?? "");
  expect(name).toMatch(/START GAME/i);
  await page.keyboard.press("Enter");
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
  await expectHeadingControls(page, "board (entered via keyboard)");
});

test("board: heading, main landmark, tile names, touch targets, no overflow", async ({ page }) => {
  await startGame(page);
  await expectHeadingControls(page, "board");
  await expectMainLandmark(page, "board");
  await expectHeading(page, "board");
  // every clue tile exposes a name via aria-label
  const unnamedTiles = await page.locator(".j-tile").evaluateAll((els) =>
    els.filter((el) => !(el.getAttribute("aria-label") || "").trim()).length
  );
  expect(unnamedTiles).toBe(0);
  await expectTouchTargets(page, "header button", "board header", { width: 44, height: 44 });
});

test("clue modal: dialog role/label, focus stays inside, Escape closes it", async ({ page }) => {
  await startGame(page);
  await page.locator(".j-tile:not(:disabled)").first().click();
  const dialog = page.getByTestId("clue-modal");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("role", "dialog");
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog).toHaveAttribute("aria-labelledby", "clue-title");
  await expect(page.locator("#clue-title")).toHaveCount(1);
  await expectHeading(page, "clue modal");
  await expectAccessibleButtons(page, "clue modal");
  await expectLabeledFields(page, "clue modal");
  await expectNoOverflow(page, "clue modal");

  // keyboard focus stays trapped inside the dialog
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(
      () => !!document.activeElement?.closest('[data-testid="clue-modal"]')
    );
    expect(inside, "focus escaped the clue dialog").toBe(true);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("help dialog: opens from header, named dialog, Escape closes", async ({ page }) => {
  await startGame(page);
  await page.getByRole("button", { name: "How to play" }).click();
  const dialog = page.getByRole("dialog", { name: "HOW TO PLAY" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expectAccessibleButtons(page, "help dialog");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("final jeopardy: heading, labeled wagers, no overflow", async ({ page }) => {
  await startGame(page);
  await page.getByTestId("skip-final").click();
  await expect(page.getByRole("heading", { name: "FINAL JEOPARDY!" })).toBeVisible();
  await expectHeadingControls(page, "final");
  await expectMainLandmark(page, "final");
});

test("winner screen: heading, labeled/accessible controls, no overflow", async ({ page }) => {
  await startGame(page);
  await page.getByTestId("skip-final").click();
  await expect(page.getByTestId("final-reveal")).toBeDisabled();
  for (let i = 0; i < 3; i++) await page.getByTestId(`final-wager-${i}`).fill("0");
  await page.getByTestId("final-reveal").click();
  for (let i = 0; i < 3; i++) await page.getByTestId(`final-correct-${i}`).click();
  const crown = page.getByTestId("crown-winner");
  await expect(crown).toBeEnabled();
  await crown.click();
  await expect(page.getByRole("heading", { name: /WINNER|IT'S A TIE!/ })).toBeVisible();
  await expectHeadingControls(page, "winner");
  await expectMainLandmark(page, "winner");
});

test("manage (question bank): heading, labeled fields, summary touch targets, no overflow", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /manage/i }).click();
  await expect(page.getByLabel("Search categories")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("QUESTION BANK", { exact: true })).toBeVisible();
  await expectHeadingControls(page, "manage");
  await expectMainLandmark(page, "manage");
  await expectTouchTargets(page, "header button", "manage header", { width: 44, height: 44 });
  await expectTouchTargets(page, "details > summary", "manage guide summaries", { height: 44 });
});

test("host answer key: heading, summary touch targets, no overflow", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("host-url")).toBeVisible({ timeout: 15000 });
  const url = (await page.getByTestId("host-url").innerText()).trim();
  const boardId = new URL(url).searchParams.get("host") ?? "";
  expect(boardId).toBeTruthy();
  const clearLock = () => page.request.put(`/api/host-lock/${boardId}`, { data: { pin: "" } });
  await clearLock();
  try {
    await page.goto(url);
    await expect(page.getByTestId("host-key-page")).toBeVisible({ timeout: 15000 });
    await expectHeadingControls(page, "host answer key");
    await expectTouchTargets(page, "details > summary", "host answer key summaries", { height: 44 });
    await expectTouchTargets(page, "button", "host answer key buttons", { width: 44, height: 44 });
  } finally {
    await clearLock();
  }
});

test("responsive 320–1440px: no horizontal overflow on setup or board", async ({ page }) => {
  const widths = [320, 375, 768, 1024, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
    await expectNoOverflow(page, `setup @${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
  for (const width of [...widths].reverse()) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoOverflow(page, `board @${width}px`);
  }
});

test("touch targets hold at mobile width (320px)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await reset(page);
  await expectNoOverflow(page, "setup @320px");
  await expectTouchTargets(page, "header button", "setup 320 header", { width: 44, height: 44 });
  await expectTouchTargets(page, "details > summary", "setup 320 rules summary", { height: 44 });
  await expectTouchTargets(page, "main input:not([type=checkbox]):not([type=radio])", "setup 320 inputs", { height: 44 });
});
