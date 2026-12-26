import { test, expect, type APIRequestContext } from "@playwright/test";

const ADMIN_TOKEN = process.env.E2E_ADMIN_TOKEN ?? "test-admin";
const ADMIN_HEADERS = { "x-admin-token": ADMIN_TOKEN };

const createdBoardIds: string[] = [];
const touchedLockBoardIds: string[] = [];

function randUuid(): string {
  return crypto.randomUUID();
}

async function clearHostLock(request: APIRequestContext, boardId: string) {
  await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "" } }).catch(() => {});
}

test.afterEach(async ({ request }) => {
  for (const id of touchedLockBoardIds.splice(0)) {
    await clearHostLock(request, id);
  }
  for (const id of createdBoardIds.splice(0)) {
    await request.delete(`/api/boards/${id}`, { headers: ADMIN_HEADERS }).catch(() => {});
  }
});

test.describe("host lock", () => {
  test("lock / unlock flow, validation, unknown board, no PIN leak", async ({ request }) => {
    const boardsRes = await request.get("/api/boards");
    expect(boardsRes.status()).toBe(200);
    const boards = await boardsRes.json();
    expect(Array.isArray(boards)).toBe(true);
    expect(boards.length).toBeGreaterThan(0);
    const boardId = boards[0].id as string;
    touchedLockBoardIds.push(boardId);

    // changing a lock without the admin token is rejected
    const noAuth = await request.put(`/api/host-lock/${boardId}`, { data: { pin: "2468" } });
    expect(noAuth.status()).toBe(401);
    const badAuth = await request.put(`/api/host-lock/${boardId}`, {
      headers: { "x-admin-token": "wrong" },
      data: { pin: "2468" },
    });
    expect(badAuth.status()).toBe(401);

    // clean start
    const clear = await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "" } });
    expect(clear.status()).toBe(200);
    expect(await clear.json()).toEqual({ ok: true, locked: false });

    const initial = await request.get(`/api/host-lock/${boardId}`);
    expect(initial.status()).toBe(200);
    const initialBody = await initial.json();
    expect(initialBody).toEqual({ locked: false });
    expect(Object.keys(initialBody)).toEqual(["locked"]);

    // set pin
    const set = await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "2468" } });
    expect(set.status()).toBe(200);
    expect(await set.json()).toEqual({ ok: true, locked: true });

    const locked = await request.get(`/api/host-lock/${boardId}`);
    expect(locked.status()).toBe(200);
    const lockedBody = await locked.json();
    expect(lockedBody).toEqual({ locked: true });
    expect(Object.keys(lockedBody)).toEqual(["locked"]);
    expect(JSON.stringify(lockedBody)).not.toContain("2468");

    // wrong pin rejected, right pin accepted
    const wrong = await request.post(`/api/host-lock/${boardId}/unlock`, { data: { pin: "0000" } });
    expect(wrong.status()).toBe(200);
    expect(await wrong.json()).toEqual({ ok: false });
    const right = await request.post(`/api/host-lock/${boardId}/unlock`, { data: { pin: "2468" } });
    expect(right.status()).toBe(200);
    expect(await right.json()).toEqual({ ok: true });

    // invalid pin formats rejected 400
    for (const bad of ["12", "abcd", "123456789", "12a4"]) {
      const res = await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: bad } });
      expect(res.status(), `pin=${bad}`).toBe(400);
      const body = await res.json();
      expect(body.error).toBeTruthy();
    }

    // locking an unknown board -> 404
    const badId = await request.get(`/api/host-lock/not-a-uuid`);
    expect(badId.status()).toBe(400);
    const unknown = await request.put(`/api/host-lock/${randUuid()}`, { headers: ADMIN_HEADERS, data: { pin: "2468" } });
    expect(unknown.status()).toBe(404);
    expect((await unknown.json()).error).toBeTruthy();

    // clear at end
    const cleared = await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "" } });
    expect(cleared.status()).toBe(200);
    expect(await cleared.json()).toEqual({ ok: true, locked: false });
    const after = await request.get(`/api/host-lock/${boardId}`);
    expect(await after.json()).toEqual({ locked: false });
  });

  test("persistence semantics: new PIN replaces old; clearing missing lock is fine", async ({ request }) => {
    const boards = await (await request.get("/api/boards")).json();
    const boardId = boards[0].id as string;
    touchedLockBoardIds.push(boardId);

    // clearing when no lock exists is a 200 no-op
    await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "" } });
    const clearNoLock = await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "" } });
    expect(clearNoLock.status()).toBe(200);
    expect(await clearNoLock.json()).toEqual({ ok: true, locked: false });

    // set old pin, then replace with a new one
    expect(await (await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "1111" } })).json()).toEqual({
      ok: true,
      locked: true,
    });
    expect(await (await request.put(`/api/host-lock/${boardId}`, { headers: ADMIN_HEADERS, data: { pin: "22223333" } })).json()).toEqual({
      ok: true,
      locked: true,
    });

    // new pin works, old pin does not
    const newPin = await request.post(`/api/host-lock/${boardId}/unlock`, { data: { pin: "22223333" } });
    expect(await newPin.json()).toEqual({ ok: true });
    const oldPin = await request.post(`/api/host-lock/${boardId}/unlock`, { data: { pin: "1111" } });
    expect(await oldPin.json()).toEqual({ ok: false });

    // unlock on an unlocked board is ok
    await clearHostLock(request, boardId);
    const unlocked = await request.post(`/api/host-lock/${boardId}/unlock`, { data: { pin: "whatever" } });
    expect(unlocked.status()).toBe(200);
    expect(await unlocked.json()).toEqual({ ok: true });
  });
});

