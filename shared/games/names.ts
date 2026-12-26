import type { Answer, City, Territory } from '../types.ts';
import { matchesEntity, matchesName } from '../text.ts';
import { choices, flagTwin, namesOf, type Ctx, type GameDef, type Grade } from './common.ts';

const found = (score: 0 | 1, detail: string): Grade => ({ score, detail });
const territoryChoice = (t: Territory) => ({ id: t.id, label: t.name });

/** Judges a typed, chosen or clicked territory. `offered` limits ids to the choices shown. */
function gradeTerritory(ctx: Ctx, target: Territory, answer: Answer, accept: 'type' | 'any' | Set<string>, right = (id: string) => id === target.id): Grade | null {
  if (accept === 'type') {
    if (answer.type !== 'text') return null;
    const candidates = [...ctx.all.values()];
    const ok = candidates.some(t => right(t.id) && matchesEntity(answer.text, namesOf(t), candidates.filter(o => o !== t).map(namesOf)));
    return found(ok ? 1 : 0, ok ? target.name : `“${answer.text}”`);
  }
  if (answer.type !== 'territory' || (accept !== 'any' && !accept.has(answer.id))) return null;
  const picked = ctx.all.get(answer.id) ?? ctx.countries.get(answer.id);
  if (!picked) return null;
  return right(picked.id) ? found(1, picked.name) : found(0, `That is ${picked.name}`);
}

const flagged = (ctx: Ctx) => ctx.pool.filter(t => t.flag);
const atLeast = <T>(n: number, list: T[]) => (list.length >= n ? list : []);

export const flagName: GameDef = {
  items: ctx => atLeast(2, flagged(ctx)).map(t => t.id),
  make(ctx, key, rng, difficulty) {
    const t = ctx.all.get(key);
    if (!t?.flag) return null;
    const { answerMode } = ctx.config.options;
    const options = answerMode === 'choice' ? choices(ctx, t, flagged(ctx), rng, difficulty, territoryChoice, true) : undefined;
    const accept = answerMode === 'type' ? 'type' : options ? new Set(options.map(c => c.id)) : 'any';
    return {
      question: { game: 'flag-name', flag: t.flag, answerMode, ...(options && { choices: options }) },
      solution: { type: 'territory', id: t.id, name: t.name },
      label: t.name,
      grade: a => gradeTerritory(ctx, t, a, accept, id => id === t.id || flagTwin(id, t.id)),
    };
  },
};

export const territoryName: GameDef = {
  items: ctx => atLeast(2, ctx.pool).map(t => t.id),
  make(ctx, key, rng, difficulty) {
    const t = ctx.all.get(key);
    if (!t) return null;
    const answerMode = ctx.config.options.answerMode === 'choice' ? 'choice' : 'type';
    const options = answerMode === 'choice' ? choices(ctx, t, ctx.pool, rng, difficulty, territoryChoice) : undefined;
    return {
      question: { game: 'territory-name', territoryId: t.id, answerMode, ...(options && { choices: options }) },
      solution: { type: 'territory', id: t.id, name: t.name },
      label: t.name,
      grade: a => gradeTerritory(ctx, t, a, options ? new Set(options.map(c => c.id)) : 'type'),
    };
  },
};

export const territoryClick: GameDef = {
  items: ctx => atLeast(2, ctx.pool).map(t => t.id),
  make(ctx, key) {
    const t = ctx.all.get(key);
    return t ? {
      question: { game: 'territory-click', name: t.name, borders: ctx.config.options.borders },
      solution: { type: 'territory', id: t.id, name: t.name },
      label: t.name,
      grade: a => gradeTerritory(ctx, t, a, 'any'),
    } : null;
  },
};

export function capitalOf(ctx: Ctx, t: Territory): City | undefined {
  return t.capitalId === undefined ? undefined : ctx.cityById.get(t.capitalId);
}
/** Without places like Singapore or Berlin, where the question would contain its answer. */
const withCapital = (ctx: Ctx) => ctx.pool.filter(t => {
  const c = capitalOf(ctx, t);
  return c && !matchesName(c.name, [t.name]);
});

export const capitalName: GameDef = {
  items: ctx => atLeast(2, withCapital(ctx)).map(t => t.id),
  make(ctx, key, rng, difficulty) {
    const t = ctx.all.get(key), city = t && capitalOf(ctx, t);
    if (!t || !city) return null;
    const answerMode = ctx.config.options.answerMode === 'choice' ? 'choice' : 'type';
    const options = answerMode === 'choice'
      ? choices(ctx, t, withCapital(ctx), rng, difficulty, x => { const c = capitalOf(ctx, x)!; return { id: c.id, label: c.name }; })
      : undefined;
    const others = [...ctx.all.values()].map(x => capitalOf(ctx, x)).filter((c): c is City => !!c && c.id !== city.id).map(namesOf);
    return {
      question: { game: 'capital-name', at: city.at, territoryName: t.name, answerMode, ...(options && { choices: options }) },
      solution: { type: 'city', id: city.id, name: city.name, at: city.at },
      label: `${city.name} (${t.name})`,
      grade(a) {
        if (!options) {
          if (a.type !== 'text') return null;
          const ok = matchesEntity(a.text, namesOf(city), others);
          return found(ok ? 1 : 0, ok ? city.name : `“${a.text}”`);
        }
        const picked = a.type === 'territory' && options.find(c => c.id === a.id);
        return picked ? found(picked.id === city.id ? 1 : 0, picked.label) : null;
      },
    };
  },
};
