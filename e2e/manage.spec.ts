import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

const ADMIN_TOKEN = process.env.E2E_ADMIN_TOKEN ?? "test-admin";
const adminHeaders = { "x-admin-token": ADMIN_TOKEN };

function unique(prefix: string): string {
  return `QA Manage ${prefix} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function captureErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    // Expected 401s from the wrong-token test show up as resource console errors.
    if (m.type() === "error" && !m.text().includes("status of 401")) errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function cleanup(request: APIRequestContext, prefix: string) {
  const boardsRes = await request.get("/api/boards");
  if (boardsRes.ok()) {
    for (const b of (await boardsRes.json()) as { id: string; name: string }[]) {
      if (b.name.startsWith(prefix)) await request.delete(`/api/boards/${b.id}`, { headers: adminHeaders });
    }
  }
  const catsRes = await request.get("/api/categories");
  if (catsRes.ok()) {
    for (const c of (await catsRes.json()) as { id: string; title: string }[]) {
      if (c.title.startsWith(prefix)) await request.delete(`/api/categories/${c.id}`, { headers: adminHeaders });
    }
  }
}

async function apiCreateCategory(
  request: APIRequestContext,
  title: string,
  opts: { description?: string; tags?: string[] } = {},
) {
  const res = await request.post("/api/categories", {
    headers: adminHeaders,
    data: { title, description: opts.description ?? "", tags: opts.tags ?? ["qa"] },
  });
  expect(res.status(), `create category ${title}`).toBe(201);
  return (await res.json()) as { id: string; title: string };
}

async function openManage(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /manage/i }).click();
  await expect(page.getByText("QUESTION BANK")).toBeVisible({ timeout: 15000 });
}

async function openManageWithToken(page: Page, token = ADMIN_TOKEN) {
  await page.addInitScript((t) => {
    sessionStorage.setItem("j-admin-token", t);
  }, token);
  await openManage(page);
}

function clueCard(page: Page, text: string) {
  return page
    .locator("div.rounded-xl", { hasText: text })
    .filter({ has: page.getByRole("button", { name: "Edit", exact: true }) })
    .filter({ has: page.getByRole("button", { name: "Delete", exact: true }) })
    .first();
}

function boardRow(page: Page, name: string) {
  return page
    .locator("div.rounded-lg", { hasText: name })
    .filter({ has: page.getByRole("button", { name: "Duplicate", exact: true }) })
    .last();
}

async function overflowPx(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("manage: clue CRUD validation, edit, delete and category switch resets edit", async ({ page, request }) => {
  const prefix = unique("Clues");
  const catTitle = `${prefix} Category`;
  const otherTitle = `${prefix} Other`;
  const errors = captureErrors(page);
  try {
    await apiCreateCategory(request, otherTitle);
    await openManageWithToken(page);

    // Create the category through the UI.
    await page.getByLabel("Category title").fill(catTitle);
    await page.getByLabel("Category description").fill("Clue CRUD category");
    await page.getByLabel("Category tags").fill("qa, manage");
    await page.getByRole("button", { name: "+ Add category" }).click();
    await expect(page.getByText("Category added.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: catTitle, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /CLUES .* Category/ })).toBeVisible();

    // Validation: required fields, multiples of 200, and server max of 10000.
    await expect(page.getByRole("button", { name: "+ Add clue" })).toBeDisabled();
    await expect(page.getByText("Question is required.")).toBeVisible();
    await page.getByLabel("Clue question").fill("QA clue question?");
    await page.getByLabel("Clue answer").fill("QA clue answer");
    await page.getByLabel("Clue value").fill("250");
    await expect(page.getByText("Value must be a positive multiple of 200.")).toBeVisible();
    await expect(page.getByRole("button", { name: "+ Add clue" })).toBeDisabled();
    await page.getByLabel("Clue value").fill("10200");
    await expect(page.getByText("Value must be 10,000 or less.")).toBeVisible();
    await expect(page.getByRole("button", { name: "+ Add clue" })).toBeDisabled();

    // Add a valid Daily Double clue.
    await page.getByLabel("Clue value").fill("400");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "+ Add clue" }).click();
    await expect(page.getByText("Clue added.")).toBeVisible({ timeout: 10000 });
    let card = clueCard(page, "QA clue answer");
    await expect(card).toContainText("QA clue question?");
    await expect(card).toContainText("$400");
    await expect(card).toContainText("DD");

    // Edit the clue: value, text, Daily Double toggle.
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Edit clue")).toBeVisible();
    await page.getByLabel("Clue value").fill("600");
    await page.getByLabel("Clue question").fill("QA clue edited?");
    await page.getByLabel("Clue answer").fill("QA clue answer edited");
    await page.getByRole("checkbox").uncheck();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Clue updated.")).toBeVisible({ timeout: 10000 });
    card = clueCard(page, "QA clue answer edited");
    await expect(card).toContainText("QA clue edited?");
    await expect(card).toContainText("$600");
    await expect(card).not.toContainText("DD");

    // Switching categories while editing cancels the edit instead of moving the clue.
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText("Edit clue")).toBeVisible();
    await page.getByRole("button", { name: otherTitle, exact: true }).click();
    await expect(page.getByText("New clue")).toBeVisible();
    await expect(page.getByLabel("Clue question")).toHaveValue("");
    await expect(page.getByText("Edit clue")).toHaveCount(0);
    await page.getByRole("button", { name: catTitle, exact: true }).click();
    card = clueCard(page, "QA clue answer edited");
    await expect(card).toBeVisible();

    // Delete: cancel keeps the clue, confirm removes it.
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Delete the $600 clue?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByText("Clue deleted.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("No clues yet for this category.")).toBeVisible();
    await expect(clueCard(page, "QA clue answer edited")).toHaveCount(0);

    // Delete the category through the confirm dialog.
    await page.getByRole("button", { name: `Delete category ${catTitle}` }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Delete this category?");
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByText("Category deleted.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: catTitle, exact: true })).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await cleanup(request, prefix);
  }
});

test("manage: category edit, search, tag filter and delete confirm", async ({ page, request }) => {
  const prefix = unique("Cat");
  const alpha = `${prefix} Alpha`;
  const beta = `${prefix} Beta`;
  const alphaEdited = `${prefix} Alpha Edited`;
  const tag = `qa-${prefix.split(" ").pop()!.toLowerCase()}`;
  const errors = captureErrors(page);
  try {
    await apiCreateCategory(request, alpha, { tags: [tag] });
    await apiCreateCategory(request, beta, { tags: [`other-${prefix.split(" ").pop()!.toLowerCase()}`] });
    await openManageWithToken(page);

    // Search narrows both the builder pool and the category list.
    const search = page.getByLabel("Search categories");
    await search.fill(prefix);
    await expect(page.getByText(/Showing 2 of \d+ categories/)).toBeVisible();
    await search.fill(alpha);
    await expect(page.getByText(/Showing 1 of \d+ categories/)).toBeVisible();
    await expect(page.getByRole("button", { name: beta, exact: true })).toHaveCount(0);
    await search.fill(`${prefix} zzz`);
    await expect(page.getByText("No categories match your search.").first()).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(search).toHaveValue("");
    await search.fill(prefix);
    await expect(page.getByText(/Showing 2 of \d+ categories/)).toBeVisible();

    // Edit category title + tags.
    await page.getByRole("button", { name: `Edit category ${alpha}` }).click();
    await expect(page.getByText("Edit category")).toBeVisible();
    await expect(page.getByLabel("Category title")).toHaveValue(alpha);
    await page.getByLabel("Category title").fill(alphaEdited);
    await page.getByLabel("Category description").fill("Edited description");
    await page.getByLabel("Category tags").fill(tag);
    await page.getByRole("button", { name: "Save category" }).click();
    await expect(page.getByText("Category updated.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: alphaEdited, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: alpha, exact: true })).toHaveCount(0);

    // Tag filter shows only the tagged category; All restores the filtered list.
    await page.getByRole("button", { name: `#${tag}`, exact: true }).click();
    await expect(page.getByText(/Showing 1 of \d+ categories/)).toBeVisible();
    await expect(page.getByRole("button", { name: beta, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: alphaEdited, exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^All \(/ }).click();
    await expect(page.getByText(/Showing 2 of \d+ categories/)).toBeVisible();
    await expect(page.getByRole("button", { name: beta, exact: true })).toBeVisible();

    // Delete confirmation cancel then confirm.
    await page.getByRole("button", { name: `Delete category ${alphaEdited}` }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Delete this category?");
    await expect(page.getByRole("alertdialog")).toContainText(alphaEdited);
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: alphaEdited, exact: true })).toBeVisible();
    await page.getByRole("button", { name: `Delete category ${alphaEdited}` }).click();
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByText("Category deleted.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: `Delete category ${alphaEdited}` })).toHaveCount(0);
    await page.getByRole("button", { name: `Delete category ${beta}` }).click();
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByRole("button", { name: `Delete category ${beta}` })).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await cleanup(request, prefix);
  }
});

