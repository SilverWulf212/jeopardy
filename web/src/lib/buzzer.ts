import { useEffect, useRef } from "react";
import type { Player } from "./types";
import { keyLabelFor } from "./types";

/** Assignable keyboard buzzers: first-press-wins with per-clue lockout. Scoped to mounted components. */
export function useBuzzers(opts: {
  enabled: boolean;
  players: Player[];
  lockedOut: Set<string>;
  onBuzz: (playerId: string) => void;
}) {
  const ref = useRef(opts);
  ref.current = opts;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const st = ref.current;
      if (!st.enabled) return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const p = st.players.find((x) => x.key === e.code);
      if (!p || st.lockedOut.has(p.id)) return;
      e.preventDefault();
      st.onBuzz(p.id);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}

const MODIFIER_CODES = new Set([
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "MetaLeft", "MetaRight", "CapsLock", "Tab", "Escape", "ContextMenu", "OSLeft", "OSRight",
]);

export function isBindableKey(code: string): boolean {
  if (!code || MODIFIER_CODES.has(code)) return false;
  if (/^F\d{1,2}$/.test(code)) return false;
  return true;
}

export type KeyCapture = { code: string; label: string } | null;

/**
 * Listen for the next bindable key. Escape resolves null (cancel).
 * Returns a cleanup function so an unmounted screen never leaves a listener behind.
 */
export function listenForKey(onKey: (k: KeyCapture) => void): () => void {
  const handler = (e: KeyboardEvent) => {
    if (e.repeat) return;
    if (e.code === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onKey(null);
      return;
    }
    if (!isBindableKey(e.code)) return;
    e.preventDefault();
    e.stopPropagation();
    onKey({ code: e.code, label: keyLabelFor(e.code, e.key) });
  };
  window.addEventListener("keydown", handler, true);
  return () => window.removeEventListener("keydown", handler, true);
}
