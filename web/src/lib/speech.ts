export interface VoiceStatus {
  available: boolean;
}

const TTS_URL = "/api/voice/tts";
const STT_URL = "/api/voice/stt";
const STATUS_URL = "/api/voice/status";

const CACHE_LIMIT = 100;
const ttsCache = new Map<string, string>();
let currentAudio: HTMLAudioElement | null = null;
let currentCleanup: (() => void) | null = null;
// Incremented for every new utterance and every stopSpeaking() so an in-flight
// TTS fetch that finishes after skip/close never starts stale playback.
let playbackEpoch = 0;
let fetchAbort: AbortController | null = null;

export async function fetchVoiceStatus(): Promise<VoiceStatus> {
  if (typeof fetch !== "function") return { available: false };
  try {
    const res = await fetch(STATUS_URL);
    if (!res.ok) return { available: false };
    const data = (await res.json()) as Partial<VoiceStatus> | null;
    return { available: Boolean(data && data.available) };
  } catch {
    return { available: false };
  }
}

export function isSpeechSynthSupported(): boolean {
  if (typeof window === "undefined") return false;
  return typeof window.speechSynthesis !== "undefined" && typeof window.SpeechSynthesisUtterance !== "undefined";
}

function cacheKey(text: string, voice?: string, speed?: number): string {
  return `${text}|${voice ?? ""}|${speed ?? ""}`;
}

function cachePut(key: string, url: string): void {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, url);
  while (ttsCache.size > CACHE_LIMIT) {
    const oldest = ttsCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    ttsCache.delete(oldest);
  }
}

export function stopSpeaking(): void {
  playbackEpoch += 1;
  if (fetchAbort) {
    try { fetchAbort.abort(); } catch { /* ignore */ }
    fetchAbort = null;
  }
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {
      /* ignore */
    }
  }
  currentAudio = null;
  const cleanup = currentCleanup;
  currentCleanup = null;
  if (cleanup) cleanup();
}

export async function speakText(
  text: string,
  opts: { voice?: string; speed?: number; signal?: AbortSignal; muted?: boolean; timeoutMs?: number } = {},
): Promise<void> {
  if (opts.muted) return;
  if (!text || !text.trim()) return;
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  if (opts.signal?.aborted) return;

  const epoch = ++playbackEpoch;
  const key = cacheKey(text, opts.voice, opts.speed);
  const timeoutMs = opts.timeoutMs ?? 30000;

  let url = ttsCache.get(key);
  if (!url) {
    if (fetchAbort) {
      try { fetchAbort.abort(); } catch { /* ignore */ }
    }
    const ac = new AbortController();
    fetchAbort = ac;
    const onOuterAbort = () => ac.abort();
    opts.signal?.addEventListener("abort", onOuterAbort, { once: true });
    try {
      const res = await fetch(TTS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice: opts.voice, speed: opts.speed }),
        signal: ac.signal,
      });
      if (!res.ok) return;
      const blob = await res.blob();
      if (!blob || blob.size === 0) return;
      // Skip caching/playing if the speech was stopped or superseded while fetching.
      if (epoch !== playbackEpoch || opts.signal?.aborted) return;
      url = URL.createObjectURL(blob);
      cachePut(key, url);
    } catch {
      return;
    } finally {
      opts.signal?.removeEventListener("abort", onOuterAbort);
      if (fetchAbort === ac) fetchAbort = null;
    }
  }

  if (epoch !== playbackEpoch || opts.signal?.aborted) return;

  return new Promise<void>((resolve) => {
    const audio = new Audio(url);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      audio.removeEventListener("ended", onDone);
      audio.removeEventListener("error", onDone);
      audio.removeEventListener("pause", onDone);
      opts.signal?.removeEventListener("abort", onAbort);
      if (currentAudio === audio) {
        currentAudio = null;
        currentCleanup = null;
      }
      finish();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const onDone = () => cleanup();
    const onAbort = () => {
      try {
        audio.pause();
      } catch {
        /* ignore */
      }
      cleanup();
    };

    // Stop any previously playing speech before starting new audio.
    stopSpeaking();

    currentAudio = audio;
    currentCleanup = onAbort;
    audio.addEventListener("ended", onDone);
    audio.addEventListener("error", onDone);
    audio.addEventListener("pause", onDone);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs > 0) {
      timer = setTimeout(onAbort, timeoutMs);
    }

    try {
      const playResult = audio.play();
      if (playResult && typeof playResult.catch === "function") {
        playResult.catch(() => cleanup());
      }
    } catch {
      cleanup();
    }
  });
}

