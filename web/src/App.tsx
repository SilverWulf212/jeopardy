import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { BoardFull, BoardSummary, Clue, Player, Round } from "./lib/types";
import { DEFAULT_PLAYERS, normalizePlayers } from "./lib/types";
import { api } from "./lib/api";
import {
  applyScore, categoriesForRound, clampWager, cluesForRound, formatDelta, formatMoney,
  isBoardClear, maxFinalWager, parseWager, playedCount, roundMaxClue,
} from "./lib/game";
import { judgeAnswer } from "./lib/judge";
import { fetchVoiceStatus, speakText, stopSpeaking } from "./lib/speech";
import { pickLine } from "./lib/hostLines";
import { clueSource } from "./lib/clueSources";
import { Scorebar, type ClueStatus, type LastChange } from "./components/Scorebar";
import { Board } from "./components/Board";
import { ClueModal } from "./components/ClueModal";
import { AnswerBox, AutoHostModal } from "./components/AutoHost";
import { HostKeyDialog } from "./components/HostKey";
import { AdminPanel } from "./components/AdminPanel";
import { HelpDialog } from "./components/HowToPlay";
import { SetupScreen } from "./screens/SetupScreen";
import { sfx, isMuted, setMuted } from "./lib/sound";
import {
  IconArrowRight, IconCheck, IconCrown, IconCross, IconHelp, IconPlay, IconSparkle, IconVolumeOff, IconVolumeOn,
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
  const [hostMode, setHostModeState] = useState<"human" | "auto">(() => {
    try { return localStorage.getItem("j-host-mode") === "auto" ? "auto" : "human"; } catch { return "human"; }
  });
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const [autoVoice, setAutoVoiceState] = useState(() => {
    try { return localStorage.getItem("j-auto-voice") !== "0"; } catch { return true; }
  });
  const [hostKeyOpen, setHostKeyOpen] = useState(false);
  const voiceOn = hostMode === "auto" && autoVoice && voiceAvailable;

  const setHostMode = (m: "human" | "auto") => {
    setHostModeState(m);
    try { localStorage.setItem("j-host-mode", m); } catch {}
  };
  const setAutoVoice = (v: boolean) => {
    setAutoVoiceState(v);
    try { localStorage.setItem("j-auto-voice", v ? "1" : "0"); } catch {}
  };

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

  useEffect(() => {
    let alive = true;
    fetchVoiceStatus().then((st) => { if (alive) setVoiceAvailable(!!st.available); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => () => { stopSpeaking(); }, []);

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
      setRoundBanner(hostMode === "human" ? "JEOPARDY!" : "");
      setStage("board");
      setTab("play");
      announce("Game started. Pick a clue to begin.");
      sfx.start();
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

  // Auto host: pick the next unplayed clue once the board is idle.
  useEffect(() => {
    if (hostMode !== "auto" || tab !== "play" || stage !== "board" || !board || activeClue) return;
    if (!roundCats.length) return;
    const remaining = cluesForRound(board, round).filter((c) => !usedIds.has(c.id));
    if (!remaining.length) return;
    const delay = roundBanner ? 2600 : 1400;
    const t = window.setTimeout(() => {
      const pick = remaining[Math.floor(Math.random() * remaining.length)];
      openClue(pick, null);
    }, delay);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostMode, tab, stage, board, activeClue, round, usedIds, roundCats, roundBanner]);

  const hasFinal = !!board && categoriesForRound(board, "final").length > 0;
  const skipRound = () => {
    if (!board) return;
    if (hasFinal) { setStage("final"); sfx.final(); announce("Final Jeopardy!"); }
    else setStage("winner");
  };

  const switchTab = (t: Tab) => {
    if (t === tab) return;
    if (t === "manage") {
      stopSpeaking();
      setHostKeyOpen(false);
      setActiveClue(null);
      setClueStatus(null);
      resolvingRef.current = null;
    }
    setTab(t);
  };

  const activeRoundMax = activeClue && board ? roundMaxClue(board, activeClue.round) : 1000;

  return (
    <div className="grain min-h-full">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="sticky top-0 z-40 bg-stage-ink border-b border-white/10 shadow-[0_1px_0_rgb(255_255_255_/_0.04),0_10px_30px_rgb(0_0_0_/_0.35)]">
        <div className="max-w-[1200px] mx-auto px-2 sm:px-4 py-1.5 flex items-start sm:items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => { setTab("play"); }}
            className="-ml-0.5 sm:-ml-1 inline-flex min-h-11 shrink-0 items-center px-1.5 rounded-lg font-value font-bold tracking-wider sm:tracking-widest text-gold text-[15px] sm:text-lg hover:bg-white/5 transition-colors"
            aria-label="Jeopardy home"
          >
            JEOPARDY!
          </button>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
            <nav className="flex gap-1" aria-label="Sections">
              {(["play", "manage"] as Tab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => switchTab(t)}
                  aria-current={tab === t ? "page" : undefined}
                  className={`min-h-11 px-2 sm:px-4 rounded-lg text-[13px] sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    tab === t ? "bg-gold text-black shadow-[inset_0_1px_0_rgb(255_255_255_/_0.45)]" : "bg-white/10 text-white/80 hover:bg-white/15"
                  }`}
                >
                  {t === "play" ? (<><IconPlay size={13} /> Play</>) : "Manage"}
                </button>
              ))}
            </nav>
            <div className="flex items-center gap-1">
              {tab === "play" && stage !== "setup" && (
                <button
                  type="button"
                  onClick={() => { stopSpeaking(); setActiveClue(null); setClueStatus(null); setHostKeyOpen(false); setStage("setup"); }}
                  className="min-h-11 px-2 sm:px-3 rounded-lg bg-white/10 text-[11px] sm:text-xs font-semibold hover:bg-white/15 whitespace-nowrap"
                >
                  Setup
                </button>
              )}
              {!(tab === "play" && stage === "setup") && (
                <button
                  type="button"
                  onClick={() => setHelpOpen(true)}
                  aria-label="How to play"
                  className="min-h-11 min-w-11 px-2 sm:px-3 rounded-lg bg-white/10 text-xs font-semibold hover:bg-white/15 inline-flex items-center justify-center gap-1.5"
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
                className="min-h-11 min-w-11 px-2 sm:px-2.5 rounded-lg bg-white/10 text-xs font-semibold hover:bg-white/15 inline-flex items-center justify-center gap-1.5"
              >
                {muted ? <IconVolumeOff size={16} /> : <IconVolumeOn size={16} />}
                <span className="hidden sm:inline">{muted ? "Off" : "On"}</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className={`mx-auto px-3 sm:px-4 py-3 sm:py-4 outline-none ${tab === "play" && stage === "board" ? "max-w-[1700px]" : "max-w-6xl"}`}>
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
            hostMode={hostMode} setHostMode={setHostMode}
            voiceAvailable={voiceAvailable} autoVoice={autoVoice} setAutoVoice={setAutoVoice}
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
            <div className="flex items-end gap-x-3 gap-y-2 flex-wrap">
              <div className="min-w-0">
                <div className="font-value text-[10px] sm:text-[11px] tracking-[0.32em] text-gold/85 leading-none" aria-hidden="true">
                  ROUND {round === "double" ? "2" : "1"} OF 2
                </div>
                <h1 className="font-value tracking-[0.2em] text-gold text-xl md:text-3xl leading-tight mt-0.5">
                  {round === "double" ? "DOUBLE JEOPARDY!" : "JEOPARDY!"}
                </h1>
              </div>
              <div className="flex items-center gap-2 pb-1">
                <span className="text-white/75 text-sm tabular-nums">
                  {playedCount(board, round, usedIds)}/{cluesForRound(board, round).length} played
                </span>
                <span className="hidden sm:block h-1 w-16 md:w-24 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
                  <span
                    className="block h-full rounded-full bg-gold transition-[width] duration-500 ease-out"
                    style={{ width: `${(playedCount(board, round, usedIds) / Math.max(1, cluesForRound(board, round).length)) * 100}%` }}
                  />
                </span>
              </div>
              {hostMode === "auto" && (
                <span
                  data-testid="auto-host-badge"
                  className="mb-0.5 inline-flex items-center gap-1.5 rounded-full bg-gold text-black font-value font-bold text-[11px] tracking-widest px-2.5 py-1"
                >
                  AUTO HOST · {voiceOn ? "VOICE" : "TEXT"}
                </span>
              )}
              <div className="ml-auto flex items-center gap-2 flex-wrap">
                {hostMode === "human" && (
                  <button
                    type="button"
                    onClick={() => setHostKeyOpen(true)}
                    data-testid="host-key-button"
                    className="j-btn-ghost text-xs px-3 py-2 min-h-11"
                  >
                    Host key / QR
                  </button>
                )}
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
              <p className="text-white/75 text-xs -mt-1">Score correction: enter an exact score, or tap −$100 / +$100. Changes are announced and shown as a flash.</p>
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
            autoHost={hostMode === "auto"} voiceOn={voiceOn}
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
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center bg-stage-ink/60" aria-live="polite">
          <div className="round-banner-wrap text-center px-4">
            <div className="round-banner-rule" />
            <div className="font-value tracking-[0.4em] text-gold text-xs sm:text-sm mt-3">
              {roundBanner === "DOUBLE JEOPARDY!" ? "ROUND 2 OF 2" : "ROUND 1 OF 2"}
            </div>
            <div className="round-banner font-value font-bold tracking-[0.22em] text-3xl sm:text-5xl md:text-7xl text-gold mt-1">
              {roundBanner}
            </div>
            <div className="font-display text-base sm:text-xl text-white mt-2">
              {roundBanner === "DOUBLE JEOPARDY!" ? "Values are doubled — good luck!" : "Pick a clue to begin — good luck!"}
            </div>
            <div className="round-banner-rule mt-3" />
          </div>
        </div>
      )}

      {tab === "play" && activeClue && board && hostMode === "auto" && (
        <AutoHostModal
          key={activeClue.id}
          clue={activeClue}
          categoryTitle={board.categories.find((c) => c.id === activeClue.category_id)?.title ?? ""}
          roundMax={roundMaxClue(board, activeClue.round)}
          players={players}
          voiceOn={voiceOn}
          solo={players.length === 1}
          onResolve={resolveClue}
          onPenalty={penalty}
          announce={announce}
        />
      )}

      {tab === "play" && activeClue && board && hostMode === "human" && (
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
      {hostKeyOpen && board && hostMode === "human" && (
        <HostKeyDialog boardId={board.id} boardName={board.name} onClose={() => setHostKeyOpen(false)} />
      )}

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
  const delay = (ms: number) => ({ "--d": `${ms}ms` } as CSSProperties);

  return (
    <div className="champion-stage text-center pt-4 sm:pt-8 pb-10 max-w-3xl mx-auto">
      <div className="rise-in relative inline-flex" style={delay(40)}>
        <span className="inline-flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-gold/70 bg-gold/15 text-gold shadow-[0_0_38px_rgb(var(--j-gold-rgb)/.35)]" aria-hidden="true">
          <IconCrown size={30} />
        </span>
        <IconSparkle size={16} className="absolute -left-5 top-1 text-gold/80 rise-in" aria-hidden="true" />
        <IconSparkle size={11} className="absolute -right-4 top-6 text-gold/60 rise-in" aria-hidden="true" />
      </div>

      <div className="rise-in mt-3 font-value tracking-[0.4em] text-gold text-xs sm:text-sm" style={delay(90)}>
        {tie ? "TIED AT THE TOP" : "CHAMPION"}
      </div>
      <h1 className="rise-in champion-name text-4xl sm:text-6xl mt-2 break-words" style={delay(140)}>
        {tie ? "IT'S A TIE!" : "WINNER"}
      </h1>
      <div className="rise-in font-display font-bold text-2xl sm:text-4xl mt-2 break-words text-white" style={delay(190)}>
        {names}
      </div>
      <div
        className="rise-in champion-score text-5xl sm:text-7xl mt-4"
        style={delay(240)}
        aria-label={`Winning score ${formatMoney(top)}`}
      >
        {formatMoney(top)}
      </div>
      {tie && (
        <p className="rise-in text-white/75 text-sm mt-2" style={delay(280)}>
          Tied for the lead — the crown is shared.
        </p>
      )}

      <div className="rise-in mt-8 font-value tracking-[0.32em] text-[11px] text-gold/90" style={delay(320)}>
        FINAL SCORES
      </div>
      <div className="mt-2.5 grid gap-2 max-w-md mx-auto text-left">
        {sorted.map((p, i) => {
          const rank = 1 + players.filter((x) => x.score > p.score).length;
          const isWinner = p.score === top;
          return (
            <div
              key={p.id}
              className={`rise-in flex items-center gap-3 px-4 py-3 rounded-xl border ${
                isWinner ? "bg-gold/10 border-gold/60" : "bg-white/5 border-white/10"
              }`}
              style={delay(380 + i * 70)}
            >
              <span className={`font-value w-6 text-center text-lg ${isWinner ? "text-gold" : "text-white/70"}`}>{rank}</span>
              <span className="w-3 h-3 rounded-full shrink-0" style={{ background: p.color }} aria-hidden="true" />
              <span className="font-display font-semibold flex-1 truncate">{p.name}</span>
              {isWinner && (
                <span className="hidden sm:inline text-[10px] font-bold tracking-widest text-gold border border-gold/40 rounded px-1.5 py-px">
                  {tie ? "CO-CHAMPION" : "WINNER"}
                </span>
              )}
              <span className={`font-value text-xl tabular-nums ${p.score < 0 ? "text-red-300" : isWinner ? "text-gold" : ""}`}>
                {formatMoney(p.score)}
              </span>
            </div>
          );
        })}
      </div>

      <div className="rise-in flex justify-center gap-2 mt-8 flex-wrap" style={delay(600)}>
        <button onClick={onPlayAgain} className="j-btn-primary px-7 py-3 min-h-12 font-value tracking-[0.18em] text-base">New game</button>
        <button
          onClick={onRematch}
          disabled={!canRematch || starting}
          className="j-btn-ghost px-6 py-3 min-h-12 disabled:opacity-40 font-semibold"
        >
          {starting ? "Loading board…" : "Rematch (same board)"}
        </button>
        <button onClick={onHelp} className="j-btn-ghost px-5 py-3 min-h-12 inline-flex items-center gap-1.5 font-semibold">
          <IconHelp size={16} /> How to play
        </button>
      </div>
    </div>
  );
}

function MaskedAnswer({
  value, onChange, onSubmit, testId,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  testId: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, [testId]);
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(value.trim()); }}
      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 justify-center"
    >
      <input
        ref={ref}
        data-testid={testId}
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="Type your answer…"
        aria-label="Your Final Jeopardy answer, hidden from the room"
        className="min-w-0 flex-1 bg-white/10 rounded-xl px-4 py-3 text-lg text-white border-2 border-white/25 focus:border-gold placeholder:text-white/70 placeholder:tracking-normal placeholder:text-base tracking-[0.3em]"
      />
      <button
        type="submit"
        data-testid={`${testId}-submit`}
        disabled={!value.trim()}
        className="j-btn-primary px-5 py-3 min-h-12 font-bold disabled:opacity-40"
      >
        Lock in
      </button>
    </form>
  );
}

function FinalScreen({ board, players, setPlayers, onDone, autoHost = false, voiceOn = false }: {
  board: BoardFull | null;
  players: Player[];
  setPlayers: (p: Player[]) => void;
  onDone: () => void;
  autoHost?: boolean;
  voiceOn?: boolean;
}) {
  const clue = board?.clues.find((c) => c.round === "final");
  const cat = board?.categories.find((c) => c.id === clue?.category_id);
  const [wagerText, setWagerText] = useState<Record<string, string>>(() =>
    Object.fromEntries(players.map((p) => [p.id, ""]))
  );
  const [revealed, setRevealed] = useState(false);
  const [results, setResults] = useState<Record<string, "correct" | "wrong">>({});
  const [showAnswer, setShowAnswer] = useState(false);
  const [finalAnswers, setFinalAnswers] = useState<Record<string, string>>({});
  const [autoLines, setAutoLines] = useState<Record<string, string>>({});
  // Auto mode: Final answers are typed one player at a time so the room never sees them.
  const [autoTurn, setAutoTurn] = useState(0);
  const finalSeedRef = useRef(0);

  useEffect(() => {
    if (!autoHost || !revealed || !clue) return;
    if (voiceOn) void speakText(`Final Jeopardy! ${clue.question}`, { timeoutMs: 15000 });
    else void speakText(clue.question, { muted: true });
    return () => { stopSpeaking(); };
  }, [autoHost, revealed, clue, voiceOn]);

  if (!clue) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
        <h1 className="font-display font-bold text-2xl">No Final Jeopardy clue</h1>
        <p className="text-white/80 mt-1">This board ends after Double Jeopardy — the scores are final.</p>
        <button onClick={onDone} className="j-btn-primary mt-4 px-6 py-2.5 min-h-11">
          See final scores
        </button>
      </div>
    );
  }

  const finalMaxClue = board ? Math.max(2000, roundMaxClue(board, "double") || 2000) : 2000;
  const maxes = Object.fromEntries(players.map((p) => [p.id, maxFinalWager(p.score, finalMaxClue)]));
  const parsed = Object.fromEntries(players.map((p) => [p.id, parseWager(wagerText[p.id] ?? "")]));
  const invalid = players.filter((p) => {
    const v = parsed[p.id];
    return v === null || v > maxes[p.id];
  });
  const markedCount = players.filter((p) => results[p.id]).length;
  // In auto mode everyone locks in first; verdicts stay hidden until the last answer is in.
  const autoDone = autoTurn >= players.length;
  const allMarked = autoHost ? autoDone : markedCount === players.length;
  const source = clueSource(clue.question);
  const answerVisible = showAnswer || (autoHost && autoDone && markedCount > 0);
  const step = !revealed ? 0 : allMarked ? 3 : 2;
  const stepLabels = autoHost ? ["Wagers", "Clue", "Answers", "Crown"] : ["Wagers", "Clue", "Mark", "Crown"];

  const reveal = () => {
    if (invalid.length) return;
    sfx.final();
    setRevealed(true);
  };

  const submitFinal = (p: Player, text: string) => {
    if (!clue || results[p.id] || !text.trim()) return;
    const correct = judgeAnswer(text, clue.answer).correct;
    finalSeedRef.current += 1;
    setResults((r) => ({ ...r, [p.id]: correct ? "correct" : "wrong" }));
    setAutoLines((l) => ({ ...l, [p.id]: pickLine(correct ? "correct" : "wrong", finalSeedRef.current + p.name.length) }));
    setAutoTurn((n) => n + 1);
    if (correct) sfx.correct(); else sfx.wrong();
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
      <div className="font-value tracking-[0.4em] text-gold/85 text-[11px] sm:text-xs">THE FINAL ROUND</div>
      <h1 className="font-display font-extrabold text-4xl sm:text-5xl j-gold-text tracking-wide mt-1">FINAL JEOPARDY!</h1>
      <h2 className="font-value tracking-[0.3em] text-gold-hi text-base sm:text-xl mt-1.5 break-words">{cat?.title}</h2>

      <ol
        className="mt-4 mb-5 flex items-center justify-center gap-1 sm:gap-2 font-value tracking-[0.16em] text-[11px] sm:text-xs"
        aria-label="Final Jeopardy steps"
      >
        {stepLabels.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? "step" : undefined}
            className={`flex items-center gap-1.5 ${
              i === step ? "text-gold" : i < step ? "text-white/80" : "text-white/50"
            }`}
          >
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded-full border text-[10px] ${
                i === step
                  ? "bg-gold text-black border-gold"
                  : i < step
                    ? "border-gold/60 text-gold"
                    : "border-white/25"
              }`}
              aria-hidden="true"
            >
              {i < step ? <IconCheck size={11} /> : i + 1}
            </span>
            <span className={i === step ? "" : "hidden sm:inline"}>{label}</span>
            {i < stepLabels.length - 1 && <span className="w-3 sm:w-6 h-px bg-white/20 ml-0.5" aria-hidden="true" />}
          </li>
        ))}
      </ol>

      {!revealed ? (
        <div className="rise-in">
          <p className="font-display text-xl sm:text-2xl">
            {autoHost ? "Lock in your wagers" : "Place your wagers"}
          </p>
          <p className="text-white/75 text-sm mt-1">
            Each player wagers up to their score — or up to the round maximum if they&apos;re at or below $0$.
          </p>
          <fieldset className="mt-4 grid gap-2">
            <legend className="sr-only">Final wagers</legend>
            {players.map((p, i) => {
              const max = maxes[p.id];
              const raw = wagerText[p.id] ?? "";
              const v = parsed[p.id];
              const bad = v === null || v > max;
              return (
                <div key={p.id} className="rounded-xl border border-white/10 bg-white/5 px-3 py-3 sm:px-4 text-left">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <label htmlFor={`final-wager-${p.id}`} className="font-semibold text-sm sm:w-48 truncate flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ background: p.color }} aria-hidden="true" />
                      <span className="truncate">{p.name}</span>
                      <span className="text-white/70 font-normal font-value tabular-nums">({formatMoney(p.score)})</span>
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
                        className={`min-w-0 flex-1 bg-white/10 rounded-lg px-3 py-2 text-center font-value text-lg sm:text-xl tabular-nums border focus:border-gold ${
                          bad && raw !== "" ? "border-amber-300" : "border-white/15"
                        }`}
                        data-testid={`final-wager-${i}`}
                      />
                      <div className="flex gap-1 shrink-0">
                        {[
                          { label: "$0", value: "0" },
                          { label: "Half", value: String(Math.floor(max / 2)) },
                          { label: "All-in", value: String(max) },
                        ].map((q) => (
                          <button
                            key={q.label}
                            type="button"
                            onClick={() => setWagerText({ ...wagerText, [p.id]: q.value })}
                            className="min-h-11 px-2 sm:px-2.5 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold hover:bg-white/15"
                          >
                            {q.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className={`text-xs mt-1.5 ${bad && raw !== "" ? "text-amber-200" : "text-white/70"}`}>
                    Max {formatMoney(max)}{p.score > 0 ? " (all-in)" : " (round max — score at or below $0)"}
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
            className="j-btn-primary mt-5 px-8 py-3 min-h-12 disabled:opacity-40 font-value tracking-[0.16em] text-base"
          >
            {invalid.length > 0
              ? `Fix ${invalid.length} wager${invalid.length > 1 ? "s" : ""} to reveal`
              : "Lock wagers & reveal clue"}
          </button>
        </div>
      ) : (
        <>
          <div className="clue-flip j-clue-card is-final mt-4 rounded-2xl p-5 sm:p-8">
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
              <div className="answer-in font-display text-xl md:text-2xl mt-2 text-gold break-words [overflow-wrap:anywhere]" aria-live="polite">
                {clue.answer}
              </div>
            )}
          </div>
          {answerVisible && source && (
            <div>
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                data-testid="clue-source"
                className="mt-2 inline-flex min-h-11 items-center gap-1 px-2 text-xs font-semibold text-gold underline decoration-gold/40 underline-offset-2 hover:text-gold-hi"
              >
                Wikipedia: {source.title} ↗
              </a>
            </div>
          )}

          {autoHost && (
            <div className="mt-4 rounded-xl border border-gold/30 bg-gold/10 px-3 py-2 text-sm text-white/90" role="status" aria-live="polite">
              {autoDone ? (
                <>All answers are locked in — here are the results.</>
              ) : (
                <>
                  <span className="font-value tracking-[0.18em] text-gold">PLAYER {autoTurn + 1} OF {players.length}</span>
                  <span className="mx-2 text-white/40" aria-hidden="true">·</span>
                  <span className="font-semibold">{players[autoTurn]?.name}</span>, your answer — hidden from the room.
                </>
              )}
            </div>
          )}

          <div className="mt-3 grid gap-2 text-left">
            {players.map((p, i) => {
              const w = clampWager(parsed[p.id] ?? 0, maxes[p.id]);
              const rawRes = results[p.id];
              // Auto mode withholds every verdict until the whole room has locked in.
              const res = autoHost && !autoDone ? undefined : rawRes;
              const after = res ? applyScore(p.score, w, res === "correct") : null;
              const isActive = autoHost && !autoDone && i === autoTurn;
              const isLockedIn = autoHost && !autoDone && i < autoTurn;
              const isWaiting = autoHost && !autoDone && i > autoTurn;
              return (
                <div
                  key={p.id}
                  className={`rounded-xl border px-3 py-3 sm:px-4 transition-colors ${
                    res === "correct"
                      ? "border-emerald-400/70 bg-emerald-950/30"
                      : res === "wrong"
                        ? "border-red-400/70 bg-red-950/30"
                        : isActive
                          ? "border-gold/60 bg-gold/[0.07]"
                          : "border-white/10 bg-white/5"
                  } ${isWaiting ? "opacity-55" : ""}`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="text-left min-w-0 flex-1">
                      <div className="font-semibold flex items-center gap-2 flex-wrap">
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ background: p.color }} aria-hidden="true" />
                        {p.name}
                        {isLockedIn && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-emerald-200">
                            <IconCheck size={11} /> LOCKED IN
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-white/75">
                        Wager {formatMoney(w)} · started {formatMoney(p.score)}
                      </div>
                    </div>
                    {autoHost ? (
                      res ? null : isActive ? (
                        <div className="w-full sm:w-[27rem] shrink-0">
                          <MaskedAnswer
                            value={finalAnswers[p.id] ?? ""}
                            onChange={(v) => setFinalAnswers((a) => ({ ...a, [p.id]: v }))}
                            onSubmit={(v) => submitFinal(p, v)}
                            testId={`final-answer-${i}`}
                          />
                        </div>
                      ) : isWaiting ? (
                        <div className="text-xs text-white/60 sm:text-right">Up next — answer stays hidden</div>
                      ) : null
                    ) : (
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          type="button"
                          aria-label={`Mark ${p.name} correct`}
                          aria-pressed={res === "correct"}
                          onClick={() => { setResults({ ...results, [p.id]: "correct" }); sfx.correct(); }}
                          data-testid={`final-correct-${i}`}
                          className={`min-h-11 px-4 font-bold inline-flex items-center gap-1.5 ${
                            res === "correct" ? "j-btn-correct" : "rounded-xl bg-white/10 border border-white/20 hover:bg-white/15"
                          }`}
                        >
                          <IconCheck size={16} /> Correct
                        </button>
                        <button
                          type="button"
                          aria-label={`Mark ${p.name} wrong`}
                          aria-pressed={res === "wrong"}
                          onClick={() => { setResults({ ...results, [p.id]: "wrong" }); sfx.wrong(); }}
                          data-testid={`final-wrong-${i}`}
                          className={`min-h-11 px-4 font-bold inline-flex items-center gap-1.5 ${
                            res === "wrong" ? "j-btn-wrong" : "rounded-xl bg-white/10 border border-white/20 hover:bg-white/15"
                          }`}
                        >
                          <IconCross size={16} /> Wrong
                        </button>
                      </div>
                    )}
                  </div>
                  {autoHost && res && autoLines[p.id] && (
                    <div className="mt-1.5 text-left text-sm text-white/85" aria-live="polite">
                      {autoLines[p.id]}
                      {res === "wrong" ? ` The answer was: ${clue.answer}` : ""}
                    </div>
                  )}
                  {res && after !== null && (
                    <div
                      className={`answer-in mt-2 inline-flex items-center gap-2 text-left font-value tracking-wider text-sm sm:text-base font-semibold ${
                        res === "correct" ? "text-emerald-200" : "text-red-200"
                      }`}
                      aria-live="polite"
                    >
                      <span>{res === "correct" ? "CORRECT" : "WRONG"}</span>
                      <span className="tabular-nums">{formatDelta(res === "correct" ? w : -w)} → {formatMoney(after)}</span>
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
            className="j-btn-primary mt-5 px-8 py-3 min-h-12 disabled:opacity-40 font-value tracking-[0.16em] text-base"
          >
            {allMarked
              ? "Crown winner"
              : autoHost
                ? `Waiting on ${players.length - autoTurn} more answer${players.length - autoTurn === 1 ? "" : "s"}`
                : `Mark ${players.length - markedCount} more to crown`}
          </button>
        </>
      )}
    </div>
  );
}
