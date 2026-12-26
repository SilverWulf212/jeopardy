import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoardFull, BoardSummary, Clue, Player, Round } from "./lib/types";
import { DEFAULT_PLAYERS, normalizePlayers } from "./lib/types";
import { api } from "./lib/api";
import {
  applyScore, categoriesForRound, clampWager, cluesForRound, formatDelta, formatMoney,
  isBoardClear, maxFinalWager, parseWager, playedCount, roundMaxClue,
} from "./lib/game";
import { Scorebar, type ClueStatus, type LastChange } from "./components/Scorebar";
import { Board } from "./components/Board";
import { ClueModal } from "./components/ClueModal";
import { AdminPanel } from "./components/AdminPanel";
import { HelpDialog } from "./components/HowToPlay";
import { SetupScreen } from "./screens/SetupScreen";
import { sfx, isMuted, setMuted } from "./lib/sound";
import {
  IconArrowRight, IconCheck, IconCross, IconHelp, IconPlay, IconVolumeOff, IconVolumeOn,
} from "./components/icons";

type Tab = "play" | "manage";
type Stage = "setup" | "board" | "final" | "winner";

const store = {
  loadPlayers(): Player[] {
    try {
      const raw = localStorage.getItem("j-players");
      if (raw) {
        const parsed = normalizePlayers(JSON.parse(raw));
        if (parsed) return parsed;
        try { localStorage.setItem("j-players.bak", raw); } catch {}
        try { localStorage.removeItem("j-players"); } catch {}
      }
    } catch {}
    return DEFAULT_PLAYERS;
  },
  savePlayers(p: Player[]) {
    try { localStorage.setItem("j-players", JSON.stringify(p)); } catch {}
  },
};

function moneyWords(n: number): string {
  return n < 0 ? `minus $${Math.abs(n).toLocaleString("en-US")}` : `$${n.toLocaleString("en-US")}`;
}

