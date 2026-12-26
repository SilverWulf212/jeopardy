import { useEffect, useRef } from "react";
import { IconCheck, IconClose, IconPlay } from "./icons";

const STEPS = [
  { n: 1, title: "Set the players", body: "Add 1–4 players, pick a color, and give each a different buzzer key. Solo? Use Auto host." },
  { n: 2, title: "Pick a board", body: "Choose a game set below, then press Start Game." },
  { n: 3, title: "Play the clue", body: "Pick a dollar tile, read it aloud, let players buzz — then mark ✓ or ✗." },
];

export function HowToPlaySteps() {
  return (
    <ol className="mt-3 grid gap-2 sm:grid-cols-3">
      {STEPS.map((s) => (
        <li key={s.n} className="rounded-xl border border-white/10 bg-black/25 p-3 text-left">
          <div className="flex items-center gap-2">
            <span className="font-value text-sm font-bold text-black bg-gold rounded-md w-6 h-6 inline-flex items-center justify-center shrink-0">
              {s.n}
            </span>
            <span className="font-semibold text-sm text-white">{s.title}</span>
          </div>
          <p className="text-[13px] leading-snug text-white/75 mt-1.5">{s.body}</p>
        </li>
      ))}
    </ol>
  );
}

export function HowToPlayRules() {
  return (
    <div className="grid gap-3 sm:grid-cols-2 text-sm text-white/80 leading-relaxed">
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">Buzzers &amp; steals</h3>
        <p className="mt-1">
          Each player needs a different key. The first press wins the buzz. A wrong answer deducts
          the clue value and locks that player out — everyone else can still steal.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">Reading &amp; scoring</h3>
        <p className="mt-1">
          Read the clue aloud. Buzzers arm after about a second. The host marks <strong className="text-emerald-300">Correct</strong> to
          add the value or <strong className="text-red-300">Wrong</strong> to subtract it. Nobody got it?
          Press <em>No one answered</em> — no score change.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">Daily Double</h3>
        <p className="mt-1">
          Choose the player, set their wager (up to their score or the round maximum, whichever is
          greater), and only that player answers.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">Final Jeopardy</h3>
        <p className="mt-1">
          Enter every wager, reveal the clue, mark each player ✓ or ✗, then crown the winner.
          A player can wager up to their score (or the max clue if they are at or below $0).
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">No host? Auto host</h3>
        <p className="mt-1">
          Pick <strong className="text-white">Auto host</strong> in Setup and the game runs itself: it reads each clue,
          opens the buzzers, judges typed answers (or spoken answers with a mic when voice is on), and handles steals,
          Daily Double and Final Jeopardy. Works solo or with 2–4 players.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">Host keyboard shortcuts</h3>
        <p className="mt-1">
          In a clue: <kbd className="j-kbd">R</kbd> reveal/hide answer · <kbd className="j-kbd">C</kbd> correct ·{" "}
          <kbd className="j-kbd">X</kbd> wrong · <kbd className="j-kbd">N</kbd> burn clue ·{" "}
          <kbd className="j-kbd">Space</kbd> arm buzzers · <kbd className="j-kbd">Esc</kbd> close.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-white text-[13px] uppercase tracking-wider">Touch &amp; sound</h3>
        <p className="mt-1">
          No keyboard? Tap the on-screen buzz and ✓/✗ buttons. Sound effects can be muted from the
          top bar; scores can be corrected any time with “Adjust scores”.
        </p>
      </div>
    </div>
  );
}

export function HowToPlayPanel() {
  return (
    <section
      aria-labelledby="howto-title"
      className="mb-5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 md:p-5 text-left"
    >
      <div className="grid gap-4 lg:grid-cols-[1.08fr_0.92fr] lg:items-center">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-gold text-black font-value font-bold text-xs tracking-widest px-2 py-1">
              <IconPlay size={12} /> HOW TO PLAY
            </span>
            <span className="text-white/70 text-xs">30-second video + quick rules</span>
          </div>
          <h2 id="howto-title" className="sr-only">How to play Jeopardy</h2>
          <HowToPlaySteps />
          <details className="mt-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm open:pb-3">
            <summary className="cursor-pointer font-semibold text-white py-1">
              Full rules, host controls &amp; keyboard shortcuts
            </summary>
            <div className="mt-2"><HowToPlayRules /></div>
          </details>
        </div>
        <figure className="m-0">
          <div className="overflow-hidden rounded-xl border border-white/15 bg-black aspect-video shadow-lg">
            <video
              className="w-full h-full object-cover"
              controls
              playsInline
              preload="metadata"
              poster="/media/how-to-play-poster.jpg"
              aria-label="30-second video: how to play Jeopardy"
              data-testid="howto-video"
            >
              <source src="/media/how-to-play.mp4" type="video/mp4" />
              <track kind="captions" src="/media/how-to-play.vtt" srcLang="en" label="English" default />
              Your browser cannot play the how-to-play video. The written rules are above.
            </video>
          </div>
          <figcaption className="mt-1.5 text-xs text-white/70 text-center">
            Watch: a 30-second tour of setup, buzzing, steals, Daily Double and Final Jeopardy.
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      if (e.key === "Tab" && boxRef.current) {
        const els = boxRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'
        );
        if (!els.length) return;
        const first = els[0], last = els[els.length - 1];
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

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/75 p-3 sm:p-6 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={boxRef}
        className="w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl border border-white/15 bg-stage-ink p-5 shadow-2xl"
      >
        <div className="flex items-center gap-3">
          <h2 id="help-title" className="font-value tracking-widest text-gold text-lg">HOW TO PLAY</h2>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Close help"
            className="ml-auto tap44 rounded-lg bg-white/10 border border-white/20 hover:bg-white/15"
          >
            <IconClose />
          </button>
        </div>
        <HowToPlaySteps />
        <div className="mt-4"><HowToPlayRules /></div>
        <div className="mt-4 flex items-center gap-2 text-xs text-white/70">
          <IconCheck size={14} className="text-emerald-300" /> Tip: keep keys far apart (A / F / L / Enter).
        </div>
      </div>
    </div>
  );
}
