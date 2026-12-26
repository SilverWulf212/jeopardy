export type JudgeReason = "exact" | "normalized" | "fuzzy" | "wrong" | "empty";
export type JudgeResult = { correct: boolean; reason: JudgeReason };

const STOP_WORDS = new Set([
  "of", "the", "and", "in", "at", "to", "on", "a", "an",
  "vs", "versus", "jr", "sr",
]);
const ARTICLES = new Set(["a", "an", "the"]);

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bwhat's\b/g, "what is"],
  [/\bwhat're\b/g, "what are"],
  [/\bwho's\b/g, "who is"],
  [/\bwhere's\b/g, "where is"],
  [/\bwhen's\b/g, "when is"],
  [/\bthat's\b/g, "that is"],
  [/\bit's\b/g, "it is"],
  [/\bhe's\b/g, "he is"],
  [/\bshe's\b/g, "she is"],
  [/\bthere's\b/g, "there is"],
  [/\blet's\b/g, "let us"],
  [/\bcan't\b/g, "cannot"],
  [/\bwon't\b/g, "will not"],
  [/\bdon't\b/g, "do not"],
  [/\bdidn't\b/g, "did not"],
  [/\bdoesn't\b/g, "does not"],
  [/\bisn't\b/g, "is not"],
  [/\baren't\b/g, "are not"],
  [/\bwasn't\b/g, "was not"],
  [/\bweren't\b/g, "were not"],
  [/\bhasn't\b/g, "has not"],
  [/\bhaven't\b/g, "have not"],
  [/\bi'm\b/g, "i am"],
  [/\byou're\b/g, "you are"],
  [/\bwe're\b/g, "we are"],
  [/\bthey're\b/g, "they are"],
];

// Spoken/typed lead-ins that are never part of the answer itself.
const LEADING_PHRASES: string[][] = [
  ["what", "is"], ["what", "are"], ["what", "was"], ["what", "were"],
  ["who", "is"], ["who", "are"], ["who", "was"], ["who", "were"],
  ["where", "is"], ["where", "are"], ["where", "was"], ["where", "were"],
  ["when", "is"], ["when", "are"], ["when", "was"], ["when", "were"],
  ["which", "is"], ["which", "are"], ["which", "was"], ["which", "were"],
  ["the", "answer", "is"], ["answer", "is"],
  ["i", "think", "it", "is"], ["i", "think"],
  ["i", "believe", "it", "is"], ["i", "believe"],
];
const LEADING_IT_WRAPPERS: string[][] = [
  ["it", "is"], ["that", "is"], ["this", "is"],
];
const LEADING_FILLERS = new Set(["um", "umm", "uh", "uhh", "uhm", "hmm", "erm"]);

// Number words -> integers. Ordinals map to the cardinal word they wrap.
const NUM_UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4,
  five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const NUM_TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const NUM_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NUM_SCALES: Record<string, number> = {
  thousand: 1000, million: 1000000, billion: 1000000000,
};
const NUM_ORDINALS: Record<string, string> = {
  first: "one", second: "two", third: "three", fourth: "four",
  fifth: "five", sixth: "six", seventh: "seven", eighth: "eight",
  ninth: "nine", tenth: "ten", eleventh: "eleven", twelfth: "twelve",
  thirteenth: "thirteen", fourteenth: "fourteen", fifteenth: "fifteen",
  sixteenth: "sixteen", seventeenth: "seventeen", eighteenth: "eighteen",
  nineteenth: "nineteen", twentieth: "twenty", thirtieth: "thirty",
  fortieth: "forty", fiftieth: "fifty", sixtieth: "sixty",
  seventieth: "seventy", eightieth: "eighty", ninetieth: "ninety",
  hundredth: "hundred", thousandth: "thousand", millionth: "million",
};
const NUM_WORDS = new Set([
  ...Object.keys(NUM_UNITS),
  ...Object.keys(NUM_TEENS),
  ...Object.keys(NUM_TENS),
  ...Object.keys(NUM_SCALES),
  ...Object.keys(NUM_ORDINALS),
  "hundred",
  "oh",
]);

function stripDiacritics(s: string): string {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

function tokenize(s: string): string[] {
  const cleaned = s.replace(/[^a-z0-9\s']/g, " ").replace(/'/g, " ");
  return cleaned.split(/\s+/).filter(Boolean);
}

type NumKind = "unit" | "teen" | "ten" | "hundred" | "scale";
type CardWord = { kind: NumKind; value: number };

function cardWord(token: string): CardWord | null {
  if (token in NUM_UNITS) return { kind: "unit", value: NUM_UNITS[token] };
  if (token in NUM_TEENS) return { kind: "teen", value: NUM_TEENS[token] };
  if (token in NUM_TENS) return { kind: "ten", value: NUM_TENS[token] };
  if (token === "hundred" || token === "hundredth") return { kind: "hundred", value: 100 };
  if (token in NUM_SCALES) return { kind: "scale", value: NUM_SCALES[token] };
  return null;
}

function parseUnder100(tokens: string[], i: number): { value: number; next: number } | null {
  if (i >= tokens.length) return null;
  const first = cardWord(tokens[i]);
  if (!first) return null;
  if (first.kind === "ten") {
    let value = first.value;
    let next = i + 1;
    const second = next < tokens.length ? cardWord(tokens[next]) : null;
    if (second && second.kind === "unit" && second.value > 0) {
      value += second.value;
      next++;
    }
    return { value, next };
  }
  if (first.kind === "unit" || first.kind === "teen") {
    return { value: first.value, next: i + 1 };
  }
  return null;
}

function parseUnder1000(
  tokens: string[],
  i: number,
): { value: number; next: number; hasHundred: boolean } | null {
  if (i >= tokens.length) return null;
  const first = cardWord(tokens[i]);
  if (!first) return null;
  if (first.kind === "hundred") {
    let value = 100;
    let next = i + 1;
    const rest = parseUnder100(tokens, next);
    if (rest) {
      value += rest.value;
      next = rest.next;
    }
    return { value, next, hasHundred: true };
  }
  const low = parseUnder100(tokens, i);
  if (!low) return null;
  let next = low.next;
  const hundred = next < tokens.length ? cardWord(tokens[next]) : null;
  if (hundred && hundred.kind === "hundred") {
    let value = low.value * 100;
    next++;
    const rest = parseUnder100(tokens, next);
    if (rest) {
      value += rest.value;
      next = rest.next;
    }
    return { value, next, hasHundred: true };
  }
  return { value: low.value, next, hasHundred: false };
}

function parseBig(
  tokens: string[],
  start: number,
): { value: number; next: number; place: number } | null {
  let i = start;
  let total = 0;
  let any = false;
  let place = 0;
  while (i < tokens.length) {
    const chunk = parseUnder1000(tokens, i);
    if (!chunk) break;
    any = true;
    i = chunk.next;
    const nextCard = i < tokens.length ? cardWord(tokens[i]) : null;
    if (nextCard && nextCard.kind === "scale") {
      total += chunk.value * nextCard.value;
      place = Math.max(place, nextCard.value);
      i++;
      continue;
    }
    if (chunk.hasHundred) place = Math.max(place, 100);
    total += chunk.value;
    break;
  }
  return any ? { value: total, next: i, place } : null;
}

function ordinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

type ParsedNumber = { value: number; ordinal: boolean; place: number };

function parseNumberChunk(tokens: string[]): ParsedNumber | null {
  if (tokens.length === 0) return null;
  const toks = tokens.slice();
  let ordinal = false;
  const last = toks[toks.length - 1];
  if (last in NUM_ORDINALS) {
    toks[toks.length - 1] = NUM_ORDINALS[last];
    ordinal = true;
  }
  if (toks.some((t) => t in NUM_ORDINALS)) return null;

  const big = parseBig(toks, 0);
  if (big && big.next === toks.length) {
    return { value: big.value, ordinal, place: big.place };
  }

  // Year-style forms: "nineteen sixty nine", "twenty twenty four",
  // "nineteen oh five". Two 0-99 halves concatenate.
  const left = parseUnder100(toks, 0);
  if (left && left.value >= 10 && left.value <= 99 && left.next < toks.length) {
    const s = left.next;
    let rightValue: number | null = null;
    if ((toks[s] === "oh" || toks[s] === "zero" || toks[s] === "o") && s + 2 === toks.length) {
      const unit = parseUnder100(toks, s + 1);
      if (unit && unit.next === toks.length && unit.value >= 0 && unit.value <= 9) {
        rightValue = unit.value;
      }
    } else {
      const right = parseUnder100(toks, s);
      if (right && right.next === toks.length && right.value >= 0 && right.value <= 99) {
        rightValue = right.value;
      }
    }
    if (rightValue !== null) {
      return { value: left.value * 100 + rightValue, ordinal, place: 0 };
    }
  }
  return null;
}

function formatNumber(parsed: ParsedNumber): string {
  return parsed.ordinal ? ordinalSuffix(parsed.value) : String(parsed.value);
}

function parseNumberRun(tokens: string[]): string[] | null {
  const chunks: string[][] = [[]];
  for (const tok of tokens) {
    if (tok === "and") chunks.push([]);
    else chunks[chunks.length - 1].push(tok);
  }
  if (chunks.some((c) => c.length === 0)) return null;

  let current: ParsedNumber | null = null;
  const out: string[] = [];
  for (let idx = 0; idx < chunks.length; idx++) {
    const parsed = parseNumberChunk(chunks[idx]);
    if (!parsed) return null;
    if (current && current.place >= 100 && parsed.value < current.place) {
      current = {
        value: current.value + parsed.value,
        ordinal: parsed.ordinal,
        place: current.place,
      };
    } else {
      if (current) out.push(formatNumber(current));
      if (idx > 0) out.push("and");
      current = parsed;
    }
  }
  if (current) out.push(formatNumber(current));
  return out;
}

function normalizeNumbers(tokens: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (!NUM_WORDS.has(tokens[i])) {
      out.push(tokens[i]);
      i++;
      continue;
    }
    // Find the furthest end of the contiguous number/and region.
    let maxEnd = i;
    while (maxEnd < tokens.length) {
      if (NUM_WORDS.has(tokens[maxEnd])) {
        maxEnd++;
      } else if (
        tokens[maxEnd] === "and" &&
        maxEnd + 1 < tokens.length &&
        NUM_WORDS.has(tokens[maxEnd + 1])
      ) {
        maxEnd += 2;
      } else {
        break;
      }
    }
    // Consume the longest valid numeric prefix (handles lists/years in speech).
    let consumed = 0;
    let converted: string[] | null = null;
    for (let end = maxEnd; end > i; end--) {
      const parsed = parseNumberRun(tokens.slice(i, end));
      if (parsed) {
        converted = parsed;
        consumed = end - i;
        break;
      }
    }
    if (converted) {
      out.push(...converted);
      i += consumed;
    } else {
      out.push(tokens[i]);
      i++;
    }
  }
  return out;
}

function startsWithTokens(tokens: string[], prefix: string[]): boolean {
  if (tokens.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (tokens[i] !== prefix[i]) return false;
  }
  return true;
}

function stripLeadingPrefixes(tokens: string[], includeItWrappers: boolean): string[] {
  let out = tokens.slice();
  let changed = true;
  while (changed && out.length > 0) {
    changed = false;
    if (LEADING_FILLERS.has(out[0])) {
      out = out.slice(1);
      changed = true;
      continue;
    }
    for (const phrase of LEADING_PHRASES) {
      if (startsWithTokens(out, phrase)) {
        out = out.slice(phrase.length);
        changed = true;
        break;
      }
    }
    if (changed) continue;
    if (includeItWrappers) {
      for (const phrase of LEADING_IT_WRAPPERS) {
        if (startsWithTokens(out, phrase)) {
          out = out.slice(phrase.length);
          changed = true;
          break;
        }
      }
    }
  }
  return out;
}

function normalizeInternal(s: string, includeItWrappers: boolean): string {
  let out = stripDiacritics(String(s ?? "")).toLowerCase();
  // Normalize smart quotes / apostrophes.
  out = out.replace(/[\u2018\u2019\u02bc\u2032]/g, "'");
  // Thousands separators inside numbers ("1,969" -> "1969") and ampersands.
  out = out.replace(/(\d),(?=\d)/g, "$1");
  out = out.replace(/&/g, " and ");
  // Surrounding quotes and punctuation.
  out = out.replace(/^[\s"'.,!?;:()[\]{}\-]+/, "").replace(/[\s"'.,!?;:()[\]{}\-]+$/, "");
  for (const [re, rep] of CONTRACTIONS) out = out.replace(re, rep);
  // Remaining apostrophes (possessives like ford's -> fords).
  out = out.replace(/'/g, "");
  // Dotted acronyms: S.H.I.E.L.D. -> shield.
  out = out.replace(/\b(?:[a-z]\.){2,}/g, (m) => m.replace(/\./g, ""));

  let tokens = tokenize(out).map((t) => {
    if (t === "junior") return "jr";
    if (t === "senior") return "sr";
    return t;
  });
  tokens = stripLeadingPrefixes(tokens, includeItWrappers);
  tokens = tokens.filter((t) => !ARTICLES.has(t));
  tokens = normalizeNumbers(tokens);
  return tokens.join(" ").trim();
}

export function normalizeAnswer(s: string): string {
  return normalizeInternal(s, false);
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const d: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2][j - 2] + 1);
      }
      d[i][j] = best;
    }
  }
  return d[m][n];
}

function tokenMatches(expected: string, given: string): boolean {
  if (expected === given) return true;
  // Numbers, years and ordinals must match exactly (1912 != 1913).
  if (/\d/.test(expected) || /\d/.test(given)) return false;
  const minLen = Math.min(expected.length, given.length);
  if (minLen < 4) return false;
  const dist = damerauLevenshtein(expected, given);
  if (minLen >= 8) return dist <= 2;
  return dist <= 1;
}

function significant(tokens: string[]): string[] {
  // Single-letter tokens (middle initials like "d") are treated as insignificant,
  // but single digits ("4", "8") remain meaningful.
  return tokens.filter((t) => !STOP_WORDS.has(t) && (t.length > 1 || /\d/.test(t)));
}

function fuzzyMatch(givenTokens: string[], expectedTokens: string[]): boolean {
  if (givenTokens.length === 0 || expectedTokens.length === 0) return false;

  const gSet = new Set(givenTokens);
  const eSet = new Set(expectedTokens);
  if (gSet.size === eSet.size && [...gSet].every((t) => eSet.has(t))) return true;

  const gSig = significant(givenTokens);
  const eSig = significant(expectedTokens);
  if (gSig.length === 0 || eSig.length === 0) return false;

  // Every significant expected token must appear in the answer, and the answer
  // may not add significant tokens of its own. Stop words and initials are free,
  // but missing content words ("George Washington" vs "... Carver") or extra
  // ones ("... Carver" vs "George Washington") are rejected.
  const allExpectedPresent = eSig.every((et) => gSig.some((gt) => tokenMatches(et, gt)));
  if (!allExpectedPresent) return false;
  const noExtraGiven = gSig.every((gt) => eSig.some((et) => tokenMatches(et, gt)));
  return noExtraGiven;
}

function expandCandidates(base: string[]): string[] {
  const out: string[] = [];
  for (const candidate of base) {
    out.push(candidate);
    const re = /\(([^()]*)\)/g;
    let match: RegExpExecArray | null;
    let found = false;
    while ((match = re.exec(candidate)) !== null) {
      found = true;
      const inner = match[1].trim();
      if (inner) out.push(inner);
    }
    if (found) {
      const main = candidate.replace(/\([^()]*\)/g, " ").replace(/\s+/g, " ").trim();
      if (main) out.push(main);
    }
  }
  return Array.from(new Set(out));
}

function compact(s: string): string {
  return s.replace(/\s+/g, "");
}

export function judgeAnswer(given: string, expected: string, acceptable: string[] = []): JudgeResult {
  const rawGiven = String(given ?? "");
  if (!rawGiven.trim()) return { correct: false, reason: "empty" };

  const rawExpected = String(expected ?? "");
  if (!rawExpected.trim()) return { correct: false, reason: "wrong" };

  const baseCandidates: string[] = [];
  if (typeof expected === "string" && expected.trim()) baseCandidates.push(expected);
  for (const alt of acceptable) {
    if (typeof alt === "string" && alt.trim()) baseCandidates.push(alt);
  }
  const candidates = expandCandidates(baseCandidates);
  if (candidates.length === 0) return { correct: false, reason: "wrong" };

  const rawTrimmedLower = rawGiven.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'");
  for (const cand of candidates) {
    if (rawTrimmedLower === cand.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'")) {
      return { correct: true, reason: "exact" };
    }
  }

  const normGiven = normalizeInternal(rawGiven, true);
  if (!normGiven) return { correct: false, reason: "empty" };

  const candidateNorms = candidates
    .map((cand) => normalizeInternal(cand, false))
    .filter((n) => n.length > 0);

  for (const normExpected of candidateNorms) {
    if (normGiven === normExpected) return { correct: true, reason: "normalized" };
    if (compact(normGiven) === compact(normExpected)) return { correct: true, reason: "normalized" };
  }

  const givenTokens = normGiven.split(" ");
  for (const normExpected of candidateNorms) {
    const expectedTokens = normExpected.split(" ");
    if (fuzzyMatch(givenTokens, expectedTokens)) {
      return { correct: true, reason: "fuzzy" };
    }
  }

  return { correct: false, reason: "wrong" };
}