export default function App() {
  const [tab, setTab] = useState<Tab>("play");
  const [stage, setStage] = useState<Stage>("setup");
  const [players, setPlayersState] = useState<Player[]>(store.loadPlayers);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(true);
  const [boardsError, setBoardsError] = useState("");
  const [boardId, setBoardId] = useState<string | null>(() => {
    try { return localStorage.getItem("j-board-id"); } catch { return null; }
  });
  const [muted, setMutedState] = useState(() => isMuted());
  const [board, setBoard] = useState<BoardFull | null>(null);
  const [round, setRound] = useState<Round>("jeopardy");
  const [usedIds, setUsedIds] = useState<Set<string>>(new Set());
  const [activeClue, setActiveClue] = useState<Clue | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const [roundBanner, setRoundBanner] = useState("");
  const [lastChange, setLastChange] = useState<LastChange | null>(null);
  const [clueStatus, setClueStatus] = useState<ClueStatus | null>(null);
  const [showAdjust, setShowAdjust] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [live, setLive] = useState({ msg: "", id: 0 });

  const changeSeq = useRef(0);
  const changeTimer = useRef<number | null>(null);
  const resolvingRef = useRef<string | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const announce = useCallback((msg: string) => {
    setLive((x) => ({ msg, id: x.id + 1 }));
  }, []);

  const setPlayers = useCallback((p: Player[]) => {
    setPlayersState(p);
    store.savePlayers(p);
  }, []);

  const pickBoard = useCallback((id: string) => setBoardId(id), []);

  useEffect(() => {
    if (boardId) { try { localStorage.setItem("j-board-id", boardId); } catch {} }
  }, [boardId]);

  const loadBoards = useCallback(async () => {
    setBoardsLoading(true);
    setBoardsError("");
    try {
      const b = await api.boards();
      setBoards(b);
      setBoardId((prev) => (prev && b.some((x) => x.id === prev) ? prev : b[0]?.id ?? null));
    } catch {
      setBoardsError("Couldn't load boards. Check that the API is running, then retry.");
    } finally {
      setBoardsLoading(false);
    }
  }, []);

  useEffect(() => { void loadBoards(); }, [loadBoards]);

  useEffect(() => () => { if (changeTimer.current) window.clearTimeout(changeTimer.current); }, []);

  useEffect(() => {
    if (!roundBanner) return;
    const t = setTimeout(() => setRoundBanner(""), 2200);
    return () => clearTimeout(t);
  }, [roundBanner]);

  useEffect(() => {
    if (stage === "winner") sfx.win();
  }, [stage]);

  // Parallax arena light: pointer drives --px/--py at rAF throttle.
  // Off for reduced-motion and touch pointers.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const root = document.documentElement;
        root.style.setProperty("--px", ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
        root.style.setProperty("--py", ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => { window.removeEventListener("pointermove", onMove); cancelAnimationFrame(raf); };
  }, []);

  const startGame = async () => {
    if (starting || !boardId) return;
    setStarting(true);
    setStartError("");
    try {
      const full = await api.board(boardId);
      if (!full.categories?.length || !full.clues?.length) throw new Error("empty board");
      setBoard(full);
      setRound("jeopardy");
      setUsedIds(new Set());
      setPlayers(players.map((p) => ({ ...p, score: 0 })));
      setActiveClue(null);
      setClueStatus(null);
      setShowAdjust(false);
      setRoundBanner("");
      setStage("board");
      setTab("play");
      announce("Game started. Pick a clue to begin.");
      sfx.final();
      try { window.scrollTo({ top: 0 }); } catch {}
    } catch {
      setStartError("Couldn't load that board. Check the API + database, then retry.");
      setStage("setup");
    } finally {
      setStarting(false);
    }
  };

  const roundCats = useMemo(
    () => (board ? categoriesForRound(board, round) : []),
    [board, round]
  );

  // Auto-advance rounds once every clue in the current round is played.
  useEffect(() => {
    if (!board || stage !== "board") return;
    if (!roundCats.length) return;
    if (!isBoardClear(board, round, usedIds)) return;
    const goFinal = () => {
      if (categoriesForRound(board, "final").length) { setStage("final"); sfx.final(); announce("Final Jeopardy!"); }
      else setStage("winner");
    };
    if (round === "jeopardy") {
      if (categoriesForRound(board, "double").length) {
        setRound("double");
        setRoundBanner("DOUBLE JEOPARDY!");
        sfx.dailyDouble();
        announce("Double Jeopardy! Values are doubled.");
      } else goFinal();
    } else if (round === "double") goFinal();
  }, [usedIds, board, round, roundCats.length, stage, announce]);

  const flashChange = (playerId: string, delta: number) => {
    changeSeq.current += 1;
    setLastChange({ playerId, delta, seq: changeSeq.current });
    if (changeTimer.current) window.clearTimeout(changeTimer.current);
    changeTimer.current = window.setTimeout(() => setLastChange(null), 1600);
  };

  const applyDelta = (playerId: string, delta: number, speak = true) => {
    const p = players.find((x) => x.id === playerId);
    if (!p) return;
    const nextScore = p.score + delta;
    setPlayers(players.map((x) => (x.id === playerId ? { ...x, score: nextScore } : x)));
    flashChange(playerId, delta);
    if (speak) {
      announce(
        `${p.name} ${delta < 0 ? "minus" : "plus"} $${Math.abs(delta).toLocaleString("en-US")}. Now ${moneyWords(nextScore)}${nextScore < 0 ? ", below zero" : ""}.`
      );
    }
  };

  const closeClue = useCallback(() => {
    setActiveClue(null);
    setClueStatus(null);
    resolvingRef.current = null;
    const el = prevFocusRef.current;
    prevFocusRef.current = null;
    if (el && document.contains(el)) window.setTimeout(() => el.focus?.(), 0);
  }, []);

  const openClue = (clue: Clue, el: HTMLElement | null) => {
    prevFocusRef.current = el ?? (document.activeElement as HTMLElement | null);
    resolvingRef.current = null;
    setClueStatus({ buzzedId: null, locked: [] });
    setActiveClue(clue);
    sfx.select();
  };

  const resolveClue = (winnerId: string | null, correct: boolean, amount: number) => {
    if (!activeClue) return;
    if (resolvingRef.current === activeClue.id) return;
    resolvingRef.current = activeClue.id;
    if (winnerId && amount > 0) {
      const p = players.find((x) => x.id === winnerId);
      if (p) {
        const delta = correct ? amount : -amount;
        const nextScore = p.score + delta;
        setPlayers(players.map((x) => (x.id === winnerId ? { ...x, score: nextScore } : x)));
        flashChange(winnerId, delta);
        announce(
          `${p.name} ${correct ? "correct" : "incorrect"}. ${correct ? "Plus" : "Minus"} $${Math.abs(amount).toLocaleString("en-US")}. Now ${moneyWords(nextScore)}${nextScore < 0 ? ", below zero" : ""}.`
        );
      }
    }
    const clueId = activeClue.id;
    setUsedIds((prev) => { const n = new Set(prev); n.add(clueId); return n; });
    closeClue();
  };

  const penalty = (playerId: string, amount: number) => {
    if (amount <= 0) return;
    applyDelta(playerId, -amount, true);
  };

  const statusHandler = useCallback((s: ClueStatus | null) => setClueStatus(s), []);

  const hasFinal = !!board && categoriesForRound(board, "final").length > 0;
  const skipRound = () => {
    if (!board) return;
    if (hasFinal) { setStage("final"); sfx.final(); announce("Final Jeopardy!"); }
    else setStage("winner");
  };

  const switchTab = (t: Tab) => {
    if (t === tab) return;
    if (t === "manage") {
      setActiveClue(null);
      setClueStatus(null);
      resolvingRef.current = null;
    }
    setTab(t);
  };

  const activeRoundMax = activeClue && board ? roundMaxClue(board, activeClue.round) : 1000;

  return (
    <div className="grain min-h-full">
      <header className="sticky top-0 z-40 bg-[#01022b] border-b border-white/10">
        <div className="max-w-[1200px] mx-auto px-3 sm:px-4 py-2 flex items-center gap-1.5 sm:gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => { setTab("play"); }}
            className="font-value font-bold tracking-widest text-[#ffcc57] text-base sm:text-lg mr-1"
            aria-label="Jeopardy home"
          >
            JEOPARDY!
          </button>
          <nav className="ml-auto flex gap-1" aria-label="Sections">
            {(["play", "manage"] as Tab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => switchTab(t)}
                aria-current={tab === t ? "page" : undefined}
                className={`min-h-10 px-3 sm:px-4 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 ${
                  tab === t ? "bg-[#ffcc57] text-black" : "bg-white/10 text-white/80 hover:bg-white/15"
                }`}
              >
                {t === "play" ? (<><IconPlay size={13} /> Play</>) : "Manage"}
              </button>
            ))}
          </nav>
          {tab === "play" && stage !== "setup" && (
            <button
              type="button"
              onClick={() => setStage("setup")}
              className="min-h-10 px-2.5 sm:px-3 rounded-lg bg-white/10 text-xs font-semibold hover:bg-white/15"
            >
              Setup
            </button>
          )}
          {!(tab === "play" && stage === "setup") && (
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="How to play"
              className="min-h-10 px-2.5 sm:px-3 rounded-lg bg-white/10 text-xs font-semibold hover:bg-white/15 inline-flex items-center gap-1.5"
            >
              <IconHelp size={15} /><span className="hidden sm:inline">Help</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => { const m = !muted; setMuted(m); setMutedState(m); }}
            title={muted ? "Unmute sounds" : "Mute sounds"}
            aria-label={muted ? "Unmute sounds" : "Mute sounds"}
            aria-pressed={muted}
            className="min-h-10 min-w-10 px-2.5 rounded-lg bg-white/10 text-xs font-semibold hover:bg-white/15 inline-flex items-center gap-1.5 justify-center"
          >
            {muted ? <IconVolumeOff size={16} /> : <IconVolumeOn size={16} />}
            <span className="hidden sm:inline">{muted ? "Off" : "On"}</span>
          </button>
        </div>
      </header>

      <main className={`mx-auto px-3 sm:px-4 py-3 sm:py-4 ${tab === "play" && stage === "board" ? "max-w-[1700px]" : "max-w-6xl"}`}>
        {tab === "manage" ? (
          <AdminPanel onChanged={loadBoards} />
        ) : stage === "setup" ? (
          <SetupScreen
            players={players} setPlayers={setPlayers}
            boards={boards} boardsLoading={boardsLoading} boardsError={boardsError}
            onRetryBoards={() => void loadBoards()}
            boardId={boardId} setBoardId={pickBoard}
            onStart={startGame} starting={starting} startError={startError}
            onManage={() => switchTab("manage")}
          />
        ) : stage === "board" && board ? (
          <div className="flex flex-col gap-3 md:h-[calc(100dvh-6.2rem)] md:min-h-[440px]">
            <Scorebar
              players={players}
              lastChange={lastChange}
              status={clueStatus}
              adjustMode={showAdjust}
              onAdjust={(id, d) => applyDelta(id, d, true)}
            />
            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
              <h2 className="font-value tracking-[0.2em] text-[#ffcc57] text-xl md:text-3xl">
                {round === "double" ? "DOUBLE JEOPARDY!" : "JEOPARDY!"}
              </h2>
              <span className="text-white/70 text-sm">
                {playedCount(board, round, usedIds)}/{cluesForRound(board, round).length} played
              </span>
              <div className="ml-auto flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowAdjust((s) => !s)}
                  aria-pressed={showAdjust}
                  className="j-btn-ghost text-xs px-3 py-2 min-h-11"
                >
                  {showAdjust ? "Done adjusting" : "Adjust scores"}
                </button>
                <button
                  type="button"
                  onClick={skipRound}
                  data-testid="skip-final"
                  className="j-btn-ghost text-xs sm:text-sm px-3 py-2 min-h-11 inline-flex items-center gap-1.5"
                >
                  {hasFinal ? "End round — Skip to Final" : "End game"}
                  <IconArrowRight size={14} />
                </button>
              </div>
            </div>
            {showAdjust && (
              <p className="text-white/75 text-xs -mt-1">Host score correction: tap −$100 / +$100 on any player card.</p>
            )}
            <div className="board-scroll flex-1 min-h-0">
              <Board
                key={round}
                board={board}
                round={round}
                usedIds={usedIds}
                onPick={(c, el) => openClue(c, el)}
                onOpenManage={() => switchTab("manage")}
              />
            </div>
          </div>
        ) : stage === "final" ? (
          <FinalScreen
            board={board} players={players} setPlayers={setPlayers}
            onDone={() => setStage("winner")}
          />
        ) : (
          <WinnerScreen
            players={players}
            canRematch={!!boardId}
            starting={starting}
            onPlayAgain={() => setStage("setup")}
            onRematch={startGame}
            onHelp={() => setHelpOpen(true)}
          />
        )}
      </main>

      {roundBanner && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center bg-[#01022b]/55" aria-live="polite">
          <div className="round-banner font-value font-bold tracking-[0.25em] text-3xl sm:text-5xl md:text-6xl text-[#ffcc57] text-center px-4">
            {roundBanner}
            <div className="font-display text-base sm:text-xl tracking-normal text-white mt-2">Values are doubled — good luck!</div>
          </div>
        </div>
      )}

      {tab === "play" && activeClue && board && (
        <ClueModal
          key={activeClue.id}
          clue={activeClue}
          categoryTitle={board.categories.find((c) => c.id === activeClue.category_id)?.title ?? ""}
          roundMax={activeRoundMax}
          players={players}
          onResolve={resolveClue}
          onPenalty={penalty}
          onCancel={closeClue}
          onStatus={statusHandler}
          announce={announce}
        />
      )}

      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {live.msg}
      </p>
    </div>
  );
}

