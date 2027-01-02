import type { StatDef, StatId, Territory } from '../types.ts';
import { aim, byFame, countryRanks, obscurity } from '../fame.ts';
import { createRng, type Rng } from '../rng.ts';
import { remember, type Ctx, type GameDef } from './common.ts';

// ───────────────────────── Figures as people say them ─────────────────────────

/** Short, as on a scoreboard: 1.4B, 84M, 360K. Money is written out up to a million ($61,000), as on a payslip. */
const STEPS: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K'], [1, '']], PLAIN = STEPS[4]!;
const isMoney = (d: Pick<StatDef, 'unit'>) => /^(US)?\$$/.test(d.unit);
/** Percentages and years live in a narrow range: whole numbers, judged by difference. Everything else by ratio. */
export const isBounded = (d: Pick<StatDef, 'unit'>) => d.unit.includes('%') || /\byears?\b/i.test(d.unit);
const stepOf = (v: number, digits: number, money: boolean) => STEPS.find(([s]) => !(money && s === 1e3) && Math.abs(Number(v.toPrecision(digits))) >= s) ?? PLAIN;
/** Leaving out the decimal of a number below ten would misstate it ("1.4B", but "9M"). */
const needsDecimal = (money: boolean) => (v: number) => { const x = Math.abs(v / stepOf(v, 2, money)[0]); return x < 10 && Math.abs(Math.round(x) - x) >= 0.05 * x; };

/** Two meaningful digits, whole where possible, shortened from a thousand on; `extra` more digits only to keep two rows apart. */
function rounded(v: number, bounded: boolean, money: boolean, decimal: boolean, extra: number): string {
  const [step, word] = bounded ? PLAIN : stepOf(v, 2 + extra, money), x = v / step;
  const whole = bounded ? !extra && !(x && Math.abs(x) < 1) : !extra && Math.abs(x) < 10 && !decimal;
  const text = whole ? Math.round(x) : bounded ? Number(x.toFixed(Math.max(1, extra))) : Number(x.toPrecision(2 + extra));
  return text.toLocaleString('en-US', { maximumFractionDigits: 6, minimumFractionDigits: bounded && extra ? extra : 0 }) + word;
}