export async function transcribeAudio(blob: Blob): Promise<string> {
  const res = await fetch(STT_URL, {
    method: "POST",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
  });
  if (!res.ok) {
    let msg = `Transcription failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody && typeof errBody.error === "string" && errBody.error) msg = errBody.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const data = (await res.json()) as { text?: unknown };
  return typeof data?.text === "string" ? data.text : "";
}

export class VoiceRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private stopResolve: ((blob: Blob) => void) | null = null;
  private stopReject: ((err: Error) => void) | null = null;

  static isSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function" &&
      typeof MediaRecorder !== "undefined"
    );
  }

  async start(): Promise<void> {
    if (!VoiceRecorder.isSupported()) {
      throw new Error("Voice recording is not supported in this browser.");
    }
    if (this.recorder && this.recorder.state !== "inactive") {
      throw new Error("Recording is already in progress.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === "NotAllowedError" || name === "SecurityError") {
        throw new Error("Microphone permission was denied.");
      }
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        throw new Error("No microphone was found.");
      }
      if (name === "NotReadableError") {
        throw new Error("The microphone is already in use.");
      }
      throw new Error("Could not access the microphone.");
    }

    let mimeType: string | undefined;
    const prefs = ["audio/webm;codecs=opus", "audio/webm"];
    for (const p of prefs) {
      try {
        if (typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(p)) {
          mimeType = p;
          break;
        }
      } catch {
        /* ignore */
      }
    }

    try {
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      this.stream = stream;
      this.recorder = recorder;
      this.chunks = [];
      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
      };
      recorder.onerror = () => {
        if (this.stopReject) {
          const reject = this.stopReject;
          this.stopReject = null;
          this.stopResolve = null;
          reject(new Error("Recording failed."));
        }
        this.releaseStream();
      };
      recorder.start();
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error("Could not start recording.");
    }
  }

  stop(): Promise<Blob> {
    const recorder = this.recorder;
    if (!recorder) {
      this.releaseStream();
      return Promise.reject(new Error("Recording is not running."));
    }
    if (recorder.state === "inactive") {
      const blob = new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" });
      this.reset();
      return Promise.resolve(blob);
    }
    return new Promise<Blob>((resolve, reject) => {
      this.stopResolve = resolve;
      this.stopReject = reject;
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" });
        const res = this.stopResolve;
        this.stopResolve = null;
        this.stopReject = null;
        this.reset();
        if (res) res(blob);
      };
      try {
        recorder.stop();
      } catch {
        this.releaseStream();
        this.reset();
        reject(new Error("Could not stop recording."));
      }
    });
  }

  cancel(): void {
    const recorder = this.recorder;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        /* ignore */
      }
    }
    const res = this.stopResolve;
    this.stopResolve = null;
    this.stopReject = null;
    this.reset();
    if (res) res(new Blob([], { type: "audio/webm" }));
  }

  private releaseStream(): void {
    if (this.stream) {
      try {
        this.stream.getTracks().forEach((t) => t.stop());
      } catch {
        /* ignore */
      }
      this.stream = null;
    }
  }

  private reset(): void {
    this.releaseStream();
    this.recorder = null;
    this.chunks = [];
  }
}
