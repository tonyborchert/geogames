const FOLD: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ə: 'e', ħ: 'h' };

/** Comparable form: lower case, no accents or punctuation, "the" dropped, "&" → "and", "St."/"Sainte"/"Sankt" → "saint". */
export function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[ßæœøłđðþıəħ]/g, c => FOLD[c]!)
    .replace(/&/g, ' and ')
    .replace(/['’‘ʻʼ`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bthe\b/g, ' ')
    .replace(/\b(st|ste|sainte|sankt)\b/g, 'saint')
    .replace(/\s+/g, ' ').trim();
}

const cache = new Map<string, string[]>();
/** Normalised forms of one trusted name (cached): itself and with "ü" as "ue". */
function forms(name: string): string[] {
  let out = cache.get(name);
  if (!out) {
    const german = name.replace(/[äöü]/gi, c => ({ ä: 'ae', ö: 'oe', ü: 'ue' })[c.toLowerCase()]!);
    out = [...new Set([normalize(name), normalize(german)])].filter(Boolean);
    if (cache.size > 200_000) cache.clear();
    cache.set(name, out);
  }
  return out;
}
/** The same name but for accents, case and spelling of umlauts; no typos. */
export const sameName = (a: string, b: string) => forms(a).some(f => forms(b).includes(f));
/** The main name also counts without ", D.C." or "(…)"; aliases do not, as "Korea, Republic of" must not become "Korea". */
const mainForms = (names: readonly string[]) => (names[0] ? [...forms(names[0]), ...forms(names[0].replace(/\s*(\(.*?\)|,.*$)/g, ''))] : []);
const allForms = (names: readonly string[]) => [...mainForms(names), ...names.slice(1).flatMap(forms)];

/** Edits (insert, delete, replace, swap neighbours) between a and b, or Infinity when more than max. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (Math.abs(a.length - b.length) > max) return Infinity;
  let prev2: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (same ? 0 : 1));
      if (!same && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return Infinity;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length]! <= max ? prev[b.length]! : Infinity;
}

/** Typos allowed for a name of this length. */
const tolerance = (n: number) => (n <= 4 ? 0 : n <= 8 ? 1 : n <= 13 ? 2 : 3);

/** 0 for an exact match, the number of typos if tolerable, else Infinity. `input` is already normalised. */
function typos(input: string, names: readonly string[]): number {
  let best = Infinity;
  for (const f of allForms(names)) {
    if (f === input) return 0;
    const d = editDistance(input, f, tolerance(Math.min(f.length, input.length)));
    // Several edits including the first letter is "North X" for "South X", not a slip.
    if (d < best && (d < 2 || f[0] === input[0])) best = d;
  }
  return best;
}

// Real places one or two letters apart, so that matchesName is safe without a pool of other names.
const CONFUSABLE = new Set((
  'niger,nigeria,austria,australia,iran,iraq,mali,malawi,malta,maldives,dominica,dominican republic,guinea,equatorial guinea,guinea bissau,'
  + 'papua new guinea,republic of congo,democratic republic of congo,north korea,south korea,slovakia,slovenia,ireland,iceland,gambia,zambia,'
  + 'mauritius,mauritania,india,indiana,guyana,ghana,latvia,lithuania,jordan,sudan,south sudan,kansas,arkansas,saxony,lower saxony,'
  + 'north carolina,south carolina,north dakota,south dakota,virginia,west virginia,samoa,american samoa,saint martin,sint maarten'
).split(','));

/** Whether the input names this thing, tolerating accents, case and small typos. Prefer matchesEntity when other candidates are known. */
export function matchesName(input: string, names: string[]): boolean {
  const n = normalize(input.slice(0, 200));
  if (!n) return false;
  const d = typos(n, names);
  return d === 0 || (d < Infinity && !CONFUSABLE.has(n));
}

/**
 * Like matchesName, but never accepts what is a better or equally good fit for one of `others` (each a list of names, main name first).
 * A main name also beats an alias: "Congo" is not accepted for DR Congo if another place is simply called that.
 */
export function matchesEntity(input: string, names: string[], others: Iterable<string[]>): boolean {
  const n = normalize(input.slice(0, 200));
  if (!n) return false;
  const mine = typos(n, names);
  if (mine === Infinity) return false;
  const isMain = mainForms(names).includes(n);
  for (const o of others) {
    if (mine === 0) {
      if (!isMain && mainForms(o).includes(n)) return false;
    } else if (typos(n, o) <= mine) return false;
  }
  return true;
}

/** The one item the input names, or null when nothing fits or several fit equally well. */
export function matchBest<T>(input: string, items: readonly T[], getNames: (item: T) => string[]): T | null {
  const n = normalize(input.slice(0, 200));
  if (!n) return null;
  let best: T | null = null, bestScore = Infinity, tie = false;
  for (const item of items) {
    const names = getNames(item);
    const d = typos(n, names);
    if (d === Infinity) continue;
    const score = d === 0 && mainForms(names).includes(n) ? -1 : d;
    if (score < bestScore) [best, bestScore, tie] = [item, score, false];
    else if (score === bestScore) tie = true;
  }
  return tie ? null : best;
}

/** Autocomplete: exact, then prefix, word prefix, substring, typos. Items of equal rank keep their order. */
export function search<T>(query: string, items: readonly T[], getNames: (item: T) => string[], limit: number): T[] {
  const q = normalize(query.slice(0, 200));
  if (!q || limit <= 0) return [];
  const ranked: T[][] = [[], [], [], [], []];
  const rest: T[] = [];
  for (const item of items) {
    let rank = 9;
    for (const f of allForms(getNames(item))) {
      const at = f.indexOf(q);
      if (at < 0) continue;
      rank = Math.min(rank, f === q ? 0 : at === 0 ? 1 : f[at - 1] === ' ' ? 2 : 3);
    }
    if (rank < 9) ranked[rank]!.push(item);
    else rest.push(item);
    if (ranked[0]!.length >= limit) break;
  }
  // Fuzzy matching is the slow part, so only when the plain search found little.
  if (ranked.flat().length < limit && q.length >= 5) {
    for (const item of rest) if (typos(q, getNames(item)) < Infinity) ranked[4]!.push(item);
  }
  return ranked.flat().slice(0, limit);
}
