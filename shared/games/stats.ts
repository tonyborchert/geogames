import type { StatDef, StatId, Territory } from '../types.ts';
import { clamp01, remember, type Ctx, type Difficulty, type GameDef } from './common.ts';

/** Percentages and years live in a narrow range, so they are judged by difference, the rest by ratio. */
const isBounded = (d: StatDef) => d.unit.includes('%') || /\byears?\b/i.test(d.unit);

/** A figure the way people write it, e.g. "83.2 million", "78.1 years", "$48,700". */
export function formatStat(value: number, def: Pick<StatDef, 'unit' | 'decimals'>): string {
  const abs = Math.abs(value);
  const num = (v: number, digits: number) => v.toLocaleString('en-US', { maximumFractionDigits: digits });
  const text = abs >= 1e12 ? `${num(value / 1e12, 2)} trillion` : abs >= 1e9 ? `${num(value / 1e9, 2)} billion`
    : abs >= 1e6 ? `${num(value / 1e6, 2)} million` : num(value, def.decimals);
  const { unit } = def;
  if (unit === '%') return `${text}%`;
  if (/^(US)?\$$/.test(unit)) return `$${text}`;
  return unit ? `${text} ${unit}` : text;
}

const valueOf = (t: Territory, id: StatId): number | undefined => {
  const v = t.stats[id]?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};
/** Zero or negative figures cannot be judged by ratio. */
const usable = (t: Territory, d: StatDef) => { const v = valueOf(t, d.id); return v !== undefined && (isBounded(d) || v > 0); };

/** Middle 90 % of the pool's values, at least 10 so that near-identical pools are not judged absurdly hard. */
function spread(ctx: Ctx, d: StatDef): number {
  const v = ctx.pool.map(t => valueOf(t, d.id)).filter(x => x !== undefined).sort((a, b) => a - b);
  return v.length ? Math.max(10, v[Math.floor((v.length - 1) * 0.95)]! - v[Math.floor((v.length - 1) * 0.05)]!) : 10;
}
const statScore = (guess: number, truth: number, d: StatDef, range: number) =>
  isBounded(d) ? clamp01(1 - (2 * Math.abs(guess - truth)) / range)
    : guess <= 0 ? 0 : clamp01(1 - Math.abs(Math.log(guess / truth)) / Math.log(4));

const HEADLINE: StatId[] = ['population', 'area', 'gdpPerCapita', 'lifeExpectancy', 'elevationMax'];

export const statGuess: GameDef = {
  every: (ctx, difficulty) => remember(ctx, `stat-guess/${difficulty}`, () => {
    const defs = ctx.statDefs.filter(d => ctx.pool.some(t => usable(t, d)));
    const easy = defs.filter(d => HEADLINE.includes(d.id));
    return (difficulty === 1 && easy.length ? easy : defs).flatMap(d => ctx.pool.filter(t => usable(t, d)).map(t => `${t.id}|${d.id}`));
  }),
  make(ctx, key) {
    const [id, statId] = key.split('|');
    const t = ctx.all.get(id!), stat = ctx.statDefs.find(d => d.id === statId);
    if (!t || !stat || !usable(t, stat)) return null;
    const { value, year } = t.stats[stat.id]!;
    const range = spread(ctx, stat);
    return {
      question: { game: 'stat-guess', territoryId: t.id, territoryName: t.name, stat, ...(year !== undefined && { year }) },
      solution: { type: 'number', value },
      label: `${t.name}: ${stat.label}`,
      grade: a => (a.type === 'number' ? { score: statScore(a.value, value, stat, range), detail: formatStat(a.value, stat) } : null),
    };
  },
};

const TABLE: Record<Difficulty, { rows: number; stats: number; ratio: number; share: number }> = {
  1: { rows: 3, stats: 3, ratio: 2.5, share: 0.35 },
  2: { rows: 4, stats: 3, ratio: 1.8, share: 0.25 },
  3: { rows: 5, stats: 4, ratio: 1.4, share: 0.15 },
};

/** In each of these any two give the third, so a table never has all of them. */
const DERIVED: StatId[][] = [['population', 'area', 'density'], ['gdp', 'population', 'gdpPerCapita']];

/** Key: stat ids and territory ids, each joined by ",". */
export const statMatch: GameDef = {
  draw(ctx, rng, difficulty) {
    const { rows, stats, ratio, share } = TABLE[difficulty];
    const ranges = new Map(ctx.statDefs.map(d => [d.id, spread(ctx, d)]));
    const apart = (a: Territory, b: Territory, d: StatDef) => {
      const x = valueOf(a, d.id)!, y = valueOf(b, d.id)!;
      return isBounded(d) ? Math.abs(x - y) >= share * ranges.get(d.id)! : Math.max(x / y, y / x) >= ratio;
    };
    for (let attempt = 0; attempt < 60; attempt++) {
      const defs: StatDef[] = [];
      let left = ctx.pool;
      for (const d of rng.shuffle(ctx.statDefs)) {
        const having = left.filter(t => usable(t, d));
        if (having.length < Math.min(3, rows)) continue;
        if (DERIVED.some(set => set.includes(d.id) && set.every(id => id === d.id || defs.some(x => x.id === id)))) continue;
        defs.push(d);
        left = having;
        if (defs.length === stats) break;
      }
      if (defs.length < 2) return null;
      // Every pair must differ clearly in at least half of the columns (one, in pools too small for that), or rows would be a coin toss.
      const need = attempt < 40 ? Math.ceil(defs.length / 2) : 1;
      const picked: Territory[] = [];
      for (const t of rng.shuffle(left)) {
        if (picked.every(p => defs.filter(d => apart(p, t, d)).length >= need)) picked.push(t);
        if (picked.length === rows) break;
      }
      if (picked.length === rows || (attempt >= 30 && picked.length >= 3)) return `${defs.map(d => d.id).join(',')}|${picked.map(t => t.id).join(',')}`;
    }
    return null;
  },
  make(ctx, key, rng) {
    const [statIds, ids] = key.split('|').map(s => s.split(','));
    const stats = statIds!.map(id => ctx.statDefs.find(d => d.id === id)).filter(d => d !== undefined);
    const list = (ids ?? []).map(id => ctx.all.get(id)).filter(t => t !== undefined);
    if (stats.length < 2 || list.length < 3) return null;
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
