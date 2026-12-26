import type { CSSProperties } from "react";
import type { BoardFull, Clue, Round } from "../lib/types";
import { categoriesForRound, cluesFor } from "../lib/game";
import { IconCheck } from "./icons";

export function Board({ board, round, usedIds, onPick, onOpenManage }: {
  board: BoardFull;
  round: Round;
  usedIds: Set<string>;
  onPick: (clue: Clue, el: HTMLElement | null) => void;
  onOpenManage?: () => void;
}) {
  const cats = categoriesForRound(board, round);
  if (!cats.length) {
    return (
      <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-8 text-center">
        <p className="text-white/80">No categories for this round yet.</p>
        {onOpenManage && (
          <button type="button" onClick={onOpenManage} className="j-btn-ghost px-4 py-2 min-h-11 text-sm">Open Manage</button>
        )}
      </div>
    );
  }

  const cols = cats.map((c) => ({ cat: c, clues: cluesFor(board, c.id, round) }));
  const rowCount = Math.max(5, ...cols.map((c) => c.clues.length));

  return (
    <div
      className="board-enter board-grid h-full"
      role="group"
      aria-label={`${round === "double" ? "Double Jeopardy" : "Jeopardy"} board`}
      data-testid="board-grid"
      style={{
        gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))`,
        gridTemplateRows: `auto repeat(${rowCount}, minmax(0, 1fr))`,
      }}
    >
      {cols.map((c, ci) => (
        <div
          key={c.cat.id}
          className="j-cat rounded-lg flex items-center justify-center text-center min-h-0"
          style={{ gridColumn: ci + 1, gridRow: 1, "--d": `${ci * 45}ms` } as CSSProperties}
          title={c.cat.title}
        >
          <span className="font-display font-bold tracking-wide uppercase">{c.cat.title}</span>
        </div>
      ))}
      {Array.from({ length: rowCount }).map((_, r) =>
        cols.map((c, ci) => {
          const clue = c.clues[r];
          // Ripple left-to-right, top-to-bottom as the round opens.
          const cellStyle = {
            gridColumn: ci + 1,
            gridRow: r + 2,
            "--d": `${160 + r * 45 + ci * 22}ms`,
          } as CSSProperties;
          if (!clue) {
            return <div key={`empty-${ci}-${r}`} aria-hidden="true" className="j-tile-empty rounded-lg" style={cellStyle} />;
          }
          const used = usedIds.has(clue.id);
          return (
            <button
              key={clue.id}
              type="button"
              disabled={used}
              onClick={(e) => onPick(clue, e.currentTarget)}
              style={cellStyle}
              data-testid={`clue-${clue.value}-${c.cat.title}`}
              aria-label={
                used
                  ? `Played: ${c.cat.title} for $${clue.value.toLocaleString()}`
                  : `${c.cat.title} for $${clue.value.toLocaleString()}${clue.daily_double ? ", Daily Double" : ""}`
              }
              className={`j-tile rounded-lg min-h-0 w-full flex items-center justify-center select-none ${used ? "is-used" : ""}`}
            >
              {used ? (
                <span className="played-mark" aria-hidden="true">
                  <IconCheck size={16} />
                  <span>${clue.value.toLocaleString()}</span>
                </span>
              ) : (
                <span className="font-value font-bold j-gold-text">
                  ${clue.value.toLocaleString()}
                </span>
              )}
            </button>
          );
        })
      )}
    </div>
  );
}