/** The figures of one statistic that stand side by side, formatted alike: "84M", "360K km²", "$61,000", "81 years", "33%". Different ones never look the same. */
export function formatStats(values: (number | null)[], { unit }: Pick<StatDef, 'unit'>): string[] {
  const all = values.filter(v => v !== null), bounded = isBounded({ unit }), money = isMoney({ unit }), decimal = all.some(needsDecimal(money)), different = new Set(all).size;
  let extra = 0;
  while (extra < 6 && new Set(all.map(v => rounded(v, bounded, money, decimal, extra))).size < different) extra++;
  return values.map(v => {
    if (v === null) return '–';
    const text = rounded(v, bounded, money, decimal, extra);
    return unit === '%' ? `${text}%` : money ? `$${text}` : unit && unit !== 'people' ? `${text} ${unit}` : text;
  });
}
export type Scale = 1 | 1e3 | 1e6 | 1e9 | 1e12;
const SCALES: [Scale, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K'], [1, '']];
/** The scale in which a figure lies between 1 and 999, as it is entered in Figures. Years and percentages have none. */
export const scaleOf = (value: number, d: Pick<StatDef, 'unit'>): Scale => (isBounded(d) ? 1 : SCALES.find(([s]) => Number(Math.abs(value).toPrecision(3)) >= s)?.[0] ?? 1);
/** What stands before and after a figure in this scale: "$" and "K", "" and "K km²". */
export function unitOf({ unit }: Pick<StatDef, 'unit'>, scale: Scale = 1): { before: string; after: string } {
  const word = SCALES.find(([s]) => s === scale)![1], money = isMoney({ unit });
  return { before: money ? '$' : '', after: [word, money || (word && unit === 'people') ? '' : unit.replace(/^births /, '')].filter(Boolean).join(' ') };
}
/** A single figure. With the scale of a question it is told in that scale, whole from ten on: "357K km²", "1.4M". */
export function formatStat(value: number, def: Pick<StatDef, 'unit'>, scale?: Scale): string {
  const x = scale ? value / scale : 0;
  if (!scale || isBounded(def) || x < 0.1 || x >= 1e4) return formatStats([value], def)[0]!;
  const { before, after } = unitOf(def, scale);
  return `${before}${(x < 10 ? Number(x.toPrecision(2)) : Math.round(x)).toLocaleString('en-US')}${scale > 1 ? '' : ' '}${after === 'people' ? '' : after}`.trim();
}

// ───────────────────────── What players roughly know ─────────────────────────

/**
 * The statistics asked about, the most helpful first, with what somebody without special knowledge has in mind.
 * `help`: 3 = most people can place countries by it, 2 = roughly, 1 = hardly anybody.
 * `noise` is how far (standard deviation) they are off for the best-known country, `more` what comes on top for the least known;
 * ratios are natural logarithms: 0.3 = off by a third. `hard`: how much harder than population, for the order of questions.
 */
const KNOWN: Partial<Record<StatId, { help: 1 | 2 | 3; noise: number; more: number; hard: number }>> = {
  population: { help: 3, noise: 0.45, more: 1.3, hard: 0 }, // heard most often
  area: { help: 3, noise: 0.55, more: 0.8, hard: 0.03 }, // seen on the globe
  gdpPerCapita: { help: 3, noise: 0.5, more: 0.8, hard: 0.12 }, // rich or poor, everybody has an idea
  lifeExpectancy: { help: 3, noise: 4.5, more: 6, hard: 0.15 }, // follows from rich or poor
  gdp: { help: 2, noise: 0.7, more: 1.3, hard: 0.25 }, // big and rich, but nobody has seen the number
  internet: { help: 2, noise: 17, more: 14, hard: 0.3 }, // nearly the same in all rich countries
  urban: { help: 2, noise: 18, more: 12, hard: 0.32 }, // contradicts intuition often
  forest: { help: 1, noise: 24, more: 12, hard: 0.42 }, // seen on some maps only
  density: { help: 1, noise: 1.2, more: 1, hard: 0.42 }, // has to be worked out
  birthRate: { help: 1, noise: 0.55, more: 0.3, hard: 0.45 }, // a number without a picture
  co2PerCapita: { help: 1, noise: 1.1, more: 0.8, hard: 0.5 }, // not even the unit says anything
};
const ORDER = Object.keys(KNOWN) as StatId[];
const helpOf = (d: StatDef) => KNOWN[d.id]?.help ?? 1;
/** The helpful ones, enough for the beginning. */
const isSimple = (d: StatDef) => helpOf(d) === 3;

const valueOf = (t: Territory, id: StatId): number | undefined => {
  const v = t.stats[id]?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};
/** Zero or negative figures cannot be judged by ratio. */
const usable = (t: Territory, d: StatDef) => { const v = valueOf(t, d.id); return v !== undefined && (isBounded(d) || v > 0); };
/** The scale on which differences are felt: sizes by ratio, the rest as they are. */
const felt = (v: number, d: StatDef) => (isBounded(d) ? v : Math.log(v));
/** Statistics this region has for enough places, in order. */
const defsOf = (ctx: Ctx) => remember(ctx, 'statistics', () => ORDER.flatMap(id => ctx.statDefs.filter(d => d.id === id && ctx.pool.filter(t => usable(t, d)).length >= Math.min(3, ctx.pool.length))));
/** How little known a place is, 0..1: a country among all of the world, as somebody is the best known even in a region of unknown ones. Parts of a country are never known as well as countries. */
const unknown = (ctx: Ctx, t: Territory) => (t.kind === 'country' ? countryRanks(ctx).get(t.id) ?? 1 : 0.3 + 0.7 * obscurity(ctx, t.id));

// ───────────────────────── Figures ─────────────────────────

/** Middle 90 % of the region's values, at least 10 so that near-identical ones are not judged absurdly hard. */
function spread(ctx: Ctx, d: StatDef): number {
  const v = ctx.pool.map(t => valueOf(t, d.id)).filter(x => x !== undefined).sort((a, b) => a - b);
  return v.length ? Math.max(10, v[Math.floor((v.length - 1) * 0.95)]! - v[Math.floor((v.length - 1) * 0.05)]!) : 10;
}
/** Score of an answer that is `near` off, and of one that is `wild` off; between and beyond them it falls without a step. */
const NEAR = 0.52, WILD = 0.08;
/** How far off that is, by ratio or as a share of the region's spread, for the first questions and for the strictest. */
const OFF = { ratio: { near: [Math.log(2), Math.log(1.3)], wild: [Math.log(5), Math.log(3)] }, share: { near: [0.25, 0.1], wild: [0.9, 0.5] } };

/** Score 0..1 of a guess, see scoring.ts. `range`: the region's spread, for percentages and years. */
export function closeness(guess: number, truth: number, d: Pick<StatDef, 'unit'>, range: number, strictness: number, scale: Scale = 1): number {
  const bounded = isBounded(d), { near: n, wild: w } = OFF[bounded ? 'share' : 'ratio'], on = (v: number) => (bounded ? v : Math.log(v));
  if (!bounded && guess <= 0) return 0;
  // The rounded figure shown as the answer and the nearest whole number, all that has to be typed, are as right as the exact one, and so is everything between them.
  const whole = Math.round(truth / scale) * scale, ends = [truth, bounded ? whole : Number(truth.toPrecision(2)), ...(whole ? [whole] : [])].map(on), at = on(guess);
  const off = Math.max(0, Math.min(...ends) - at, at - Math.max(...ends));
  const mix = ([a, b]: number[]) => (a! + (b! - a!) * strictness) * (bounded ? range : 1), near = mix(n), wild = mix(w);
  return Math.exp(Math.log(NEAR) * (off / near) ** (Math.log(Math.log(WILD) / Math.log(NEAR)) / Math.log(wild / near)));
}

/** The less a statistic helps, the longer a rough answer is good enough. */
const SOFT = [0, 0.35, 0.75, 1];
/** Key: territory id and stat id. */
export const statGuess: GameDef = {
  extra: (_ctx, key) => KNOWN[key.split('|')[1] as StatId]?.hard ?? 0.5,
  every: (ctx, difficulty) => remember(ctx, `stat-guess/${difficulty}`, () =>
    defsOf(ctx).filter(d => helpOf(d) > 3 - difficulty).flatMap(d => ctx.pool.filter(t => usable(t, d)).map(t => `${t.id}|${d.id}`))),
  make(ctx, key, _rng, _difficulty, strictness = 0) {
    const [id, statId] = key.split('|');
    const t = ctx.all.get(id!), stat = ctx.statDefs.find(d => d.id === statId);
    if (!t || !stat || !usable(t, stat)) return null;
    const { value, year } = t.stats[stat.id]!;
    const range = spread(ctx, stat), scale = scaleOf(value, stat);
    return {
      question: { game: 'stat-guess', territoryId: t.id, territoryName: t.name, stat, scale, ...(year !== undefined && { year }) },
      solution: { type: 'number', value },
      label: `${t.name}: ${stat.label}`,
      grade: a => (a.type === 'number' ? { score: closeness(a.value, value, stat, range, strictness * SOFT[helpOf(stat)]!, scale), detail: formatStat(a.value, stat, scale) } : null),
    };
  },
};

// ───────────────────────── Match up ─────────────────────────

/** Four compact cards are what a phone shows without scrolling. */
const LEAST_PLACES = 3, MOST_PLACES = 4, MOST = 3;
const PLAYERS = 96;
/** The same players judge every round, so that rounds can be compared: normal deviates by player, place and column. */
const GUESSES = (() => {
  const rng = createRng(11);
  return Float64Array.from({ length: PLAYERS * MOST_PLACES * MOST }, () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next()));
})();
const noiseOf = (ctx: Ctx, d: StatDef, t: Territory) => KNOWN[d.id]!.noise + KNOWN[d.id]!.more * unknown(ctx, t);

