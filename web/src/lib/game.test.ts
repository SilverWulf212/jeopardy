import { describe, it, expect } from "vitest";
import {
  applyScore, clampWager, formatMoney, formatDelta, isBoardClear, maxDailyDoubleWager,
  maxFinalWager, parseWager, playedCount, roundMaxClue,
} from "./game";
import type { BoardFull } from "./types";

describe("scoring", () => {
  it("adds on correct", () => expect(applyScore(200, 400, true)).toBe(600));
  it("subtracts on wrong", () => expect(applyScore(200, 400, false)).toBe(-200));
});

describe("wagers", () => {
  it("final wager cannot exceed a positive score", () => {
    expect(maxFinalWager(400)).toBe(400);
    expect(clampWager(500, maxFinalWager(400))).toBe(400);
  });
  it("final wager allows the max clue when score is zero or negative", () => {
    expect(maxFinalWager(0)).toBe(2000);
    expect(maxFinalWager(-300)).toBe(2000);
    expect(clampWager(99999, maxFinalWager(-300))).toBe(2000);
  });
  it("allows an all-in wager when leading", () => {
    expect(clampWager(5000, maxFinalWager(5000))).toBe(5000);
  });
  it("allows a zero wager", () => {
    expect(clampWager(0, maxFinalWager(400))).toBe(0);
    expect(clampWager(-50, 400)).toBe(0);
  });
  it("daily double max is the greater of score or round max", () => {
    expect(maxDailyDoubleWager(400, 1000)).toBe(1000);
    expect(maxDailyDoubleWager(2500, 1000)).toBe(2500);
    expect(clampWager(3000, maxDailyDoubleWager(2500, 1000))).toBe(2500);
  });
  it("parses typed wagers", () => {
    expect(parseWager("$1,200")).toBe(1200);
    expect(parseWager(" 400 ")).toBe(400);
    expect(parseWager("")).toBeNull();
    expect(parseWager("abc")).toBeNull();
    expect(parseWager("-5")).toBeNull();
  });
});

describe("formatting", () => {
  it("uses a true minus sign", () => {
    expect(formatMoney(-400)).toBe("\u2212$400");
    expect(formatMoney(1250)).toBe("$1,250");
    expect(formatDelta(400)).toBe("+$400");
    expect(formatDelta(-400)).toBe("\u2212$400");
  });
});

describe("board state", () => {
  const board: BoardFull = {
    id: "b1", name: "Test",
    categories: [
      { id: "c1", title: "One", description: "", tags: [], round: "jeopardy", position: 0 },
      { id: "c2", title: "Empty", description: "", tags: [], round: "jeopardy", position: 1 },
      { id: "c3", title: "Double", description: "", tags: [], round: "double", position: 0 },
    ],
    clues: [
      { id: "q1", category_id: "c1", round: "jeopardy", value: 200, question: "q", answer: "a", daily_double: false },
      { id: "q2", category_id: "c1", round: "jeopardy", value: 400, question: "q", answer: "a", daily_double: false },
      { id: "q3", category_id: "c3", round: "double", value: 400, question: "q", answer: "a", daily_double: false },
    ],
  };
  it("is not clear while clues remain", () => {
    expect(isBoardClear(board, "jeopardy", new Set(["q1"]))).toBe(false);
  });
  it("is clear when every clue of the round is used", () => {
    expect(isBoardClear(board, "jeopardy", new Set(["q1", "q2"]))).toBe(true);
    expect(playedCount(board, "jeopardy", new Set(["q1"]))).toBe(1);
  });
  it("never treats an empty round as clear", () => {
    expect(isBoardClear(board, "final", new Set())).toBe(false);
  });
  it("computes round max clue values", () => {
    expect(roundMaxClue(board, "jeopardy")).toBe(400);
    expect(roundMaxClue(board, "double")).toBe(400);
    expect(roundMaxClue(board, "final")).toBe(1000);
  });
});