test("manage: board builder create, edit, duplicate and delete", async ({ page, request }) => {
  const prefix = unique("Board");
  const errors = captureErrors(page);
  const cats: { id: string; title: string }[] = [];
  const boardName = `${prefix} Set`;
  const editedName = `${prefix} Set Edited`;
  const copyName = `${editedName} (copy)`;
  try {
    for (let i = 0; i < 13; i++) {
      cats.push(await apiCreateCategory(request, `${prefix} C${String(i).padStart(2, "0")}`));
    }
    await openManageWithToken(page);
    await page.getByLabel("Search categories").fill(prefix);
    await expect(page.getByText(/Showing 13 of \d+ categories/)).toBeVisible();

    // Build a complete 13-slot set.
    for (let i = 0; i < 6; i++) {
      await page.getByRole("button", { name: `Add ${cats[i].title} to Single Jeopardy` }).click();
    }
    for (let i = 6; i < 12; i++) {
      await page.getByRole("button", { name: `Add ${cats[i].title} to Double Jeopardy` }).click();
    }
    await page.getByRole("button", { name: `Set ${cats[12].title} as Final Jeopardy` }).click();
    await expect(page.getByText("13/13 slots · complete set")).toBeVisible();

    await page.getByLabel("Set name").fill(boardName);
    await page.getByLabel("Set description").fill("QA board description");
    await page.getByLabel("Set tags").fill("qa, board");
    await page.getByRole("button", { name: "Save complete game set" }).click();
    await expect(page.getByText("Game set saved.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: `Delete set ${boardName}`, exact: true })).toBeVisible();

    // Update the board.
    await boardRow(page, boardName).getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText(`Editing “${boardName}”`)).toBeVisible();
    await page.getByLabel("Set name").fill(editedName);
    await page.getByRole("button", { name: "Update set" }).click();
    await expect(page.getByText("Game set updated.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: `Delete set ${editedName}`, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: `Delete set ${boardName}`, exact: true })).toHaveCount(0);
    const updated = (await (await request.get("/api/boards")).json()) as { id: string; name: string }[];
    const saved = updated.find((b) => b.name === editedName);
    expect(saved).toBeTruthy();
    const savedFull = await (await request.get(`/api/boards/${saved!.id}`)).json();
    expect(savedFull.categories).toHaveLength(13);
    expect(savedFull.tags).toEqual(["qa", "board"]);

    // Duplicate into the builder as a copy and save it.
    await boardRow(page, editedName).getByRole("button", { name: "Duplicate", exact: true }).click();
    await expect(page.getByText("Loaded into builder as a copy.")).toBeVisible();
    await expect(page.getByLabel("Set name")).toHaveValue(copyName);
    await expect(page.getByText("13/13 slots · complete set")).toBeVisible();
    await page.getByRole("button", { name: "Save complete game set" }).click();
    await expect(page.getByText("Game set saved.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: `Delete set ${copyName}`, exact: true })).toBeVisible();

    // Delete the copy, then the edited original.
    await page.getByRole("button", { name: `Delete set ${copyName}`, exact: true }).click();
    await expect(page.getByRole("alertdialog")).toContainText(copyName);
    await expect(page.getByRole("alertdialog")).toContainText("Categories and clues are kept");
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByText("Set deleted.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: `Delete set ${copyName}`, exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: `Delete set ${editedName}`, exact: true }).click();
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByText("Set deleted.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: `Delete set ${editedName}`, exact: true })).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await cleanup(request, prefix);
  }
});

test("manage: wrong token shows inline error and opens token panel, correct token unlocks", async ({ page, request }) => {
  const prefix = unique("Token");
  const catTitle = `${prefix} Category`;
  const errors = captureErrors(page);
  try {
    await openManage(page);

    // Fresh tab: panel is open; close it to prove a failed write re-opens it.
    await expect(page.locator("#admin-token")).toBeVisible();
    await page.getByRole("button", { name: /Admin access/ }).click();
    await expect(page.locator("#admin-token")).toBeHidden();

    // Write without a token: inline alert, no native dialog, token panel opens.
    await page.getByLabel("Category title").fill(catTitle);
    await page.getByRole("button", { name: "+ Add category" }).click();
    await expect(page.getByRole("alert")).toContainText("Admin token missing or wrong", { timeout: 10000 });
    await expect(page.locator("#admin-token")).toBeVisible();
    await expect(page.getByRole("button", { name: catTitle, exact: true })).toHaveCount(0);

    // Wrong token still fails inline.
    await page.locator("#admin-token").fill("definitely-wrong");
    await page.getByRole("button", { name: "Save token" }).click();
    await page.getByRole("button", { name: "+ Add category" }).click();
    await expect(page.getByRole("alert")).toContainText("Admin token missing or wrong", { timeout: 10000 });
    await expect(page.locator("#admin-token")).toBeVisible();

    // Correct token unlocks writes.
    await page.locator("#admin-token").fill(ADMIN_TOKEN);
    await page.getByRole("button", { name: "Save token" }).click();
    await expect(page.getByRole("button", { name: /Admin access unlocked/i })).toBeVisible();
    await page.getByRole("button", { name: "+ Add category" }).click();
    await expect(page.getByText("Category added.")).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: catTitle, exact: true })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("j-admin-token"))).toBe(ADMIN_TOKEN);

    await page.getByRole("button", { name: `Delete category ${catTitle}` }).click();
    await page.getByTestId("confirm-delete").click();
    await expect(page.getByText("Category deleted.")).toBeVisible({ timeout: 10000 });

    expect(errors).toEqual([]);
  } finally {
    await cleanup(request, prefix);
  }
});

test("manage: mobile 390px has no horizontal overflow with long content and open panels", async ({ page, request }) => {
  const prefix = unique("Mobile");
  const longTitle = `${prefix} ${"X".repeat(70)}`;
  const longBoard = `${prefix} ${"B".repeat(70)}`;
  const errors = captureErrors(page);
  const catIds: string[] = [];
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const longCat = await apiCreateCategory(request, longTitle, {
      description: `D${"M".repeat(300)}`,
      tags: ["qa"],
    });
    catIds.push(longCat.id);
    for (let i = 1; i < 13; i++) {
      const c = await apiCreateCategory(request, `${prefix} C${String(i).padStart(2, "0")}`, { tags: ["qa"] });
      catIds.push(c.id);
    }
    const clueRes = await request.post("/api/clues", {
      headers: adminHeaders,
      data: {
        category_id: catIds[0],
        round: "final",
        value: 0,
        question: `Q${"Z".repeat(120)}`,
        answer: `A${"W".repeat(80)}`,
        daily_double: false,
      },
    });
    expect(clueRes.status()).toBe(201);
    const boardRes = await request.post("/api/boards", {
      headers: adminHeaders,
      data: {
        name: longBoard,
        description: "QA mobile board",
        tags: ["qa"],
        jeopardy: catIds.slice(0, 6),
        double: catIds.slice(6, 12),
        final: catIds[12],
      },
    });
    expect(boardRes.status()).toBe(201);

    await openManageWithToken(page);
    expect(await overflowPx(page)).toBeLessThanOrEqual(1);

    // Token panel open.
    await page.getByRole("button", { name: /Admin access/ }).click();
    await expect(page.locator("#admin-token")).toBeVisible();
    expect(await overflowPx(page)).toBeLessThanOrEqual(1);

    // Long category title, description and unbroken clue text.
    await page.getByRole("button", { name: longTitle, exact: true }).click();
    await expect(page.getByRole("button", { name: "Delete", exact: true }).first()).toBeVisible({ timeout: 10000 });
    expect(await overflowPx(page)).toBeLessThanOrEqual(1);

    // Long board name in the list and loaded into the builder (all 13 slots filled).
    await boardRow(page, longBoard).getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByText(/Editing “/)).toBeVisible();
    expect(await overflowPx(page)).toBeLessThanOrEqual(1);

    expect(errors).toEqual([]);
  } finally {
    await cleanup(request, prefix);
  }
});
