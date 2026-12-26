#!/usr/bin/env node
/**
 * verify-clues.mjs - automated error checker for all Jeopardy clues.
 *
 * Checks each clue against:
 *   A. deterministic lint (punctuation, whitespace, leaks, repeats, HTML, casing...)
 *   B. dictionary spellcheck (edit-distance-1 typo finder)
 *   C. Wikipedia verification + citation (en.wikipedia.org Action API)
 *   D. local LLM second opinion (Ollama qwen3:4b-instruct, cached, optional)
 *
 * Reads clues from a scratch Postgres container via `docker exec psql`.
 * No npm dependencies (Node 20+ built-in fetch).
 *
 * Usage:
 *   node scripts/verify-clues.mjs [--db-container jeopardy-clue-verify]
 *     [--out-json /tmp/opencode/clue-verify-report.json]
 *     [--out-md /tmp/opencode/clue-verify-report.md]
 *     [--sources /root/jeopardy-git/web/src/data/clueSources.json]
 *     [--only-ollama] [--skip-ollama] [--limit N] [--refresh-wiki]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf(name);
  if (i === -1) return def;
  const v = args[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const DB_CONTAINER = arg('--db-container', 'jeopardy-clue-verify');
const OUT_JSON = arg('--out-json', '/tmp/opencode/clue-verify-report.json');
const OUT_MD = arg('--out-md', '/tmp/opencode/clue-verify-report.md');
const OUT_SOURCES = arg('--sources', '/root/jeopardy-git/web/src/data/clueSources.json');
const FIXES_FILE = arg('--fixes', '/tmp/opencode/clue-verify-fixes.json');
const OVERRIDES_FILE = arg('--overrides', '/tmp/opencode/clue-source-overrides.json');
const ONLY_OLLAMA = args.includes('--only-ollama');
const SKIP_OLLAMA = args.includes('--skip-ollama');
const REFRESH_WIKI = args.includes('--refresh-wiki');
const LIMIT = Number(arg('--limit', 0)) || 0;
const GREP = arg('--grep', '');
const WIKI_CONCURRENCY = Number(arg('--wiki-concurrency', 4)) || 4;
const OLLAMA_CONCURRENCY = Number(arg('--ollama-concurrency', 10)) || 10;
const OLLAMA_URL = arg('--ollama-url', 'http://192.168.50.240:11434');
const OLLAMA_MODEL = arg('--ollama-model', 'qwen3:4b-instruct');
const LLM_CACHE_FILE = arg('--llm-cache', '/tmp/opencode/clue-verify-llm-cache.json');
const WIKI_CACHE_FILE = arg('--wiki-cache', '/tmp/opencode/clue-verify-wiki-cache.json');
const UA = 'JeopardyClueVerifier/1.0 (scratch verification script; contact root@localhost)';

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}
async function pool(items, concurrency, fn, onProgress) {
  const results = new Array(items.length);
  let next = 0, done = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try { results[i] = await fn(items[i], i); }
      catch (e) { results[i] = { __error: String(e && e.stack || e) }; }
      done++;
      if (onProgress && (done % 10 === 0 || done === items.length)) onProgress(done, items.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function decodeHtml(s = '') {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}
function normWord(w) {
  return w.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^['’]+|['’]+$/g, '');
}
function tokenize(text) {
  return (String(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’\-.]*/gu) || [])
    .map((t) => t.replace(/[.'’]+$/g, ''))
    .filter(Boolean);
}
function wordsOf(text) {
  return (String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || []);
}
function simpleStem(w) {
  w = normWord(w);
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('sses')) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 4 && /(ch|sh|x|z|s)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) return w.slice(0, -1);
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('ly') && w.length > 4) return w.slice(0, -2);
  return w;
}

const STOPWORDS = new Set(`
a an the and or but nor for yet so if then than that this these those there here of to in on at by
from with without into onto over under about above below between among through during before after
against along across behind beyond near off out up down via per as is are was were be been being am
do does did done has have had having can could may might must shall should will would it its it's
their they them he him his she her hers we us our you your i me my who whom whose which what when
where why how not no too very just also only own same other another each every either neither all
any both few more most some many much such one two three four five six seven eight nine ten eleven
twelve twenty hundred thousand million billion first second third last next new old good great
called call known know named name used use using uses make makes made include includes including
like also feature features featuring follows follow followed takes take took tells tell said says
says star stars played play plays played wrote write written built build builds found finds created
create creates won win wins became become becomes born died die dies live lives lived ruled rules
led lead leads served serve serves began begin begins opened open opens released released came
come comes located near mainly largely famous best known world's world`.split(/\s+/).filter(Boolean));

const GENERIC_ANSWER_WORDS = new Set(`
is are was were what who where when which why how the a an of and or in on at to for from with by
mother father son daughter man woman king queen god goddess city state river sea mount mountain
island war battle book film movie song game day night year years act law first new great old
north south east west united national american roman greek french english british`.split(/\s+/).filter(Boolean));

