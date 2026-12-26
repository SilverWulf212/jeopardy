import { test, expect, type Page } from "@playwright/test";

const VOICE_STATUS_ON = { available: true, stt: true, tts: true };

/** Minimal valid PCM WAV (8 kHz, mono, 16-bit) so Chromium can decode and "play" it. */
function tinyWav(samples = 1200): Buffer {
  const dataLen = samples * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataLen, 40);
  // Silence is a valid sample payload.
  return buf;
}

async function mockVoiceStatusOn(page: Page) {
  await page.route("**/api/voice/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(VOICE_STATUS_ON) })
  );
}

async function startSoloAutoGame(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });
  await page.getByTestId("host-mode-auto").click();
  await expect(page.getByTestId("host-mode-auto")).toHaveAttribute("aria-pressed", "true");
  while ((await page.locator('[data-testid^="player-name-"]').count()) > 1) {
    await page.locator('button[aria-label^="Remove Player"]').first().click();
  }
  await expect(page.locator('[data-testid^="player-name-"]')).toHaveCount(1);
  await page.getByTestId("start-game").click();
  await expect(page.locator(".j-tile").first()).toBeVisible({ timeout: 15000 });
}

/** A solo auto-host clue may be a Daily Double; lock the default valid wager to start reading. */
async function passWagerIfShown(page: Page) {
  const confirm = page.getByTestId("auto-wager-confirm");
  if (await confirm.isVisible().catch(() => false)) {
    await expect(confirm).toBeEnabled();
    await confirm.click();
  }
}

test("voice: available status shows the toggle checked by default and persists toggle-off", async ({ page }) => {
  await mockVoiceStatusOn(page);
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });

  await page.getByTestId("host-mode-auto").click();
  const toggle = page.getByTestId("auto-voice-toggle");
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeChecked();

  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("j-auto-voice"))).toBe("0");

  await page.reload();
  await expect(page.getByTestId("board-list")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("host-mode-auto")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("auto-voice-toggle")).toBeVisible();
  await expect(page.getByTestId("auto-voice-toggle")).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("j-auto-voice"))).toBe("0");
});

test("voice: unavailable status hides the toggle and shows text-mode notice", async ({ page }) => {
  // Force the unavailable status so this test behaves the same locally and in production.
  await page.route("**/api/voice/status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ available: false, stt: false, tts: false }) })
  );
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await expect(page.getByTestId("start-game")).toBeEnabled({ timeout: 15000 });

  await page.getByTestId("host-mode-auto").click();
  await expect(page.getByText(/Voice host not configured/)).toBeVisible();
  await expect(page.getByTestId("auto-voice-toggle")).toHaveCount(0);
});

test("voice: auto host reads the clue through TTS and advances to the answer stage", async ({ page }) => {
  const wav = tinyWav();
  const ttsRequests: Array<{ text?: string; voice?: string; speed?: number }> = [];
  await mockVoiceStatusOn(page);
  await page.route("**/api/voice/tts", async (route) => {
    const body = route.request().postDataJSON();
    ttsRequests.push(body);
    await route.fulfill({
      status: 200,
      headers: { "content-type": "audio/wav", "cache-control": "no-store" },
      body: wav,
    });
  });

  await startSoloAutoGame(page);
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await passWagerIfShown(page);

  await expect.poll(() => ttsRequests.length, { timeout: 10000 }).toBeGreaterThan(0);
  const ttsText = String(ttsRequests[0]?.text ?? "");
  expect(ttsText.length).toBeGreaterThan(0);

  // No skip click: a short WAV (or a rejected/blocked play()) must resolve reading on its own.
  const answer = page.getByTestId("auto-answer-input");
  await expect(answer).toBeVisible({ timeout: 15000 });

  const question = (await page.getByTestId("auto-host-modal").locator("p.font-display").first().innerText()).trim();
  expect(question.length).toBeGreaterThan(0);
  expect(ttsText).toContain(question);
});

test("voice: TTS 500 does not hang the clue flow — falls back to the answer stage", async ({ page }) => {
  const ttsRequests: string[] = [];
  await mockVoiceStatusOn(page);
  await page.route("**/api/voice/tts", async (route) => {
    ttsRequests.push(route.request().postData() ?? "");
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
  });

  await startSoloAutoGame(page);
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await passWagerIfShown(page);

  await expect(page.getByTestId("auto-answer-input")).toBeVisible({ timeout: 15000 });
  await expect.poll(() => ttsRequests.length, { timeout: 5000 }).toBeGreaterThan(0);
});

