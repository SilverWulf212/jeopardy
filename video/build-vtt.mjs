// Generates the WebVTT captions from the data-vtt attributes on each timed scene in index.html.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const ts = (s) => {
  const ms = Math.round(s * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = (ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${sec.toFixed(3).padStart(6, "0")}`;
};

const cues = [];
for (const m of html.matchAll(/<section\b([^>]*)>/g)) {
  const attrs = m[1];
  const get = (name) => attrs.match(new RegExp(`${name}="([^"]*)"`))?.[1];
  const text = get("data-vtt");
  if (!text) continue;
  const start = Number(get("data-vtt-start"));
  const end = Number(get("data-vtt-end"));
  assert.ok(Number.isFinite(start) && Number.isFinite(end) && end > start, `bad vtt window on: ${text}`);
  cues.push({ start, end, text });
}
cues.sort((a, b) => a.start - b.start);
assert.ok(cues.length === 7, `expected 7 cues, got ${cues.length}`);
for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start >= cues[i - 1].end, "cues must not overlap");

const out = "WEBVTT\n\n" + cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`).join("\n");
writeFileSync(process.argv[2] || "how-to-play.vtt", out);
console.log(`${cues.length} cues -> ${process.argv[2] || "how-to-play.vtt"}`);