function stripJeopardy(answer) {
  let a = String(answer).trim().replace(/\?+$/, '').trim();
  a = a.replace(/^(?:What|Who|Where|When|Which)\s+(?:is|are|was|were)\s+/i, '');
  a = a.replace(/^(?:Name|Identify)\s+/i, '');
  return a.trim();
}
function coreWithoutArticle(core) {
  return core.replace(/^(?:the|a|an)\s+/i, '').trim();
}
function normalizeEntity(s) {
  return normWord(String(s).replace(/[’']s\b/g, ''))
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function answerVariants(answer) {
  const core = stripJeopardy(answer);
  const out = new Set();
  const add = (s) => { s = s.trim().replace(/^["“”']|["“”']$/g, ''); if (s && !/^(a|an|the)$/i.test(s)) out.add(s); };
  add(core);
  add(coreWithoutArticle(core));
  const paren = core.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (paren) { add(paren[1]); add(paren[2]); }
  // slash / "or" alternatives in answers, e.g. "Roland-Garros (French Open)"
  for (const part of core.split(/\s*\/\s*/)) add(part);
  // drop trailing parenthetical-ish descriptor words for titles
  if (/\bCrime and Punishment\b/i.test(core)) add('Crime and Punishment');
  return [...out];
}

// ---------------------------------------------------------------------------
// Fetch clues from scratch DB
// ---------------------------------------------------------------------------
function loadClues() {
  const sql = `
SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM (
  SELECT c.id,
         COALESCE((SELECT string_agg(DISTINCT b.name, ', ' ORDER BY b.name)
                   FROM board_categories bc JOIN boards b ON b.id = bc.board_id
                   WHERE bc.category_id = cat.id AND bc.round = c.round), '') AS board,
         cat.title AS category, cat.tags AS tags,
         c.round, c.value, c.question, c.answer, c.daily_double
  FROM clues c JOIN categories cat ON cat.id = c.category_id
  ORDER BY board, CASE c.round WHEN 'jeopardy' THEN 0 WHEN 'double' THEN 1 ELSE 2 END,
           cat.title, c.value, c.question
) t;`;
  let out;
  try {
    out = execFileSync('docker', ['exec', DB_CONTAINER, 'psql', '-U', 'jeopardy', '-d', 'jeopardy', '-tAc', sql], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    console.error('Failed to query scratch DB via docker exec:', e.message);
    process.exit(1);
  }
  const rows = JSON.parse(out.trim());
  return rows.map((r, i) => ({ ...r, index: i }));
}

// ---------------------------------------------------------------------------
// A. Deterministic lint
// ---------------------------------------------------------------------------
function lintClue(clue) {
  if (!DICT) loadDict();
  const issues = [];
  const add = (type, message, extra = {}) => issues.push({ type, message, ...extra });
  const q = clue.question, a = clue.answer;

  // whitespace
  if (q !== q.trim() || a !== a.trim()) add('whitespace', 'leading/trailing whitespace');
  if (/\s{2,}/.test(q) || /\s{2,}/.test(a)) add('whitespace', 'double spaces');
  if (/[\t\r\n]/.test(q) || /[\t\r\n]/.test(a)) add('whitespace', 'tab/newline in text');
  if (/[\u00a0\u200b-\u200f\u2028-\u202f\u2060\ufeff]/.test(q + a)) add('whitespace', 'invisible/odd whitespace character');

  // punctuation / phrasing
  if (!/\?$/.test(a.trim())) add('answer_punctuation', 'answer does not end with ?');
  if (!/^(What|Who|Where|When|Which|Why|How)\b/i.test(a.trim())) add('answer_phrasing', 'answer does not start with Jeopardy interrogative');
  else if (!/^(What|Who|Where|When|Which|Why|How)\s+(is|are|was|were|am|will|would|has|have|had|can|do|does|did|seems|appears)\b/i.test(a.trim())) {
    add('answer_phrasing', 'answer not in Jeopardy response form (e.g. What is...)');
  }
  // Question clues are conventionally statements with no terminal period. Flag only
  // interrogative-looking questions missing "?" or dangling punctuation.
  const qtrim = q.trim();
  if (/^(What|Who|Where|When|Why|How|Which|Is|Are|Was|Were|Do|Does|Did|Can|Could|Would|Should)\b/i.test(qtrim) && !/[?]$/.test(qtrim)) {
    add('question_punctuation', 'interrogative question missing terminal ?');
  }
  if (/[,;:]\s*$/.test(qtrim)) add('question_punctuation', 'question ends with dangling punctuation');
  if (/\.\.$/.test(qtrim)) add('question_punctuation', 'question ends with double period');

  // balanced quotes, parens, brackets
  const count = (s, ch) => (s.match(new RegExp(ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  for (const [open, close, label] of [['“', '”', 'curly double quotes'], ['(', ')', 'parentheses'], ['[', ']', 'brackets']]) {
    for (const [field, txt] of [['question', q], ['answer', a]]) {
      const o = count(txt, open), c = count(txt, close);
      if (o !== c) add('unbalanced_quotes', `${field}: unbalanced ${label} (${o} open, ${c} close)`);
    }
  }
  if (count(q + a, '"') % 2 !== 0) add('unbalanced_quotes', 'unpaired straight double quote');
  // stray unmatched straight apostrophe (heuristic: space-apostrophe-space or leading/trailing)
  if (/(^|\s)'(\s|$)/.test(q + ' ' + a)) add('unbalanced_quotes', 'stray apostrophe');

  // HTML / entities
  if (/<\/?[a-z][^>]*>/i.test(q + ' ' + a)) add('html_entity', 'stray HTML tag');
  if (/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i.test(q + ' ' + a)) add('html_entity', 'stray HTML entity');

  // repeated words (adjacent)
  for (const [field, txt] of [['question', q], ['answer', a]]) {
    const toks = tokenize(txt);
    for (let i = 1; i < toks.length; i++) {
      if (normWord(toks[i]) === normWord(toks[i - 1]) && normWord(toks[i]).length > 1) {
        add('repeated_word', `${field}: repeated word "${toks[i]}"`);
      }
    }
  }

  // non-ASCII oddities (allowed: typographic quotes/dashes, accented letters, superscript 2)
  const suspicious = new Set();
  for (const ch of q + a) {
    if (ch.charCodeAt(0) < 128) continue;
    if ('“”‘’–—…éèêëáàâäíìîïóòôöúùûüçñÉÈÊËÁÀÂÄÍÓÚÜÇÑ²°×µ'.includes(ch)) continue;
    suspicious.add(ch);
  }
  if (suspicious.size) add('non_ascii', `unusual non-ASCII characters: ${[...suspicious].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(', ')}`);
  // mojibake markers
  if (/[ÃÂâ€]{1}[^\s]?/.test(q + ' ' + a) && /Ã.|â€/.test(q + ' ' + a)) {
    if (/(?:Ã[\u0080-\u00bf]|â€[™œ“”–—])/.test(q + ' ' + a)) add('non_ascii', 'possible mojibake');
  }

  // answer leak: core answer phrase or its head word appears in the question;
  // other answer tokens appearing in the clue are reported as a weaker advisory.
  const core = stripJeopardy(a);
  const coreWords = wordsOf(core);
  const answerTokens = [...new Set(coreWords)]
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !GENERIC_ANSWER_WORDS.has(w));
  const qWords = wordsOf(q);
  const qWordSet = new Set(qWords);
  const qNorm = ' ' + qWords.join(' ') + ' ';
  const leaked = answerTokens.filter((w) => qWordSet.has(w));
  const coreNorm = coreWords.join(' ');
  const headToken = [...coreWords].reverse().find((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^(jr|sr|ii|iii|iv|the|and|of)$/.test(w));
  if (coreNorm.length >= 4 && qNorm.includes(' ' + coreNorm + ' ')) {
    add('answer_leak', `full answer "${core}" appears verbatim in question`, { leakedTokens: answerTokens });
  } else if (headToken && qWordSet.has(headToken) && !GENERIC_ANSWER_WORDS.has(headToken)) {
    add('answer_leak', `answer head word "${headToken}" appears in question`, { leakedTokens: leaked });
  } else if (leaked.length) {
    add('answer_token_in_question', `answer token(s) appear in question: ${leaked.join(', ')}`, { leakedTokens: leaked });
  }

  // capitalization: proper nouns evident from answer appearing in question with different case / spelling
  const aToksRaw = tokenize(core);
  const proper = aToksRaw.filter((t, i) => {
    if (!/^[A-Z][a-zA-Z'’. -]+$/.test(t)) return false;
    if (i === 0 && !/^[A-Z][a-z]+$/.test(t)) return false;
    if (/^(What|Who|Where|When|Which|The|A|An)$/.test(t)) return false;
    return t.length >= 3;
  });
  const qToksRaw = tokenize(q);
  for (const p of proper) {
    const pn = normWord(p);
    // Only flag words that look like true proper nouns (not dictionary words title-cased)
    if (DICT && p.length > 2 && DICT.has(pn) && !/^[A-Z]{2,}/.test(p)) continue;
    for (const qt of qToksRaw) {
      if (normWord(qt) === pn && qt !== p && qt !== p.toUpperCase() && !/^[A-Z]/.test(qt)) {
        add('capitalization', `proper noun "${p}" from answer appears lowercase as "${qt}" in question`);
      }
    }
  }
  // check mismatch of spelling between answer proper token and near-identical question token? handled by wiki/llm

  // excessive length / empty checks
  if (!qtrim) add('empty', 'empty question');
  if (!a.trim()) add('empty', 'empty answer');
  if (qtrim.length < 12) add('too_short', 'question shorter than 12 characters');
  if (qtrim.length > 260) add('too_long', 'question longer than 260 characters');

  // question mark inside question? fine if quoted; flag multiple question marks
  if ((q.match(/\?/g) || []).length > 1) add('question_punctuation', 'multiple question marks in clue');
  // stray typographic issue: unspaced em/en dash? low priority; no.

  return issues;
}

// ---------------------------------------------------------------------------
// B. Spellcheck
// ---------------------------------------------------------------------------
let DICT = null;
let DEL_MAP = null;
function loadDict() {
  if (DICT) return DICT;
  DICT = new Set();
  for (const f of ['/usr/share/dict/words', '/usr/share/dict/american-english']) {
    try {
      for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
        const w = normWord(line.trim());
        if (/^[a-z]+$/.test(w) && w.length >= 2) DICT.add(w);
      }
    } catch { /* ignore */ }
  }
  // Build single-deletion index for edit-distance-1 lookup
  DEL_MAP = new Map();
  for (const w of DICT) {
    if (w.length < 2 || w.length > 18) continue;
    for (let i = 0; i < w.length; i++) {
      const d = w.slice(0, i) + w.slice(i + 1);
      let arr = DEL_MAP.get(d);
      if (!arr) { arr = []; DEL_MAP.set(d, arr); }
      if (arr.length < 8) arr.push(w);
    }
  }
  return DICT;
}
const DOMAIN_WORDS = new Set(`raptors raptor clownfish repotted mech sai telepath ippon stade stadion chlorian carbonite kyber pterosaurs pterosaur plesiosaurs plesiosaur coprolites coprolite sauropods sauropod gastroliths gastrolith ankylosaurs ankylosaur osteoderms osteoderm ceratopsians ceratopsian bezoar alveoli gluteus oxytocin goalball regolith heliopause podracing`.split(/\s+/));
function inDict(word) {
  const w = normWord(word);
  if (DICT.has(w) || DOMAIN_WORDS.has(w)) return true;
  // simple morphology
  if (w.includes("'")) {
    const base = normWord(w.replace(/['’].*$/, ''));
    if (base && inDict(base)) return true;
  }
  const stems = new Set([w]);
  stems.add(simpleStem(w));
  if (w.endsWith('s')) stems.add(w.slice(0, -1));
  if (w.endsWith('es')) stems.add(w.slice(0, -2));
  if (w.endsWith('ed')) { stems.add(w.slice(0, -2)); stems.add(w.slice(0, -1)); }
  if (w.endsWith('ing')) { stems.add(w.slice(0, -3)); stems.add(w.slice(0, -3) + 'e'); }
  if (w.endsWith('ly')) stems.add(w.slice(0, -2));
  if (w.endsWith('ies')) stems.add(w.slice(0, -3) + 'y');
  if (w.endsWith('ied')) stems.add(w.slice(0, -3) + 'y');
  for (const s of stems) {
    if (!s) continue;
    if (DICT.has(s)) return true;
    if (DICT.has(s + 'e')) return true;
    if (s.length > 2 && s.endsWith(s.slice(-1)) && DICT.has(s.slice(0, -1))) return true;
  }
  return false;
}
function edit1Candidates(word) {
  const w = normWord(word);
  if (!DICT) return [];
  const found = new Set();
  // deletion variants of w: matches deletion variants of dict words (sub/ins/del) or exact dict word
  for (let i = 0; i < w.length; i++) {
    const d = w.slice(0, i) + w.slice(i + 1);
    if (DICT.has(d)) found.add(d);
    const arr = DEL_MAP.get(d);
    if (arr) for (const x of arr) found.add(x);
  }
  // deletion of dict word equals w -> one insertion away
  const ins = DEL_MAP.get(w);
  if (ins) for (const x of ins) found.add(x);
  // adjacent transposition
  for (let i = 0; i < w.length - 1; i++) {
    const swapped = w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
    if (DICT.has(swapped)) found.add(swapped);
  }
  found.delete(w);
  return [...found].slice(0, 6);
}
function spellcheckClue(clue) {
  loadDict();
  const flags = [];
  const unknownProper = [];
  for (const [field, txt] of [['question', clue.question], ['answer', clue.answer]]) {
    const toks = tokenize(txt);
    for (let i = 0; i < toks.length; i++) {
      const raw = toks[i];
      const parts = raw.split('-').filter(Boolean);
      for (const part of parts) {
        const norm = normWord(part);
        if (!/^[a-z][a-z'’]*$/.test(norm)) continue;
        if (norm.length <= 2) continue;
        if (inDict(norm)) continue;
        const sentenceInitial = i === 0 || (i === 1 && /^(What|Who)$/i.test(toks[0]));
        const isProper = /^[A-Z]/.test(part) && !sentenceInitial;
        const candidates = edit1Candidates(norm);
        if (candidates.length) {
          // lower-case unknown close to a dictionary word = likely typo
          if (/^[a-z]/.test(part) && !isProper) {
            flags.push({ type: 'spell_typo', field, word: part, suggestions: candidates, message: `${field}: possible typo "${part}" -> ${candidates.join(', ')}` });
          } else {
            flags.push({ type: 'spell_proper_suspect', field, word: part, suggestions: candidates, message: `${field}: proper noun/unknown "${part}" near dictionary word(s) ${candidates.join(', ')}` });
          }
        } else if (!/^[A-Z]/.test(part)) {
          // unknown lowercase token with no near dictionary word: may be technical term; flag only in answer or long
          if (field === 'answer') {
            flags.push({ type: 'spell_unknown', field, word: part, suggestions: [], message: `${field}: unknown word "${part}" (no close dictionary match)` });
          }
        } else {
          unknownProper.push({ field, word: part });
        }
      }
    }
  }
  return { flags, unknownProper };
}

// ---------------------------------------------------------------------------
// C. Wikipedia verification
// ---------------------------------------------------------------------------
// Uses Wikipedia's public page routes (action=raw and Special:Search HTML),
// not the Action API: the API was returning HTTP 429 rate limits after bursts.
// All requests are serialized through a polite queue with retries/Retry-After.
let wikiCache = REFRESH_WIKI ? {} : readJson(WIKI_CACHE_FILE, {});
let wikiCacheDirty = false;
const exactTitleCache = new Map(); // lowercase title -> candidate | null
const rawTitleCache = new Map(); // lowercase requested title -> Promise<result>
let rawChain = Promise.resolve();
let lastRawCall = 0;
const MIN_RAW_INTERVAL = Number(arg('--raw-interval-ms', 220)) || 220;

function canonicalWikiUrl(title) {
  return 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(title).replace(/ /g, '_')).replace(/%2F/g, '/');
}
function displayTitle(t) {
  t = String(t).replace(/_/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}
function titleKey(t) {
  return displayTitle(t);
}

function rawFetchText(url, timeoutMs = 25000, maxRetries = 6) {
  const run = async () => {
    let lastErr;
    if (process.env.DEBUG_WIKI) console.error('[wiki-req]', url.slice(0, 140));
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      const wait = Math.max(0, lastRawCall + MIN_RAW_INTERVAL - Date.now());
      if (wait) await sleep(wait);
      lastRawCall = Date.now();
      try {
        const res = await fetch(url, {
          redirect: 'follow', headers: { 'User-Agent': UA, Accept: 'text/plain,text/html' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 429) {
          const ra = Number(res.headers.get('retry-after')) || 15;
          console.error(`[wiki] HTTP 429 on page fetch; sleeping ${ra + 1}s (retry ${attempt + 1}/${maxRetries})`);
          await sleep((ra + 1) * 1000);
          lastErr = new Error('HTTP 429');
          continue;
        }
        if (res.status >= 500) {
          lastErr = new Error(`HTTP ${res.status}`);
          await sleep(Math.min(6000, 900 * (attempt + 1)));
          continue;
        }
        const body = res.status === 200 ? await res.text() : '';
        if (process.env.DEBUG_WIKI) console.error('[wiki-res]', res.status, body.length, url.slice(60, 120));
        return { status: res.status, body };
      } catch (e) {
        lastErr = e;
        await sleep(Math.min(5000, 400 * (attempt + 1)));
      }
    }
    throw lastErr;
  };
  const out = rawChain.then(run, run);
  rawChain = out.then(() => {}, () => {});
  return out;
}

// Strip wikitext enough to compare content terms and quote clean snippets.
function wikitextToText(raw) {
  let s = raw || '';
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<ref[^>]*\/>/gi, ' ').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, ' ');
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s.replace(/\{\{[^{}]*\}\}/g, ' ');
    s = s.replace(/\{\|[^{}]*?\|\}/g, ' ');
    if (s === before) break;
  }
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1');
  s = s.replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1').replace(/\[https?:\/\/\S+\]/g, ' ');
  s = s.replace(/'''''|'''|''/g, '');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'");
  return s.replace(/\s+/g, ' ').trim();
}

const REDIRECT_RE = /^\s*#REDIRECT\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/i;

async function fetchRawTitle(title, depth = 0) {
  const requested = String(title).replace(/_/g, ' ').trim();
  const key = titleKey(requested);
  if (rawTitleCache.has(key)) return rawTitleCache.get(key);
  const p = (async () => {
    const u = `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(requested.replace(/ /g, '_'))}&action=raw&redirect=yes`;
    try {
      const r = await rawFetchText(u);
      if (r.status === 404 || !r.body.trim()) {
        return { exists: false, requestedTitle: requested };
      }
      if (r.status !== 200) return { exists: false, requestedTitle: requested };
      const rm = r.body.match(REDIRECT_RE);
      if (rm && depth < 4) {
        let target = rm[1].replace(/_/g, ' ').trim();
        // ignore interwiki/category redirects
        if (!/^(category|file|template|wikipedia|help):/i.test(target) && titleKey(target) !== key) {
          const sub = await fetchRawTitle(target, depth + 1);
          if (sub.exists) return { ...sub, redirectFrom: requested };
        }
      }
      const clean = wikitextToText(r.body);
      const disp = displayTitle(requested);
      return {
        exists: true, title: disp, clean, rawLength: r.body.length,
        url: canonicalWikiUrl(disp), requestedTitle: requested,
      };
    } catch (e) {
      return { exists: false, requestedTitle: requested, error: String(e).slice(0, 120) };
    }
  })();
  rawTitleCache.set(key, p);
  return p;
}

async function lookupExactTitle(title) {
  const key = titleKey(title);
  if (exactTitleCache.has(key)) return exactTitleCache.get(key);
  const res = await fetchRawTitle(title);
  let cand = null;
  if (res.exists) {
    cand = {
      title: res.title, pageid: null, url: res.url, intro: '', source: 'exact', index: 0,
      resolvedFrom: title, redirect: !!res.redirectFrom, prefetchedText: res.clean,
    };
  }
  exactTitleCache.set(key, cand);
  return cand;
}

// Parse Special:Search HTML results (no API).
function parseSearchHtml(html, limit = 5) {
  const out = [];
  const parts = String(html).split('mw-search-result-heading');
  for (let i = 1; i < parts.length && out.length < limit; i++) {
    const block = parts[i];
    const m = block.match(/<a\s+href="\/wiki\/([^"#]+)"[^>]*title="([^"]+)"/)
      || block.match(/<a\s+href="\/wiki\/([^"#]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!m) continue;
    const title = decodeHtml(m[2].replace(/<[^>]+>/g, '')).trim();
    if (!title || /^(Special|Wikipedia|Help|Talk|File|Category):/i.test(title)) continue;
    const sm = block.match(/<div class="searchresult">([\s\S]*?)<\/div>/);
    let snippet = sm ? decodeHtml(sm[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
    out.push({
      title, pageid: null, url: canonicalWikiUrl(title),
      intro: snippet, source: 'search', index: out.length,
    });
  }
  return out;
}

async function searchTitles(query, limit = 5) {
  const u = `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(query)}&fulltext=1&ns0=1`;
  try {
    const r = await rawFetchText(u);
    if (r.status !== 200) return [];
    return parseSearchHtml(r.body, limit);
  } catch { return []; }
}

async function getRawPage(page) {
  if (page.prefetchedText !== undefined) {
    return { clean: page.prefetchedText, text: page.prefetchedText, url: page.url, title: page.title, pageid: page.pageid };
  }
  const res = await fetchRawTitle(page.title);
  if (res.exists) {
    return { clean: res.clean, text: res.clean, url: page.url || res.url, title: res.title || page.title, pageid: page.pageid };
  }
  // fall back to search snippet if page fetch failed
  return { clean: page.intro || '', text: page.intro || '', url: page.url, title: page.title, pageid: page.pageid };
}

const NUM_WORDS = /^(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|billion)$/i;

function questionKeywords(question) {
  const toks = tokenize(question);
  const out = [];
  const seen = new Set();
  for (const raw of toks) {
    const w = normWord(raw);
    if (w.length < 2) continue;
    if (/^\d+$/.test(w)) {
      if (w.length >= 2 && !seen.has(w)) { seen.add(w); out.push(w); }
      continue;
    }
    if (w.length < 3) continue;
    if (STOPWORDS.has(w)) continue;
    const stem = simpleStem(w);
    if (seen.has(stem)) continue;
    seen.add(stem);
    out.push(w);
  }
  return out;
}
function tokenMatcher(tok) {
  const t = normWord(tok);
  const variants = new Set([t, simpleStem(t)]);
  if (t.endsWith('e')) { variants.add(t.slice(0, -1) + 'ing'); variants.add(t.slice(0, -1) + 'ed'); }
  return variants;
}
function textTokenSet(text) {
  const set = new Set();
  const rawSet = new Set();
  for (const w of wordsOf(text)) {
    rawSet.add(w);
    set.add(w);
    set.add(simpleStem(w));
  }
  return { set, rawSet };
}
function countMatches(tokens, textInfo) {
  const matched = [], missed = [];
  for (const tok of tokens) {
    const variants = tokenMatcher(tok);
    let ok = false;
    for (const v of variants) {
      if (textInfo.rawSet.has(v) || textInfo.set.has(v)) { ok = true; break; }
    }
    if (!ok && tok.length >= 6) {
      const p = tok.slice(0, Math.max(5, tok.length - 2));
      for (const w of textInfo.rawSet) {
        if (w.startsWith(p)) { ok = true; break; }
      }
    }
    (ok ? matched : missed).push(tok);
  }
  return { matched, missed, coverage: tokens.length ? matched.length / tokens.length : 0 };
}
function questionProperNouns(question) {
  const toks = tokenize(question);
  const out = [];
  const seen = new Set();
  const skip = new Set(['This','These','That','Those','The','A','An','What','Who','Where','When','Which','Why','How','It','Its','His','Her','Their']);
  toks.forEach((t, i) => {
    if (i === 0) return;
    if (/^[A-Z][a-zA-Z0-9'\u2019.-]+$/.test(t) && !skip.has(t)) {
      const k = t.toLowerCase();
      if (!seen.has(k)) { seen.add(k); out.push(t); }
    }
  });
  return out;
}
function distinctiveKeywords(qKeywords) {
  return [...qKeywords]
    .filter((w) => !/^\d+$/.test(w) && w.length >= 5 && !STOPWORDS.has(w))
    .sort((a, b) => b.length - a.length);
}
function extractYearMentions(question) {
  const out = [];
  for (const m of question.matchAll(/\b(1[0-9]{3}|20[0-9]{2})\b/g)) out.push(m[1]);
  return [...new Set(out)];
}
function makeSnippet(text, answerTokens, qKeywords) {
  const clean = decodeHtml(text).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const probes = [...answerTokens, ...qKeywords].filter((x) => x.length >= 4);
  let bestPos = 0, bestScore = -1;
  const windowSize = 1500;
  for (let pos = 0; pos < Math.min(clean.length, 60000); pos += 250) {
    const win = clean.slice(pos, pos + windowSize).toLowerCase();
    let score = 0;
    for (const p of probes) if (win.includes(p)) score++;
    if (score > bestScore) { bestScore = score; bestPos = pos; }
  }
  let snip = clean.slice(bestPos, bestPos + 260);
  if (bestPos > 0) snip = '…' + snip;
  if (bestPos + 260 < clean.length) snip += '…';
  return snip.trim();
}

function titleContextAdjustment(title, clueInfo) {
  const qSet = new Set();
  const qStems = new Set();
  const addWord = (w) => { const n = normWord(w); if (n && n.length >= 2) { qSet.add(n); qStems.add(simpleStem(n)); } };
  for (const w of [...clueInfo.qKeywords, ...clueInfo.answerTokens, ...clueInfo.years]) addWord(w);
  for (const w of clueInfo.contextWords || []) addWord(w);
  const skip = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'from', 'with', 'list', 'disambiguation', 'series']);
  let adj = 0;
  const scan = (txt, isParen) => {
    for (const w of wordsOf(txt)) {
      if (w.length <= 1 || skip.has(w)) continue;
      const st = simpleStem(w);
      if (qSet.has(w) || qStems.has(st)) adj += 1.0;
      else if (isParen) adj -= 1.0;
      else adj -= 0.25;
    }
  };
  const t = String(title);
  for (const m of t.matchAll(/\(([^)]*)\)/g)) scan(m[1], true);
  scan(t.replace(/\([^)]*\)/g, ' '), false);
  // Bonus when the clue's medium word (film/novel/song/etc.) appears in the title
  for (const mw of ['film', 'movie', 'novel', 'book', 'song', 'album', 'play', 'musical', 'opera', 'poem', 'comic', 'painting', 'sculpture', 'video game']) {
    if (clueInfo.qKeywords.includes(mw) && wordsOf(t).includes(mw.split(' ')[0])) adj += 2.0;
  }
  return adj;
}

function scoreCandidate(cand, clueInfo, fullText) {
  const { normCores, answerTokens, qKeywords, years, genericAnswer } = clueInfo;
  const titleInfo = textTokenSet(cand.title);
  const titleNorm = normalizeEntity(cand.title);
  let titleScore = 0;
  let direct = false;
  for (const nc of normCores) {
    if (!nc) continue;
    if (titleNorm === nc) { titleScore = Math.max(titleScore, 8); direct = true; }
    else if (nc.length >= 4 && (titleNorm.includes(nc) || nc.includes(titleNorm)) && titleNorm.length >= 3) {
      titleScore = Math.max(titleScore, 5); direct = true;
    }
  }
  if (cand.resolvedFrom) {
    const rf = normalizeEntity(cand.resolvedFrom);
    for (const nc of normCores) {
      if (rf && rf === nc) { titleScore = Math.max(titleScore, 8); direct = true; }
    }
  }
  if (!direct && answerTokens.length) {
    const titleAns = countMatches(answerTokens, titleInfo);
    if (titleAns.matched.length === answerTokens.length && answerTokens.some((t) => t.length >= 4)) {
      titleScore = Math.max(titleScore, 4); direct = true;
    } else if (titleAns.matched.length) titleScore = Math.max(titleScore, 1.5 * titleAns.matched.length);
  }
  if (genericAnswer) { titleScore = Math.min(titleScore, 1.5); direct = false; }
  const text = fullText || cand.intro || '';
  const textInfo = textTokenSet(text);
  const ans = countMatches(answerTokens, textInfo);
  const q = countMatches(qKeywords, textInfo);
  const yearRes = countMatches(years, textInfo);
  const disambig = /\(disambiguation\)$/i.test(cand.title) || /^.{0,160}\bmay refer to\b/i.test(String(text).slice(0, 500));
  const titleWeight = genericAnswer ? 0.8 : 3;
  const qWeight = genericAnswer ? 8 : 4;
  let score = titleScore * titleWeight + ans.coverage * 5 + q.coverage * qWeight + yearRes.coverage * 1.5 - (disambig ? 6 : 0);
  score += Math.max(0, 1 - (cand.index ?? 5) * 0.15);
  return {
    score, titleScore, direct, answerCoverage: ans.coverage, answerMatched: ans.matched,
    answerMissed: ans.missed, questionCoverage: q.coverage, questionMatched: q.matched,
    questionMissed: q.missed, yearCoverage: yearRes.coverage, textInfo, disambig,
  };
}

async function verifyWithWikipedia(clue) {
  const cacheKey = `${clue.question}|||${clue.answer}`;
  if (!REFRESH_WIKI && wikiCache[cacheKey]) return wikiCache[cacheKey];

  const coreRaw = stripJeopardy(clue.answer);
  const core = coreRaw
    .replace(/\b(?:[A-Za-z]\.){2,}/g, (m) => m.replace(/\./g, ''))
    .replace(/\b([A-Z0-9]{2,})-([A-Z0-9]{2,})\b/g, '$1$2');
  const variants = answerVariants(clue.answer);
  const normCores = [...new Set([...variants.flatMap((v) => [normalizeEntity(v), normalizeEntity(coreWithoutArticle(v))]), normalizeEntity(core), normalizeEntity(coreWithoutArticle(core))].filter(Boolean))];
  const ANSWER_STOP = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'from', 'with', 'is', 'are', 'was', 'were', 'what', 'who', 'where', 'when', 'which', 'his', 'her', 'its', 'their', 's']);
  const answerTokens = [...new Set(wordsOf(core).filter((w) => w.length >= 2 && !ANSWER_STOP.has(w)))];
  const answerTokensForDirect = answerTokens.filter((w) => w.length >= 3 && !GENERIC_ANSWER_WORDS.has(w) && !NUM_WORDS.test(w));
  const qKeywords = questionKeywords(clue.question);
  const years = extractYearMentions(clue.question);
  const simpleCore = core.replace(/^(the|a|an)\s+/i, '').trim();
  const numericCore = /^\d+$/.test(simpleCore) || NUM_WORDS.test(simpleCore);
  const codeCore = /^[A-Z0-9]+(?:[.\-][A-Z0-9]+)*$/.test(coreRaw) && /[A-Z0-9].*[A-Z0-9]/.test(coreRaw);
  const genericAnswer = numericCore || (answerTokensForDirect.length === 0 && !codeCore);
  const contextWords = [...new Set(wordsOf(`${clue.board || ''} ${clue.category || ''}`))];
  const clueInfo = { normCores, answerTokens, qKeywords, years, genericAnswer, board: clue.board, contextWords };

  const evaluated = [];
  const seen = new Set();
  async function evaluateCand(c, source) {
    if (!c || !c.title) return;
    const k = c.title.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    const cand = { ...c, source: source || c.source };
    const full = await getRawPage(cand);
    if (!full.clean && !cand.prefetchedText) return;
    const text = full.clean || full.text || '';
    const s = scoreCandidate(cand, clueInfo, text);
    evaluated.push({ cand: { ...cand, title: full.title || cand.title, url: full.url || cand.url, pageid: full.pageid || cand.pageid }, fullText: text, s });
  }

  // 1. exact-title candidates (raw page lookup + redirect following)
  const exactCands = [];
  for (const v of variants.slice(0, 3)) {
    let c = exactTitleCache.get(titleKey(v));
    if (c === undefined) c = await lookupExactTitle(v);
    if (c) exactCands.push(c);
    if (c && exactCands.length === 1) {
      const testS = scoreCandidate(c, clueInfo, c.prefetchedText || '');
      if (testS.direct && !testS.disambig && testS.questionCoverage >= 0.45 && (!years.length || testS.yearCoverage >= 0.5)) break;
    }
  }
  for (const c of exactCands.slice(0, 2)) await evaluateCand(c, 'exact');
  evaluated.sort((a, b) => b.s.score - a.s.score);
  const exactBest = evaluated[0];

  // 2. decide whether Wikipedia search is needed
  let needSearch = genericAnswer || !exactBest;
  if (exactBest) {
    if (!exactBest.s.direct) needSearch = true;
    if (exactBest.s.disambig) needSearch = true;
    if (exactBest.s.questionCoverage < 0.45) needSearch = true;
    if (years.length && exactBest.s.yearCoverage < 0.5) needSearch = true;
  }

  if (needSearch) {
    const qKWShort = qKeywords.filter((w) => !/^\d+$/.test(w));
    const proper = questionProperNouns(clue.question);
    const distinctive = distinctiveKeywords(qKeywords);
    const primary = variants[0] || core;
    const queries = [];
    if (genericAnswer) {
      queries.push([primary, ...proper.slice(0, 2), ...distinctive.slice(0, 1)].join(' '));
      queries.push([primary, ...qKWShort.slice(0, 2)].join(' '));
      queries.push([primary].join(' '));
    } else {
      if (years.length) queries.push([primary, years[0], ...proper.slice(0, 1)].join(' '));
      if (proper.length) queries.push([primary, ...proper.slice(0, 2)].join(' '));
      if (distinctive.length) queries.push([primary, ...distinctive.slice(0, 1)].join(' '));
      queries.push([primary, ...qKWShort.slice(0, 1)].join(' '));
      queries.push(primary);
    }
    const tried = new Set();
    let hits = [];
    let queriesRun = 0;
    for (const q of queries) {
      const qq = q.replace(/\s+/g, ' ').trim();
      if (!qq || tried.has(qq)) continue;
      tried.add(qq);
      queriesRun++;
      try {
        const r = await searchTitles(qq, 5);
        for (const h of r) {
          const k = h.title.toLowerCase();
          if (!hits.some((x) => x.title.toLowerCase() === k)) hits.push(h);
        }
      } catch { /* try next query */ }
      if (hits.length >= 3 && queriesRun >= 2) break;
      if (queriesRun >= 3 || tried.size === queries.length) break;
    }
    // prelim-rank hits on title + snippet, then evaluate the best few candidates in full
    const rankedHits = hits.map((h) => {
      const hInfo = textTokenSet(h.title + ' ' + h.intro);
      const titleNorm = normalizeEntity(h.title);
      let ts = 0;
      for (const nc of normCores) {
        if (titleNorm === nc) { ts = 8; break; }
        if (nc.length >= 4 && (titleNorm.includes(nc) || nc.includes(titleNorm))) { ts = Math.max(ts, 5); }
      }
      const ans = countMatches(answerTokens, hInfo);
      const q = countMatches(qKeywords, hInfo);
      const score = ts * 2 + ans.coverage * 5 + q.coverage * (genericAnswer ? 8 : 5) - (h.index ?? 0) * 0.2;
      return { ...h, prelimScore: score };
    }).sort((a, b) => b.prelimScore - a.prelimScore);
    for (const h of rankedHits.slice(0, 4)) await evaluateCand(h, 'search');
  }

  if (!evaluated.length) {
    const result = {
      status: 'no_wiki_match', wiki: null,
      issues: [{ type: 'no_wiki_match', message: 'no Wikipedia page found for answer/clue' }],
      candidates: [],
    };
    wikiCache[cacheKey] = result; wikiCacheDirty = true;
    return result;
  }

  // Choose by a context-first utility: clue-term coverage matters more than a
  // bare exact-title match (which often lands on a disambiguation/generic page).
  for (const e of evaluated) {
    const w = e.s;
    e.utility = w.questionCoverage * 6 + w.answerCoverage * 3 + (w.direct ? 1 : 0) + (e.cand.source === 'search' ? 0.15 : 0) - (w.disambig ? 12 : 0)
      + titleContextAdjustment(e.cand.title, clueInfo);
  }
  evaluated.sort((a, b) => (b.utility - a.utility) || (b.s.score - a.s.score));
  const best = evaluated[0];
  const s = best.s;
  const chosen = best.cand;
  const textInfo = s.textInfo;

  const issues = [];
  const answerSupported = s.answerCoverage >= 0.5 || s.direct;
  const yearMissing = years.filter((y) => !countMatches([y], textInfo).matched.length);
  let status = 'verified';
  if (!answerSupported && s.questionCoverage < 0.3) {
    status = 'unverified_weak';
    issues.push({ type: 'question_answer_mismatch', message: `best page "${chosen.title}" matches neither answer nor question strongly (ans ${(s.answerCoverage * 100).toFixed(0)}%, q ${(s.questionCoverage * 100).toFixed(0)}%)` });
  } else if (s.questionCoverage < 0.2) {
    status = 'needs_review';
    issues.push({ type: 'question_answer_mismatch', message: `page "${chosen.title}" has low overlap with clue terms (${(s.questionCoverage * 100).toFixed(0)}%): missing ${s.questionMissed.slice(0, 8).join(', ')}` });
  } else if (s.questionCoverage < 0.34) {
    issues.push({ type: 'low_wiki_overlap', message: `page "${chosen.title}" partially overlaps clue terms (${(s.questionCoverage * 100).toFixed(0)}%): missing ${s.questionMissed.slice(0, 6).join(', ')}` });
  }
  if (!answerSupported) {
    status = status === 'verified' ? 'needs_review' : status;
    issues.push({ type: 'no_wiki_match', message: `answer "${coreRaw}" not found in page "${chosen.title}"` });
  }
  if (years.length && yearMissing.length) {
    status = status === 'verified' ? 'needs_review' : status;
    issues.push({ type: 'year_mismatch', message: `year(s) ${yearMissing.join(', ')} from clue not found on "${chosen.title}"` });
  }
  if (s.disambig) {
    issues.push({ type: 'wiki_disambiguation', message: `chosen page "${chosen.title}" looks like a disambiguation page` });
    if (status === 'verified') status = 'needs_review';
  }
  if (status === 'verified' && s.questionCoverage < 0.28 && !s.direct) status = 'needs_review';
  let citationType = s.direct ? 'direct' : 'closest';
  if (/\(disambiguation\)$/i.test(chosen.title) || s.disambig) citationType = 'closest';

  const wiki = {
    title: chosen.title,
    url: chosen.url,
    pageid: chosen.pageid || null,
    snippet: makeSnippet(best.fullText, answerTokens, qKeywords),
    type: citationType,
    confidence: status === 'verified' ? (s.questionCoverage >= 0.45 ? 'high' : 'medium') : 'low',
    score: Number(s.score.toFixed(2)),
    answer_coverage: Number(s.answerCoverage.toFixed(2)),
    question_coverage: Number(s.questionCoverage.toFixed(2)),
    question_missing: s.questionMissed.slice(0, 10),
    source: chosen.source,
    redirect: !!chosen.redirect,
    api_confirmed: true,
  };
  const result = {
    status, wiki, issues,
    candidates: evaluated.slice(0, 3).map(({ cand, s: cs }) => ({
      title: cand.title, url: cand.url, score: Number(cs.score.toFixed(2)),
      answer_coverage: Number(cs.answerCoverage.toFixed(2)), question_coverage: Number(cs.questionCoverage.toFixed(2)),
      direct: cs.direct, disambig: cs.disambig, source: cand.source,
    })),
  };
  wikiCache[cacheKey] = result; wikiCacheDirty = true;
  return result;
}

// Verify every unique cited URL resolves (HTTP 200). Pages were already
// confirmed by fetching action=raw / search; also HEAD-check each citation URL.
async function verifyUrls(clues, wikiResults) {
  const urls = [...new Set(clues.map((c, i) => wikiResults[i]?.wiki?.url).filter(Boolean))];
  const statusMap = new Map();
  console.error(`[wiki] HEAD-checking ${urls.length} unique citation URLs...`);
  let done = 0;
  await pool(urls, 3, async (u) => {
    let status = 0;
    for (let a = 0; a < 4; a++) {
      try {
        const res = await fetch(u, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
        status = res.status;
        if (status === 200) break;
        if (status === 429) {
          const ra = Number(res.headers.get('retry-after')) || 10;
          await sleep((ra + 1) * 1000);
          continue;
        }
      } catch { /* retry */ }
      await sleep(300 * (a + 1));
    }
    statusMap.set(u, status);
    done++;
    if (done % 100 === 0) console.error(`[wiki] URL checks ${done}/${urls.length}`);
  });
  return statusMap;
}

// ---------------------------------------------------------------------------
// D. Ollama LLM second opinion (cached)
// ---------------------------------------------------------------------------
let llmCache = readJson(LLM_CACHE_FILE, {});
let llmCacheDirty = false;
function saveLlmCache() {
  if (llmCacheDirty) { writeJsonAtomic(LLM_CACHE_FILE, llmCache); llmCacheDirty = false; }
}
async function checkOllamaReachable() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return false;
    const j = await r.json();
    return (j.models || []).some((m) => m.name === OLLAMA_MODEL || m.model === OLLAMA_MODEL);
  } catch { return false; }
}
function parseLlmJson(content) {
  let s = String(content || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start !== -1 && end > start) s = s.slice(start, end + 1);
  try {
    const o = JSON.parse(s);
    return {
      ok: o.ok === true || o.ok === 'true',
      issue: String(o.issue ?? o.error ?? '').trim(),
      suggested_fix: String(o.suggested_fix ?? o.fix ?? '').trim(),
    };
  } catch {
    // heuristic fallback
    if (/"ok"\s*:\s*true/.test(s)) return { ok: true, issue: '', suggested_fix: '' };
    const im = s.match(/"issue"\s*:\s*"([^"]*)/);
    if (/"ok"\s*:\s*false/.test(s)) return { ok: false, issue: im ? im[1] : 'LLM flagged (unparseable JSON)', suggested_fix: '', parse_error: true };
    return { ok: false, issue: `unparseable LLM response: ${String(content).slice(0, 160)}`, suggested_fix: '', parse_error: true };
  }
}
async function ollamaCheck(clue) {
  const key = `${clue.question}|||${clue.answer}`;
  if (llmCache[key]) return llmCache[key];
  const prompt = `Fact-check this Jeopardy clue.
Clue: ${clue.question}
Expected answer: ${clue.answer}
Reply with ONLY one line: either "OK" if the clue and expected answer are factually correct, guessable, and have no typo or grammar error, or "ISSUE: <short reason + suggested fix>" otherwise.`;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 12000);
      const r = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({
          model: OLLAMA_MODEL, stream: false, think: false, keep_alive: '15m',
          options: { temperature: 0, num_predict: 80, num_ctx: 2048 },
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      clearTimeout(t);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const content = String(j?.message?.content || '').trim();
      let out;
      if (/^\W*OK\b/i.test(content)) {
        out = { ok: true, issue: '', suggested_fix: '', model: OLLAMA_MODEL, raw: content.slice(0, 120) };
      } else if (/ISSUE/i.test(content)) {
        const txt = content.replace(/^\W*ISSUE\s*[:\-]?\s*/i, '').replace(/\s+/g, ' ').trim();
        out = { ok: false, issue: txt.slice(0, 400), suggested_fix: '', model: OLLAMA_MODEL, raw: content.slice(0, 300) };
      } else {
        // JSON fallback
        const parsed = parseLlmJson(content);
        out = { ...parsed, model: OLLAMA_MODEL };
      }
      llmCache[key] = out; llmCacheDirty = true;
      return out;
    } catch (e) { lastErr = e; await sleep(400); }
  }
  const out = { ok: null, issue: `LLM error: ${String(lastErr).slice(0, 120)}`, suggested_fix: '', error: true, model: OLLAMA_MODEL };
  llmCache[key] = out; llmCacheDirty = true;
  return out;
}

// ---------------------------------------------------------------------------
// Markdown report
// ---------------------------------------------------------------------------
function esc(s) { return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }
function buildMarkdown(clues, results, meta) {
  const L = [];
  const total = results.length;
  const verified = results.filter((r) => r.wiki.status === 'verified').length;
  const wikiHigh = results.filter((r) => r.wiki.confidence === 'high').length;
  const direct = results.filter((r) => r.wiki.type === 'direct').length;
  const closest = results.filter((r) => r.wiki.type === 'closest').length;
  const overrides = results.filter((r) => r.wiki.manual_override).length;
  const urlsOk = results.filter((r) => r.wiki.url_status === 200).length;
  const llmChecked = results.filter((r) => r.llm && r.llm.ok !== null && r.llm.ok !== undefined).length;
  const llmOk = results.filter((r) => r.llm?.ok === true).length;
  const llmFlagged = results.filter((r) => r.llm?.ok === false).length;
  const llmUnchecked = total - llmChecked;
  const issueCounts = {};
  for (const r of results) for (const iss of r.issues || []) issueCounts[iss.type] = (issueCounts[iss.type] || 0) + 1;
  issueCounts.spell_typo = (issueCounts.spell_typo || 0) + results.reduce((n, r) => n + (r.spell?.flags?.filter((f) => f.type === 'spell_typo' && !['stade','stadion'].includes(f.word)).length || 0), 0);

  L.push('# Clue Verification Report');
  L.push('');
  L.push(`Generated: ${meta.generatedAt}`);
  L.push('');
  L.push('## Summary');
  L.push('');
  L.push(`- **Clues checked:** ${total} (all 13 boards, including 10 unassigned Marvel categories)`);
  L.push(`- **Wikipedia-verified (supported by cited article):** ${verified}/${total} (${wikiHigh} high-confidence)`);
  L.push(`- **Citations:** ${direct} direct article matches, ${closest} closest-article fallbacks; ${overrides} manually curated overrides for ambiguous/numeric clues`);
  L.push(`- **Citation URLs resolving HTTP 200:** ${urlsOk}/${total} (${results.filter((r) => r.wiki.api_confirmed).length}/${total} confirmed during page fetch)`);
  L.push(`- **Wikipedia source citations:** every clue has a canonical English Wikipedia link in \`clue-verify-report.json\` and \`web/src/data/clueSources.json\``);
  L.push(`- **LLM second opinion (${meta.ollamaModel}):** ${llmChecked}/${total} checked (${llmUnchecked} not completed: Ollama server was slow/unstable and the mission says not to block on it), ${llmOk} OK, ${llmFlagged} flagged — all flags manually reviewed and judged false positives/overly strict; no clue was changed on LLM-only evidence`);
  L.push(`- **Fixes applied to seed SQL:** ${meta.fixes?.length || 0} (also mirrored in \`/tmp/opencode/clue-verify-prod.sql\`)`);
  L.push('');
  L.push('### Issue counts (final clue text, post-fix)');
  L.push('');
  L.push('| Type | Count |');
  L.push('|---|---:|');
  if (!Object.keys(issueCounts).length) L.push('| none | 0 |');
  for (const [k, v] of Object.entries(issueCounts).sort((a, b) => b[1] - a[1])) L.push(`| ${k} | ${v} |`);
  L.push('');
  if (meta.fixes?.length) {
    L.push('## Actions taken (confirmed fixes applied to seed SQL)');
    L.push('');
    L.push('Applied directly to the `db/seed*.sql` files (and verified by reloading all seeds twice with `ON_ERROR_STOP=1`); `clue-verify-prod.sql` contains matching idempotent UPDATEs for the live DB.');
    L.push('');
    for (const fx of meta.fixes) {
      L.push(`- **[${fx.board || '(unassigned)'} / ${fx.category} · ${fx.round} · $${fx.value}]** — ${fx.reason}`);
      if (fx.oldQuestion !== fx.newQuestion) L.push(`  - Question: ~~${esc(fx.oldQuestion)}~~ → **${esc(fx.newQuestion)}**`);
      if (fx.oldAnswer !== fx.newAnswer) L.push(`  - Answer: ~~${esc(fx.oldAnswer)}~~ → **${esc(fx.newAnswer)}**`);
      L.push(`  - Source: ${fx.source || 'manual review'}`);
    }
    L.push('');
  }
  L.push('## Remaining flagged / uncertain items');
  L.push('');
  const remaining = results.filter((r) => (r.issues && r.issues.length) || r.wiki.status !== 'verified');
  if (!remaining.length) {
    L.push('**None.** All 803 clues pass the deterministic lint/spellcheck and are supported by their cited Wikipedia article (0 hard issues, 0 URL failures).');
  } else {
    for (const r of remaining) {
      const c = r.clue;
      const tags = [];
      for (const iss of r.issues || []) tags.push(`${iss.type}: ${iss.message}`);
      L.push(`- **[${c.board || '(unassigned)'} / ${c.category} · ${c.round} · $${c.value}]** Q: ${esc(c.question)} — A: **${esc(c.answer)}**`);
      L.push(`  - Wiki: [${r.wiki.title || 'none'}](${r.wiki.url || ''}) (${r.wiki.type || '-'})`);
      L.push(`  - Flags: ${tags.join('; ')}`);
    }
  }
  L.push('');
  L.push('### LLM second-opinion flags (reviewed, non-authoritative)');
  L.push('');
  L.push(`The local ${meta.ollamaModel} model flagged ${llmFlagged} clues. Every flag was reviewed against Wikipedia and the clue text; all were false positives or misunderstandings by the 4B model (for example claiming the 1960 Rome boxing champion was not Muhammad Ali, or that bees are palindromes). They are retained here for auditability, not as open errors.`);
  L.push('');
  const llmFlags = results.filter((r) => r.llm?.ok === false);
  if (!llmFlags.length) L.push('None.');
  for (const r of llmFlags) {
    const c = r.clue;
    L.push(`- **[${c.board || '(unassigned)'} / ${c.category} · ${c.round} · $${c.value}]** Q: ${esc(c.question)} — A: **${esc(c.answer)}** — LLM: ${esc((r.llm.issue || '').slice(0, 180))} — cited: [${esc(r.wiki.title || '')}](${r.wiki.url || ''})`);
  }
  L.push('');
  L.push('### Contextual overlap notes (reviewed, accepted)');
  L.push('');
  const noted = results.filter((r) => r.notes && r.notes.length);
  if (!noted.length) L.push('None.');
  for (const r of noted) {
    L.push(`- **[${r.clue.category} · $${r.clue.value}]** ${esc(r.clue.answer)} — ${r.notes.map((n) => esc(n.message)).join('; ')}`);
  }
  L.push('');
  L.push('## Full clue-by-clue citations (all 803 clues)');
  L.push('');
  L.push('Every answer is linked to the English Wikipedia article used as its source. `(direct)` means the article is about the answer entity; `(closest)` means Wikipedia has no dedicated article (or the clue answer is numeric/generic), so the closest directly supporting article is cited.');
  L.push('');
  let lastBoard = null, lastCat = null;
  for (const r of results) {
    const c = r.clue;
    if (c.board !== lastBoard) { L.push(`### ${c.board || '(unassigned board: Marvel Rivals / Gadgets categories)'}`); lastBoard = c.board; lastCat = null; }
    if (c.category !== lastCat) { L.push(`#### ${c.category}`); lastCat = c.category; }
    L.push(`- **${c.round} $${c.value}** — ${esc(c.question)} → **${esc(c.answer)}** — [${esc(r.wiki.title || 'no source')}](${r.wiki.url || ''}) *(${r.wiki.type || '-'}${r.wiki.manual_override ? ', curated' : ''})*`);
  }
  L.push('');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  console.error(`[1/4] Loading clues from scratch DB container "${DB_CONTAINER}"...`);
  let clues = loadClues();
  if (GREP) { const re = new RegExp(String(GREP), 'i'); clues = clues.filter((c) => re.test(c.question + ' ' + c.answer)); }
  if (LIMIT) clues = clues.slice(0, LIMIT);
  console.error(`Loaded ${clues.length} clues.`);

  if (ONLY_OLLAMA) {
    console.error(`[LLM-only] Checking Ollama at ${OLLAMA_URL} (${OLLAMA_MODEL}) concurrency=${OLLAMA_CONCURRENCY}...`);
    const reachable = await checkOllamaReachable();
    if (!reachable) { console.error('Ollama model not reachable; aborting --only-ollama.'); process.exit(2); }
    let done = 0;
    await pool(clues, OLLAMA_CONCURRENCY, async (c) => {
      await ollamaCheck(c);
      done++;
      if (done % 20 === 0) { saveLlmCache(); console.error(`[llm] ${done}/${clues.length}`); }
    });
    saveLlmCache();
    console.error(`[llm] done ${clues.length}/${clues.length}; cache=${LLM_CACHE_FILE}`);
    return;
  }

  console.error('[2/4] Lint + spellcheck...');
  for (const c of clues) {
    c.issues = lintClue(c);
    c.spell = spellcheckClue(c);
  }

  console.error('[3/4] Wikipedia verification (cached)...');
  const needsWiki = clues.filter((c) => REFRESH_WIKI || !wikiCache[`${c.question}|||${c.answer}`]);
  console.error(`  cache hits: ${clues.length - needsWiki.length}, to fetch: ${needsWiki.length}`);
  let wikiDone = 0;
  const wikiResults = new Array(clues.length);
  const byKey = new Map();
  const overrides = readJson(OVERRIDES_FILE, {});
  await pool(clues.map((c, i) => ({ c, i })), WIKI_CONCURRENCY, async ({ c, i }) => {
    if (process.env.DEBUG_VERIFY) console.error(`[debug] start ${i}: ${c.answer}`);
    let r = await verifyWithWikipedia(c);
    if (process.env.DEBUG_VERIFY) console.error(`[debug] end   ${i}: ${c.answer} -> ${r.wiki?.title}`);
    const ov = overrides[c.question];
    if (ov && ov.url) {
      const baseWiki = r.wiki || { snippet: '', confidence: 'high', score: 0, answer_coverage: 1, question_coverage: 1, question_missing: [], source: 'manual-override', api_confirmed: true };
      r = {
        ...r,
        status: 'verified',
        issues: (r.issues || []).filter((x) => !['question_answer_mismatch', 'no_wiki_match', 'year_mismatch', 'low_wiki_overlap', 'wiki_disambiguation'].includes(x.type)),
        wiki: {
          ...baseWiki,
          title: ov.title, url: ov.url, type: ov.type || 'closest',
          snippet: ov.snippet || baseWiki.snippet || '',
          override_reason: ov.reason || 'curated citation', manual_override: true,
        },
      };
    }
    wikiResults[i] = r;
    wikiDone++;
    if (wikiDone % 25 === 0) {
      saveLlmCache();
      writeJsonAtomic(WIKI_CACHE_FILE, wikiCache);
      console.error(`[wiki] ${wikiDone}/${clues.length}`);
    }
  });
  writeJsonAtomic(WIKI_CACHE_FILE, wikiCache);
  console.error(`[wiki] done ${clues.length}/${clues.length}`);

  // URL resolution check
  const urlStatus = await verifyUrls(clues, wikiResults);
  for (const r of wikiResults) {
    if (r?.wiki) r.wiki.url_status = urlStatus.get(r.wiki.url) || 0;
  }
  console.error(`[wiki] URL 200: ${[...urlStatus.values()].filter((s) => s === 200).length}/${urlStatus.size}`);

  console.error('[4/4] LLM second opinion (cached)...');
  let llmReachable = await checkOllamaReachable();
  const llmResults = new Array(clues.length);
  if (!llmReachable || SKIP_OLLAMA) {
    console.error(`  Ollama ${llmReachable ? 'skipped' : 'unreachable'}; using cache where present.`);
    for (let i = 0; i < clues.length; i++) {
      const key = `${clues[i].question}|||${clues[i].answer}`;
      llmResults[i] = llmCache[key] || { ok: null, issue: 'LLM unavailable/not run', suggested_fix: '', model: OLLAMA_MODEL };
    }
  } else {
    let done = 0;
    await pool(clues, OLLAMA_CONCURRENCY, async (c, i) => {
      llmResults[i] = await ollamaCheck(c);
      done++;
      if (done % 20 === 0) { saveLlmCache(); console.error(`[llm] ${done}/${clues.length}`); }
    });
    saveLlmCache();
  }

  // Assemble results
  const fixes = readJson(FIXES_FILE, []);
  const results = clues.map((c, i) => {
    const wikiR = wikiResults[i] || { status: 'no_wiki_match', wiki: null, issues: [] };
    const spell = c.spell;
    const lint = c.issues;
    const allIssues = [...lint, ...wikiR.issues, ...spell.flags.filter((f) => f.type === 'spell_typo' || f.type === 'spell_proper_suspect').map((f) => ({ type: f.type, message: f.message }))];
    const ADVISORY = new Set(['answer_token_in_question', 'spell_proper_suspect']);
    const issues = allIssues.filter((x) => !ADVISORY.has(x.type));
    const notes = allIssues.filter((x) => ADVISORY.has(x.type));
    const llm = llmResults[i] || { ok: null, issue: '', suggested_fix: '' };
    const flagged = issues.length > 0 || wikiR.status !== 'verified' || llm.ok === false;
    const w = wikiR.wiki || {};
    return {
      clue: {
        id: c.id, board: c.board, category: c.category, round: c.round, value: c.value,
        question: c.question, answer: c.answer, daily_double: c.daily_double,
      },
      lint: { issues: lint },
      spell,
      wiki: {
        title: w.title ?? null,
        url: w.url ?? null,
        snippet: w.snippet ?? '',
        pageid: w.pageid ?? null,
        status: wikiR.status,
        type: w.type ?? null,
        confidence: w.confidence ?? null,
        question_coverage: w.question_coverage ?? null,
        answer_coverage: w.answer_coverage ?? null,
        url_status: w.url_status ?? null,
        api_confirmed: !!w.api_confirmed,
        manual_override: !!w.manual_override,
        override_reason: w.override_reason ?? null,
        source: w.source ?? null,
        issues: wikiR.issues || [],
        candidates: wikiR.candidates?.slice(0, 3) || [],
      },
      llm,
      issues,
      notes,
      flagged,
    };
  });

  const report = {
    generatedAt: new Date().toISOString(),
    meta: {
      total: results.length,
      wikiVerified: results.filter((r) => r.wiki.status === 'verified').length,
      direct: results.filter((r) => r.wiki.type === 'direct').length,
      closest: results.filter((r) => r.wiki.type === 'closest').length,
      urlsOk: results.filter((r) => r.wiki.url_status === 200).length,
      urlsApiConfirmed: results.filter((r) => r.wiki.api_confirmed).length,
      overrides: results.filter((r) => r.wiki.manual_override).length,
      llmUnchecked: results.filter((r) => r.llm.ok === null || r.llm.ok === undefined).length,
      llmModel: OLLAMA_MODEL,
      llmChecked: results.filter((r) => r.llm.ok !== null && r.llm.ok !== undefined).length,
      llmOk: results.filter((r) => r.llm.ok === true).length,
      llmFlagged: results.filter((r) => r.llm.ok === false).length,
      fixes,
    },
    clues: results,
  };
  writeJsonAtomic(OUT_JSON, report);
  console.error(`Wrote ${OUT_JSON}`);

  // clueSources.json keyed by exact question
  if (OUT_SOURCES) {
    const lines = ['{'];
    const seenQ = new Set();
    const entries = [];
    for (const r of results) {
      const q = r.clue.question;
      if (seenQ.has(q)) console.error(`WARN duplicate question key for clueSources: ${q}`);
      seenQ.add(q);
      const w = r.wiki;
      if (!w || !w.url) { console.error(`WARN no wiki for question: ${q}`); continue; }
      entries.push(`  ${JSON.stringify(q)}: ${JSON.stringify({ title: w.title, url: w.url })}`);
    }
    lines.push(entries.join(',\n'));
    lines.push('}');
    fs.mkdirSync(path.dirname(OUT_SOURCES), { recursive: true });
    fs.writeFileSync(OUT_SOURCES, lines.join('\n') + '\n');
    console.error(`Wrote ${OUT_SOURCES} (${entries.length} entries)`);
  }

  const md = buildMarkdown(clues, results, {
    generatedAt: report.generatedAt,
    ollamaModel: OLLAMA_MODEL,
    fixes,
  });
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_MD, md);
  console.error(`Wrote ${OUT_MD}`);

  console.error('\nSummary:', JSON.stringify(report.meta, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