test("voice proxy reports status and handles configured or missing sidecar cleanly", async ({ request }) => {
  const status = await request.get("/api/voice/status");
  expect(status.status()).toBe(200);
  const st = await status.json();
  expect(typeof st.available).toBe("boolean");

  if (!st.available) {
    expect(st).toEqual({ available: false, stt: false, tts: false });
    const tts = await request.post("/api/voice/tts", { data: { text: "hi" } });
    expect(tts.status()).toBe(503);
    expect(tts.headers()["content-type"]).toContain("application/json");
    expect((await tts.json()).error).toBeTruthy();

    const stt = await request.post("/api/voice/stt", {
      headers: { "content-type": "audio/webm" },
      data: Buffer.alloc(0),
    });
    expect(stt.status()).toBe(503);
    expect(stt.headers()["content-type"]).toContain("application/json");
    expect((await stt.json()).error).toBeTruthy();
    return;
  }

  // Configured voice host: validation still rejects bad input without hitting the model.
  const emptyTts = await request.post("/api/voice/tts", { data: { text: "" } });
  expect(emptyTts.status()).toBe(400);
  const emptyStt = await request.post("/api/voice/stt", {
    headers: { "content-type": "audio/webm" },
    data: Buffer.alloc(0),
  });
  expect(emptyStt.status()).toBe(400);
  const tts = await request.post("/api/voice/tts", { data: { text: "Live check. One, two, three." } });
  // 429 means the per-IP rate limit kicked in (e.g. concurrent test runs) — still a clean response.
  expect([200, 429]).toContain(tts.status());
  if (tts.status() === 200) {
    expect(tts.headers()["content-type"]).toContain("audio/wav");
    expect((await tts.body()).length).toBeGreaterThan(1000);
  }
});

test("board CRUD auth + validation + cleanup", async ({ request }) => {
  const name = `QA Board ${Date.now()}`;

  // auth failures
  const noToken = await request.post("/api/boards", { data: { name } });
  expect(noToken.status()).toBe(401);
  const wrongToken = await request.post("/api/boards", {
    headers: { "x-admin-token": "wrong-token" },
    data: { name },
  });
  expect(wrongToken.status()).toBe(401);
  expect(await wrongToken.json()).toEqual({ error: "admin token required" });

  // validation failures with valid token
  const missingName = await request.post("/api/boards", { headers: ADMIN_HEADERS, data: {} });
  expect(missingName.status()).toBe(400);
  const badUuid = await request.post("/api/boards", {
    headers: ADMIN_HEADERS,
    data: { name, jeopardy: ["not-a-uuid"] },
  });
  expect(badUuid.status()).toBe(400);

  // create with one jeopardy category
  const catsRes = await request.get("/api/categories");
  expect(catsRes.status()).toBe(200);
  const cats = await catsRes.json();
  expect(cats.length).toBeGreaterThan(0);
  const categoryId = cats[0].id as string;

  const created = await request.post("/api/boards", {
    headers: ADMIN_HEADERS,
    data: { name, description: "initial", jeopardy: [categoryId] },
  });
  expect(created.status()).toBe(201);
  const board = await created.json();
  expect(board.id).toBeTruthy();
  expect(board.name).toBe(name);
  createdBoardIds.push(board.id);

  // update name + description
  const renamed = `${name} renamed`;
  const updated = await request.put(`/api/boards/${board.id}`, {
    headers: ADMIN_HEADERS,
    data: { name: renamed, description: "updated description", jeopardy: [categoryId] },
  });
  expect(updated.status()).toBe(200);
  const fetched = await request.get(`/api/boards/${board.id}`);
  expect(fetched.status()).toBe(200);
  const fetchedBody = await fetched.json();
  expect(fetchedBody.name).toBe(renamed);
  expect(fetchedBody.description).toBe("updated description");

  // delete without token rejected, board still exists
  const delNoAuth = await request.delete(`/api/boards/${board.id}`);
  expect(delNoAuth.status()).toBe(401);
  const stillThere = await request.get(`/api/boards/${board.id}`);
  expect(stillThere.status()).toBe(200);

  // delete with token
  const deleted = await request.delete(`/api/boards/${board.id}`, { headers: ADMIN_HEADERS });
  expect(deleted.status()).toBe(200);
  expect(await deleted.json()).toEqual({ ok: true });
  createdBoardIds.splice(createdBoardIds.indexOf(board.id), 1);

  const gone = await request.get(`/api/boards/${board.id}`);
  expect(gone.status()).toBe(404);
});

test("unknown API route is JSON 404; health ok; bad-token category delete 401", async ({ request }) => {
  const nope = await request.get("/api/definitely-not-a-route-qa");
  expect(nope.status()).toBe(404);
  expect(nope.headers()["content-type"]).toContain("application/json");
  expect((await nope.json()).error).toBeTruthy();

  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  expect((await health.json()).ok).toBe(true);

  const delNoAuth = await request.delete(`/api/categories/${randUuid()}`);
  expect(delNoAuth.status()).toBe(401);
  const delBadAuth = await request.delete(`/api/categories/${randUuid()}`, {
    headers: { "x-admin-token": "definitely-wrong" },
  });
  expect(delBadAuth.status()).toBe(401);
  expect(await delBadAuth.json()).toEqual({ error: "admin token required" });
});
