import { describe, it, expect } from "vitest";
import { judgeAnswer, normalizeAnswer } from "./judge";

describe("normalizeAnswer", () => {
  it("lowercases and strips leading Jeopardy phrasing", () => {
    expect(normalizeAnswer("What is Pluto?")).toBe("pluto");
    expect(normalizeAnswer("Who is George Washington?")).toBe("george washington");
    expect(normalizeAnswer("Where was the Great Wall of China?")).toBe("great wall of china");
    expect(normalizeAnswer("When was the war?")).toBe("war");
  });

  it("strips diacritics", () => {
    expect(normalizeAnswer("What is Café?")).toBe("cafe");
    expect(normalizeAnswer("José")).toBe("jose");
  });

  it("handles possessives and smart apostrophes", () => {
    expect(normalizeAnswer("What is Ford's Theatre?")).toBe("fords theatre");
    expect(normalizeAnswer("Ford’s Theatre")).toBe("fords theatre");
  });

  it("expands contractions", () => {
    expect(normalizeAnswer("What's Pluto?")).toBe("pluto");
    expect(normalizeAnswer("it's here")).toBe("it is here");
    expect(normalizeAnswer("Who's George Washington?")).toBe("george washington");
  });

  it("removes articles and collapses whitespace", () => {
    expect(normalizeAnswer("  The   Great   Wall  ")).toBe("great wall");
    expect(normalizeAnswer("a dog and the cat")).toBe("dog and cat");
  });

  it("strips surrounding quotes and punctuation", () => {
    expect(normalizeAnswer('  "Pluto!"  ')).toBe("pluto");
    expect(normalizeAnswer("'pluto'.")).toBe("pluto");
    expect(normalizeAnswer("“Pluto?”")).toBe("pluto");
  });

  it("strips filler words and spoken lead-ins", () => {
    expect(normalizeAnswer("Um, what is Pluto?")).toBe("pluto");
    expect(normalizeAnswer("Uh, the answer is Pluto")).toBe("pluto");
    expect(normalizeAnswer("I think it's Pluto")).toBe("pluto");
    expect(normalizeAnswer("answer is Pluto")).toBe("pluto");
  });

  it("turns hyphens and slashes into spaces", () => {
    expect(normalizeAnswer("Jean-Claude")).toBe("jean claude");
    expect(normalizeAnswer("Obi-Wan Kenobi")).toBe("obi wan kenobi");
    expect(normalizeAnswer("X-Men")).toBe("x men");
  });

  it("collapses dotted acronyms", () => {
    expect(normalizeAnswer("S.H.I.E.L.D.")).toBe("shield");
    expect(normalizeAnswer("What is S.H.I.E.L.D.?")).toBe("shield");
  });

  it("normalizes number words to digits", () => {
    expect(normalizeAnswer("What is three?")).toBe("3");
    expect(normalizeAnswer("twenty three")).toBe("23");
    expect(normalizeAnswer("What is one hundred and fifty?")).toBe("150");
    expect(normalizeAnswer("two hundred six")).toBe("206");
    expect(normalizeAnswer("nineteen sixty nine")).toBe("1969");
    expect(normalizeAnswer("seventeen seventy six")).toBe("1776");
    expect(normalizeAnswer("two thousand and one")).toBe("2001");
    expect(normalizeAnswer("nineteen oh five")).toBe("1905");
    expect(normalizeAnswer("eighteen oh five")).toBe("1805");
    expect(normalizeAnswer("1969")).toBe("1969");
    expect(normalizeAnswer("1,969")).toBe("1969");
  });

  it("normalizes ordinals", () => {
    expect(normalizeAnswer("What is the 22nd Amendment?")).toBe("22nd amendment");
    expect(normalizeAnswer("twenty second amendment")).toBe("22nd amendment");
    expect(normalizeAnswer("What is the First Lady?")).toBe("1st lady");
    expect(normalizeAnswer("1st lady")).toBe("1st lady");
    expect(normalizeAnswer("twenty first")).toBe("21st");
    expect(normalizeAnswer("one hundred and first")).toBe("101st");
  });

  it("does not merge separate numbers joined by and", () => {
    expect(normalizeAnswer("Platform Nine and Three Quarters")).toBe("platform 9 and 3 quarters");
    expect(normalizeAnswer("Platform 9 and 3 quarters")).toBe("platform 9 and 3 quarters");
  });
});