function WinnerScreen({
  players, canRematch, starting, onPlayAgain, onRematch, onHelp,
}: {
  players: Player[];
  canRematch: boolean;
  starting: boolean;
  onPlayAgain: () => void;
  onRematch: () => void;
  onHelp: () => void;
}) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  const top = sorted[0]?.score ?? 0;
  const winners = players.filter((p) => p.score === top);
  const tie = winners.length > 1;
  const names = winners.map((p) => p.name).join(" & ");

  return (
    <div className="text-center py-10 sm:py-14 max-w-3xl mx-auto">
      <div className="font-value tracking-[0.35em] text-[#ffcc57] text-sm">FINAL SCORES</div>
      <h2 className="font-display font-extrabold text-4xl sm:text-5xl mt-2 break-words">
        {tie ? "IT'S A TIE!" : "WINNER"}
      </h2>
      <div className="font-display text-2xl sm:text-3xl mt-2 break-words">{names}</div>
      <div className="font-value text-4xl sm:text-5xl mt-1 text-[#ffcc57]">
        {formatMoney(top)}
        {tie && <span className="block font-display text-base text-white/75 mt-1">Tied for the lead</span>}
      </div>

      <div className="mt-8 grid gap-2 max-w-md mx-auto text-left">
        {sorted.map((p) => {
          const rank = 1 + players.filter((x) => x.score > p.score).length;
          return (
            <div
              key={p.id}
              className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border ${
                p.score === top ? "bg-[#ffcc57]/10 border-[#ffcc57]/60" : "bg-white/5 border-white/10"
              }`}
            >
              <span className="font-value text-white/70 w-6">{rank}</span>
              <span className="w-3 h-3 rounded-full shrink-0" style={{ background: p.color }} aria-hidden="true" />
              <span className="font-semibold flex-1 truncate">{p.name}</span>
              <span className={`font-value text-xl ${p.score < 0 ? "text-red-300" : ""}`}>{formatMoney(p.score)}</span>
            </div>
          );
        })}
      </div>

      <div className="flex justify-center gap-2 mt-8 flex-wrap">
        <button onClick={onPlayAgain} className="j-btn-primary px-6 py-3 min-h-12">New game</button>
        <button
          onClick={onRematch}
          disabled={!canRematch || starting}
          className="j-btn-ghost px-6 py-3 min-h-12 disabled:opacity-40"
        >
          {starting ? "Loading board…" : "Rematch (same board)"}
        </button>
        <button onClick={onHelp} className="j-btn-ghost px-5 py-3 min-h-12 inline-flex items-center gap-1.5">
          <IconHelp size={16} /> How to play
        </button>
      </div>
    </div>
  );
}

function FinalScreen({ board, players, setPlayers, onDone }: {
  board: BoardFull | null;
  players: Player[];
  setPlayers: (p: Player[]) => void;
  onDone: () => void;
}) {
  const clue = board?.clues.find((c) => c.round === "final");
  const cat = board?.categories.find((c) => c.id === clue?.category_id);
  const [wagerText, setWagerText] = useState<Record<string, string>>(() =>
    Object.fromEntries(players.map((p) => [p.id, ""]))
  );
  const [revealed, setRevealed] = useState(false);
  const [results, setResults] = useState<Record<string, "correct" | "wrong">>({});
  const [showAnswer, setShowAnswer] = useState(false);

  if (!clue) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
        <p className="text-white/80">No Final Jeopardy clue on this board.</p>
        <button onClick={onDone} className="j-btn-primary mt-4 px-6 py-2.5 min-h-11">
          See final scores
        </button>
      </div>
    );
  }

  const maxes = Object.fromEntries(players.map((p) => [p.id, maxFinalWager(p.score, 2000)]));
  const parsed = Object.fromEntries(players.map((p) => [p.id, parseWager(wagerText[p.id] ?? "")]));
  const invalid = players.filter((p) => {
    const v = parsed[p.id];
    return v === null || v > maxes[p.id];
  });
  const markedCount = players.filter((p) => results[p.id]).length;
  const allMarked = markedCount === players.length;

  const reveal = () => {
    if (invalid.length) return;
    sfx.final();
    setRevealed(true);
  };

  const crown = () => {
    if (!allMarked) return;
    const next = players.map((p) => {
      const w = clampWager(parsed[p.id] ?? 0, maxes[p.id]);
      return { ...p, score: applyScore(p.score, w, results[p.id] === "correct") };
    });
    setPlayers(next);
    onDone();
  };

  return (
    <div className="max-w-3xl mx-auto text-center">
      <h1 className="font-value tracking-[0.35em] text-[#ffcc57]">FINAL JEOPARDY!</h1>
      <h2 className="font-display text-3xl mt-1">{cat?.title}</h2>
      <p className="text-white/75 text-sm mt-1">
        Enter every wager, reveal the clue, mark each player ✓ or ✗, then crown the winner.
      </p>

      {!revealed ? (
        <>
          <fieldset className="mt-5 grid gap-2">
            <legend className="sr-only">Final wagers</legend>
            {players.map((p, i) => {
              const max = maxes[p.id];
              const raw = wagerText[p.id] ?? "";
              const v = parsed[p.id];
              const bad = v === null || v > max;
              return (
                <div key={p.id} className="rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-left">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label htmlFor={`final-wager-${p.id}`} className="font-semibold text-sm sm:w-48 truncate flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ background: p.color }} aria-hidden="true" />
                      <span className="truncate">{p.name}</span>
                      <span className="text-white/70 font-normal">({formatMoney(p.score)})</span>
                    </label>
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <input
                        id={`final-wager-${p.id}`}
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        value={raw}
                        onChange={(e) => setWagerText({ ...wagerText, [p.id]: e.target.value })}
                        aria-label={`${p.name} wager, $0 to ${formatMoney(max)}`}
                        aria-invalid={bad && raw !== ""}
                        placeholder={`0 – ${max.toLocaleString("en-US")}`}
                        className={`min-w-0 flex-1 bg-white/10 rounded-lg px-3 py-2 text-center font-value text-lg border ${bad && raw !== "" ? "border-amber-300" : "border-white/15"}`}
                        data-testid={`final-wager-${i}`}
                      />
                      <div className="flex gap-1 shrink-0">
                        <button type="button" onClick={() => setWagerText({ ...wagerText, [p.id]: "0" })} className="min-h-11 px-2.5 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold hover:bg-white/15">$0</button>
                        <button type="button" onClick={() => setWagerText({ ...wagerText, [p.id]: String(Math.floor(max / 2)) })} className="min-h-11 px-2.5 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold hover:bg-white/15">Half</button>
                        <button type="button" onClick={() => setWagerText({ ...wagerText, [p.id]: String(max) })} className="min-h-11 px-2.5 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold hover:bg-white/15">All-in</button>
                      </div>
                    </div>
                  </div>
                  <div className={`text-xs mt-1.5 ${bad && raw !== "" ? "text-amber-200" : "text-white/70"}`}>
                    Max {formatMoney(max)}{p.score > 0 ? " (all-in)" : " (max clue — score at or below $0)"}
                    {bad && raw !== "" ? ` · Enter $0–${formatMoney(max)}` : ""}
                  </div>
                </div>
              );
            })}
          </fieldset>
          <button
            type="button"
            onClick={reveal}
            disabled={invalid.length > 0}
            data-testid="final-reveal"
            className="j-btn-primary mt-5 px-8 py-3 min-h-12 disabled:opacity-40"
          >
            {invalid.length > 0
              ? `Fix ${invalid.length} wager${invalid.length > 1 ? "s" : ""} to reveal`
              : "Lock wagers & reveal clue"}
          </button>
        </>
      ) : (
        <>
          <div className="clue-flip mt-4 rounded-2xl bg-gradient-to-b from-[#1010ff] to-[#04048a] border-2 border-[#ffcc57] p-5 sm:p-8">
            <p className="font-display text-2xl md:text-3xl break-words [overflow-wrap:anywhere]">{clue.question}</p>
            <button
              type="button"
              onClick={() => setShowAnswer((s) => !s)}
              aria-pressed={showAnswer}
              className="j-btn-ghost mt-4 px-4 py-2 min-h-11 text-sm"
            >
              {showAnswer ? "Hide answer" : "Reveal answer"}
            </button>
            {showAnswer && (
              <div className="font-display text-xl md:text-2xl mt-2 text-[#ffcc57] break-words [overflow-wrap:anywhere]" aria-live="polite">
                {clue.answer}
              </div>
            )}
          </div>

          <div className="mt-4 grid gap-2 text-left">
            {players.map((p, i) => {
              const w = clampWager(parsed[p.id] ?? 0, maxes[p.id]);
              const res = results[p.id];
              const after = res ? applyScore(p.score, w, res === "correct") : null;
              return (
                <div
                  key={p.id}
                  className={`rounded-xl border px-3 py-3 ${
                    res === "correct"
                      ? "border-emerald-400/70 bg-emerald-950/30"
                      : res === "wrong"
                        ? "border-red-400/70 bg-red-950/30"
                        : "border-white/10 bg-white/5"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="text-left min-w-0 flex-1">
                      <div className="font-semibold flex items-center gap-2">
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ background: p.color }} aria-hidden="true" />
                        {p.name}
                      </div>
                      <div className="text-xs text-white/75">
                        Wager {formatMoney(w)} · started {formatMoney(p.score)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 justify-end">
                      <button
                        type="button"
                        aria-label={`Mark ${p.name} correct`}
                        aria-pressed={res === "correct"}
                        onClick={() => setResults({ ...results, [p.id]: "correct" })}
                        data-testid={`final-correct-${i}`}
                        className={`min-h-11 px-4 rounded-lg font-bold inline-flex items-center gap-1.5 ${
                          res === "correct" ? "bg-green-700 text-white" : "bg-white/10 border border-white/20 hover:bg-white/15"
                        }`}
                      >
                        <IconCheck size={16} /> Correct
                      </button>
                      <button
                        type="button"
                        aria-label={`Mark ${p.name} wrong`}
                        aria-pressed={res === "wrong"}
                        onClick={() => setResults({ ...results, [p.id]: "wrong" })}
                        data-testid={`final-wrong-${i}`}
                        className={`min-h-11 px-4 rounded-lg font-bold inline-flex items-center gap-1.5 ${
                          res === "wrong" ? "bg-red-600 text-white" : "bg-white/10 border border-white/20 hover:bg-white/15"
                        }`}
                      >
                        <IconCross size={16} /> Wrong
                      </button>
                    </div>
                  </div>
                  {res && after !== null && (
                    <div
                      className={`mt-2 text-left text-sm font-semibold ${res === "correct" ? "text-emerald-200" : "text-red-200"}`}
                      aria-live="polite"
                    >
                      {res === "correct" ? "CORRECT" : "WRONG"}{" "}
                      {formatDelta(res === "correct" ? w : -w)} → {formatMoney(after)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={crown}
            disabled={!allMarked}
            data-testid="crown-winner"
            className="j-btn-primary mt-5 px-8 py-3 min-h-12 disabled:opacity-40"
          >
            {allMarked ? "Crown winner" : `Mark ${players.length - markedCount} more to crown`}
          </button>
        </>
      )}
    </div>
  );
}