/**
 * How likely somebody with rough knowledge finds the whole solution: each simulated player has a noisy idea of every figure
 * and takes the arrangement that fits these ideas best.
 */
export function solveChance(ctx: Ctx, stats: StatDef[], places: Territory[]): number {
  const n = places.length, k = stats.length;
  if (n < 2 || n > MOST_PLACES || !k || k > MOST) return 0;
  const truth = places.map(t => stats.map(d => felt(valueOf(t, d.id)!, d))), noise = places.map(t => stats.map(d => noiseOf(ctx, d, t)));
  // worse[i][j]: how much worse figures j fit place i than its own. Any circle of exchanges below zero is a better arrangement than the right one.
  const worse = new Float64Array(n * n);
  let solved = 0;
  for (let p = 0; p < PLAYERS; p++) {
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let c = 0; c < k; c++) { const x = (truth[i]![c]! - truth[j]![c]!) / noise[i]![c]!; sum += x * (x + 2 * GUESSES[(p * MOST_PLACES + i) * MOST + c]!); }
      worse[i * n + j] = sum;
    }
    let fits = true;
    for (let v = 0; v < n && fits; v++) for (let i = 0; i < n && fits; i++) for (let j = 0; j < n; j++) {
      const by = worse[i * n + v]! + worse[v * n + j]!;
      if (by < worse[i * n + j]!) { worse[i * n + j] = by; if (i === j) { fits = false; break; } }
    }
    if (fits) solved++;
  }
  return solved / PLAYERS;
}

