import { describe, expect, it } from "vitest";
import { clueSource } from "./clueSources";
import questions from "../data/clueQuestions.json";

describe("clueSources", () => {
  const list = questions as string[];

  it("covers every playable clue with a Wikipedia citation", () => {
    expect(list.length).toBeGreaterThan(700);
    const missing = list.filter((q) => !clueSource(q));
    expect(missing).toEqual([]);
  });

  it("returns a valid https Wikipedia url and title for every clue", () => {
    for (const q of list) {
      const src = clueSource(q);
      expect(src, q).not.toBeNull();
      expect(src!.url.startsWith("https://en.wikipedia.org/wiki/"), q).toBe(true);
      expect(src!.title.length, q).toBeGreaterThan(0);
    }
  });

  it("returns null for unknown or empty questions", () => {
    expect(clueSource("")).toBeNull();
    expect(clueSource(undefined)).toBeNull();
    expect(clueSource(null)).toBeNull();
    expect(clueSource("definitely not a real clue question")).toBeNull();
  });
});
