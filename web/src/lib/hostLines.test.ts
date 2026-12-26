import { describe, expect, it } from "vitest";
import { HOST_LINES, clueReadLine, pickLine } from "./hostLines";

const KINDS = Object.keys(HOST_LINES) as (keyof typeof HOST_LINES)[];

describe("HOST_LINES content", () => {
  it("has every reaction kind", () => {
    expect(KINDS.sort()).toEqual(
      ["allWrong", "correct", "dailyDouble", "final", "steal", "timeout", "winner", "wrong"].sort(),
    );
  });

  for (const kind of KINDS) {
    it(`${kind} has 6 to 10 short, TTS-friendly lines`, () => {
      const lines = HOST_LINES[kind];
      expect(lines.length).toBeGreaterThanOrEqual(6);
      expect(lines.length).toBeLessThanOrEqual(10);
      for (const line of lines) {
        expect(line.trim().length).toBeGreaterThan(0);
        expect(line.length).toBeLessThanOrEqual(90);
        // Plain ASCII speech only: no emoji, smart punctuation, or symbols.
        expect(line).toMatch(/^[\x20-\x7E]+$/);
        expect(line).not.toContain("$");
        const words = line.trim().split(/\s+/);
        expect(words.length).toBeGreaterThanOrEqual(2);
        expect(words.length).toBeLessThanOrEqual(9);
      }
    });
  }
});

describe("pickLine", () => {
  it("is deterministic for the same kind and seed", () => {
    for (const kind of KINDS) {
      for (const seed of [0, 1, 7, 42, -3, 1000]) {
        expect(pickLine(kind, seed)).toBe(pickLine(kind, seed));
      }
    }
  });

  it("returns a real line for every kind and handles odd seeds", () => {
    for (const kind of KINDS) {
      for (const seed of [NaN, Infinity, -Infinity, -1, 0, 1, 2.9, 1e12]) {
        const line = pickLine(kind, seed);
        expect(HOST_LINES[kind]).toContain(line);
      }
    }
  });

  it("spreads sequential seeds across at least 4 distinct lines", () => {
    for (const kind of KINDS) {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 30; seed += 1) {
        seen.add(pickLine(kind, seed));
      }
      expect(seen.size).toBeGreaterThanOrEqual(4);
    }
  });

  it("does not always return the first line", () => {
    for (const kind of KINDS) {
      const firstLines = [1, 2, 3, 4, 5].filter(
        (seed) => pickLine(kind, seed) === HOST_LINES[kind][0],
      );
      expect(firstLines.length).toBeLessThan(5);
    }
  });

  it("returns an empty string for unknown or inherited kinds", () => {
    for (const kind of ["nope", "toString", "constructor", "", "clueReadLine"]) {
      const line = pickLine(kind as keyof typeof HOST_LINES, 1);
      expect(line).toBe("");
      expect(line).not.toBeUndefined();
    }
  });
});

describe("clueReadLine", () => {
  it("reads the category, value, and clue question", () => {
    const out = clueReadLine(
      { question: "This planet is known as the Red Planet.", value: 400, daily_double: false },
      "Science",
    );
    expect(out).toContain("This planet is known as the Red Planet.");
    expect(out).toContain("Science");
    expect(out).toContain("400");
  });

  it("announces a Daily Double and still contains the question", () => {
    const question = "What is the largest ocean?";
    const out = clueReadLine(
      { question, value: 800, daily_double: true },
      "Geography",
    );
    expect(out).toContain(question);
    expect(out).toContain("Daily Double");
    expect(out).toContain("Geography");
  });

  it("handles an empty question without a dangling space", () => {
    const out = clueReadLine(
      { question: "   ", value: 200, daily_double: false },
      "History",
    );
    expect(out).toContain("History");
    expect(out.endsWith(".")).toBe(true);
  });
});
