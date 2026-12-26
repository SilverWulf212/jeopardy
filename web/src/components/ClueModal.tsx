import { useEffect, useRef, useState } from "react";
import type { Clue, Player } from "../lib/types";
import { clampWager, formatMoney, maxDailyDoubleWager, parseWager } from "../lib/game";
import { useBuzzers } from "../lib/buzzer";
import { sfx } from "../lib/sound";
import type { ClueStatus } from "./Scorebar";
import { IconCheck, IconClose, IconCross } from "./icons";

type Phase = "wager" | "read" | "buzz";

export function ClueModal({
  clue, categoryTitle, roundMax, players, onResolve, onPenalty, onCancel, onStatus, announce,
}: {
  clue: Clue;
  categoryTitle: string;
  roundMax: number;
  players: Player[];
  onResolve: (winnerId: string | null, correct: boolean, amount: number) => void;
  onPenalty: (playerId: string, amount: number) => void;
  onCancel: () => void;
  onStatus: (status: ClueStatus | null) => void;
  announce: (msg: string) => void;
}) {
  const needsWager = clue.daily_double;
  const sorted = [...players].sort((a, b) => b.score - a.score);
  const [phase, setPhase] = useState<Phase>(needsWager ? "wager" : "read");
  const [wagerPlayerId, setWagerPlayerId] = useState<string>(() => sorted[0]?.id ?? players[0]?.id ?? "");
  const [wagerText, setWagerText] = useState<string>(() => String(roundMax));
  const [lockedWager, setLockedWager] = useState(0);
  const [buzzedId, setBuzzedId] = useState<string | null>(null);
  const [locked, setLocked] = useState<Set<string>>(() => new Set());
  const [showAnswer, setShowAnswer] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const resolvedRef = useRef(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const revealRef = useRef<HTMLButtonElement>(null);
  const wagerRef = useRef<HTMLInputElement>(null);
  const armRef = useRef<HTMLButtonElement>(null);
  const markRef = useRef<HTMLButtonElement>(null);
  const returnRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const confirmTriggerRef = useRef<HTMLElement | null>(null);
  const confirmWasOpenRef = useRef(false);

  const wagerPlayer = players.find((p) => p.id === wagerPlayerId) ?? players[0];
  const wagerMax = maxDailyDoubleWager(wagerPlayer?.score ?? 0, roundMax);
  const parsedWager = parseWager(wagerText);
  const wagerValid = parsedWager !== null && parsedWager <= wagerMax;

  const amount = needsWager ? lockedWager : clue.value;
  const eligible = needsWager ? players.filter((p) => p.id === wagerPlayerId) : players;
  const remaining = eligible.filter((p) => !locked.has(p.id));
  const allLocked = !needsWager && locked.size >= players.length;
  const buzzedPlayer = players.find((p) => p.id === buzzedId) ?? null;

  const onBuzzPlayer = (id: string) => {
    if (phase !== "buzz" || buzzedId || resolvedRef.current) return;
    if (needsWager && id !== wagerPlayerId) return;
    if (locked.has(id)) return;
    const p = players.find((x) => x.id === id);
    if (!p) return;
    sfx.buzz();
    setBuzzedId(id);
    announce(`${p.name} buzzed in.`);
  };

  useBuzzers({
    enabled: phase === "buzz" && !buzzedId && !allLocked,
    players,
    lockedOut: needsWager
      ? new Set([...players.filter((p) => p.id !== wagerPlayerId).map((p) => p.id), ...locked])
      : locked,
    onBuzz: onBuzzPlayer,
  });

  // Auto-arm buzzers shortly after the clue is shown (host can arm immediately or with Space).
  useEffect(() => {
    if (phase !== "read") return;
    const t = setTimeout(() => setPhase("buzz"), 1200);
    return () => clearTimeout(t);
  }, [clue.id, phase]);

  useEffect(() => {
    if (clue.daily_double && phase === "wager") sfx.dailyDouble();
    else if (phase === "read") sfx.select();
  }, [clue.id, phase, clue.daily_double]);

  // Share buzz/lockout state with the scoreboard so it stays visible during the clue.
  useEffect(() => {
    onStatus({ buzzedId, locked: [...locked] });
  }, [buzzedId, locked, onStatus]);

  // Initial focus lands on the control the host needs next — Reveal answer on a clue,
  // the wager field on a Daily Double — and follows the phase as controls swap in.
  useEffect(() => {
    const active = document.activeElement;
    triggerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    if (needsWager) {
      wagerRef.current?.focus();
      wagerRef.current?.select();
    } else {
      revealRef.current?.focus();
    }
  }, [needsWager]);

  // Keep focus on a live, useful control as phases swap (never stranded on body/container).
  useEffect(() => {
    if (phase === "wager") return;
    if (allLocked) {
      returnRef.current?.focus();
      return;
    }
    if (buzzedId) {
      markRef.current?.focus();
      return;
    }
    if (phase === "read") {
      // Arm button only exists in read; move there after the wager is locked.
      if (lockedWager > 0 || needsWager) armRef.current?.focus();
      return;
    }
    const active = document.activeElement;
    const lost = !active || active === document.body || active === overlayRef.current || !overlayRef.current?.contains(active);
    if (lost) revealRef.current?.focus();
  }, [phase, buzzedId, allLocked, locked, lockedWager, needsWager]);

  // Return focus to the board when the clue closes. Cancels restore the trigger tile
  // via App; when a played tile becomes disabled, move to the next open tile instead.
  useEffect(() => () => {
    const trigger = triggerRef.current;
    window.setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      const lost = !active || active === document.body || active === document.documentElement || (active as HTMLButtonElement).disabled;
      if (!lost) return;
      const tiles = Array.from(document.querySelectorAll<HTMLButtonElement>(".j-tile"));
      const enabled = tiles.filter((t) => !t.disabled);
      if (enabled.length) {
        const idx = trigger ? tiles.indexOf(trigger as HTMLButtonElement) : -1;
        let target: HTMLButtonElement | undefined;
        if (idx >= 0) {
          target = tiles.slice(idx + 1).find((t) => !t.disabled)
            ?? tiles.slice(0, idx).reverse().find((t) => !t.disabled);
        }
        (target ?? enabled[0]).focus();
        return;
      }
      const fallback = document.querySelector<HTMLElement>('[data-testid="board-grid"], main button:not([disabled]), main input, main h2');
      if (fallback) {
        if (!fallback.matches("button, input, a, [tabindex]")) fallback.setAttribute("tabindex", "-1");
        fallback.focus();
      }
    }, 0);
  }, []);

  // Move focus into the cancel confirmation and restore it when dismissed.
  useEffect(() => {
    if (confirmingCancel) {
      confirmWasOpenRef.current = true;
      keepRef.current?.focus();
    } else if (confirmWasOpenRef.current) {
      confirmWasOpenRef.current = false;
      const el = confirmTriggerRef.current;
      confirmTriggerRef.current = null;
      if (el && document.contains(el)) el.focus();
      else revealRef.current?.focus();
    }
  }, [confirmingCancel]);

  const lockWager = () => {
    if (!wagerValid || !wagerPlayer || parsedWager === null) return;
    const w = clampWager(parsedWager, wagerMax);
    setLockedWager(w);
    setPhase("read");
    setBuzzedId(null);
    announce(`${wagerPlayer.name} wagers ${formatMoney(w)}.`);
  };

  const markCorrect = (playerId: string) => {
    if (resolvedRef.current) return;
    const p = players.find((x) => x.id === playerId);
    if (!p) return;
    resolvedRef.current = true;
    sfx.correct();
    announce(`${p.name} correct.`);
    onResolve(playerId, true, needsWager ? lockedWager : clue.value);
  };

  const markWrong = (playerId: string) => {
    if (resolvedRef.current) return;
    const p = players.find((x) => x.id === playerId);
    if (!p) return;
    sfx.wrong();
    if (needsWager) {
      resolvedRef.current = true;
      announce(`${p.name} incorrect.`);
      onResolve(playerId, false, lockedWager);
      return;
    }
    onPenalty(playerId, clue.value);
    const next = new Set(locked);
    next.add(playerId);
    setLocked(next);
    if (buzzedId === playerId) setBuzzedId(null);
    if (next.size >= players.length) {
      sfx.lockout();
      announce(`${p.name} is out. Nobody answered — reveal the answer.`);
    } else {
      sfx.lockout();
      sfx.stealOpen();
      const others = players.filter((x) => !next.has(x.id)).map((x) => x.name).join(", ");
      announce(`${p.name} is out — ${others} can steal.`);
    }
  };

  const burnClue = () => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    sfx.wrong();
    onResolve(null, false, 0);
  };

  const finishAllLocked = () => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    onResolve(null, false, 0);
  };

  const requestCancel = () => {
    if (buzzedId || locked.size > 0) {
      const active = document.activeElement;
      confirmTriggerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setConfirmingCancel(true);
    } else onCancel();
  };

  // Host keyboard shortcuts (R reveal, C correct, X wrong, N burn, Space arm, Enter return, Esc close).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const t = e.target as HTMLElement | null;

      if (key === "escape") {
        e.preventDefault();
        if (confirmingCancel) setConfirmingCancel(false);
        else requestCancel();
        return;
      }
      if (confirmingCancel) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const onControl = t && (t.tagName === "BUTTON" || t.tagName === "A" || t.tagName === "SUMMARY");
      // Space arms buzzers in the read phase even when Reveal answer has initial focus.
      if (key === " " && phase === "read") { e.preventDefault(); setPhase("buzz"); return; }
      if ((key === " " || key === "enter") && onControl) return;

      if (phase === "wager") {
        if (key === "enter" && wagerValid) { e.preventDefault(); lockWager(); }
        return;
      }
      if (key === "r") {
        e.preventDefault();
        setShowAnswer((s) => !s);
        return;
      }
      if (key === " " || key === "enter") {
        if (phase === "read") { e.preventDefault(); setPhase("buzz"); return; }
        if (!buzzedId && allLocked) { e.preventDefault(); finishAllLocked(); return; }
        return;
      }
      if (key === "c" && buzzedId) { e.preventDefault(); markCorrect(buzzedId); return; }
      if (key === "x" && buzzedId) { e.preventDefault(); markWrong(buzzedId); return; }
      if (key === "n" && phase === "buzz" && !buzzedId && !needsWager && !allLocked) {
        e.preventDefault();
        burnClue();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !overlayRef.current) return;
    const focusables = Array.from(
      overlayRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], select, textarea, [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === overlayRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const cancelConfirm = confirmingCancel && (
    <div
      className="mx-4 sm:mx-6 mb-4 rounded-xl border border-gold/50 bg-black/45 p-3 text-center"
      role="alertdialog"
      aria-label="Cancel clue?"
      aria-describedby="cancel-confirm-desc"
    >
      <p id="cancel-confirm-desc" className="text-sm text-white font-semibold">Cancel clue? It stays on the board.</p>
      {locked.size > 0 && (
        <p className="text-xs text-white/75 mt-1">Wrong-answer penalties already applied will stay.</p>
      )}
      <div className="flex justify-center gap-2 mt-2.5">
        <button ref={keepRef} type="button" onClick={() => setConfirmingCancel(false)} className="j-btn-ghost px-4 py-2 text-sm min-h-11">
          Keep playing
        </button>
        <button type="button" data-testid="confirm-cancel" onClick={onCancel} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-bold min-h-11">
          Cancel clue
        </button>
      </div>
    </div>
  );

  if (phase === "wager") {
    return (
      <div
        ref={overlayRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="clue-title"
        aria-describedby="wager-intro"
        data-testid="clue-modal"
        className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 sm:p-6 outline-none"
        onKeyDown={trapTab}
      >
        <div className="clue-flip j-clue-card is-dd w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl p-5 sm:p-8 text-center">
          <div className="font-value text-gold tracking-[0.3em] text-sm">DAILY DOUBLE</div>
          <h2 id="clue-title" className="font-display text-2xl sm:text-3xl mt-2 break-words [overflow-wrap:anywhere]">
            Wager, {wagerPlayer?.name}
          </h2>
          <p id="wager-intro" className="text-white/75 text-sm mt-1">
            Choose who gets this Daily Double — only that player can answer. Then set their wager.
          </p>

          <div className="flex gap-2 justify-center mt-4 flex-wrap" role="group" aria-label="Choose player">
            {players.map((p) => {
              const selected = wagerPlayerId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setWagerPlayerId(p.id)}
                  className={`min-h-11 max-w-full px-3 py-1.5 rounded-lg border text-sm font-semibold inline-flex items-center gap-1.5 break-words [overflow-wrap:anywhere] ${
                    selected ? "bg-gold text-black border-gold" : "bg-white/10 border-white/25 hover:bg-white/15"
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: p.color }} aria-hidden="true" />
                  {p.name} ({formatMoney(p.score)})
                </button>
              );
            })}
          </div>

          <label htmlFor="wager-input" className="sr-only">
            {wagerPlayer?.name} wager, $0 to {formatMoney(wagerMax)}
          </label>
          <input
            ref={wagerRef}
            id="wager-input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={wagerText}
            onChange={(e) => setWagerText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lockWager(); } }}
            aria-describedby="wager-help"
            aria-invalid={!wagerValid}
            className="mt-5 w-48 max-w-full text-center text-3xl font-value text-black rounded-lg px-3 py-2 border-2 border-white/40 focus-visible:outline-white"
            data-testid="wager-input"
          />
          <div className="flex justify-center gap-2 mt-2.5 flex-wrap">
            {[
              { label: "$0", value: 0 },
              { label: "Half", value: Math.floor(wagerMax / 2) },
              { label: `Max ${formatMoney(wagerMax)}`, value: wagerMax },
            ].map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => setWagerText(String(q.value))}
                className="min-h-11 px-3 py-1.5 rounded-lg bg-white/10 border border-white/25 text-xs font-semibold hover:bg-white/15"
              >
                {q.label}
              </button>
            ))}
          </div>
          <div id="wager-help" className={`text-sm mt-2 break-words [overflow-wrap:anywhere] ${wagerValid ? "text-white/75" : "text-amber-200"}`} role={wagerValid ? undefined : "alert"}>
            {wagerValid
              ? `Range $0 – ${formatMoney(wagerMax)} (greater of ${wagerPlayer?.name}'s score or the round maximum).`
              : `Enter a whole dollar amount from $0 to ${formatMoney(wagerMax)}.`}
          </div>

          {cancelConfirm}

          <div className="flex gap-3 justify-center mt-5 flex-wrap">
            <button type="button" onClick={onCancel} className="j-btn-ghost px-4 py-2 min-h-11">Cancel</button>
            <button
              type="button"
              data-testid="wager-confirm"
              disabled={!wagerValid}
              onClick={lockWager}
              className="j-btn-primary px-6 py-2 min-h-11 disabled:opacity-40"
            >
              Lock wager
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="clue-title"
      aria-describedby="clue-question"
      data-testid="clue-modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 sm:p-6 outline-none"
      onKeyDown={trapTab}
    >
      <div className="clue-flip j-clue-card w-full max-w-4xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl">
        <h2 id="clue-title" className="sr-only">
          {categoryTitle} for {formatMoney(clue.value)}
        </h2>
        <div className="flex items-center gap-2 sm:gap-3 px-4 sm:px-6 py-3 bg-black/40 border-b border-white/10 flex-wrap">
          <span className="font-value text-gold tracking-widest text-sm min-w-0 max-w-full break-words [overflow-wrap:anywhere]">{categoryTitle}</span>
          <span className="text-white/70 hidden sm:inline" aria-hidden="true">•</span>
          <span className="font-value text-white text-lg whitespace-nowrap">
            {needsWager ? `WAGER ${formatMoney(lockedWager)}` : formatMoney(clue.value)}
          </span>
          {clue.daily_double && (
            <span className="text-xs bg-gold text-black font-bold px-2 py-1 rounded whitespace-nowrap">DAILY DOUBLE</span>
          )}
          <div className="ml-auto flex items-center gap-1.5 shrink-0">
            <button
              ref={revealRef}
              type="button"
              onClick={() => setShowAnswer((s) => !s)}
              aria-pressed={showAnswer}
              className="j-btn-ghost text-xs px-2.5 py-2 min-h-11 inline-flex items-center gap-1.5"
              title="Visible to players"
            >
              {showAnswer ? "Hide answer" : "Reveal answer"}
              <span className="hidden sm:inline text-white/70">(R)</span>
            </button>
            <button
              type="button"
              onClick={requestCancel}
              aria-label="Close clue"
              className="tap44 rounded-lg text-white/80 hover:text-white hover:bg-white/10"
            >
              <IconClose />
            </button>
          </div>
        </div>

        <div className="px-5 sm:px-10 py-8 sm:py-10 flex items-center justify-center text-center">
          <p id="clue-question" className="font-display text-2xl md:text-4xl leading-snug break-words [overflow-wrap:anywhere]">
            {clue.question}
          </p>
        </div>

        {showAnswer && (
          <div
            className="answer-in mx-4 sm:mx-6 mb-4 rounded-xl border border-gold/40 bg-black/30 px-4 py-3 text-center"
            aria-live="polite"
          >
            <div className="text-[11px] uppercase tracking-widest text-white/75">Answer — visible to players</div>
            <div className="font-display text-xl md:text-2xl text-gold mt-1 break-words [overflow-wrap:anywhere]">
              {clue.answer}
            </div>
          </div>
        )}

        {phase === "read" && (
          <div className="px-4 sm:px-6 pb-6 flex flex-col items-center gap-2">
            <p className="text-white/75 text-sm text-center break-words [overflow-wrap:anywhere]">
              {needsWager
                ? `Read it aloud — only ${wagerPlayer?.name ?? "the wagerer"} can buzz in for this Daily Double.`
                : "Read it aloud — buzzers turn on in a moment."}
              <span className="hidden sm:inline"> Host: press Space to arm.</span>
            </p>
            <button
              ref={armRef}
              type="button"
              onClick={() => setPhase("buzz")}
              className="j-btn-primary px-6 py-2.5 min-h-11"
              data-testid="enable-buzzer"
            >
              Arm buzzers now
            </button>
          </div>
        )}

        {phase === "buzz" && !buzzedId && !allLocked && (
          <div className="pb-6">
            <div
              className="buzz-band font-value tracking-[0.18em] text-black text-base sm:text-xl text-center py-3 px-3"
              aria-live="assertive"
              aria-atomic="true"
            >
              BUZZ IN{needsWager ? ` — ${wagerPlayer?.name ?? ""}` : ""}
              <span className="hidden sm:inline">
                {" "}— {remaining.map((p) => `${p.name} [${p.keyLabel}]`).join(" · ")}
              </span>
            </div>
            <div className="flex justify-center gap-2 mt-4 flex-wrap px-4">
              {eligible.map((p) => {
                const out = locked.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={out}
                    onClick={() => onBuzzPlayer(p.id)}
                    aria-label={out ? `${p.name} is locked out` : `${p.name} buzz in`}
                    className={`tap44 px-4 py-2 rounded-xl border text-sm font-semibold ${
                      out
                        ? "bg-white/5 border-white/10 text-white/60 line-through"
                        : "bg-white/10 border-white/25 hover:bg-white/15"
                    }`}
                  >
                    <span className="inline-block w-2.5 h-2.5 rounded-full mr-1.5 align-middle" style={{ background: p.color }} aria-hidden="true" />
                    {p.name}{out ? " — locked out" : " buzz"}
                    <kbd className="ml-1.5 text-[11px] opacity-80">{p.keyLabel}</kbd>
                  </button>
                );
              })}
            </div>

            <div className="px-4 sm:px-6 pt-5 text-center">
              <div className="text-xs uppercase tracking-widest text-white/75">Award without a buzz</div>
              <p className="text-white/75 text-xs mt-1">
                Correct adds the value · Wrong subtracts it and locks that player out
              </p>
              <div className="flex justify-center gap-2 mt-2 flex-wrap">
                {eligible.filter((p) => !locked.has(p.id)).map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded-lg bg-white/5 border border-white/10 pl-2.5 py-1 text-xs"
                  >
                    <span className="font-semibold">{p.name}</span>
                    <button
                      type="button"
                      aria-label={`Mark ${p.name} correct`}
                      onClick={() => markCorrect(p.id)}
                      title="Correct"
                      className="tap44 px-2 rounded-md bg-green-700 hover:bg-green-600 font-bold"
                    >
                      <IconCheck size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Mark ${p.name} wrong`}
                      onClick={() => markWrong(p.id)}
                      title="Wrong"
                      className="tap44 px-2 rounded-md bg-red-600 hover:bg-red-500 font-bold"
                    >
                      <IconCross size={16} />
                    </button>
                  </span>
                ))}
              </div>
              {locked.size > 0 && (
                <div className="text-white/70 text-xs mt-2">
                  Locked out: {players.filter((p) => locked.has(p.id)).map((p) => p.name).join(", ")}
                </div>
              )}
              {!needsWager && (
                <div className="mt-4">
                  <button
                    type="button"
                    data-testid="no-answer"
                    onClick={burnClue}
                    className="px-4 py-2 min-h-11 rounded-lg bg-white/10 border border-white/20 text-sm text-white/80 hover:text-white hover:bg-white/15"
                  >
                    No one answered — burn clue <span className="hidden sm:inline text-white/70">(N)</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {phase === "buzz" && buzzedId && buzzedPlayer && (
          <div className="px-4 sm:px-6 pb-6 text-center">
            <div className="font-value text-2xl md:text-3xl break-words [overflow-wrap:anywhere]" role="status">
              <span
                className="inline-block w-3 h-3 rounded-full mr-2 align-middle"
                style={{ background: buzzedPlayer.color }}
                aria-hidden="true"
              />
              <span className="text-white">
                {needsWager
                  ? `Daily Double — ${buzzedPlayer.name} answers`
                  : `${buzzedPlayer.name} buzzed in`}
              </span>
            </div>
            {!needsWager && locked.size > 0 && (
              <div className="text-white/70 text-xs mt-1">
                Already out: {players.filter((p) => locked.has(p.id)).map((p) => p.name).join(", ")}
              </div>
            )}
            <div className="flex justify-center gap-3 mt-4 flex-wrap">
              <button
                ref={markRef}
                type="button"
                data-testid="mark-correct"
                onClick={() => markCorrect(buzzedId)}
                className="j-btn-correct px-6 py-2.5 min-h-11 inline-flex items-center gap-2 font-bold"
              >
                <IconCheck size={18} /> Correct (+{formatMoney(amount)})
              </button>
              <button
                type="button"
                data-testid="mark-wrong"
                onClick={() => markWrong(buzzedId)}
                className="j-btn-wrong px-6 py-2.5 min-h-11 inline-flex items-center gap-2 font-bold"
              >
                <IconCross size={18} /> Wrong (−{formatMoney(amount)})
              </button>
            </div>
            <div className="text-white/70 text-xs mt-3">
              Shortcuts: <kbd className="j-kbd">C</kbd> correct · <kbd className="j-kbd">X</kbd> wrong ·{" "}
              <kbd className="j-kbd">R</kbd> answer · <kbd className="j-kbd">Esc</kbd> close
            </div>
          </div>
        )}

        {phase === "buzz" && allLocked && !buzzedId && (
          <div className="px-4 sm:px-6 pb-7 text-center" data-testid="all-locked">
            <div className="text-xs uppercase tracking-widest text-white/75">
              Everyone is locked out — the answer was
            </div>
            <h3 className="font-display text-2xl md:text-3xl text-gold mt-2 break-words [overflow-wrap:anywhere]">
              {clue.answer}
            </h3>
            <button
              ref={returnRef}
              type="button"
              data-testid="return-board"
              onClick={finishAllLocked}
              className="j-btn-primary mt-5 px-6 py-2.5 min-h-11"
            >
              Return to board <span className="text-black/60 text-sm">(Enter)</span>
            </button>
          </div>
        )}

        {cancelConfirm}
      </div>
    </div>
  );
}