/** How well one statistic tells two places apart, for the same player. These add up over statistics. */
const apart = (ctx: Ctx, d: StatDef, a: Territory, b: Territory) => (felt(valueOf(a, d.id)!, d) - felt(valueOf(b, d.id)!, d)) ** 2 * (noiseOf(ctx, d, a) ** -2 + noiseOf(ctx, d, b) ** -2);
/** The chance that the player does not take the one for the other: the normal distribution at half the root. */
const certain = (sum: number) => 1 / (1 + Math.exp(-0.8 * Math.sqrt(sum) - 0.0088 * sum ** 1.5));

/** How many should solve it, from the first round to the hardest. */
const wanted = (heat: number) => 0.9 - 0.35 * heat;
/** Below this a round is a gamble, so it is not asked. The same for two places that are hardly told apart. */
const FAIR = 0.4, COIN = 0.62;
/** A statistic that raises the chance by less than this is not shown. */
const WORTH = 0.05;
const CANDIDATES = 24, TRIES = 12;
/** With fewer places it would be the same round again and again. */
const ENOUGH = 5;

/**
 * How many statistics a round shows: always so many, or 'as needed': one, and another only while two places are too much alike.
 * The one place to change it; the choice of places works with either.
 */
export type Statistics = number | 'as needed';
const STATISTICS: Statistics = 3;

/** How a round looks to the simulated player before it is simulated: the chance of solving it, and of telling the two most similar places apart. */
function rate(ctx: Ctx, stats: StatDef[], places: Territory[]) {
  let chance = 1, least = Infinity, worst: [Territory, Territory] = [places[0]!, places[1]!];
  places.forEach((a, i) => places.slice(0, i).forEach((b) => {
    const sum = stats.reduce((all, d) => all + apart(ctx, d, a, b), 0);
    chance *= certain(sum);
    if (sum < least) { least = sum; worst = [a, b]; }
  }));
  return { chance, worst, pair: certain(least) };
}

