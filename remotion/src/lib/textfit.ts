// Text fitting for captions and signs, without measuring the DOM (so every frame renders the
// same way, even before fonts finish loading).
//
// The width table is for the display font (Space Grotesk 700, uppercase), as Captions and
// SignTitle draw it. Calibrated 2026-12-13 against short-19's measured plates
// ("THIRTY-FIVE THOUSAND FEET." caption at 52 px; "LUNGS: UP TO ASPEN" sign at 64 px). It
// reads about 1–2% wide on purpose: a line shrinks a touch early rather than spilling into
// YouTube's action rail.
//
// Pure functions only (no React), so tools and tests can load this file on its own.

export type FitWord = { w: string; start: number; end: number };

const NARROW = new Set(Array.from("I1.,:;'’!|-()"));
const WIDE = new Set(Array.from('MW%@&'));

/** Width of `text` in em when set in uppercase display type (spaces count 0.3 em). */
export const capsWidthEm = (text: string, letterSpacingEm = 0) => {
  let em = 0;
  for (const ch of Array.from(text.toUpperCase())) {
    if (ch === ' ') {
      em += 0.3;
      continue;
    }
    em += (NARROW.has(ch) ? 0.3 : WIDE.has(ch) ? 0.84 : 0.62) + letterSpacingEm;
  }
  return em;
};

/** The widest plate that stays inside the safe band while centred on the canvas. */
export const centredSafeWidth = (canvasW: number, safeLeft: number, safeRight: number, margin = 8) =>
  2 * Math.min(canvasW / 2 - safeLeft, canvasW - safeRight - canvasW / 2) - margin;

// Caption chunks lay words out as separate spans with a 0.28 em gap.
export const CAPTION_GAP_EM = 0.28;
export const captionWidthPx = (words: { w: string }[], size: number) =>
  (words.reduce((a, x) => a + capsWidthEm(x.w), 0) + CAPTION_GAP_EM * Math.max(0, words.length - 1)) * size;

// ---- phrase-aware caption chunks -----------------------------------------------------------
// The reviewers' caption findings on day 13: a chunk split "THIRTY-FIVE / THOUSAND FEET", and
// 4-word chunks too wide for one line. These rules make the default chunks read as phrases.

const bare = (w: string) => w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9%]+$/g, '');
const NUMBER =
  /^(\d[\d,.]*%?|minus|negative|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|half|third|quarter)(-[a-z]+)?$/;
const UNIT =
  /^(feet|foot|ft|miles?|mph|knots?|kts|meters?|metres?|km|kilometers?|kilometres?|percent|degrees?|hours?|minutes?|seconds?|days?|weeks?|months?|years?|tons?|tonnes?|pounds?|lbs?|kg|kilograms?|passengers?|people|seats?|times|engines?|wheels?|gallons?|liters?|litres?)$/;
// Words that open a phrase. A chunk shouldn't end on one, and a break just before one reads
// naturally ("thin air means / far less drag"). MOD (modifiers) bind tighter than FUNC.
const FUNC =
  /^(a|an|the|to|of|in|on|at|for|and|or|but|so|as|is|are|was|were|than|that|because|with|from|by|its|your|my|our|their|this|these|those|into|onto|like|per|up|what|which|who|when|where|how|why|if|whether|then)$/;
const MOD = /^(far|much|less|more|very|too|most|least|just|even|almost|nearly|over|under|around|about|next)$/;
const CLAUSE_END = /[,.?!;:…—–]["'’”)]*$/;

const isNum = (w: string) => NUMBER.test(bare(w));
const isUnit = (w: string) => UNIT.test(bare(w));

/** False inside a number run ("thirty-five thousand feet"): no chunk break after word j.
 *  A clause mark always allows one ("runway nine. One strip"). */
const canBreakAfter = (words: FitWord[], j: number) =>
  j >= words.length - 1 ||
  CLAUSE_END.test(words[j].w) ||
  !(isNum(words[j].w) && (isNum(words[j + 1].w) || isUnit(words[j + 1].w)));

/**
 * Split one line's timed words into caption chunks, choosing the split with the lowest cost:
 * - never inside a number and its unit (a hard rule);
 * - at most `maxWords` words, and `fits` (one line, near full size), except a number run that
 *   can't be broken, which Captions shrinks to fit;
 * - each chunk costs 1, so fewer flips win; +3 for ending on a phrase-opening word ("the",
 *   "far"), +2 for each clause mark inside a chunk, +1.5 for a lone word, and +0.5 for a break
 *   that isn't before a phrase-opening word or after a clause mark.
 */
export const phraseSplit = (words: FitWord[], maxWords: number, fits: (ws: FitWord[]) => boolean): FitWord[][] => {
  const n = words.length;
  const unbreakable = (i: number, j: number) => {
    for (let k = i; k < j - 1; k++) if (canBreakAfter(words, k)) return false;
    return true;
  };
  const cost = (i: number, j: number) => {
    const last = words[j - 1];
    let c = 1;
    if (j - i === 1) c += 1.5;
    for (let k = i; k < j - 1; k++) if (CLAUSE_END.test(words[k].w)) c += 2;
    if (j < n) {
      if (FUNC.test(bare(last.w)) || MOD.test(bare(last.w))) c += 3;
      if (!CLAUSE_END.test(last.w)) {
        const nx = bare(words[j].w);
        c += MOD.test(nx) ? 0 : FUNC.test(nx) ? 0.1 : 0.5;
      }
    }
    return c;
  };
  const best = new Array<number>(n + 1).fill(Infinity);
  const next = new Array<number>(n + 1).fill(n);
  best[n] = 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j <= n; j++) {
      const len = j - i;
      const whole = unbreakable(i, j);
      if (len > maxWords && !whole) break;
      if (j < n && !canBreakAfter(words, j - 1)) continue; // never end inside a number run
      if (len > 1 && !whole && !fits(words.slice(i, j))) continue;
      const c = cost(i, j) + best[j];
      if (c <= best[i]) { // ties go to the longer first chunk
        best[i] = c;
        next[i] = j;
      }
    }
  }
  const out: FitWord[][] = [];
  for (let i = 0; i < n; i = next[i]) out.push(words.slice(i, next[i]));
  return out;
};

/** Largest font size <= `size` at which every line's plate fits `maxPlateW`. */
export const fitSignSize = (lines: string[], size: number, maxPlateW: number, padXEm = 0.34, letterSpacingPx = 1) => {
  let s = size;
  for (const text of lines) {
    const em = capsWidthEm(text, letterSpacingPx / size) + 2 * padXEm;
    s = Math.min(s, maxPlateW / em);
  }
  return Math.floor(s);
};
