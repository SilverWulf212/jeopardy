import { useEffect, useMemo, useRef, useState } from "react";
import type { BoardSummary, Player } from "../lib/types";
import { PLAYER_COLORS, keyLabelFor } from "../lib/types";
import { listenForKey } from "../lib/buzzer";
import { HowToPlayPanel } from "../components/HowToPlay";
import { IconCheck, IconClose, IconSearch } from "../components/icons";

export function SetupScreen({
  players, setPlayers, boards, boardsLoading, boardsError, onRetryBoards,
  boardId, setBoardId, onStart, starting, startError, onManage,
}: {
  players: Player[];
  setPlayers: (p: Player[]) => void;
  boards: BoardSummary[];
  boardsLoading: boolean;
  boardsError: string;
  onRetryBoards: () => void;
  boardId: string | null;
  setBoardId: (id: string) => void;
  onStart: () => void;
  starting: boolean;
  startError: string;
  onManage: () => void;
}) {
  const [capturing, setCapturing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [boardQuery, setBoardQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);
  const nameRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Capture the next key for a player. Cleaned up automatically on cancel/unmount.
  useEffect(() => {
    if (!capturing) return;
    return listenForKey((k) => {
      if (!k) { setCapturing(null); setError(""); return; }
      const clash = players.find((p) => p.id !== capturing && p.key === k.code);
      if (clash) {
        setError(`Key "${k.label}" is already ${clash.name}'s buzzer. Try another key, or press Esc.`);
        return;
      }
      setPlayers(players.map((p) => (p.id === capturing ? { ...p, key: k.code, keyLabel: k.label } : p)));
      setError("");
      setNotice(`Buzzer key for ${players.find((p) => p.id === capturing)?.name ?? "player"} set to ${k.label}.`);
      setCapturing(null);
    });
  }, [capturing, players, setPlayers]);

  useEffect(() => {
    if (!pendingFocusId) return;
    const el = nameRefs.current[pendingFocusId];
    if (el) { el.focus(); el.select(); }
    setPendingFocusId(null);
  }, [pendingFocusId, players]);

  const addPlayer = () => {
    if (players.length >= 4) return;
    let n = 1;
    while (players.some((p) => p.name.trim().toLowerCase() === `player ${n}`)) n++;
    const usedColors = new Set(players.map((p) => p.color.toLowerCase()));
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c.value))?.value ?? PLAYER_COLORS[players.length % PLAYER_COLORS.length].value;
    const usedKeys = new Set(players.map((p) => p.key));
    const candidates = ["KeyA", "KeyF", "KeyL", "Enter", "KeyJ", "KeyS", "KeyD", "KeyK", "KeyG", "KeyH", "Digit1", "Digit2", "Digit3", "Digit4"];
    const key = candidates.find((k) => !usedKeys.has(k)) ?? `Digit${n}`;
    const id = `p${Date.now()}`;
    setPlayers([...players, { id, name: `Player ${n}`, color, key, keyLabel: keyLabelFor(key), score: 0 }]);
    setPendingFocusId(id);
    setNotice(`Player ${n} added.`);
  };

  const resetScores = () => {
    setPlayers(players.map((p) => ({ ...p, score: 0 })));
    setConfirmReset(false);
    setNotice("Scores reset to $0.");
  };

  const anyScore = players.some((p) => p.score !== 0);
  const selectedBoard = boards.find((b) => b.id === boardId) ?? null;

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const b of boards) for (const t of b.tags ?? []) s.add(t);
    return [...s].sort();
  }, [boards]);

  useEffect(() => {
    if (activeTag && !allTags.includes(activeTag)) setActiveTag(null);
  }, [activeTag, allTags]);

  const q = boardQuery.trim().toLowerCase();
  const filteredBoards = boards.filter((b) => {
    if (activeTag && !(b.tags ?? []).includes(activeTag)) return false;
    if (!q) return true;
    return [b.name, b.description ?? "", ...(b.tags ?? [])].join(" ").toLowerCase().includes(q);
  });
  const hasFilters = !!(q || activeTag);

  return (
    <div className="max-w-5xl mx-auto">
      <div className="text-center pt-4 pb-4">
        <div className="font-value tracking-[0.4em] text-[#ffcc57] text-sm">THIS IS</div>
        <h1 className="font-display font-extrabold text-4xl sm:text-5xl md:text-6xl j-gold-text tracking-wide">JEOPARDY!</h1>
        <p className="text-white/75 mt-2 text-sm sm:text-base">
          Self-hosted game night · {players.length} players · first-press buzzers
        </p>
      </div>

      <HowToPlayPanel />

      <div className="grid md:grid-cols-2 gap-4 items-start">
        <section className="rounded-2xl bg-white/5 border border-white/10 p-4 sm:p-5" aria-labelledby="players-title">
          <div className="flex items-center gap-2">
            <h2 id="players-title" className="font-value tracking-widest text-[#ffcc57]">PLAYERS &amp; BUZZERS</h2>
            <span className="ml-auto text-xs text-white/70">{players.length}/4</span>
          </div>

          <div className="flex flex-col gap-3 mt-3">
            {players.map((p, i) => {
              const isCapturing = capturing === p.id;
              const colorName = PLAYER_COLORS.find((c) => c.value.toLowerCase() === p.color.toLowerCase())?.name;
              return (
                <div key={p.id} className="bg-black/30 rounded-xl p-2.5 border border-white/10">
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      ref={(el) => { nameRefs.current[p.id] = el; }}
                      value={p.name}
                      size={1}
                      maxLength={20}
                      aria-label={`Player ${i + 1} name`}
                      onChange={(e) => setPlayers(players.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)))}
                      onBlur={(e) => {
                        const trimmed = e.target.value.trim();
                        const name = trimmed || `Player ${i + 1}`;
                        if (name !== p.name) setPlayers(players.map((x) => (x.id === p.id ? { ...x, name } : x)));
                      }}
                      className="flex-1 min-w-0 basis-20 bg-white/10 rounded-lg px-3 py-2 text-base font-semibold border border-white/15 focus:border-[#ffcc57]"
                      data-testid={`player-name-${i}`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (isCapturing) { setCapturing(null); setError(""); }
                        else { setCapturing(p.id); setError(""); }
                      }}
                      aria-label={`Buzzer key for ${p.name}, currently ${p.keyLabel}. Click to change.`}
                      aria-pressed={isCapturing}
                      className={`min-h-11 min-w-[5.5rem] px-3 py-2 rounded-lg font-mono font-bold text-sm border transition-colors ${
                        isCapturing
                          ? "bg-white/10 border-[#ffcc57] text-[#ffcc57]"
                          : "bg-[#ffcc57] text-black border-[#ffcc57] hover:bg-[#ffe08a]"
                      }`}
                      data-testid={`set-key-${i}`}
                    >
                      {isCapturing ? "Press a key…" : p.keyLabel}
                    </button>
                    {players.length > 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (capturing === p.id) setCapturing(null);
                          setPlayers(players.filter((x) => x.id !== p.id));
                          setNotice(`${p.name} removed.`);
                        }}
                        aria-label={`Remove ${p.name}`}
                        className="tap44 rounded-lg bg-white/10 border border-white/20 hover:bg-white/15"
                      >
                        <IconClose size={16} />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-0.5 mt-1" role="group" aria-label={`Color for ${p.name}${colorName ? `, currently ${colorName}` : ""}`}>
                    <span className="text-xs text-white/70 mr-1">Color</span>
                    {PLAYER_COLORS.map((c) => {
                      const selected = p.color.toLowerCase() === c.value.toLowerCase();
                      return (
                        <button
                          key={c.value}
                          type="button"
                          aria-label={`${c.name} for ${p.name}`}
                          aria-pressed={selected}
                          onClick={() => setPlayers(players.map((x) => (x.id === p.id ? { ...x, color: c.value } : x)))}
                          className="tap44 rounded-full inline-flex items-center justify-center"
                        >
                          <span
                            className={`w-5 h-5 rounded-full ${selected ? "ring-2 ring-white ring-offset-2 ring-offset-[#0b0b2b]" : "opacity-70"}`}
                            style={{ background: c.value }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {capturing && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-[#ffcc57]/50 bg-[#ffcc57]/10 px-3 py-1.5 text-sm" role="status">
              <span className="text-[#ffcc57] font-semibold">
                Press a key for {players.find((p) => p.id === capturing)?.name ?? "player"}. Esc to cancel.
              </span>
              <button
                type="button"
                data-testid="cancel-key"
                onClick={() => { setCapturing(null); setError(""); }}
                className="ml-auto j-btn-ghost px-3 py-1.5 text-xs min-h-11"
              >
                Cancel
              </button>
            </div>
          )}
          {error && <div className="text-red-300 text-sm mt-2 font-semibold" role="alert">{error}</div>}

          <div className="flex gap-2 mt-3 flex-wrap items-center">
            {players.length < 4 ? (
              <button
                type="button"
                onClick={addPlayer}
                data-testid="add-player"
                className="j-btn-ghost px-3 py-2 text-sm min-h-11"
              >
                + Add player
              </button>
            ) : (
              <span className="text-xs text-white/70 px-1">4 players maximum</span>
            )}
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => { if (anyScore) setConfirmReset(true); else resetScores(); }}
                className="j-btn-ghost px-3 py-2 text-sm min-h-11"
              >
                Reset scores
              </button>
            ) : (
              <span className="flex items-center gap-2 flex-wrap text-sm" role="alertdialog" aria-label="Reset scores?">
                <span className="text-white/90">Reset all scores to $0?</span>
                <button type="button" onClick={resetScores} className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-bold min-h-11">
                  Reset
                </button>
                <button type="button" onClick={() => setConfirmReset(false)} className="j-btn-ghost px-3 py-2 text-sm min-h-11">
                  Cancel
                </button>
              </span>
            )}
          </div>
          <p className="text-white/70 text-xs mt-3 leading-relaxed">
            Each player needs a different key. Click a key button, then press the new key (Esc cancels).
            Buzzers use this device's keyboard — on touch screens, tap the on-screen buzz buttons during clues.
          </p>
          <div className="sr-only" role="status" aria-live="polite">{notice}</div>
        </section>

        <section className="rounded-2xl bg-white/5 border border-white/10 p-4 sm:p-5" aria-labelledby="boards-title">
          <div className="flex items-center gap-2">
            <h2 id="boards-title" className="font-value tracking-widest text-[#ffcc57]">GAME BOARD</h2>
            <span className="ml-auto text-xs text-white/70">{boards.length} sets</span>
          </div>

          {boardsError && (
            <div className="mt-3 rounded-xl border border-red-400/50 bg-red-950/40 p-3 text-sm text-red-100 flex items-center gap-2 flex-wrap" role="alert">
              <span>{boardsError}</span>
              <button type="button" onClick={onRetryBoards} className="ml-auto j-btn-ghost px-3 py-1.5 text-xs min-h-11">
                Retry
              </button>
            </div>
          )}

          {boardsLoading && boards.length === 0 ? (
            <div className="mt-3 flex flex-col gap-2" aria-busy="true">
              <div className="skeleton h-10 w-full rounded-lg" />
              <div className="skeleton h-16 w-full rounded-xl" />
              <div className="skeleton h-16 w-full rounded-xl" />
              <div className="skeleton h-16 w-full rounded-xl" />
              <span className="sr-only">Loading boards…</span>
            </div>
          ) : !boardsError || boards.length > 0 ? (
            <>
              <div className="relative mt-3">
                <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-white/60" size={16} />
                <input
                  value={boardQuery}
                  onChange={(e) => setBoardQuery(e.target.value)}
                  placeholder="Search boards…"
                  aria-label="Search boards"
                  className="w-full bg-white/10 rounded-lg pl-9 pr-3 py-2 text-sm border border-white/15"
                />
              </div>

              {allTags.length > 0 && (
                <div className="flex gap-1.5 mt-2 flex-wrap" role="group" aria-label="Filter boards by tag">
                  <button
                    type="button"
                    aria-pressed={activeTag === null}
                    onClick={() => setActiveTag(null)}
                    className={`min-h-9 px-3 py-1 rounded-full text-xs font-bold border ${
                      activeTag === null ? "bg-[#ffcc57] text-black border-[#ffcc57]" : "bg-white/10 border-white/20 hover:bg-white/15"
                    }`}
                  >
                    All
                  </button>
                  {allTags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={activeTag === t}
                      onClick={() => setActiveTag(activeTag === t ? null : t)}
                      className={`min-h-9 px-3 py-1 rounded-full text-xs font-bold border ${
                        activeTag === t ? "bg-[#ffcc57] text-black border-[#ffcc57]" : "bg-white/10 border-white/20 hover:bg-white/15"
                      }`}
                    >
                      #{t}
                    </button>
                  ))}
                </div>
              )}

              <div className="text-xs text-white/70 mt-2" aria-live="polite">
                Showing {filteredBoards.length} of {boards.length} boards
              </div>

              <div className="flex flex-col gap-2 mt-2 max-h-[26rem] overflow-y-auto pr-1" data-testid="board-list">
                {filteredBoards.map((b) => {
                  const selected = boardId === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBoardId(b.id)}
                      aria-pressed={selected}
                      className={`text-left px-4 py-3 rounded-xl border transition-colors ${
                        selected
                          ? "bg-[#060ce9] border-[#ffcc57] shadow-[0_0_0_1px_#ffcc57]"
                          : "bg-black/30 border-white/10 hover:border-white/30 hover:bg-black/40"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-display font-bold">{b.name}</span>
                        {selected && (
                          <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-bold tracking-widest px-1.5 py-0.5 rounded bg-[#ffcc57] text-black">
                            <IconCheck size={11} /> SELECTED
                          </span>
                        )}
                      </div>
                      {!!b.description && (
                        <div className="text-xs font-normal text-white/75 mt-0.5">{b.description}</div>
                      )}
                      <div className="text-xs font-normal text-white/75 mt-0.5 flex flex-wrap items-center gap-1">
                        <span>{b.categories ?? "?"} categories · {b.clues ?? "?"} clues</span>
                        {(b.tags ?? []).map((t) => (
                          <span key={t} className="px-1 rounded bg-white/10 text-white/85">#{t}</span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>

              {!filteredBoards.length && (
                <div className="text-sm text-white/75 mt-2">
                  {boards.length > 0 ? (
                    <>
                      No boards match {boardQuery ? `“${boardQuery}”` : `#${activeTag}`}.{" "}
                      <button
                        type="button"
                        onClick={() => { setBoardQuery(""); setActiveTag(null); }}
                        className="underline text-[#ffcc57] font-semibold min-h-11 px-1"
                      >
                        Clear filters
                      </button>
                    </>
                  ) : (
                    <>
                      No boards yet.{" "}
                      <button type="button" onClick={onManage} className="underline text-[#ffcc57] font-semibold min-h-11 px-1">
                        Open Manage to create one
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          ) : null}

          <div className="mt-4 border-t border-white/10 pt-3">
            {startError && (
              <div className="mb-2 rounded-lg border border-red-400/50 bg-red-950/40 p-2.5 text-sm text-red-100" role="alert">
                {startError}
              </div>
            )}
            <div className="text-xs text-white/75 mb-2" aria-live="polite">
              {selectedBoard
                ? `${players.length} players · ${selectedBoard.categories ?? "?"} categories · ${selectedBoard.clues ?? "?"} clues`
                : "Choose a board to start."}
            </div>
            <button
              type="button"
              onClick={onStart}
              disabled={!selectedBoard || boardsLoading || starting}
              className="w-full min-h-12 py-3 px-4 rounded-xl bg-[#ffcc57] hover:bg-[#ffe08a] active:translate-y-px text-black font-value font-bold text-lg sm:text-xl tracking-widest disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              data-testid="start-game"
            >
              {starting ? "Loading board…" : selectedBoard ? `START GAME — ${selectedBoard.name}` : "START GAME"}
            </button>
          </div>
        </section>
      </div>
      {hasFilters && (
        <p className="text-center text-white/60 text-xs mt-3">
          Use Clear filters in the board list to see all {boards.length} sets.
        </p>
      )}
    </div>
  );
}
