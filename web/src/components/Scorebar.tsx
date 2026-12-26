import type { Player } from "../lib/types";
import { formatDelta, formatMoney } from "../lib/game";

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
    players.length === 2 ? "grid-cols-2"
      : players.length === 3 ? "grid-cols-2 sm:grid-cols-3"
        : "grid-cols-2 lg:grid-cols-4";

  return (
    <div className={`grid gap-2 w-full ${gridCls}`}>
      {players.map((p, i) => {
        const leader = p.score === top && top !== 0;
        const negative = p.score < 0;
        const isBuzzed = status?.buzzedId === p.id;
        const isLocked = !!status?.locked.includes(p.id);
        const change = lastChange && lastChange.playerId === p.id ? lastChange : null;
        const spanCls = players.length === 3 && i === 2 ? "col-span-2 sm:col-span-1" : "";
        const initial = (p.name.trim()[0] ?? "?").toUpperCase();
        return (
          <div
            key={p.id}
            data-testid={`score-card-${i}`}
            className={`relative rounded-xl px-3 py-2.5 border bg-black/40 transition-colors ${spanCls} ${
              negative ? "border-red-400/70 bg-red-950/30" : "border-white/15"
            } ${isBuzzed ? "ring-2 ring-[#ffcc57] ring-offset-2 ring-offset-[#01022b]" : ""} ${
              isLocked ? "opacity-60" : ""
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-5 h-5 rounded-full shrink-0 inline-flex items-center justify-center text-[10px] font-bold text-[#04061f]"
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
                className={`font-value text-2xl sm:text-3xl md:text-4xl tabular-nums leading-tight ${
                  negative ? "text-red-200" : "text-white"
                }`}
                aria-label={`${p.name} score ${formatMoney(p.score)}${negative ? ", below zero" : ""}`}
              >
                {formatMoney(p.score)}
              </div>
              {change && (
                <span
                  key={change.seq}
                  className={`font-value text-sm sm:text-base font-bold mb-0.5 motion-safe:animate-[score-pop_450ms_ease-out] ${
                    change.delta < 0 ? "text-red-300" : "text-emerald-300"
                  }`}
                  aria-hidden="true"
                >
                  {formatDelta(change.delta)}
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap gap-1">
              {leader && (
                <span className="text-[10px] font-bold tracking-widest text-[#ffcc57] border border-[#ffcc5766] rounded px-1.5 py-px">
                  {tied ? "TIED LEAD" : "LEADER"}
                </span>
              )}
              {negative && (
                <span className="text-[10px] font-bold tracking-widest text-red-200 border border-red-300/60 rounded px-1.5 py-px">
                  BELOW ZERO
                </span>
              )}
              {isBuzzed && (
                <span className="text-[10px] font-bold tracking-widest text-black bg-[#ffcc57] rounded px-1.5 py-px">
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
                  onClick={() => onAdjust(p.id, -100)}
                  className="tap44 flex-1 rounded-lg bg-white/10 border border-white/20 text-xs font-bold hover:bg-white/15"
                  aria-label={`Subtract 100 from ${p.name}`}
                >
                  −$100
                </button>
                <button
                  onClick={() => onAdjust(p.id, 100)}
                  className="tap44 flex-1 rounded-lg bg-white/10 border border-white/20 text-xs font-bold hover:bg-white/15"
                  aria-label={`Add 100 to ${p.name}`}
                >
                  +$100
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
