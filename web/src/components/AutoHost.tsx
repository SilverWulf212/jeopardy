import { useCallback, useEffect, useRef, useState } from "react";
import type { Clue, Player } from "../lib/types";
import { clampWager, formatMoney, maxDailyDoubleWager, parseWager } from "../lib/game";
import { judgeAnswer } from "../lib/judge";
import { speakText, stopSpeaking, transcribeAudio, VoiceRecorder } from "../lib/speech";
import { pickLine } from "../lib/hostLines";
import { useBuzzers } from "../lib/buzzer";
import { sfx } from "../lib/sound";
import { clueSource } from "../lib/clueSources";
import { IconCheck, IconCross } from "./icons";

const ANSWER_SECONDS = 20;
/** Answer-bearing/terminal results stay up long enough to read; steal hand-offs snap back. */
const RESULT_HOLD_LONG_MS = 4500;
const RESULT_HOLD_SHORT_MS = 1700;

/** Text + (optional) hold-to-talk microphone answer box. Used by the auto host and Final. */
export function AnswerBox({
  value, onChange, onSubmit, disabled, voiceOn, placeholder, testId, autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  disabled?: boolean;
  voiceOn?: boolean;
  placeholder?: string;
  testId: string;
  autoFocus?: boolean;
}) {
  const [recState, setRecState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [micError, setMicError] = useState("");
  const recRef = useRef<VoiceRecorder | null>(null);
  const busyRef = useRef(false);
  const startingRef = useRef(false);
  const pointerHeldRef = useRef(false);
  const mountedRef = useRef(true);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus && !disabled) inputRef.current?.focus();
  }, [autoFocus, disabled]);

  // Release the mic if the box unmounts (timer, clue close, phase change).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pointerHeldRef.current = false;
      const rec = recRef.current;
      recRef.current = null;
      rec?.cancel();
    };
  }, []);

  const stopAndTranscribe = async () => {
    const rec = recRef.current;
    if (!rec || busyRef.current) return;
    recRef.current = null;
    busyRef.current = true;
    setRecState("transcribing");
    try {
      const blob = await rec.stop();
      if (!mountedRef.current) return;
      if (blob.size < 1200) { setRecState("idle"); return; }
      const text = (await transcribeAudio(blob)).trim();
      if (!mountedRef.current) return;
      if (text) {
        onChange(text);
        onSubmit(text);
      } else {
        setMicError("Didn't catch that — try again or type it.");
      }
    } catch (e: unknown) {
      if (mountedRef.current) {
        const msg = e instanceof Error && e.message ? e.message : "Couldn't hear that. Type your answer instead.";
        setMicError(msg);
      }
    } finally {
      if (mountedRef.current) setRecState("idle");
      busyRef.current = false;
    }
  };

  const startRec = async () => {
    if (disabled || busyRef.current || recRef.current || startingRef.current) return;
    setMicError("");
    startingRef.current = true;
    try {
      const r = new VoiceRecorder();
      await r.start();
      if (!mountedRef.current || disabled) {
        r.cancel();
        return;
      }
      recRef.current = r;
      setRecState("recording");
      // Pointer/key may have been released while the permission prompt was open. Stop and
      // process right away instead of leaving the mic hot and the button stuck on "Release".
      if (!pointerHeldRef.current) void stopAndTranscribe();
    } catch {
      if (mountedRef.current) {
        setMicError("Mic unavailable — check permission or type your answer.");
        setRecState("idle");
      }
    } finally {
      startingRef.current = false;
    }
  };

  const pressMic = () => {
    if (disabled || pointerHeldRef.current) return;
    pointerHeldRef.current = true;
    void startRec();
  };
  const releaseMic = () => {
    if (!pointerHeldRef.current) return;
    pointerHeldRef.current = false;
    void stopAndTranscribe();
  };

  return (
    <div className="w-full">
      <form
        onSubmit={(e) => { e.preventDefault(); if (!disabled && value.trim()) onSubmit(value.trim()); }}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 justify-center"
      >
        <input
          ref={inputRef}
          data-testid={testId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={placeholder ?? "Type your answer…"}
          aria-label={placeholder ?? "Your answer"}
          className="min-w-0 flex-1 bg-white/10 rounded-xl px-4 py-3 text-lg text-white border-2 border-white/25 focus:border-gold disabled:opacity-50 placeholder:text-white/70"
        />
        <button
          type="submit"
          data-testid={`${testId}-submit`}
          disabled={disabled || !value.trim()}
          className="j-btn-primary px-5 py-3 min-h-12 font-bold disabled:opacity-40"
        >
          Submit
        </button>
        {voiceOn && VoiceRecorder.isSupported() && (
          <button
            type="button"
            data-testid={`${testId}-mic`}
            disabled={disabled || recState === "transcribing"}
            onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch {} pressMic(); }}
            onPointerUp={releaseMic}
            onPointerCancel={releaseMic}
            onLostPointerCapture={releaseMic}
            onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); pressMic(); } }}
            onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); releaseMic(); } }}
            onBlur={releaseMic}
            onContextMenu={(e) => e.preventDefault()}
            style={{ touchAction: "none" }}
            aria-label={recState === "recording" ? "Release to send your answer" : "Hold to speak your answer"}
            className={`min-h-12 min-w-11 px-4 rounded-xl border font-semibold select-none ${
              recState === "recording"
                ? "bg-timer border-white text-white shadow-[0_0_24px_rgb(var(--j-timer-rgb)/.53)]"
                : "bg-white/10 border-white/25 hover:bg-white/15"
            }`}
          >
            {recState === "recording" ? "● Release to send" : recState === "transcribing" ? "Listening…" : "🎤 Hold to speak"}
          </button>
        )}
      </form>
      {micError && <p className="text-amber-200 text-xs mt-1.5" role="alert">{micError}</p>}
    </div>
  );
}

