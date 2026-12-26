export const HOST_LINES: {
  correct: string[];
  wrong: string[];
  steal: string[];
  allWrong: string[];
  dailyDouble: string[];
  final: string[];
  winner: string[];
  timeout: string[];
} = {
  correct: [
    "That is right, well played!",
    "Correct, and smoothly done!",
    "Yes, you nailed that one!",
    "Spot on, take a bow!",
    "Right you are, nicely judged.",
    "Correct, and the crowd approves.",
    "That is the one, excellent work.",
    "Bingo, what a sharp answer!",
  ],
  wrong: [
    "Ooh, not quite, but close.",
    "Sorry, that one slipped past you.",
    "Not this time, but good try.",
    "Ah, so close, but no.",
    "That answer misses the mark, unfortunately.",
    "Not the one, shake it off.",
    "Ouch, wrong side of the board.",
    "Afraid not, but stay in the game.",
  ],
  steal: [
    "A steal is on the table!",
    "Somebody else can steal this one.",
    "Here is your chance to steal.",
    "Absolutely no shame in a steal.",
    "Who wants to steal the points?",
    "The door is open for a steal.",
    "Careful now, a steal is live.",
    "Step right up and steal it!",
  ],
  allWrong: [
    "Nobody got it, what a stumper!",
    "Not a soul had that answer.",
    "The whole room is stumped.",
    "No correct answers, moving right along.",
    "Well, that one fooled everybody.",
    "A clean sweep of wrong answers!",
    "Nobody cracked that clue, onwards.",
    "Tough break, everyone missed that one.",
  ],
  dailyDouble: [
    "Daily Double, double the stakes!",
    "Ooh, it is a Daily Double!",
    "You have found the Daily Double!",
    "Daily Double, what a wonderful surprise!",
    "The Daily Double, wager with care.",
    "A Daily Double, right on cue.",
    "Hold on, this is a Daily Double!",
    "Daily Double, let us make it interesting.",
  ],
  final: [
    "Time for Final Jeopardy, wager wisely!",
    "Now comes the Final Jeopardy round.",
    "This is Final Jeopardy, final answers please.",
    "Final Jeopardy, the moment of truth.",
    "Here we go, Final Jeopardy!",
    "Final Jeopardy, pens at the ready.",
    "One last clue, Final Jeopardy awaits.",
    "The Final Jeopardy round begins now.",
  ],
  winner: [
    "We have a champion, congratulations!",
    "What a game, we have a winner!",
    "Take a bow, our new champion!",
    "Congratulations to tonight's champion, brilliantly played!",
    "And that is the game!",
    "A worthy winner, well played indeed.",
    "The crown is yours, congratulations!",
    "What a finish, you earned it!",
  ],
  timeout: [
    "Time is up, pencils down.",
    "And that is time!",
    "Too slow, time has run out.",
    "Time is up, but good effort!",
    "The clock ran out on that one.",
    "Time is up, let us keep moving.",
    "Out of time, but no hard feelings.",
    "That is time, hearts still racing.",
  ],
};

/** Mixes a numeric seed so sequential values spread across the line list. */
function mixSeed(seed: number): number {
  let x = Number.isFinite(seed) ? Math.floor(seed) : 0;
  x = x >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

export function pickLine(kind: keyof typeof HOST_LINES, seed: number): string {
  const lines = Object.prototype.hasOwnProperty.call(HOST_LINES, kind)
    ? HOST_LINES[kind]
    : undefined;
  if (!Array.isArray(lines) || lines.length === 0) return "";
  return lines[mixSeed(seed) % lines.length] ?? "";
}

export function clueReadLine(
  clue: { question: string; value: number; daily_double: boolean },
  categoryTitle: string,
): string {
  const question = (clue.question || "").trim();
  const category = (categoryTitle || "").trim() || "This category";
  const value = `${clue.value} points`;
  const prefix = clue.daily_double
    ? `Daily Double! ${category} for ${value}.`
    : `${category} for ${value}.`;
  return question ? `${prefix} ${question}` : prefix;
}
