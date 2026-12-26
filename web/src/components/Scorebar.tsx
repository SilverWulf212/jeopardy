import { useEffect, useState } from "react";
import type { Player } from "../lib/types";
import { formatDelta, formatMoney } from "../lib/game";

function parseScore(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$, \s]/g, "");
  if (!/^-?\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(n) ? n : null;
}

function AdjustScoreEditor({ player, index, onAdjust }: {
  player: Player;
  index: number;
  onAdjust: (playerId: string, delta: number) => void;
}) {
  const [text, setText] = useState(() => String(player.score));
  useEffect(() => { setText(String(player.score)); }, [player.score]);

  const parsed = parseScore(text);
  const delta = parsed === null ? null : parsed - player.score;
  const canSet = delta !== null && delta !== 0;
  const invalid = parsed === null && text.trim() !== "";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (delta === null || delta === 0) return;
        onAdjust(player.id, delta);
      }}
      className="mt-2 flex items-center gap-1.5"
    >
      <label htmlFor={`score-input-${index}`} className="sr-only">
        Exact score for {player.name} (negative allowed)
      </label>
      <input
        id={`score-input-${index}`}
        data-testid={`score-input-${index}`}
        type="text"
        inputMode="text"
        autoComplete="off"
        value={text}
        placeholder={String(player.score)}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={invalid}
        title="Exact score (negative allowed)"
        className={`min-w-0 flex-1 min-h-11 rounded-lg bg-white/10 border px-2 text-center font-value text-base tabular-nums text-white ${
          invalid ? "border-amber-300" : "border-white/20"
        }`}
      />
      <button
        type="submit"
        data-testid={`score-set-${index}`}
        disabled={!canSet}
        aria-label={`Set ${player.name} score`}
        className="tap44 shrink-0 px-3 rounded-lg bg-gold text-black text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Set
      </button>
    </form>
  );
}

export interface LastChange {
  playerId: string;
  delta: number;
  seq: number;
}

export interface ClueStatus {
  buzzedId: string | null;
  locked: string[];
}

export function Scorebar({ players, lastChange, status, adjustMode, onAdjust }: {
  players: Player[];
  lastChange?: LastChange | null;
  status?: ClueStatus | null;
  adjustMode?: boolean;
  onAdjust?: (playerId: string, delta: number) => void;
}) {
  const top = Math.max(...players.map((p) => p.score));
  const leaders = players.filter((p) => p.score === top);
  const tied = leaders.length > 1;

  const gridCls =
    players.length === 1 ? "grid-cols-1"
      : players.length === 2 ? "grid-cols-2"
        : players.length === 3 ? "grid-cols-2 sm:grid-cols-3"
          : "grid-cols-2 lg:grid-cols-4";

  return (
    <div className={`grid gap-2 w-full ${gridCls}`}>
      {players.map((p, i) => {
        // A lead only counts once someone is above zero — all-negative rounds don't crown a "leader".
        const leader = p.score === top && top > 0;
        const negative = p.score < 0;
        const isBuzzed = status?.buzzedId === p.id;
        const isLocked = !!status?.locked.includes(p.id);
        const change = lastChange && lastChange.playerId === p.id ? lastChange : null;
        const spanCls = players.length === 3 && i === 2 ? "col-span-2 sm:col-span-1" : "";
        const initial = (p.name.trim()[0] ?? "?").toUpperCase();
        const ringCls = isBuzzed
          ? "ring-2 ring-gold ring-offset-2 ring-offset-stage-ink"
          : change
            ? change.delta > 0
              ? "ring-2 ring-emerald-400/70"
              : "ring-2 ring-red-400/70"
            : "";
        return (
          <div
            key={p.id}
            data-testid={`score-card-${i}`}
            className={`relative rounded-xl px-3 py-2.5 sm:px-4 sm:py-3 border bg-black/40 transition-[background-color,border-color,box-shadow,opacity] duration-300 ${spanCls} ${
              negative ? "border-red-400/70 bg-red-950/30" : "border-white/15"
            } ${ringCls} ${isLocked ? "opacity-60" : ""}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-5 h-5 rounded-full shrink-0 inline-flex items-center justify-center text-[10px] font-bold text-gold-ink"
                style={{ background: p.color }}
                aria-hidden="true"
              >
                {initial}
              </span>
              <span
                className="font-semibold text-sm sm:text-base leading-tight line-clamp-2 break-words min-w-0"
                title={p.name}
              >
                {p.name}
              </span>
              <kbd className="ml-auto hidden sm:inline-flex text-xs px-2 py-0.5 rounded-md bg-white/10 border border-white/20 font-mono font-bold shrink-0">
                {p.keyLabel}
              </kbd>
            </div>

            <div className="mt-1 flex items-end gap-2 flex-wrap">
              <div
                key={`score-${change?.seq ?? "base"}`}
                className={`font-value text-2xl sm:text-3xl md:text-4xl tabular-nums leading-tight origin-left ${
                  negative ? "text-red-200" : "text-white"
                } ${change ? "motion-safe:animate-[score-pop_500ms_ease-out]" : ""}`}
                aria-label={`${p.name} score ${formatMoney(p.score)}${negative ? ", below zero" : ""}`}
              >
                {formatMoney(p.score)}
              </div>
              {change && (
                <span
                  key={`delta-${change.seq}`}
                  className={`font-value text-base sm:text-lg font-bold mb-0.5 rounded-md px-1.5 leading-tight motion-safe:animate-[score-pop_500ms_ease-out] ${
                    change.delta < 0
                      ? "text-red-200 bg-red-500/15"
                      : "text-emerald-200 bg-emerald-400/15"
                  }`}
                  aria-hidden="true"
                >
                  {formatDelta(change.delta)}
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap gap-1">
              {leader && (
                <span className="text-[10px] font-bold tracking-widest text-gold border border-gold/40 rounded px-1.5 py-px">
                  {tied ? "TIED LEAD" : "LEADER"}
                </span>
              )}
              {negative && (
                <span className="text-[10px] font-bold tracking-widest text-red-200 border border-red-300/60 rounded px-1.5 py-px">
                  BELOW ZERO
                </span>
              )}
              {isBuzzed && (
                <span className="text-[10px] font-bold tracking-widest text-black bg-gold rounded px-1.5 py-px">
                  BUZZED
                </span>
              )}
              {isLocked && !isBuzzed && (
                <span className="text-[10px] font-bold tracking-widest text-white/80 border border-white/30 rounded px-1.5 py-px">
                  LOCKED OUT
                </span>
              )}
            </div>

            {adjustMode && onAdjust && (
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onAdjust(p.id, -100)}
                  className="tap44 flex-1 rounded-lg bg-white/10 border border-white/20 text-xs font-bold hover:bg-white/15"
                  aria-label={`Subtract 100 from ${p.name}`}
                >
                  −$100
                </button>
                <button
                  type="button"
                  onClick={() => onAdjust(p.id, 100)}
                  className="tap44 flex-1 rounded-lg bg-white/10 border border-white/20 text-xs font-bold hover:bg-white/15"
                  aria-label={`Add 100 to ${p.name}`}
                >
                  +$100
                </button>
              </div>
            )}
            {adjustMode && onAdjust && (
              <AdjustScoreEditor player={p} index={i} onAdjust={onAdjust} />
            )}
          </div>
        );
      })}
    </div>
  );
}