/** 'as needed': starts with one statistic, adds the one that separates exactly the two places that are too much alike, and drops what turns out superfluous. */
function needed(ctx: Ctx, first: StatDef, places: Territory[], heat: number, most: number): StatDef[] {
  const enough = wanted(heat) - 0.04, more = defsOf(ctx).filter(d => d !== first && helpOf(d) > (heat > 0.5 ? 1 : 2) && places.every(t => usable(t, d)));
  let stats = [first], now = rate(ctx, stats, places);
  while (stats.length < most && now.chance < enough) {
    const odd = stats.some(d => !isSimple(d)), [a, b] = now.worst;
    const next = more.filter(d => !stats.includes(d) && !(odd && !isSimple(d))).sort((x, y) => apart(ctx, y, a, b) - apart(ctx, x, a, b))[0];
    const then = next && rate(ctx, [...stats, next], places);
    if (!then || then.chance < now.chance + WORTH) break;
    stats.push(next); now = then;
  }
  for (const d of [...stats]) {
    const rest = stats.filter(x => x !== d);
    if (rest.length && rate(ctx, rest, places).chance > Math.min(rate(ctx, stats, places).chance - WORTH, enough)) stats = rest;
  }
  return defsOf(ctx).filter(d => stats.includes(d));
}

/**
 * Every choice of so many statistics that enough places have, the simplest first; fewer where there are no more, as inside countries.
 * Only helpful ones, or with `mixed` one of the middle group among them, but no total that can be calculated from the other two.
 */
const setsOf = (ctx: Ctx, count: number, mixed: boolean) => remember(ctx, `statistics/${count}/${mixed}`, () => {
  let sets: StatDef[][] = [[]];
  for (const d of defsOf(ctx).filter(x => helpOf(x) > (mixed ? 1 : 2))) sets = [...sets, ...sets.map(set => [...set, d])];
  const has = (set: StatDef[], id: StatId) => set.some(d => d.id === id), others = (set: StatDef[]) => set.filter(d => !isSimple(d)).length;
  sets = sets.filter(set => set.length > 0 && set.length <= count && others(set) === (mixed ? 1 : 0) && (!mixed || set.length > 2)
    && !(has(set, 'gdp') && has(set, 'population') && has(set, 'gdpPerCapita')) && ctx.pool.filter(t => set.every(d => usable(t, d))).length >= ENOUGH);
  const most = Math.max(0, ...sets.map(set => set.length)), rank = (set: StatDef[]) => set.reduce((sum, d) => sum + 2 ** ORDER.indexOf(d.id), 0);
  return sets.filter(set => set.length === most).sort((a, b) => rank(a) - rank(b));
});

