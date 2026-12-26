import { useEffect, useMemo, useState } from "react";
import { api, adminToken, ApiError, type BoardPayload } from "../lib/api";
import type { BoardSummary, Category, Clue, Round } from "../lib/types";
import { keyLabelFor } from "../lib/types";
import { IconClose, IconLock, IconLockOpen, IconSearch } from "./icons";

type Slot = Round;
type Confirm =
  | { kind: "category"; id: string; title: string; count: number }
  | { kind: "clue"; id: string; value: number }
  | { kind: "board"; id: string; name: string };

const emptyClueForm = (round: Round = "jeopardy") => ({
  round,
  value: round === "jeopardy" ? 200 : round === "double" ? 400 : 0,
  question: "",
  answer: "",
  daily_double: false,
});

function describeError(e: unknown): { text: string; auth?: boolean } {
  if (e instanceof ApiError) {
    if (e.status === 401) {
      return { text: "Admin token missing or wrong. Enter it under Admin access and retry.", auth: true };
    }
    if (e.status === 409) return { text: "That name already exists. Pick another." };
    if (e.status === 400) {
      const details = Array.isArray(e.details)
        ? e.details.map((d: any) => d?.message ?? "").filter(Boolean).join("; ")
        : "";
      return { text: `Check the form${details ? `: ${details}` : "."}` };
    }
    if (e.status === 404) return { text: "That item no longer exists. Refresh and try again." };
    return { text: `Request failed (${e.status}). ${e.message}` };
  }
  return { text: "Couldn't reach the API. Check your connection and retry." };
}