type Phase = "wager" | "reading" | "buzz" | "answer" | "result";

interface ResultState {
  line: string;
  detail?: string;
  answer?: string;
  tone: "good" | "bad" | "neutral";
  next: () => void;
}

/**
 * No-human-host clue runner: reads the clue (voice if available), takes
 * buzzers in versus mode, judges typed or spoken answers, handles steals.
 */
export function AutoHostModal({
  clue, categoryTitle, roundMax, players, voiceOn, solo, onResolve, onPenalty, announce,
}: {
  clue: Clue;
  categoryTitle: string;
  roundMax: number;
  players: Player[];
  voiceOn: boolean;
  solo: boolean;
  onResolve: (winnerId: string | null, correct: boolean, amount: number) => void;
  onPenalty: (playerId: string, amount: number) => void;
  announce: (msg: string) => void;
}) {
  const needsWager = clue.daily_double;
  const [phase, setPhase] = useState<Phase>(needsWager ? "wager" : "reading");
  const [wagerPlayerId, setWagerPlayerId] = useState<string>(() => {
    const low = [...players].sort((a, b) => a.score - b.score)[0];
    return low?.id ?? players[0]?.id ?? "";
  });
  const [wagerText, setWagerText] = useState<string>(() => String(roundMax));
  const [lockedWager, setLockedWager] = useState(0);
  const [locked, setLocked] = useState<Set<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState("");
  const [result, setResult] = useState<ResultState | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(ANSWER_SECONDS);
  const [timerAnnounce, setTimerAnnounce] = useState("");

  const doneRef = useRef(false);
  const seedRef = useRef(0);
  const submitRef = useRef<(text: string, timedOut?: boolean) => void>(() => {});
  const announceRef = useRef(announce);
  announceRef.current = announce;
  const cardRef = useRef<HTMLDivElement>(null);
  const lastTickRef = useRef<number>(-1);

  // Daily Double opens with the fanfare, once per clue.
  useEffect(() => {
    if (needsWager && phase === "wager") sfx.dailyDouble();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finishOnce = useCallback((winnerId: string | null, correct: boolean, amount: number) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onResolve(winnerId, correct, amount);
  }, [onResolve]);

  const wagerPlayer = players.find((p) => p.id === wagerPlayerId) ?? players[0];
  const wagerMax = maxDailyDoubleWager(wagerPlayer?.score ?? 0, roundMax);
  const parsedWager = parseWager(wagerText);
  const wagerValid = parsedWager !== null && parsedWager <= wagerMax;

  const startAnswering = useCallback(() => {
    if (needsWager) {
      // Only the player who wagered answers a Daily Double.
      setActiveId(wagerPlayerId);
      setAnswerText("");
      setSecondsLeft(ANSWER_SECONDS);
      setPhase("answer");
      return;
    }
    if (solo) {
      setActiveId(players[0]?.id ?? null);
      setAnswerText("");
      setSecondsLeft(ANSWER_SECONDS);
      setPhase("answer");
    } else {
      announceRef.current("Buzzers open — buzz in now!");
      sfx.stealOpen();
      setPhase("buzz");
    }
  }, [needsWager, wagerPlayerId, solo, players]);

  const lockWager = () => {
    if (!wagerValid || !wagerPlayer || parsedWager === null) return;
    const w = clampWager(parsedWager, wagerMax);
    setLockedWager(w);
    announceRef.current(`${wagerPlayer.name} wagers ${formatMoney(w)} on the Daily Double.`);
    setPhase("reading");
  };

  // Reading phase: speak the clue (or wait a natural pause), then open buzzers/answer.
  useEffect(() => {
    if (phase !== "reading") return;
    let cancelled = false;
    const amount = needsWager ? lockedWager : clue.value;
    announceRef.current(`${categoryTitle} for ${formatMoney(amount)}. ${clue.question}`);
    const prefix = needsWager ? "Daily Double! " : "";
    const fallbackMs = Math.min(6500, Math.max(2200, 1400 + clue.question.split(/\s+/).length * 230));
    const safety = window.setTimeout(() => { if (!cancelled) startAnswering(); }, fallbackMs + (voiceOn ? 4000 : 0));
    (async () => {
      if (voiceOn) await speakText(`${prefix}${clue.question}`, { timeoutMs: 9000 });
      else await new Promise((r) => window.setTimeout(r, fallbackMs));
      if (cancelled) return;
      window.clearTimeout(safety);
      startAnswering();
    })().catch(() => {});
    return () => { cancelled = true; window.clearTimeout(safety); stopSpeaking(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, clue.id]);

  // Result phase auto-advances: hold verdicts that carry the answer; whisk steals back in.
  useEffect(() => {
    if (phase !== "result" || !result) return;
    const holdMs = result.answer || result.tone === "good" ? RESULT_HOLD_LONG_MS : RESULT_HOLD_SHORT_MS;
    const t = window.setTimeout(() => result.next(), holdMs);
    return () => window.clearTimeout(t);
  }, [phase, result]);

  // Keep keyboard/SR focus inside the modal and move it off controls that just unmounted.
  // (The answer phase focuses AnswerBox's input itself via autoFocus.)
  useEffect(() => {
    if (phase === "answer" || phase === "wager") return;
    cardRef.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !cardRef.current) return;
      const els = Array.from(cardRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
      )).filter((el) => el.getClientRects().length > 0);
      if (!els.length) { e.preventDefault(); cardRef.current.focus(); return; }
      const first = els[0];
      const last = els[els.length - 1];
      const active = document.activeElement;
      if (!cardRef.current.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Answer countdown.
  useEffect(() => {
    if (phase !== "answer") return;
    setSecondsLeft(ANSWER_SECONDS);
    setTimerAnnounce("");
    lastTickRef.current = -1;
    let announced10 = false;
    let announced5 = false;
    const started = Date.now();
    const int = window.setInterval(() => {
      const left = Math.max(0, ANSWER_SECONDS - Math.floor((Date.now() - started) / 1000));
      setSecondsLeft(left);
      // Announce only the two crossing points so SR users aren't read every second.
      if (!announced10 && left <= 10 && left > 5) {
        announced10 = true;
        setTimerAnnounce(`${left} seconds left`);
      }
      if (!announced5 && left <= 5 && left > 0) {
        announced5 = true;
        setTimerAnnounce(left === 1 ? "1 second left" : `${left} seconds left`);
      }
      if (left <= 5 && left > 0 && left !== lastTickRef.current) {
        lastTickRef.current = left;
        sfx.tick();
      }
      if (left <= 0) { window.clearInterval(int); sfx.timeUp(); submitRef.current("", true); }
    }, 250);
    return () => window.clearInterval(int);
  }, [phase, activeId]);

  const submitAnswer = (raw: string, timedOut = false) => {
    if (phase !== "answer" || !activeId) return;
    const text = raw.trim();
    if (!text && !timedOut) return;
    const player = players.find((p) => p.id === activeId);
    if (!player) return;
    const amount = needsWager ? lockedWager : clue.value;
    const correct = !timedOut && judgeAnswer(text, clue.answer).correct;
    seedRef.current += 1;
    const seed = seedRef.current + clue.id.length * 17 + categoryTitle.length;
    if (correct) {
      const line = pickLine("correct", seed);
      announceRef.current(`${player.name} correct. Plus ${formatMoney(amount)}.`);
      sfx.correct();
      setPhase("result");
      setResult({
        line,
        detail: `${player.name} +${formatMoney(amount)}`,
        tone: "good",
        next: () => finishOnce(player.id, true, amount),
      });
      return;
    }
    if (needsWager) {
      const line = timedOut ? pickLine("timeout", seed) : pickLine("wrong", seed);
      announceRef.current(`${player.name} ${timedOut ? "ran out of time" : "incorrect"}. Minus ${formatMoney(amount)}.`);
      sfx.wrong();
      setPhase("result");
      setResult({
        line,
        detail: `${player.name} −${formatMoney(amount)}`,
        answer: `The answer was: ${clue.answer}`,
        tone: "bad",
        next: () => finishOnce(player.id, false, amount),
      });
      return;
    }
    onPenalty(player.id, amount);
    const nextLocked = new Set(locked);
    nextLocked.add(player.id);
    setLocked(nextLocked);
    const others = players.filter((p) => !nextLocked.has(p.id));
    if (others.length > 0) {
      announceRef.current(`${player.name} ${timedOut ? "ran out of time" : "incorrect"}. Minus ${formatMoney(amount)}. ${others.map((o) => o.name).join(", ")} can steal.`);
      sfx.wrong();
      sfx.stealOpen();
      setPhase("result");
      setResult({
        line: timedOut ? pickLine("timeout", seed) : pickLine("wrong", seed),
        detail: `${player.name} −${formatMoney(amount)} · ${others.map((o) => o.name).join(" & ")} can steal`,
        tone: "bad",
        next: () => { setResult(null); setActiveId(null); setAnswerText(""); setPhase("buzz"); },
      });
    } else {
      announceRef.current(`Everyone is locked out. The answer was ${clue.answer}`);
      sfx.wrong();
      sfx.lockout();
      setPhase("result");
      // Solo: there is no room to stump — use a plain verdict instead of "nobody got it".
      const line = players.length === 1
        ? timedOut ? pickLine("timeout", seed) : pickLine("wrong", seed)
        : pickLine("allWrong", seed);
      setResult({
        line,
        detail: `${player.name} −${formatMoney(amount)}`,
        answer: `The answer was: ${clue.answer}`,
        tone: "bad",
        next: () => finishOnce(null, false, 0),
      });
    }
  };
  submitRef.current = submitAnswer;

  useBuzzers({
    enabled: phase === "buzz" && !solo,
    players,
    lockedOut: locked,
    onBuzz: (id) => {
      if (phase !== "buzz") return;
      const p = players.find((x) => x.id === id);
      if (!p) return;
      sfx.buzz();
      setActiveId(id);
      setAnswerText("");
      setSecondsLeft(ANSWER_SECONDS);
      setPhase("answer");
      announceRef.current(`${p.name} buzzed in.`);
    },
  });

  // Escape is intentionally not a close — the auto host owns the flow.

  const activePlayer = players.find((p) => p.id === activeId) ?? null;
  const source = clueSource(clue.question);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auto-host-title"
      data-testid="auto-host-modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 sm:p-6"
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="clue-flip j-clue-card w-full max-w-3xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl focus:outline-none"
      >
        <div className="flex items-center gap-2 sm:gap-3 px-4 sm:px-6 py-3 bg-black/40 border-b border-white/10 flex-wrap">
          <span className="font-value tracking-widest text-xs bg-gold text-black font-bold px-2 py-1 rounded">AUTO HOST</span>
          <span className="font-value text-gold tracking-widest text-sm">{categoryTitle}</span>
          <span className="text-white/80 hidden sm:inline" aria-hidden="true">•</span>
          <span className="font-value text-white text-lg">
            {needsWager && phase !== "wager" ? `WAGER ${formatMoney(lockedWager)}` : formatMoney(clue.value)}
          </span>
          {clue.daily_double && phase !== "wager" && (
            <span className="text-xs bg-gold text-black font-bold px-2 py-1 rounded">DAILY DOUBLE</span>
          )}
          <span className="ml-auto text-xs text-white/80 flex items-center gap-1.5">
            <span className={`inline-block w-2 h-2 rounded-full ${voiceOn ? "bg-emerald-400" : "bg-white/50"}`} aria-hidden="true" />
            {voiceOn ? "Voice on" : "Text mode"}
          </span>
        </div>

        {phase === "wager" && (
          <div className="rise-in px-4 py-4 sm:p-8 text-center">
            <div className="font-value text-gold tracking-[0.3em] text-sm">DAILY DOUBLE</div>
            <h2 id="auto-host-title" className="font-display text-2xl sm:text-3xl mt-1.5">
              Wager, {wagerPlayer?.name}
            </h2>
            <p className="text-white/85 text-sm mt-1">The auto host picked the lowest score. Set the wager to start the clue.</p>

            <div className="flex gap-2 justify-center mt-3 flex-wrap" role="group" aria-label="Choose player">
              {players.map((p) => {
                const selected = wagerPlayerId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setWagerPlayerId(p.id)}
                    className={`min-h-11 px-3 py-1.5 rounded-lg border text-sm font-semibold inline-flex items-center gap-1.5 ${
                      selected ? "bg-gold text-black border-gold" : "bg-white/10 border-white/25 hover:bg-white/15"
                    }`}
                  >
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: p.color }} aria-hidden="true" />
                    {p.name} ({formatMoney(p.score)})
                  </button>
                );
              })}
            </div>

            <label htmlFor="auto-wager-input" className="sr-only">
              {wagerPlayer?.name} wager, $0 to {formatMoney(wagerMax)}
            </label>
            <input
              id="auto-wager-input"
              data-testid="auto-wager-input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={wagerText}
              onChange={(e) => setWagerText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lockWager(); } }}
              autoFocus
              aria-invalid={!wagerValid}
              aria-describedby="auto-wager-help"
              className="mt-4 w-48 text-center text-3xl font-value bg-white text-stage-ink rounded-lg px-3 py-2 border-2 border-white/60"
            />
            <div className="flex justify-center gap-2 mt-2.5">
              {[
                { label: "$0", value: 0 },
                { label: "Half", value: Math.floor(wagerMax / 2) },
                { label: `Max ${formatMoney(wagerMax)}`, value: wagerMax },
              ].map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => setWagerText(String(q.value))}
                  className="min-h-11 min-w-11 px-3 py-1.5 rounded-lg bg-white/10 border border-white/25 text-xs font-semibold hover:bg-white/15"
                >
                  {q.label}
                </button>
              ))}
            </div>
            <div id="auto-wager-help" className={`text-sm mt-2 ${wagerValid ? "text-white/85" : "text-amber-200"}`} role={wagerValid ? undefined : "alert"}>
              {wagerValid
                ? `Range $0 – ${formatMoney(wagerMax)} (greater of ${wagerPlayer?.name}'s score or the round maximum).`
                : `Enter a whole dollar amount from $0 to ${formatMoney(wagerMax)}.`}
            </div>
            <button
              type="button"
              data-testid="auto-wager-confirm"
              disabled={!wagerValid}
              onClick={lockWager}
              className="j-btn-primary mt-4 px-6 py-2.5 min-h-12 disabled:opacity-40"
            >
              Lock wager &amp; read clue
            </button>
          </div>
        )}

        {phase === "reading" && (
          <div className="px-5 sm:px-10 py-8 sm:py-12 text-center">
            <h2 id="auto-host-title" className="sr-only">
              {categoryTitle} for {formatMoney(clue.value)}
            </h2>
            <p className="font-display text-2xl md:text-4xl leading-snug break-words [overflow-wrap:anywhere]">
              {clue.question}
            </p>
            <div className="mt-6 flex items-center justify-center gap-3 flex-wrap text-white/85 text-sm">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block w-2 h-2 rounded-full bg-gold animate-pulse" aria-hidden="true" />
                Host is reading the clue…
              </span>
              <button
                type="button"
                data-testid="auto-skip-read"
                onClick={() => { stopSpeaking(); startAnswering(); }}
                className="j-btn-ghost px-3 py-1.5 text-xs min-h-11"
              >
                Skip reading
              </button>
            </div>
          </div>
        )}

        {phase === "buzz" && !solo && (
          <div className="pb-7 text-center">
            <h2 id="auto-host-title" className="sr-only">
              Who knows it?
            </h2>
            <p className="font-display text-2xl md:text-3xl px-5 pt-6 leading-snug break-words [overflow-wrap:anywhere]">
              {clue.question}
            </p>
            <div
              className="buzz-band font-value tracking-[0.18em] text-black text-lg sm:text-2xl text-center py-3 px-3 mt-6"
              aria-live="assertive"
            >
              BUZZ IN!
            </div>
            <div className="flex justify-center gap-2 mt-5 flex-wrap px-4">
              {players.map((p, i) => {
                const out = locked.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`auto-buzz-${i}`}
                    disabled={out}
                    onClick={() => {
                      if (out) return;
                      sfx.buzz();
                      setActiveId(p.id);
                      setAnswerText("");
                      setSecondsLeft(ANSWER_SECONDS);
                      setPhase("answer");
                      announceRef.current(`${p.name} buzzed in.`);
                    }}
                    aria-label={out ? `${p.name} is locked out` : `${p.name} buzz in`}
                    className={`tap44 px-4 py-2.5 rounded-xl border text-sm font-semibold ${
                      out
                        ? "bg-white/5 border-white/10 text-white/70 line-through"
                        : "bg-white/10 border-white/25 hover:bg-white/15"
                    }`}
                  >
                    <span className="inline-block w-2.5 h-2.5 rounded-full mr-1.5 align-middle" style={{ background: p.color }} aria-hidden="true" />
                    {p.name}{out ? " — out" : " buzz"}
                    <kbd className="ml-1.5 text-[11px] opacity-80">{p.keyLabel}</kbd>
                  </button>
                );
              })}
            </div>
            {locked.size > 0 && (
              <p className="text-white/80 text-xs mt-3">
                Locked out: {players.filter((p) => locked.has(p.id)).map((p) => p.name).join(", ")}
              </p>
            )}
          </div>
        )}

        {phase === "answer" && activePlayer && (
          <div className="px-4 sm:px-8 py-6 sm:py-8 text-center">
            <h2 id="auto-host-title" className="sr-only">
              {activePlayer.name}, your answer
            </h2>
            <div className="flex items-center justify-center gap-2 mb-4">
              <span className="inline-block w-3 h-3 rounded-full" style={{ background: activePlayer.color }} aria-hidden="true" />
              <span className="font-value text-xl sm:text-2xl">{activePlayer.name}, your answer</span>
            </div>
            <p className="font-display text-xl md:text-3xl leading-snug break-words [overflow-wrap:anywhere]">
              {clue.question}
            </p>
            <div className="mt-5">
              <AnswerBox
                value={answerText}
                onChange={setAnswerText}
                onSubmit={(v) => submitAnswer(v)}
                voiceOn={voiceOn}
                disabled={secondsLeft <= 0}
                testId="auto-answer-input"
                placeholder="Type your answer or hold to speak…"
                autoFocus
              />
            </div>
            <div className="mt-4 max-w-md mx-auto">
              <div className="h-1.5 rounded-full bg-white/15 overflow-hidden" aria-hidden="true">
                <div
                  className={`h-full transition-[width] duration-200 ease-linear ${secondsLeft <= 5 ? "bg-timer" : "bg-gold"}`}
                  style={{ width: `${(secondsLeft / ANSWER_SECONDS) * 100}%` }}
                />
              </div>
              <div className={`text-xs mt-1.5 ${secondsLeft <= 5 && secondsLeft > 0 ? "text-timer font-semibold" : "text-white/80"}`} role="timer" aria-live="off">
                <span key={secondsLeft} className="countdown-tick">{secondsLeft > 0 ? `${secondsLeft}s left` : "Time's up!"}</span>
              </div>
              <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{timerAnnounce}</div>
            </div>
          </div>
        )}

        {phase === "result" && result && (
          <div className="rise-in px-5 sm:px-10 py-9 sm:py-11 text-center" role="status" data-testid="auto-result">
            <div
              className={`inline-flex items-center justify-center w-16 h-16 rounded-full mb-4 ring-2 ${
                result.tone === "good"
                  ? "bg-emerald-500/25 ring-emerald-400/60 text-emerald-200"
                  : "bg-red-500/25 ring-red-400/60 text-red-200"
              }`}
              aria-hidden="true"
            >
              {result.tone === "good" ? <IconCheck size={34} /> : <IconCross size={30} />}
            </div>
            <div className="font-display text-2xl sm:text-4xl">{result.line}</div>
            {result.detail && (
              <div className={`font-value text-lg sm:text-xl mt-2 ${result.tone === "good" ? "text-emerald-200" : "text-red-200"}`}>
                {result.detail}
              </div>
            )}
            {result.answer && (
              <div className="answer-in mt-4 inline-block max-w-full rounded-xl border border-gold/50 bg-black/30 px-4 py-2 font-display text-lg sm:text-xl text-gold break-words [overflow-wrap:anywhere]">
                {result.answer}
              </div>
            )}
            {result.answer && source && (
              <div>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="clue-source"
                  className="mt-1 inline-flex min-h-11 items-center gap-1 px-2 text-xs font-semibold text-gold underline decoration-gold/40 underline-offset-2 hover:text-gold-hi"
                >
                  Wikipedia: {source.title} ↗
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