/** Places and statistics that are as hard as wanted at this point of the climb (0..1), as a key. */
export function drawMatch(ctx: Ctx, rng: Rng, climbed: number, statistics: Statistics = STATISTICS): string | null {
  const order = remember(ctx, 'places by fame', () => [...byFame(ctx, ctx.pool.map(t => t.id)).keys()].map(id => ctx.all.get(id)!));
  const heat = climbed * (0.7 + 0.3 * rng.next()), fame = aim(climbed, rng), all = defsOf(ctx).filter(d => helpOf(d) > 1), simple = all.filter(isSimple);
  for (let attempt = 0; attempt < TRIES; attempt++) {
    // Small regions may have nothing as clear as wanted: then the clearest there is, from everywhere, and at last without looking at the climb.
    const wide = attempt >= TRIES / 3, last = attempt >= TRIES / 1.5;
    // The simplest at first, any of the helpful ones later, in harder rounds sometimes one that helps less.
    const sets = statistics === 'as needed' ? [] : heat > 0.5 && !last && rng.next() < 0.35 && setsOf(ctx, statistics, true).length ? setsOf(ctx, statistics, true) : setsOf(ctx, statistics, false);
    const first = statistics !== 'as needed' ? (heat < 0.12 ? sets[0] : sets.length && rng.pick(sets)) || [] : [rng.pick(heat < 0.12 && !last ? simple.slice(0, 2) : heat < 0.35 || rng.next() < 0.75 ? simple : all)];
    const having = order.filter(t => first.every(d => usable(t, d)));
    if (!first[0]) return null;
    if (having.length < ENOUGH) continue;
    const count = !last && having.length >= 2 * MOST_PLACES && rng.next() < (heat - 0.4) / 0.3 ? MOST_PLACES : LEAST_PLACES;
    const width = wide ? having.length : Math.min(having.length, Math.max(20, Math.min(40, Math.round(having.length * 0.25))));
    const from = Math.round(fame * (having.length - width)), near = having.slice(from, from + width);
    // Built around any one place, or the few extreme ones would be in every round.
    const one = rng.pick(near), others = near.filter(t => t !== one);
    let best: string | null = null, least = wide ? 1 : 0.12;
    for (let i = 0; i < CANDIDATES && least > 0.03; i++) {
      const places = [one, ...rng.shuffle(others).slice(0, count - 1)];
      const stats = statistics === 'as needed' ? needed(ctx, first[0], places, heat, last ? MOST : heat < 0.2 && !wide ? 1 : heat < 0.6 ? 2 : MOST) : all.filter(d => first.includes(d));
      // Early it may be as clear as can be, later neither easier nor harder than wanted.
      // Two figures that look the same help nobody.
      const alike = stats.filter(d => places.some((a, j) => places.slice(0, j).some(b => Math.abs(felt(valueOf(a, d.id)!, d) - felt(valueOf(b, d.id)!, d)) < (isBounded(d) ? 1.5 : 0.07)))).length;
      const flaw = (chance: number) => { const off = wanted(heat) - chance; return (off > 0 ? off : -off * (0.2 + heat)) + 0.12 * alike; }, guess = rate(ctx, stats, places);
      if (guess.pair < COIN || flaw(guess.chance) >= least + 0.05) continue;
      const chance = solveChance(ctx, stats, places), bad = flaw(chance);
      if (chance >= FAIR && bad < least) { least = bad; best = `${stats.map(d => d.id).join(',')}|${places.map(t => t.id).join(',')}`; }
    }
    if (best) return best;
  }
  return null;
}

const parse = (ctx: Ctx, key: string): [StatDef[], Territory[]] => {
  const [stats = [], places = []] = key.split('|').map(s => s.split(','));
  return [stats.flatMap(id => ctx.statDefs.find(d => d.id === id) ?? []), places.flatMap(id => ctx.all.get(id) ?? [])];
};

/** Key: stat ids and territory ids, each joined by ",". */
export const statMatch: GameDef = {
  extra: (ctx, key) => 0.5 * (1 - solveChance(ctx, ...parse(ctx, key))),
  draw: (ctx, rng, _difficulty, climbed) => drawMatch(ctx, rng, climbed),
  make(ctx, key, rng) {
    const [stats, list] = parse(ctx, key);
    if (!stats.length || list.length < LEAST_PLACES || !list.every(t => stats.every(d => usable(t, d)))) return null;
    const rows = rng.shuffle(list).map((t, i) => ({ rowId: `r${i + 1}`, t }));
    const options = list.map(t => ({ id: t.id, label: t.name })).sort((a, b) => a.label.localeCompare(b.label, 'en'));
    return {
      question: { game: 'stat-match', stats, rows: rows.map(r => ({ rowId: r.rowId, values: stats.map(d => valueOf(r.t, d.id) ?? null) })), options },
      solution: { type: 'match', assign: Object.fromEntries(rows.map(r => [r.rowId, r.t.id])) },
      label: list.map(t => t.name).join(', '),
      grade(a) {
        if (a.type !== 'match') return null;
        const entries = Object.entries(a.assign);
        if (!entries.every(([row, id]) => rows.some(r => r.rowId === row) && options.some(o => o.id === id))) return null;
        // An option used twice counts for neither row, so filling in one name everywhere earns nothing.
        const uses = (id: string) => entries.filter(e => e[1] === id).length;
        const right = rows.filter(r => a.assign[r.rowId] === r.t.id && uses(r.t.id) === 1).length;
        return { score: right / rows.length, detail: `${right} of ${rows.length} right` };
      },
    };
  },
};