export function AdminPanel({ onChanged }: { onChanged: () => void }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [allClues, setAllClues] = useState<Clue[]>([]);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [token, setToken] = useState(() => adminToken.get());
  const [tokenDraft, setTokenDraft] = useState(() => adminToken.get());
  const [tokenOpen, setTokenOpen] = useState(() => !adminToken.get());
  const [sel, setSel] = useState<string | null>(null);
  const [clues, setClues] = useState<Clue[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  // category form (add + edit)
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", description: "", tags: "" });
  const [clueForm, setClueForm] = useState(emptyClueForm);
  const [editingClue, setEditingClue] = useState<string | null>(null);

  // board builder
  const [bName, setBName] = useState("");
  const [bDesc, setBDesc] = useState("");
  const [bTags, setBTags] = useState("");
  const [single, setSingle] = useState<string[]>([]);
  const [double, setDouble] = useState<string[]>([]);
  const [final, setFinal] = useState<string | null>(null);
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [fullFlash, setFullFlash] = useState<Slot | null>(null);

  const refresh = async () => {
    try {
      const [c, t, b] = await Promise.all([api.categories(), api.tags(), api.boards()]);
      setCats(c); setTags(t); setBoards(b);
      setAllClues(await api.clues().catch(() => []));
      setSel((prev) => (prev && c.some((x) => x.id === prev) ? prev : c[0]?.id ?? null));
      setLoadError("");
    } catch (e) {
      setLoadError(describeError(e).text);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  useEffect(() => {
    setEditingClue(null);
    setClueForm(emptyClueForm());
    if (!sel) { setClues([]); return; }
    let cancelled = false;
    api.clues(sel)
      .then((rows) => { if (!cancelled) setClues(rows); })
      .catch(() => { if (!cancelled) setClues([]); });
    return () => { cancelled = true; };
  }, [sel]);

  const run = async (fn: () => Promise<void>, successMsg?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (successMsg) setMsg({ type: "ok", text: successMsg });
    } catch (e) {
      const d = describeError(e);
      setMsg({ type: "err", text: d.text });
      if (d.auth) setTokenOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const saveToken = () => {
    const t = tokenDraft.trim();
    adminToken.set(t);
    setToken(t);
    setMsg({ type: "ok", text: t ? "Admin token saved for this tab." : "Admin token cleared." });
  };

  const counts = useMemo(() => {
    const m: Record<string, { jeopardy: number; double: number; final: number }> = {};
    for (const cl of allClues) {
      m[cl.category_id] ??= { jeopardy: 0, double: 0, final: 0 };
      m[cl.category_id][cl.round]++;
    }
    return m;
  }, [allClues]);

  const parseTags = (s: string) => [...new Set(s.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
  const q = search.trim().toLowerCase();
  const filtered = cats.filter((c) => {
    if (activeTag && !(c.tags ?? []).includes(activeTag)) return false;
    if (q && !c.title.toLowerCase().includes(q)) return false;
    return true;
  });

  const selectedCat = cats.find((c) => c.id === sel) ?? null;

  const startEditCat = (c: Category) => {
    setEditingCat(c.id);
    setForm({ title: c.title, description: c.description ?? "", tags: (c.tags ?? []).join(", ") });
    setMsg(null);
  };

  const resetCatForm = () => {
    setEditingCat(null);
    setForm({ title: "", description: "", tags: "" });
  };

  const saveCat = () => run(async () => {
    if (!form.title.trim()) return;
    const tags = parseTags(form.tags);
    if (editingCat) {
      await api.updateCategory(editingCat, form.title.trim(), form.description.trim(), tags);
      resetCatForm();
      await refresh();
      onChanged();
    } else {
      const created = await api.createCategory(form.title.trim(), form.description.trim(), tags);
      resetCatForm();
      await refresh();
      setSel(created.id);
      onChanged();
    }
  }, editingCat ? "Category updated." : "Category added.");

  const saveClue = () => run(async () => {
    if (!sel || !clueForm.question.trim() || !clueForm.answer.trim()) return;
    const payload = {
      category_id: sel,
      round: clueForm.round,
      value: clueForm.round === "final" ? clueForm.value : clueForm.value,
      question: clueForm.question.trim(),
      answer: clueForm.answer.trim(),
      daily_double: clueForm.daily_double,
    };
    if (editingClue) await api.updateClue(editingClue, payload);
    else await api.createClue(payload);
    setClueForm(emptyClueForm());
    setEditingClue(null);
    setClues(await api.clues(sel));
    setAllClues(await api.clues().catch(() => []));
    onChanged();
  }, editingClue ? "Clue updated." : "Clue added.");

  const confirmDelete = () => {
    if (!confirm) return;
    const target = confirm;
    setConfirm(null);
    void run(async () => {
      if (target.kind === "category") {
        await api.deleteCategory(target.id);
        if (sel === target.id) {
          setSel(null);
          setClues([]);
          setEditingClue(null);
          setEditingCat(null);
        }
        if (editingCat === target.id) resetCatForm();
        // Drop the deleted category from any builder slot so it can't be saved as a stale id.
        setSingle((s) => s.filter((x) => x !== target.id));
        setDouble((s) => s.filter((x) => x !== target.id));
        setFinal((f) => (f === target.id ? null : f));
        setFullFlash(null);
        await refresh();
        onChanged();
      } else if (target.kind === "clue") {
        await api.deleteClue(target.id);
        if (editingClue === target.id) {
          setEditingClue(null);
          setClueForm(emptyClueForm());
        }
        if (sel) setClues(await api.clues(sel));
        setAllClues(await api.clues().catch(() => []));
        onChanged();
      } else {
        await api.deleteBoard(target.id);
        setBoards(await api.boards());
        if (editingBoardId === target.id) resetBuilder();
        onChanged();
      }
    }, target.kind === "category" ? "Category deleted." : target.kind === "clue" ? "Clue deleted." : "Set deleted.");
  };

  // ---- board builder ----
  const usedIn = (id: string): Slot | null =>
    single.includes(id) ? "jeopardy" : double.includes(id) ? "double" : final === id ? "final" : null;

  const addTo = (slot: Slot, id: string) => {
    setFullFlash(null);
    if (usedIn(id) && usedIn(id) !== slot) return;
    if (slot === "final") {
      if (final === id) return;
      setFinal(id);
      return;
    }
    if (slot === "jeopardy") {
      if (single.includes(id)) return;
      if (single.length >= 6) { setFullFlash("jeopardy"); return; }
      setSingle([...single, id]);
    } else {
      if (double.includes(id)) return;
      if (double.length >= 6) { setFullFlash("double"); return; }
      setDouble([...double, id]);
    }
  };
  const removeFrom = (slot: Slot, id: string) => {
    setFullFlash(null);
    if (slot === "jeopardy") setSingle((s) => s.filter((x) => x !== id));
    else if (slot === "double") setDouble((s) => s.filter((x) => x !== id));
    else setFinal((f) => (f === id ? null : f));
  };
  const ready = single.length + double.length + (final ? 1 : 0);
  const complete = single.length === 6 && double.length === 6 && final !== null;

  const resetBuilder = () => {
    setBName(""); setBDesc(""); setBTags("");
    setSingle([]); setDouble([]); setFinal(null);
    setEditingBoardId(null);
    setFullFlash(null);
  };

  const saveBoard = () => run(async () => {
    if (!complete || !bName.trim()) return;
    const payload: BoardPayload = {
      name: bName.trim(), description: bDesc.trim(), tags: parseTags(bTags),
      jeopardy: single, double, final: final!,
    };
    if (editingBoardId) await api.updateBoard(editingBoardId, payload);
    else await api.createBoard(payload);
    resetBuilder();
    setBoards(await api.boards());
    setTags(await api.tags().catch(() => []));
    onChanged();
  }, editingBoardId ? "Game set updated." : "Game set saved.");

  const loadBoardIntoBuilder = async (id: string, asCopy: boolean) => {
    try {
      const full = await api.board(id);
      const byRound = (r: string) =>
        full.categories.filter((c) => (c.round ?? "jeopardy") === r).map((c) => c.id);
      setSingle(byRound("jeopardy").slice(0, 6));
      setDouble(byRound("double").slice(0, 6));
      setFinal(byRound("final")[0] ?? null);
      setBName(asCopy ? `${full.name} (copy)` : full.name);
      setBDesc(full.description ?? "");
      setBTags((full.tags ?? []).join(", "));
      setEditingBoardId(asCopy ? null : id);
      setMsg({ type: "ok", text: asCopy ? "Loaded into builder as a copy." : "Editing set — change the slots or name, then update." });
    } catch (e) {
      const d = describeError(e);
      setMsg({ type: "err", text: d.text });
      if (d.auth) setTokenOpen(true);
    }
  };

  const titleOf = (id: string) => cats.find((c) => c.id === id)?.title ?? "?";
  const clearFilters = () => { setSearch(""); setActiveTag(null); };

  if (loading) {
    return (
      <div className="p-4" aria-busy="true">
        <div className="skeleton h-20 w-full rounded-2xl" />
        <div className="skeleton h-48 w-full rounded-2xl mt-4" />
        <div className="skeleton h-64 w-full rounded-2xl mt-4" />
        <span className="sr-only">Loading question bank…</span>
      </div>
    );
  }

  const clueValueValid =
    clueForm.round === "final"
      ? Number.isInteger(clueForm.value) && clueForm.value >= 0
      : Number.isInteger(clueForm.value) && clueForm.value > 0 && clueForm.value % 200 === 0;
  const clueValueTooHigh = Number.isInteger(clueForm.value) && clueForm.value > 10000;
  const clueFormProblem = !selectedCat
    ? "Select a category to add clues."
    : !clueForm.question.trim()
      ? "Question is required."
      : !clueForm.answer.trim()
        ? "Answer is required."
        : clueValueTooHigh
          ? "Value must be 10,000 or less."
          : !clueValueValid
            ? (clueForm.round === "final" ? "Value must be 0 or more." : "Value must be a positive multiple of 200.")
            : "";
  const catFormProblem = !form.title.trim() ? "Title is required." : "";

  return (
    <div className="flex flex-col gap-4">
      <h2 className="sr-only">Manage question bank</h2>

      {/* filters + admin access */}
      <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-value tracking-widest text-gold text-sm">QUESTION BANK</span>
          <div className="relative">
            <IconSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-white/60" size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search categories…"
              aria-label="Search categories"
              className="bg-white/10 rounded-lg pl-8 pr-2 py-1.5 text-sm w-full sm:w-52 border border-white/10"
            />
          </div>
          <button
            type="button"
            onClick={() => setTokenOpen((o) => !o)}
            aria-expanded={tokenOpen}
            className={`ml-auto inline-flex items-center gap-1.5 px-3 py-2 min-h-10 rounded-lg text-xs font-semibold border ${
              token ? "bg-emerald-950/40 border-emerald-400/40 text-emerald-200" : "bg-white/10 border-white/20 text-white/80"
            }`}
          >
            {token ? <IconLockOpen size={14} /> : <IconLock size={14} />}
            Admin access {token ? "unlocked" : "locked"}
          </button>
        </div>

        {tokenOpen && (
          <div className="mt-3 rounded-xl border border-white/10 bg-black/25 p-3">
            <label htmlFor="admin-token" className="text-xs text-white/75 block">
              Admin token — required only if the server sets <code>ADMIN_TOKEN</code>.
            </label>
            <div className="flex gap-2 mt-2 flex-wrap">
              <input
                id="admin-token"
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") saveToken(); }}
                onBlur={saveToken}
                type="password"
                placeholder="Paste admin token"
                autoComplete="off"
                className="flex-1 min-w-[12rem] bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/15"
              />
              <button type="button" onClick={saveToken} className="j-btn-primary px-4 py-2 text-sm min-h-11">
                Save token
              </button>
            </div>
            <p className="text-[11px] text-white/65 mt-1.5">Kept only in this browser tab's session storage.</p>
          </div>
        )}

        <div className="flex gap-1.5 mt-3 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTag(null)}
            aria-pressed={activeTag === null}
            className={`min-h-9 px-3 py-1 rounded-full text-xs font-bold border ${
              activeTag === null ? "bg-gold text-black border-gold" : "bg-white/10 border-white/20 hover:bg-white/15"
            }`}
          >
            All ({cats.length})
          </button>
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setActiveTag(activeTag === t ? null : t)}
              aria-pressed={activeTag === t}
              className={`min-h-9 px-3 py-1 rounded-full text-xs font-bold border ${
                activeTag === t ? "bg-gold text-black border-gold" : "bg-white/10 border-white/20 hover:bg-white/15"
              }`}
            >
              #{t}
            </button>
          ))}
        </div>

        {loadError && (
          <div className="mt-3 rounded-xl border border-red-400/50 bg-red-950/40 p-3 text-sm text-red-100 flex items-center gap-2 flex-wrap" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={() => { setLoading(true); void refresh(); }} className="ml-auto j-btn-ghost px-3 py-1.5 text-xs min-h-11">
              Retry
            </button>
          </div>
        )}
        {msg && (
          <div
            role={msg.type === "err" ? "alert" : "status"}
            className={`mt-3 rounded-lg px-3 py-2 text-sm ${
              msg.type === "err" ? "bg-red-950/50 border border-red-400/40 text-red-100" : "bg-emerald-950/40 border border-emerald-400/30 text-emerald-100"
            }`}
          >
            {msg.text}
          </div>
        )}
      </div>

      {/* board builder */}
      <div className="min-w-0 rounded-2xl bg-white/5 border border-gold/30 p-4">
        <div className="flex items-center gap-3 flex-wrap">
          <h3 className="font-value tracking-widest text-gold text-sm">BOARD BUILDER</h3>
          <span className="text-xs text-white/70">
            {ready}/13 slots {complete ? "· complete set" : "· need 6 single + 6 double + 1 final"}
          </span>
          {editingBoardId && (
            <span className="text-xs px-2 py-0.5 rounded bg-gold text-black font-bold break-words max-w-full">
              Editing “{boards.find((b) => b.id === editingBoardId)?.name ?? "set"}”
            </span>
          )}
          <div className="w-full h-2 rounded bg-white/10 overflow-hidden">
            <div className="h-full bg-gold transition-all" style={{ width: `${Math.round((ready / 13) * 100)}%` }} />
          </div>
        </div>
        <div className="grid md:grid-cols-3 gap-3 mt-3">
          <SlotCol title={`SINGLE JEOPARDY (${single.length}/6)`} ids={single} slot="jeopardy"
            fullFlash={fullFlash === "jeopardy"}
            onDrop={(id) => addTo("jeopardy", id)} onRemove={(id) => removeFrom("jeopardy", id)}
            dragId={dragId} setDragId={setDragId} titleOf={titleOf} accent="#3ddad7" />
          <SlotCol title={`DOUBLE JEOPARDY (${double.length}/6)`} ids={double} slot="double"
            fullFlash={fullFlash === "double"}
            onDrop={(id) => addTo("double", id)} onRemove={(id) => removeFrom("double", id)}
            dragId={dragId} setDragId={setDragId} titleOf={titleOf} accent="#ff5470" />
          <div>
            <SlotCol title="FINAL (0/1)" ids={final ? [final] : []} slot="final" fullFlash={false}
              onDrop={(id) => addTo("final", id)} onRemove={(id) => removeFrom("final", id)}
              dragId={dragId} setDragId={setDragId} titleOf={titleOf} accent="var(--j-gold)" />
            <div className="grid grid-cols-1 gap-2 mt-3">
              <input value={bName} onChange={(e) => setBName(e.target.value)} placeholder="Set name, e.g. Marvel Universe"
                aria-label="Set name" maxLength={120} className="bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/10" />
              <input value={bDesc} onChange={(e) => setBDesc(e.target.value)} placeholder="Description"
                aria-label="Set description" maxLength={500} className="bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/10" />
              <input value={bTags} onChange={(e) => setBTags(e.target.value)} placeholder="Tags, comma separated: marvel, science"
                aria-label="Set tags" className="bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/10" />
              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void saveBoard()}
                  disabled={!complete || !bName.trim() || busy}
                  className="flex-1 py-2 px-3 rounded-lg bg-gold hover:bg-gold-hi text-black font-bold text-sm disabled:opacity-40 min-h-11"
                >
                  {editingBoardId ? "Update set" : "Save complete game set"}
                </button>
                {editingBoardId && (
                  <button type="button" onClick={resetBuilder} className="j-btn-ghost px-3 py-2 text-sm min-h-11">
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-3">
          <div className="text-xs text-white/70 mb-1.5 flex items-center gap-2 flex-wrap">
            <span>Drag a category into a column, or use the Single / Double / Final buttons.</span>
            <span className="ml-auto">Showing {filtered.length} of {cats.length} categories</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-80 overflow-auto pr-1">
            {filtered.map((c) => {
              const n = counts[c.id] ?? { jeopardy: 0, double: 0, final: 0 };
              const inSlot = usedIn(c.id);
              const sFull = single.length >= 6 && !single.includes(c.id);
              const dFull = double.length >= 6 && !double.includes(c.id);
              return (
                <div
                  key={c.id}
                  draggable={!inSlot}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", c.id); setDragId(c.id); }}
                  onDragEnd={() => setDragId(null)}
                  className={`flex flex-wrap items-center gap-1.5 bg-black/30 border border-white/10 rounded-lg px-2 py-2 text-sm ${inSlot ? "opacity-70" : "cursor-grab"}`}
                >
                  <span className="flex-1 min-w-[7rem] truncate font-semibold" title={c.title}>{c.title}</span>
                  <span className="text-[11px] text-white/60 font-mono">S{n.jeopardy} D{n.double} F{n.final}</span>
                  {inSlot ? (
                    <span className="text-[11px] px-2 py-1 rounded bg-stage border border-white/20 font-semibold">
                      in {inSlot === "jeopardy" ? "Single" : inSlot === "double" ? "Double" : "Final"}
                    </span>
                  ) : (
                    <span className="flex gap-1">
                      <button
                        type="button"
                        disabled={sFull}
                        aria-label={`Add ${c.title} to Single Jeopardy${sFull ? " (column full)" : ""}`}
                        title={sFull ? "Single Jeopardy is full (6/6)" : "Add to Single Jeopardy"}
                        onClick={() => addTo("jeopardy", c.id)}
                        className="tap44 px-2 rounded bg-white/10 border border-white/20 text-[11px] font-bold hover:bg-[#3ddad7] hover:text-black disabled:opacity-35 disabled:cursor-not-allowed"
                      >
                        Single
                      </button>
                      <button
                        type="button"
                        disabled={dFull}
                        aria-label={`Add ${c.title} to Double Jeopardy${dFull ? " (column full)" : ""}`}
                        title={dFull ? "Double Jeopardy is full (6/6)" : "Add to Double Jeopardy"}
                        onClick={() => addTo("double", c.id)}
                        className="tap44 px-2 rounded bg-white/10 border border-white/20 text-[11px] font-bold hover:bg-[#ff5470] hover:text-black disabled:opacity-35 disabled:cursor-not-allowed"
                      >
                        Double
                      </button>
                      <button
                        type="button"
                        disabled={final !== null}
                        aria-label={`Set ${c.title} as Final Jeopardy${final !== null ? " (final already chosen)" : ""}`}
                        title={final !== null ? "Remove the current Final category first" : "Set as Final Jeopardy"}
                        onClick={() => addTo("final", c.id)}
                        className="tap44 px-2 rounded bg-white/10 border border-white/20 text-[11px] font-bold hover:bg-gold hover:text-black disabled:opacity-35 disabled:cursor-not-allowed"
                      >
                        Final
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
            {!filtered.length && (
              <div className="text-white/70 text-sm col-span-full py-2">
                {cats.length ? (
                  <>No categories match your search.{" "}
                    <button type="button" onClick={clearFilters} className="underline text-gold font-semibold">Clear filters</button>
                  </>
                ) : "No categories yet — create one below."}
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          {boards.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 bg-black/30 border border-white/10 rounded-lg px-2.5 py-2 text-sm">
              <span className="font-semibold break-words min-w-0 max-w-full">{b.name}</span>
              <span className="text-[11px] text-white/60">{b.categories} cats · {b.clues} clues</span>
              {(b.tags ?? []).map((t) => <span key={t} className="text-[10px] px-1 rounded bg-white/10 text-white/75">#{t}</span>)}
              <span className="ml-auto flex items-center gap-1.5">
                <button type="button" onClick={() => void loadBoardIntoBuilder(b.id, false)} className="j-btn-ghost px-2.5 py-1.5 text-xs min-h-10">Edit</button>
                <button type="button" onClick={() => void loadBoardIntoBuilder(b.id, true)} className="j-btn-ghost px-2.5 py-1.5 text-xs min-h-10">Duplicate</button>
                <button
                  type="button"
                  onClick={() => setConfirm({ kind: "board", id: b.id, name: b.name })}
                  aria-label={`Delete set ${b.name}`}
                  className="tap44 rounded-lg text-white/70 hover:text-red-300 hover:bg-white/10"
                >
                  <IconClose size={15} />
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* categories + clues */}
      <div className="grid md:grid-cols-[300px_1fr] gap-4">
        <div className="min-w-0 rounded-2xl bg-white/5 border border-white/10 p-4">
          <h3 className="font-value tracking-widest text-gold text-sm">CATEGORIES ({filtered.length})</h3>
          <div className="flex flex-col gap-1.5 mt-3 max-h-64 md:max-h-[50vh] overflow-auto pr-1">
            {filtered.map((c) => (
              <div key={c.id} className={`rounded-lg px-2 py-1.5 border ${sel === c.id ? "bg-stage border-gold" : "bg-black/30 border-white/10"}`}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSel(c.id)}
                    aria-pressed={sel === c.id}
                    className="flex-1 text-left text-sm font-semibold truncate py-1.5"
                  >
                    {c.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditCat(c)}
                    aria-label={`Edit category ${c.title}`}
                    className="tap44 rounded-lg text-white/70 hover:text-white hover:bg-white/10 text-xs"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirm({ kind: "category", id: c.id, title: c.title, count: counts[c.id] ? counts[c.id].jeopardy + counts[c.id].double + counts[c.id].final : 0 })}
                    aria-label={`Delete category ${c.title}`}
                    className="tap44 rounded-lg text-white/60 hover:text-red-300 hover:bg-white/10"
                  >
                    <IconClose size={14} />
                  </button>
                </div>
                {!!(c.tags ?? []).length && (
                  <div className="flex gap-1 mt-0.5 flex-wrap">
                    {(c.tags ?? []).map((t) => <span key={t} className="text-[10px] px-1 rounded bg-white/10 text-white/80">#{t}</span>)}
                  </div>
                )}
              </div>
            ))}
            {!filtered.length && (
              <div className="text-white/70 text-sm py-2">
                {cats.length ? (
                  <>No categories match your search.{" "}
                    <button type="button" onClick={clearFilters} className="underline text-gold font-semibold">Clear filters</button>
                  </>
                ) : "No categories yet — add one below."}
              </div>
            )}
          </div>
          <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3 flex flex-col gap-2">
            <div className="text-xs font-bold uppercase tracking-widest text-white/80">
              {editingCat ? "Edit category" : "New category"}
            </div>
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Category title" aria-label="Category title" maxLength={120}
              className="bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/10" />
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Description (optional)" aria-label="Category description" rows={2} maxLength={500}
              className="bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/10" />
            <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })}
              placeholder="Tags: marvel, science" aria-label="Category tags"
              className="bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/10" />
            {catFormProblem && <div className="text-xs text-white/70">{catFormProblem}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void saveCat()}
                disabled={!!catFormProblem || busy}
                className="flex-1 py-2 px-3 rounded-lg bg-gold hover:bg-gold-hi text-black font-bold text-sm disabled:opacity-40 min-h-11"
              >
                {editingCat ? "Save category" : "+ Add category"}
              </button>
              {editingCat && (
                <button type="button" onClick={resetCatForm} className="j-btn-ghost px-3 py-2 text-sm min-h-11">Cancel</button>
              )}
            </div>
          </div>
        </div>

        <div className="min-w-0 rounded-2xl bg-white/5 border border-white/10 p-4">
          <h3 className="font-value tracking-widest text-gold text-sm break-words">
            CLUES {sel ? `— ${selectedCat?.title ?? ""}` : ""} ({clues.length})
          </h3>
          {selectedCat?.description && (
            <p className="text-xs text-white/70 mt-1 break-words">{selectedCat.description}</p>
          )}
          <div className="flex flex-col gap-2 mt-3">
            {clues.map((cl) => (
              <div key={cl.id} className="bg-black/30 border border-white/10 rounded-xl p-3">
                <div className="flex items-center gap-2 text-xs flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-white/10 font-mono">{cl.round === "jeopardy" ? "single" : cl.round}</span>
                  <span className="font-value text-gold">{cl.value === 0 ? "$0" : `$${cl.value}`}</span>
                  {cl.daily_double && <span className="px-1.5 py-0.5 rounded bg-gold text-black font-bold">DD</span>}
                  <span className="ml-auto flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingClue(cl.id);
                        setClueForm({ round: cl.round, value: cl.value, question: cl.question, answer: cl.answer, daily_double: cl.daily_double });
                      }}
                      className="min-h-10 px-2.5 rounded-lg bg-white/10 border border-white/20 hover:bg-white/15 text-xs"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "clue", id: cl.id, value: cl.value })}
                      className="min-h-10 px-2.5 rounded-lg bg-white/10 border border-white/20 hover:bg-red-600 text-xs"
                    >
                      Delete
                    </button>
                  </span>
                </div>
                <div className="text-sm mt-1.5 break-words"><span className="text-white/60">Q:</span> {cl.question}</div>
                <div className="text-sm text-gold mt-0.5 break-words"><span className="text-white/60">A:</span> {cl.answer}</div>
              </div>
            ))}
            {!clues.length && selectedCat && <div className="text-white/70 text-sm">No clues yet for this category.</div>}
            {!clues.length && !selectedCat && <div className="text-white/70 text-sm">Select a category to see and edit its clues.</div>}
          </div>

          <div className="mt-4 rounded-xl border border-gold/30 p-3 bg-black/20">
            <div className="text-sm font-bold mb-2">{editingClue ? "Edit clue" : "New clue"}</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <select
                value={clueForm.round}
                aria-label="Clue round"
                onChange={(e) => {
                  const round = e.target.value as Round;
                  setClueForm({ ...clueForm, round, value: round === "jeopardy" ? 200 : round === "double" ? 400 : 0 });
                }}
                className="bg-white/10 rounded-lg px-2 py-2 text-sm text-white border border-white/15 min-h-11"
              >
                <option value="jeopardy">single</option>
                <option value="double">double</option>
                <option value="final">final</option>
              </select>
              <input
                type="number"
                value={clueForm.value}
                min={0}
                max={10000}
                step={clueForm.round === "final" ? 1 : 200}
                aria-label="Clue value"
                onChange={(e) => setClueForm({ ...clueForm, value: Number(e.target.value) })}
                className="bg-white/10 rounded-lg px-2 py-2 text-sm border border-white/15 min-h-11"
                placeholder="Value"
              />
              <label className="flex items-center gap-1.5 text-xs text-white/80">
                <input
                  type="checkbox"
                  checked={clueForm.daily_double}
                  onChange={(e) => setClueForm({ ...clueForm, daily_double: e.target.checked })}
                /> Daily Double
              </label>
              {editingClue && (
                <button
                  type="button"
                  onClick={() => { setEditingClue(null); setClueForm(emptyClueForm()); }}
                  className="text-xs text-white/70 underline min-h-11"
                >
                  Cancel edit
                </button>
              )}
            </div>
            <textarea
              value={clueForm.question}
              onChange={(e) => setClueForm({ ...clueForm, question: e.target.value })}
              placeholder="Question (the clue text shown on board)"
              aria-label="Clue question"
              rows={2}
              className="mt-2 w-full bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/15"
            />
            <input
              value={clueForm.answer}
              onChange={(e) => setClueForm({ ...clueForm, answer: e.target.value })}
              placeholder="Answer (What is…?)"
              aria-label="Clue answer"
              className="mt-2 w-full bg-white/10 rounded-lg px-3 py-2 text-sm border border-white/15"
            />
            {clueFormProblem && <div className="text-xs text-white/70 mt-1.5">{clueFormProblem}</div>}
            <button
              type="button"
              onClick={() => void saveClue()}
              disabled={!!clueFormProblem || busy}
              className="mt-2 px-4 py-2 rounded-lg bg-gold hover:bg-gold-hi text-black font-bold text-sm disabled:opacity-40 min-h-11"
            >
              {editingClue ? "Save changes" : "+ Add clue"}
            </button>
          </div>
        </div>
      </div>

      {/* host guide */}
      <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
        <h3 className="font-value tracking-widest text-gold text-sm">HOST GUIDE</h3>
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-semibold py-1">Building a fair, complete set</summary>
          <ul className="list-disc ml-5 mt-1 text-white/80 space-y-1">
            <li>A complete set is 6 Single + 6 Double categories with 5 clues each, plus 1 Final. The builder will not save until all 13 slots are filled.</li>
            <li>Keep the value ladder honest: 200s are gimmes, 1000s/2000s are stumpers. If half the room cannot get a 200, rewrite it.</li>
            <li>Every clue must point at exactly one answer. Read it aloud: if two answers fit, narrow the wording.</li>
            <li>Spread answers across the set. No character, film, or term should be the answer twice in one game.</li>
            <li>One Daily Double per Single round, two per Double round, hidden in mid-to-high values.</li>
          </ul>
        </details>
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-semibold py-1">Fact-checking validators (school-safe sets)</summary>
          <ul className="list-disc ml-5 mt-1 text-white/80 space-y-1">
            <li>Confirm every clue against at least two independent sources (primary text plus one reference).</li>
            <li>Rank sources: primary work first, then established references, then fan wikis last and never alone.</li>
            <li>Datestamp time-sensitive facts (rosters, records, office-holders). If it can change, it needs a year in the clue.</li>
            <li>When in doubt, cut the clue. A shorter honest board beats a full shaky one.</li>
          </ul>
        </details>
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-semibold py-1">Personal, party, and study sets</summary>
          <ul className="list-disc ml-5 mt-1 text-white/80 space-y-1">
            <li>Inside jokes work if the ANSWER is gettable and the joke is the garnish, never the other way around.</li>
            <li>Keep it balanced: nobody should face a whole category about someone else's memories. Mix personal with general.</li>
            <li>For studying, tag sets by subject (e.g. biology, spanish) and keep one concept per clue so misses teach exactly one thing.</li>
            <li>Use tags to organize sets (marvel, science, party) and filter the pool before building.</li>
          </ul>
        </details>
      </div>

      {confirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setConfirm(null); }}
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-stage-ink p-5">
            <h3 id="confirm-title" className="font-display text-xl font-bold">Delete this {confirm.kind === "category" ? "category" : confirm.kind === "clue" ? "clue" : "game set"}?</h3>
            <p className="text-sm text-white/80 mt-2 break-words">
              {confirm.kind === "category" && `Delete “${confirm.title}” and its ${confirm.count} clue${confirm.count === 1 ? "" : "s"}? Sets using it lose this category.`}
              {confirm.kind === "clue" && `Delete the $${confirm.value.toLocaleString()} clue? This cannot be undone.`}
              {confirm.kind === "board" && `Delete the set “${confirm.name}”? Categories and clues are kept; the set itself is removed.`}
            </p>
            <div className="flex justify-end gap-2 mt-4">
              <button type="button" onClick={() => setConfirm(null)} className="j-btn-ghost px-4 py-2 min-h-11">Cancel</button>
              <button type="button" onClick={confirmDelete} data-testid="confirm-delete" className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 font-bold min-h-11">
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SlotCol({ title, ids, slot, fullFlash, onDrop, onRemove, dragId, setDragId, titleOf, accent }: {
  title: string; ids: string[]; slot: Slot; fullFlash: boolean;
  onDrop: (id: string) => void; onRemove: (id: string) => void;
  dragId: string | null; setDragId: (id: string | null) => void;
  titleOf: (id: string) => string; accent: string;
}) {
  const max = slot === "final" ? 1 : 6;
  const canAccept = ids.length < max;
  return (
    <div
      onDragOver={(e) => { if (canAccept) e.preventDefault(); }}
      onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (id) onDrop(id); setDragId(null); }}
      className={`min-w-0 rounded-xl border-2 border-dashed p-2 min-h-[180px] bg-black/20 transition-colors ${fullFlash ? "border-red-400" : ""}`}
      style={fullFlash ? undefined : { borderColor: dragId ? accent : "#ffffff22" }}
    >
      <div className="text-xs font-bold tracking-widest mb-1.5" style={{ color: accent }}>
        {title}{fullFlash ? " · FULL" : ""}
      </div>
      <div className="flex flex-col gap-1">
        {ids.map((id) => (
          <div key={id} className="flex items-center gap-1 bg-stage border border-white/20 rounded-lg pl-2 pr-1 py-1 text-sm">
            <span className="flex-1 truncate font-semibold" title={titleOf(id)}>{titleOf(id)}</span>
            <button
              type="button"
              onClick={() => onRemove(id)}
              aria-label={`Remove ${titleOf(id)}`}
              className="tap44 text-white/70 hover:text-red-300 text-xs"
            >
              <IconClose size={13} />
            </button>
          </div>
        ))}
        {Array.from({ length: Math.max(0, max - ids.length) }).map((_, i) => (
          <div key={i} className="rounded-lg px-2 py-1 text-xs text-white/55 border border-white/10 text-center">
            drop here
          </div>
        ))}
      </div>
    </div>
  );
}

// Re-export keyLabelFor for callers that need a fallback buzzer label.
export { keyLabelFor };
