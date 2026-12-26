import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import QRCode from "qrcode";
import { adminToken, api, ApiError } from "../lib/api";
import type { BoardFull, Round } from "../lib/types";
import { categoriesForRound, cluesFor, formatMoney } from "../lib/game";
import { hostKeyUrl, hostRoundLabel } from "../lib/hostKey";
import { clueSource } from "../lib/clueSources";
import { IconCheck, IconClose, IconLock } from "./icons";

const ROUND_ORDER: Round[] = ["jeopardy", "double", "final"];

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function HostKeyPage({ boardId }: { boardId: string }) {
  const unlockKey = `j-host-unlocked-${boardId}`;
  const [unlocked, setUnlocked] = useState(() => {
    try { return sessionStorage.getItem(unlockKey) === "1"; } catch { return false; }
  });
  const [entered, setEntered] = useState("");
  const [pinError, setPinError] = useState("");
  const [board, setBoard] = useState<BoardFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [round, setRound] = useState<Round>("jeopardy");
  const [lockState, setLockState] = useState<"checking" | "open" | "locked" | "error">("checking");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const justUnlocked = useRef(false);

  const locked = lockState === "locked";

  // Fail closed: ask the server whether this board's answer key has a PIN, and never fetch
  // or render the board until the server confirms the key is open (or the PIN unlocks it).
  useEffect(() => {
    let alive = true;
    if (unlocked) { setLockState("open"); return; }
    setLockState("checking");
    api.hostLockStatus(boardId)
      .then((r) => { if (alive) setLockState(r.locked ? "locked" : "open"); })
      .catch(() => { if (alive) setLockState("error"); });
    return () => { alive = false; };
  }, [boardId, unlocked, attempt]);

  useEffect(() => {
    try { setUnlocked(sessionStorage.getItem(unlockKey) === "1"); } catch { setUnlocked(false); }
    setEntered("");
    setPinError("");
  }, [unlockKey]);

  // After a PIN unlock, move focus from the gate to the answer-key title.
  useEffect(() => {
    if (justUnlocked.current && lockState === "open" && board) {
      justUnlocked.current = false;
      titleRef.current?.focus({ preventScroll: true });
    }
  }, [lockState, board]);

  useEffect(() => {
    if (lockState !== "open") return;
    if (!boardId) {
      setBoard(null);
      setError("No board selected.");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    api.board(boardId)
      .then((b) => {
        if (cancelled) return;
        setBoard(b);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Couldn't load this answer key. Check the API is running, then retry.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [boardId, lockState, attempt]);

  const rounds = useMemo(
    () => (board ? ROUND_ORDER.filter((r) => categoriesForRound(board, r).length > 0) : []),
    [board]
  );

  useEffect(() => {
    if (!rounds.length) return;
    setRound((prev) => (rounds.includes(prev) ? prev : rounds[0]));
  }, [rounds]);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    const pin = entered.trim();
    if (!pin) { setPinError("Enter the host PIN."); return; }
    try {
      const res = await api.unlockHost(boardId, pin);
      if (res.ok) {
        try { sessionStorage.setItem(unlockKey, "1"); } catch { /* private mode */ }
        justUnlocked.current = true;
        setUnlocked(true);
        setPinError("");
        setEntered("");
      } else {
        setPinError("Wrong PIN.");
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setPinError(err.status === 429 ? "Too many attempts — wait a minute and try again." : err.message);
      } else {
        setPinError("Couldn't check the PIN — is the API running?");
      }
    }
  };

  if (lockState === "error") {
    return (
      <main className="min-h-[100dvh] w-full overflow-x-hidden px-3 py-4 sm:px-5 sm:py-6">
        <div className="mx-auto w-full max-w-md">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-value text-xs tracking-[0.3em] text-gold">
              <IconLock size={14} /> HOST ANSWER KEY
            </span>
            <a href="/" className="ml-auto j-btn-ghost min-h-11 px-3 py-2 text-xs">Back to game</a>
          </div>
          <div className="mt-6 rounded-2xl border border-red-400/40 bg-red-950/30 p-4 sm:p-5" role="alert">
            <h1 className="font-display text-xl sm:text-2xl font-bold break-words">Couldn't check the host lock</h1>
            <p className="mt-1.5 text-sm text-white/80">
              The answer key stayed closed to be safe. Check your connection, then retry.
            </p>
            <button
              type="button"
              data-testid="host-lock-retry"
              onClick={() => setAttempt((n) => n + 1)}
              className="j-btn-primary mt-3 w-full min-h-12 px-4 py-3 text-base"
            >
              Retry
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (locked) {
    return (
      <main className="min-h-[100dvh] w-full overflow-x-hidden px-3 py-4 sm:px-5 sm:py-6">
        <div className="mx-auto w-full max-w-md">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-value text-xs tracking-[0.3em] text-gold">
              <IconLock size={14} /> HOST ANSWER KEY
            </span>
            <a href="/" className="ml-auto j-btn-ghost min-h-11 px-3 py-2 text-xs">Back to game</a>
          </div>
          <form
            onSubmit={unlock}
            className="mt-6 rounded-2xl border border-gold/30 bg-white/[0.04] p-4 sm:p-5"
            aria-labelledby="host-lock-title"
          >
            <h1 id="host-lock-title" className="font-display text-xl sm:text-2xl font-bold text-gold break-words">
              Host lock — enter the host PIN
            </h1>
            <p className="mt-1.5 text-sm text-white/75">
              Casual lock: keeps phones that scan the QR from opening the key without the PIN. A technical player could still call the public API directly.
            </p>
            <label htmlFor="host-pin-input" className="mt-4 block text-xs font-semibold uppercase tracking-wider text-white/70">
              Host PIN
            </label>
            <input
              id="host-pin-input"
              data-testid="host-pin-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              maxLength={8}
              autoFocus
              value={entered}
              onChange={(e) => {
                setEntered(e.target.value.replace(/\D/g, "").slice(0, 8));
                if (pinError) setPinError("");
              }}
              className="mt-1 w-full min-h-12 rounded-xl border border-white/20 bg-black/30 px-3 py-2 text-lg tracking-[0.35em] text-white focus:border-gold"
              aria-invalid={pinError ? true : undefined}
              aria-describedby={pinError ? "host-pin-error" : undefined}
            />
            {pinError && (
              <p id="host-pin-error" role="alert" className="mt-2 text-sm font-semibold text-red-300">{pinError}</p>
            )}
            <button
              type="submit"
              data-testid="host-pin-unlock"
              className="j-btn-primary mt-3 w-full min-h-12 px-4 py-3 text-base"
            >
              Unlock
            </button>
          </form>
        </div>
      </main>
    );
  }

  const activeCats = board && rounds.includes(round) ? categoriesForRound(board, round) : [];

  return (
    <main data-testid="host-key-page" className="min-h-[100dvh] w-full overflow-x-hidden px-3 py-4 sm:px-5 sm:py-6">
      <div className="mx-auto w-full max-w-2xl">
        <header>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-value text-xs tracking-[0.3em] text-gold">
              <IconLock size={14} /> HOST ANSWER KEY
            </span>
            <a href="/" className="ml-auto j-btn-ghost min-h-11 px-3 py-2 text-xs">Back to game</a>
          </div>
          <h1 ref={titleRef} tabIndex={-1} className="mt-2 font-display font-extrabold text-2xl sm:text-3xl text-gold break-words outline-none">
            {board?.name ?? "Answer key"}
          </h1>
          <div
            role="note"
            className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300/40 bg-amber-400/10 px-3 py-2.5 text-sm text-amber-100"
          >
            <IconLock size={16} className="mt-0.5 shrink-0 text-amber-300" />
            <span>Host only — keep this screen away from players.</span>
          </div>
          {lockState === "open" && (
            <p className="mt-2 text-xs leading-relaxed text-white/70">
              Tip: set a host PIN in Setup on the game screen to keep players out.
            </p>
          )}
        </header>

        {loading && (
          <div className="mt-4 flex flex-col gap-2" aria-busy="true">
            <div className="skeleton h-11 w-full rounded-xl" />
            <div className="skeleton h-16 w-full rounded-2xl" />
            <div className="skeleton h-16 w-full rounded-2xl" />
            <div className="skeleton h-16 w-full rounded-2xl" />
            <span className="sr-only">Loading answer key…</span>
          </div>
        )}

        {!loading && error && (
          <div
            className="mt-4 rounded-xl border border-red-400/50 bg-red-950/40 p-4 text-sm text-red-100"
            role="alert"
          >
            <p>{error}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className="j-btn-primary min-h-11 px-4 py-2 text-sm"
              >
                Retry
              </button>
              <a href="/" className="j-btn-ghost min-h-11 px-4 py-2 text-sm">Back to game</a>
            </div>
          </div>
        )}

        {!loading && !error && board && (
          <>
            {rounds.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Rounds">
                {rounds.map((r) => {
                  const selected = r === round;
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setRound(r)}
                      className={`min-h-11 rounded-xl border px-3 py-2 font-value text-sm font-bold tracking-wider transition-colors ${
                        selected
                          ? "border-gold bg-gold text-black"
                          : "border-white/20 bg-white/10 text-white hover:bg-white/15"
                      }`}
                    >
                      {hostRoundLabel(r)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-4 text-sm text-white/75">
                This board has no categories yet.
              </p>
            )}

            {rounds.length > 0 && activeCats.length === 0 && (
              <p className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-4 text-sm text-white/75">
                No categories in this round.
              </p>
            )}

            <div className="mt-4 flex flex-col gap-3">
              {activeCats.map((cat) => {
                const clues = cluesFor(board, cat.id, round);
                return (
                  <section
                    key={cat.id}
                    aria-labelledby={`host-cat-${cat.id}`}
                    className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.04] p-3 sm:p-4"
                  >
                    <h2
                      id={`host-cat-${cat.id}`}
                      className="break-words font-value text-sm font-bold tracking-widest text-gold sm:text-base"
                    >
                      {cat.title}
                    </h2>
                    {clues.length === 0 ? (
                      <p className="mt-2 text-sm text-white/70">No clues in this category.</p>
                    ) : (
                      <div className="mt-2 flex flex-col gap-2">
                        {clues.map((clue) => {
                          const valueLabel = round === "final" && clue.value === 0
                            ? "Final"
                            : formatMoney(clue.value);
                          const src = clueSource(clue.question);
                          return (
                            <details
                              key={clue.id}
                              data-testid={`host-clue-${clue.id}`}
                              className="group min-w-0 rounded-xl border border-white/10 bg-black/30 open:border-gold/40"
                            >
                              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
                                <span className="shrink-0 font-value font-bold tracking-wide text-gold">
                                  {valueLabel}
                                </span>
                                {clue.daily_double && (
                                  <span className="shrink-0 rounded bg-gold px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">
                                    Daily Double
                                  </span>
                                )}
                                <span className="ml-auto shrink-0 text-xs text-white/60 group-open:hidden">
                                  Show answer
                                </span>
                                <span className="ml-auto hidden shrink-0 text-xs text-white/60 group-open:inline">
                                  Hide answer
                                </span>
                              </summary>
                              <div className="border-t border-white/10 px-3 py-3">
                                <p className="break-words text-lg leading-snug text-white">{clue.question}</p>
                                <div className="mt-3 break-words rounded-lg border border-gold/50 bg-gold/10 px-3 py-2.5 text-base font-semibold text-gold-hi">
                                  ANSWER — {clue.answer}
                                </div>
                                {src && (
                                  <a
                                    href={src.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    data-testid="clue-source"
                                    className="mt-1 inline-flex min-h-11 items-center gap-1 px-1 text-xs font-semibold text-gold underline decoration-gold/40 underline-offset-2 hover:text-gold-hi break-words"
                                  >
                                    Wikipedia: {src.title} ↗
                                  </a>
                                )}
                              </div>
                            </details>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export function HostKeyDialog({
  boardId, boardName, onClose,
}: { boardId: string; boardName?: string; onClose: () => void }) {
  const url = hostKeyUrl(boardId);
  const [qr, setQr] = useState("");
  const [qrError, setQrError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const copyTimer = useRef<number | null>(null);
  const [hasPin, setHasPin] = useState(false);
  useEffect(() => {
    let alive = true;
    api.hostLockStatus(boardId)
      .then((r) => { if (alive) setHasPin(r.locked); })
      .catch(() => {});
    return () => { alive = false; };
  }, [boardId]);

  useEffect(() => {
    let cancelled = false;
    setQr("");
    setQrError(false);
    QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#01022b", light: "#ffffff" },
    })
      .then((data) => { if (!cancelled) setQr(data); })
      .catch(() => { if (!cancelled) setQrError(true); });
    return () => { cancelled = true; };
  }, [url]);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      if (e.key === "Tab" && boxRef.current) {
        const els = boxRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (!els.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  const copy = async () => {
    const ok = await copyText(url);
    if (ok) {
      setCopied(true);
      setCopyError("");
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } else {
      setCopyError("Couldn't copy automatically — long-press the link to copy it.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="host-key-dialog-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={boxRef}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/15 bg-stage-ink p-4 shadow-2xl sm:p-5"
      >
        <div className="flex items-center gap-3">
          <h2 id="host-key-dialog-title" className="font-value text-base tracking-widest text-gold sm:text-lg">
            Host key on your phone
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close host key"
            className="tap44 ml-auto rounded-lg border border-white/20 bg-white/10 hover:bg-white/15"
          >
            <IconClose size={18} />
          </button>
        </div>
        {boardName && (
          <p className="mt-1 break-words text-sm text-white/75">{boardName}</p>
        )}

        <div className="mt-3 rounded-xl bg-white p-3">
          {qr ? (
            <img
              src={qr}
              alt="QR code: open the host answer key on your phone"
              width={220}
              height={220}
              data-testid="host-key-qr"
              className="mx-auto block h-auto w-full max-w-[220px]"
            />
          ) : (
            <div className="flex h-[220px] max-h-[50vw] w-full items-center justify-center rounded-lg bg-stage-ink/5 px-3 text-center text-xs font-semibold text-stage-ink">
              {qrError ? "Couldn't generate the QR code — copy the link instead." : "Generating QR…"}
            </div>
          )}
        </div>

        <p className="mt-2 break-all rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 font-mono text-xs text-white/80">
          {url}
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { void copy(); }}
            className="j-btn-primary min-h-11 flex-1 px-4 py-2 text-sm"
          >
            {copied ? <><IconCheck size={15} /> Copied</> : "Copy link"}
          </button>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="j-btn-ghost min-h-11 flex-1 px-4 py-2 text-sm"
          >
            Open host key
          </a>
        </div>
        {copyError && <p role="alert" className="mt-2 text-xs text-red-300">{copyError}</p>}

        {hasPin ? (
          <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-emerald-200">
            <IconCheck size={14} className="mt-0.5 shrink-0" />
            <span>
              Casual lock on — phones that scan the QR must enter the PIN once before showing answers.
              (A technical player could still query the public API.)
            </span>
          </p>
        ) : (
          <p className="mt-3 text-xs leading-relaxed text-amber-200">
            No PIN set — anyone with the link can open the answers. Add one in Setup for a casual lock.
          </p>
        )}
      </div>
    </div>
  );
}

const GUIDE_STEPS = [
  "Start the game on this TV or laptop.",
  "Scan the QR with your phone (or open the link) — that screen is your private answer key.",
  "Read each clue aloud from this screen; check the answer on your phone.",
  "Mark ✓ or ✗ on this screen (or press C / X). Keep answers off the big screen until you click Reveal answer.",
];

export function SingleScreenHostGuide({
  boardId, boardName,
}: { boardId: string | null; boardName?: string }) {
  const url = boardId ? hostKeyUrl(boardId) : "";
  const [pin, setPin] = useState("");
  const [pinState, setPinState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [pinMsg, setPinMsg] = useState("");
  const [adminTok, setAdminTok] = useState(() => adminToken.get());
  const [qr, setQr] = useState("");
  const [qrError, setQrError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!url) {
      setQr("");
      setQrError(false);
      return;
    }
    let cancelled = false;
    setQr("");
    setQrError(false);
    QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#01022b", light: "#ffffff" },
    })
      .then((data) => { if (!cancelled) setQr(data); })
      .catch(() => { if (!cancelled) setQrError(true); });
    return () => { cancelled = true; };
  }, [url]);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => { setPin(""); setPinState("idle"); setPinMsg(""); }, [boardId]);

  const savePin = async () => {
    if (!boardId) return;
    const next = pin.trim();
    if (next !== "" && !/^\d{4,8}$/.test(next)) {
      setPinState("error");
      setPinMsg("Use 4–8 digits, or leave blank for no PIN.");
      return;
    }
    setPinState("saving");
    const tok = adminTok.trim();
    if (tok && tok !== adminToken.get()) adminToken.set(tok);
    try {
      const res = await api.setHostLock(boardId, next);
      setPinState("saved");
      setPinMsg(res.locked ? "PIN saved — enter it once on your phone." : "PIN cleared — anyone with the link can open the key.");
    } catch (err) {
      setPinState("error");
      if (err instanceof ApiError && err.status === 401) {
        setPinMsg("Admin token required to change the host PIN.");
      } else {
        setPinMsg("Couldn't save the PIN. Check the API and retry.");
      }
    }
  };

  const copy = async () => {
    if (!url) return;
    const ok = await copyText(url);
    if (ok) {
      setCopied(true);
      setCopyError("");
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } else {
      setCopyError("Couldn't copy automatically — long-press the link.");
    }
  };

  return (
    <section
      aria-labelledby="single-screen-title"
      className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 md:p-5"
    >
      <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
        <div className="min-w-0">
          <h2 id="single-screen-title" className="font-value text-base font-bold tracking-widest text-gold sm:text-lg">
            PLAYING FROM ONE SCREEN?
          </h2>
          <ol className="mt-3 flex flex-col gap-2">
            {GUIDE_STEPS.map((step, i) => (
              <li key={i} className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-black/25 p-2.5">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gold font-value text-sm font-bold text-black">
                  {i + 1}
                </span>
                <span className="min-w-0 text-sm leading-snug text-white/85 break-words">{step}</span>
              </li>
            ))}
          </ol>

          <form
            className="mt-4"
            onSubmit={(e) => { e.preventDefault(); void savePin(); }}
          >
            <label htmlFor="host-pin-admin" className="block text-xs font-semibold uppercase tracking-wider text-white/75">
              Admin token
            </label>
            <input
              id="host-pin-admin"
              data-testid="host-pin-admin"
              type="password"
              autoComplete="off"
              placeholder="Needed to set or clear the PIN"
              value={adminTok}
              onChange={(e) => setAdminTok(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); document.getElementById("host-pin-setup")?.focus(); } }}
              className="mt-1 w-full min-h-11 max-w-xs rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm text-white focus:border-gold"
            />
            <label htmlFor="host-pin-setup" className="mt-3 block text-xs font-semibold uppercase tracking-wider text-white/75">
              Host PIN
            </label>
            <input
              id="host-pin-setup"
              data-testid="host-pin-setup"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              maxLength={8}
              placeholder="Optional 4–8 digit PIN"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, "").slice(0, 8));
                if (pinState !== "idle") { setPinState("idle"); setPinMsg(""); }
              }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void savePin(); } }}
              className="mt-1 w-full min-h-11 max-w-xs rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm tracking-widest text-white focus:border-gold"
            />
            <div className="mt-1.5 flex items-center gap-2 flex-wrap">
              <button
                type="submit"
                data-testid="host-pin-save"
                disabled={pinState === "saving"}
                className="min-h-11 px-3 py-1.5 rounded-lg bg-white/10 border border-white/20 text-xs font-semibold hover:bg-white/15 disabled:opacity-40"
              >
                {pinState === "saving" ? "Saving…" : pin ? "Save PIN" : "Clear PIN"}
              </button>
              {pinMsg && (
                <span
                  data-testid="host-pin-msg"
                  role="status"
                  className={`text-xs ${pinState === "error" ? "text-amber-200" : "text-emerald-200"}`}
                >
                  {pinMsg}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-white/70">
              Optional 4–8 digits, stored hashed on the server. Your phone asks for it once, then remembers it for the session — a casual lock that keeps scanning phones out. (A technical player could still query the public API.) Changing the PIN needs the admin token (same one as Manage).
            </p>
          </form>

          <p className="mt-3 text-xs leading-relaxed text-white/70">
            Shortcuts: R reveal · C correct · X wrong · N no one · Space arm · Esc close
          </p>
        </div>

        <div className="min-w-0">
          {!boardId ? (
            <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-dashed border-white/15 bg-black/20 p-4 text-center text-sm text-white/70">
              Pick a board to get your host link.
            </div>
          ) : (
            <div className="rounded-xl bg-white p-3 text-center shadow-lg">
              {qr ? (
                <img
                  src={qr}
                  alt="QR code: open the host answer key on your phone"
                  width={220}
                  height={220}
                  data-testid="host-qr"
                  className="mx-auto block h-auto w-full max-w-[220px]"
                />
              ) : (
                <div className="mx-auto flex aspect-square w-full max-w-[220px] items-center justify-center rounded-lg bg-stage-ink/5 px-3 text-center text-xs font-semibold text-stage-ink">
                  {qrError ? "Couldn't generate QR — copy the link instead." : "Generating QR…"}
                </div>
              )}
              <p
                data-testid="host-url"
                title={url}
                className="mt-2 truncate font-mono text-xs text-stage-ink"
              >
                {url}
              </p>
              <button
                type="button"
                onClick={() => { void copy(); }}
                className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-stage px-3 py-2 text-xs font-bold text-white hover:brightness-110"
              >
                {copied ? <><IconCheck size={14} /> Copied</> : "Copy link"}
              </button>
              {copyError && <p role="alert" className="mt-1 text-xs text-red-600">{copyError}</p>}
              {boardName && (
                <p className="mt-2 truncate text-[11px] text-stage-ink/70" title={boardName}>{boardName}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