test("voice: mic answer records, posts to STT, and submits the transcript", async ({ page }) => {
  let transcript = "";
  const sttSizes: number[] = [];

  // Headless Chrome has no real microphone; stub the recording APIs before app code runs.
  await page.addInitScript(() => {
    class FakeMediaRecorder {
      static isTypeSupported() {
        return true;
      }
      stream: unknown;
      mimeType: string;
      state: string;
      ondataavailable: ((ev: { data: Blob }) => void) | null;
      onstop: (() => void) | null;
      onerror: (() => void) | null;
      constructor(stream: unknown, opts?: { mimeType?: string }) {
        this.stream = stream;
        this.mimeType = opts?.mimeType || "audio/webm";
        this.state = "inactive";
        this.ondataavailable = null;
        this.onstop = null;
        this.onerror = null;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        window.setTimeout(() => {
          if (this.ondataavailable) {
            this.ondataavailable({ data: new Blob([new Uint8Array(2048)], { type: this.mimeType }) });
          }
          if (this.onstop) this.onstop();
        }, 0);
      }
    }
    Object.defineProperty(window, "MediaRecorder", {
      value: FakeMediaRecorder,
      configurable: true,
      writable: true,
    });
    const fakeStream = { getTracks: () => [{ stop() {} }] };
    if (!navigator.mediaDevices) {
      Object.defineProperty(navigator, "mediaDevices", { value: {}, configurable: true });
    }
    navigator.mediaDevices.getUserMedia = async () => fakeStream as unknown as MediaStream;
  });

  await mockVoiceStatusOn(page);
  await page.route("**/api/voice/stt", async (route) => {
    sttSizes.push(route.request().postDataBuffer()?.length ?? 0);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ text: transcript }),
    });
  });

  await startSoloAutoGame(page);
  await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
  await passWagerIfShown(page);
  await expect(page.getByTestId("auto-answer-input")).toBeVisible({ timeout: 15000 });

  const boardId = await page.evaluate(() => localStorage.getItem("j-board-id"));
  const board = await (await page.request.get(`/api/boards/${boardId}`)).json();
  const question = (await page.getByTestId("auto-host-modal").locator("p.font-display").first().innerText()).trim();
  const clue = board.clues.find((c: { question: string }) => c.question === question);
  expect(clue, `no clue found for: ${question}`).toBeTruthy();
  transcript = String(clue.answer);

  const mic = page.getByTestId("auto-answer-input-mic");
  await expect(mic).toBeVisible();
  await mic.dispatchEvent("pointerdown", { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 });
  await expect(mic).toContainText("Release to send");
  await mic.dispatchEvent("pointerup", { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 });

  await expect(page.getByTestId("auto-result")).toBeVisible({ timeout: 5000 });
  await expect.poll(() => sttSizes.length, { timeout: 5000 }).toBeGreaterThan(0);
  expect(sttSizes[0]).toBeGreaterThanOrEqual(1200);
  await expect(page.getByTestId("score-card-0")).toContainText(`$${clue.value.toLocaleString("en-US")}`, {
    timeout: 5000,
  });
});

test("voice: skipping reading cancels a pending TTS response instead of playing stale audio", async ({ page }) => {
  let releaseTts!: () => void;
  const ttsGate = new Promise<void>((resolve) => {
    releaseTts = resolve;
  });
  let ttsArrived = false;
  let ttsFulfilled = false;
  const wav = tinyWav();

  await page.addInitScript(() => {
    const w = window as unknown as { __playCalls: string[] };
    w.__playCalls = [];
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      w.__playCalls.push(this.src);
      return origPlay.call(this);
    };
  });
  await mockVoiceStatusOn(page);
  await page.route("**/api/voice/tts", async (route) => {
    ttsArrived = true;
    await ttsGate;
    await route.fulfill({
      status: 200,
      headers: { "content-type": "audio/wav", "cache-control": "no-store" },
      body: wav,
    });
    ttsFulfilled = true;
  });

  try {
    await startSoloAutoGame(page);
    await expect(page.getByTestId("auto-host-modal")).toBeVisible({ timeout: 10000 });
    await passWagerIfShown(page);
    await expect.poll(() => ttsArrived, { timeout: 10000 }).toBe(true);

    await page.getByTestId("auto-skip-read").click();
    await expect(page.getByTestId("auto-answer-input")).toBeVisible({ timeout: 5000 });

    releaseTts();
    await expect.poll(() => ttsFulfilled, { timeout: 5000 }).toBe(true);
    // Let fetch -> blob -> playback microtasks settle after the late response lands.
    await page.waitForTimeout(400);
    const playCalls = await page.evaluate(() => (window as unknown as { __playCalls: string[] }).__playCalls);
    expect(playCalls).toEqual([]);
    await expect(page.getByTestId("auto-answer-input")).toBeVisible();
  } finally {
    releaseTts();
  }
});