describe("judgeAnswer positives", () => {
  const cases: Array<[string, string, string]> = [
    ["What is Pluto?", "What is Pluto?", "exact"],
    ["pluto", "What is Pluto?", "normalized"],
    ["PLUTO", "What is Pluto?", "normalized"],
    ["  pluto  ", "What is Pluto?", "normalized"],
    ["Pluto!", "What is Pluto?", "normalized"],
    ["george washington", "Who is George Washington?", "normalized"],
    ["George   Washington", "Who is George Washington?", "normalized"],
    ["fords theatre", "What is Ford's Theatre?", "normalized"],
    ["ford’s theatre", "What is Ford's Theatre?", "normalized"],
    ["the great wall of china", "What is the Great Wall of China?", "normalized"],
    ["great wall of china", "What is the Great Wall of China?", "normalized"],
    ["china of wall great", "What is the Great Wall of China?", "fuzzy"],
    ["great wall of chine", "What is the Great Wall of China?", "fuzzy"],
    ["george wshington", "Who is George Washington?", "fuzzy"],
    ["george washingtn", "Who is George Washington?", "fuzzy"],
    ["franklin d roosevelt", "Who is Franklin D Roosevelt?", "normalized"],
    ["roosevelt franklin d", "Who is Franklin D Roosevelt?", "fuzzy"],
    ["franklin roosevelt", "Who is Franklin D Roosevelt?", "fuzzy"],
  ];

  it.each(cases)("accepts %j for %j (%s)", (given, expected, reason) => {
    const res = judgeAnswer(given, expected);
    expect(res.correct).toBe(true);
    expect(res.reason).toBe(reason);
  });

  it("accepts alternates passed via acceptable[]", () => {
    expect(judgeAnswer("fdr", "Who is Franklin D Roosevelt?", ["FDR", "Franklin Roosevelt"]).correct).toBe(true);
    expect(judgeAnswer("franklin roosevelt", "Who is Franklin D Roosevelt?", ["FDR"]).correct).toBe(true);
  });

  it("accepts bare answers matching the significant part of the clue answer", () => {
    expect(judgeAnswer("Pluto", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("Mount Everest", "What is Mount Everest?").correct).toBe(true);
    expect(judgeAnswer("George Washington", "Who is George Washington?").correct).toBe(true);
  });

  it("strips spoken filler and wrappers around the answer", () => {
    expect(judgeAnswer("Um, Pluto", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("Uh, what is Pluto?", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("The answer is Pluto", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("I think it's Pluto", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("I think Pluto", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("It's Pluto", "What is Pluto?").correct).toBe(true);
    expect(judgeAnswer("That's Pluto", "What is Pluto?").correct).toBe(true);
  });

  it("handles hyphens, spacing, and joined forms", () => {
    expect(judgeAnswer("C3PO", "Who is C-3PO?").correct).toBe(true);
    expect(judgeAnswer("R2D2", "Who is R2-D2?").correct).toBe(true);
    expect(judgeAnswer("WALLE", "What is WALL-E?").correct).toBe(true);
    expect(judgeAnswer("BB8", "Who is BB-8?").correct).toBe(true);
    expect(judgeAnswer("Jean Claude", "What is Jean-Claude?").correct).toBe(true);
    expect(judgeAnswer("Obi Wan Kenobi", "Who is Obi-Wan Kenobi?").correct).toBe(true);
    expect(judgeAnswer("Star Lord", "Who is Star-Lord?").correct).toBe(true);
    expect(judgeAnswer("X Men", "What are the X-Men?").correct).toBe(true);
    expect(judgeAnswer("D Day", "What is D-Day?").correct).toBe(true);
  });

  it("accepts region spelling and possessive variants", () => {
    expect(judgeAnswer("fords theater", "What is Ford's Theatre?").correct).toBe(true);
    expect(judgeAnswer("Ford Theatre", "What is Ford's Theatre?").correct).toBe(true);
    expect(judgeAnswer("Fords Theater", "What is Ford's Theatre?").correct).toBe(true);
    expect(judgeAnswer("captain america shield", "What is Captain America's shield?").correct).toBe(true);
  });

  it("matches dotted acronyms", () => {
    expect(judgeAnswer("shield", "What is S.H.I.E.L.D.?").correct).toBe(true);
    expect(judgeAnswer("SHIELD", "What is S.H.I.E.L.D.?").correct).toBe(true);
  });

  it("treats initials and generational suffixes as optional", () => {
    expect(judgeAnswer("franklin roosevelt", "Who is Franklin D Roosevelt?").correct).toBe(true);
    expect(judgeAnswer("ulysses grant", "Who is Ulysses S. Grant?").correct).toBe(true);
    expect(judgeAnswer("jonah jameson", "Who is J. Jonah Jameson?").correct).toBe(true);
    expect(judgeAnswer("Martin Luther King", "Who is Martin Luther King Jr.?").correct).toBe(true);
    expect(judgeAnswer("Martin Luther King Junior", "Who is Martin Luther King Jr.?").correct).toBe(true);
    expect(judgeAnswer("Barty Crouch", "Who is Barty Crouch Jr.?").correct).toBe(true);
  });

  it("accepts legal versus variants", () => {
    expect(judgeAnswer("Brown vs Board of Education", "What is Brown v. Board of Education?").correct).toBe(true);
    expect(judgeAnswer("Brown versus Board of Education", "What is Brown v. Board of Education?").correct).toBe(true);
  });

  it("accepts numeric equivalents", () => {
    expect(judgeAnswer("three", "What is three?").correct).toBe(true);
    expect(judgeAnswer("3", "What is three?").correct).toBe(true);
    expect(judgeAnswer("What is 3?", "What is three?").correct).toBe(true);
    expect(judgeAnswer("eleven", "What is 11?").correct).toBe(true);
    expect(judgeAnswer("11", "What is 11?").correct).toBe(true);
    expect(judgeAnswer("one hundred fifty", "What is 150?").correct).toBe(true);
    expect(judgeAnswer("one hundred and fifty", "What is 150?").correct).toBe(true);
    expect(judgeAnswer("two hundred six", "What is 206?").correct).toBe(true);
    expect(judgeAnswer("twenty three", "What is 23?").correct).toBe(true);
    expect(judgeAnswer("23", "What is twenty three?").correct).toBe(true);
    expect(judgeAnswer("four privet drive", "What is 4 Privet Drive?").correct).toBe(true);
    expect(judgeAnswer("seventeen seventy six", "What is 1776?").correct).toBe(true);
    expect(judgeAnswer("nineteen sixty nine", "What is 1969?").correct).toBe(true);
    expect(judgeAnswer("two thousand and one", "What is 2001?").correct).toBe(true);
    expect(judgeAnswer("nineteen twelve", "What is 1912?").correct).toBe(true);
    expect(judgeAnswer("nineteen twenty eight", "What is 1928?").correct).toBe(true);
    expect(judgeAnswer("nineteen sixteen, nineteen forty, and nineteen forty four", "What are 1916 1940 and 1944?").correct).toBe(true);
  });

  it("accepts numeric and ordinal forms from the seed board", () => {
    expect(judgeAnswer("twenty second amendment", "What is the 22nd Amendment?").correct).toBe(true);
    expect(judgeAnswer("22nd amendment", "What is the 22nd Amendment?").correct).toBe(true);
    expect(judgeAnswer("1st lady", "What is the First Lady?").correct).toBe(true);
    expect(judgeAnswer("first lady", "What is the First Lady?").correct).toBe(true);
    expect(judgeAnswer("platform 9 and 3 quarters", "What is Platform Nine and Three Quarters?").correct).toBe(true);
    expect(judgeAnswer("platform nine and three quarters", "What is Platform Nine and Three Quarters?").correct).toBe(true);
  });

  it("accepts parenthetical alternates in seed answers", () => {
    expect(judgeAnswer("French Open", "What is Roland-Garros (French Open)?").correct).toBe(true);
    expect(judgeAnswer("Roland Garros", "What is Roland-Garros (French Open)?").correct).toBe(true);
    expect(judgeAnswer("Roland Garros French Open", "What is Roland-Garros (French Open)?").correct).toBe(true);
    expect(judgeAnswer("Cmd+C", "What is Ctrl+C (Cmd+C)?").correct).toBe(true);
    expect(judgeAnswer("guise", "What is a “guy wise” (guise)?").correct).toBe(true);
    expect(judgeAnswer("guy wise", "What is a “guy wise” (guise)?").correct).toBe(true);
  });

  it("accepts punctuation and whitespace noise", () => {
    expect(judgeAnswer("  who's   george washington? ", "Who is George Washington?").correct).toBe(true);
    expect(judgeAnswer("FORD'S THEATRE", "What is Ford's Theatre?").correct).toBe(true);
    expect(judgeAnswer("the answer is: 1912!", "What is 1912?").correct).toBe(true);
  });
});

describe("judgeAnswer negatives", () => {
  const wrongCases: Array<[string, string]> = [
    ["mars", "What is Pluto?"],
    ["what is it?", "What is Pluto?"],
    ["george washington carver", "Who is George Washington?"],
    ["george washington", "Who is George Washington Carver?"],
    ["the great wall", "What is the Great Wall of China?"],
    ["great wall", "What is the Great Wall of China?"],
    ["washington", "Who is George Washington?"],
    ["pluto the dog", "What is Pluto?"],
    ["shakespeare theatre", "What is Ford's Theatre?"],
    ["jefferson", "Who is Franklin D Roosevelt?"],
    ["john adams", "Who is George Washington?"],
    ["x", "What is Pluto?"],
    ["Paris, France", "What is Paris?"],
    ["Paris", "What is Paris, France?"],
    ["fdr", "Who is Franklin D Roosevelt?"],
  ];

  it.each(wrongCases)("rejects %j for %j", (given, expected) => {
    const res = judgeAnswer(given, expected);
    expect(res.correct).toBe(false);
    expect(res.reason).toBe("wrong");
  });

  it("rejects different numbers and years", () => {
    const cases: Array<[string, string]> = [
      ["1913", "What is 1912?"],
      ["nineteen thirteen", "What is 1912?"],
      ["1912", "What is 1913?"],
      ["2001", "What is 2000?"],
      ["three", "What is 4?"],
      ["4", "What is 3?"],
      ["forty", "What is 14?"],
      ["twenty", "What is 21?"],
      ["one hundred and sixty", "What is 150?"],
      ["Apollo 12", "What is Apollo 11?"],
      ["Apollo", "What is Apollo 11?"],
      ["nineteen sixty eight", "What is 1969?"],
      ["twenty first", "What is 22nd?"],
      ["four", "What is 4 Privet Drive?"],
    ];
    for (const [given, expected] of cases) {
      expect(judgeAnswer(given, expected).correct, `${given} vs ${expected}`).toBe(false);
    }
  });

  it("returns empty for blank input", () => {
    expect(judgeAnswer("", "What is Pluto?")).toEqual({ correct: false, reason: "empty" });
    expect(judgeAnswer("   ", "What is Pluto?")).toEqual({ correct: false, reason: "empty" });
    expect(judgeAnswer("...", "What is Pluto?")).toEqual({ correct: false, reason: "empty" });
    expect(judgeAnswer("um", "What is Pluto?")).toEqual({ correct: false, reason: "empty" });
    expect(judgeAnswer("the answer is", "What is Pluto?")).toEqual({ correct: false, reason: "empty" });
  });

  it("does not over-accept longer unrelated tokens", () => {
    expect(judgeAnswer("plutonium", "What is Pluto?").correct).toBe(false);
  });
});
