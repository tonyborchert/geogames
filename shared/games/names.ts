import type { Answer, City, Territory } from '../types.ts';
import { outlineLevel } from '../outlines.ts';
import { matchesEntity, matchesName, normalize, sameName } from '../text.ts';
import { choices, flagTwin, namesOf, type Ctx, remember, type GameDef, type Grade, viewFor } from './common.ts';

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
      question: { game: 'flag-name', flag: t.flag, answerMode, ...(options && { choices: options }), ...(answerMode === 'map' && viewFor(ctx, t.center)) },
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

/** Which places can be told by their outline: see scripts/outlines.ts for the rule. Easy starts with the big and striking ones. */
export const outlineName: GameDef = {
  items(ctx, difficulty) {
    const level = (t: Territory) => outlineLevel(t.id);
    const usable = ctx.pool.filter(t => level(t) > 0);
    // Learning means all of them. Otherwise, where a region has few striking shapes, the next best ones fill up.
    let max: number = ctx.config.mode === 'learn' ? 3 : difficulty;
    while (max < 3 && usable.filter(t => level(t) <= max).length < ENOUGH_OUTLINES) max++;
    return atLeast(2, usable.filter(t => level(t) <= max)).map(t => t.id);
  },
  make(ctx, key, rng, difficulty) {
    const r = territoryName.make(ctx, key, rng, difficulty);
    return r && r.question.game === 'territory-name' ? { ...r, question: { ...r.question, game: 'outline-name' } } : null;
  },
};
const ENOUGH_OUTLINES = 12;

export const territoryClick: GameDef = {
  items: ctx => atLeast(2, ctx.pool).map(t => t.id),
  make(ctx, key) {
    const t = ctx.all.get(key);
    return t ? {
      question: { game: 'territory-click', name: t.name, borders: ctx.config.options.borders, ...viewFor(ctx, t.center) },
      solution: { type: 'territory', id: t.id, name: t.name },
      label: t.name,
      grade: a => gradeTerritory(ctx, t, a, 'any'),
    } : null;
  },
};

export function capitalOf(ctx: Ctx, t: Territory): City | undefined {
  return t.capitalId === undefined ? undefined : ctx.cityById.get(t.capitalId);
}
const GENERIC = new Set(('city greater region province state county district community of and oblast krai okrug republic autonomous territory '
  + 'canton department prefecture metropolitan').split(' '));
/** The words that make a name what it is; a purely generic name keeps all of them. */
function coreWords(name: string): string[] {
  const words = normalize(name).split(' '), core = words.filter(w => !GENERIC.has(w));
  return core.length ? core : words;
}
/**
 * Whether one name gives the other away: Singapore in Singapore, or for subdivisions also Omsk in Omsk Oblast, Basel in
 * Basel-Stadt and Oklahoma City in Oklahoma. Countries with a telling capital (Mexico City) remain fair, there are few of them.
 */
export function givesAway(city: string, t: Territory): boolean {
  if (sameName(city, t.name)) return true;
  if (t.kind === 'country') return false;
  const a = coreWords(city), b = coreWords(t.name);
  // Gävle in Gävleborg and Tromsø in Troms, but not Indianapolis in Indiana.
  const same = (c: string, s: string) => c === s || (Math.min(c.length, s.length) >= 4 && (s.startsWith(c) || (c.startsWith(s) && c.length - s.length <= 2)));
  return a.every(c => b.some(s => same(c, s))) || b.every(s => a.some(c => same(c, s)));
}
/** Without places where the question would contain its answer. */
const withCapital = (ctx: Ctx) => remember(ctx, 'withCapital', () => ctx.pool.filter(t => {
  const c = capitalOf(ctx, t);
  return c && !givesAway(c.name, t);
}));

/**
 * Cities also accepted as the capital: other official capitals, seats of government or parliament, names of the same place,
 * and capitals that moved so recently that both are defensible. Only for the country itself, and only when typing.
 */
const ALSO_CAPITAL: Record<string, string[]> = {
  BDI: ['Bujumbura'], BEN: ['Cotonou'], BOL: ['La Paz'], CHL: ['Valparaíso'], CIV: ['Abidjan'], GNQ: ['Malabo'], HND: ['Comayagüela'],
  IND: ['Delhi'], ISR: ['Tel Aviv', 'Tel Aviv-Yafo'], KIR: ['Bairiki', 'Ambo', 'Betio'], LKA: ['Colombo'], MNE: ['Cetinje'], MSR: ['Brades'],
  MYS: ['Putrajaya'], NLD: ['The Hague', 'Den Haag'], PSE: ['Jerusalem', 'East Jerusalem'], SWZ: ['Lobamba'], TZA: ['Dar es Salaam'],
  YEM: ['Aden'], ZAF: ['Cape Town', 'Kapstadt', 'Kaapstad', 'Bloemfontein', 'Mangaung'],
};
const alsoCapital = (t: Territory) => (Object.hasOwn(ALSO_CAPITAL, t.id) ? ALSO_CAPITAL[t.id]! : []);

export const capitalName: GameDef = {
  items: ctx => atLeast(2, withCapital(ctx)).map(t => t.id),
  make(ctx, key, rng, difficulty) {
    const t = ctx.all.get(key), city = t && capitalOf(ctx, t);
    if (!t || !city) return null;
    const answerMode = ctx.config.options.answerMode === 'choice' ? 'choice' : 'type';
    const options = answerMode === 'choice'
      ? choices(ctx, t, withCapital(ctx).filter(x => !alsoCapital(t).includes(capitalOf(ctx, x)!.name)), rng, difficulty, x => { const c = capitalOf(ctx, x)!; return { id: c.id, label: c.name }; })
      : undefined;
    const others = [...ctx.all.values()].map(x => capitalOf(ctx, x)).filter((c): c is City => !!c && c.id !== city.id).map(namesOf);
    return {
      question: { game: 'capital-name', at: city.at, territoryName: t.name, answerMode, ...(options && { choices: options }) },
      solution: { type: 'city', id: city.id, name: city.name, at: city.at },
      label: `${city.name} (${t.name})`,
      grade(a) {
        if (!options) {
          if (a.type !== 'text') return null;
          // The data lists "Paraguay" as another name of Asunción; repeating the question is no answer.
          const names = namesOf(city).filter(n => !sameName(n, t.name) || city.name.startsWith(t.name));
          if (matchesEntity(a.text, names, others)) return found(1, city.name);
          const also = alsoCapital(t).find(name => matchesName(a.text, [name]));
          return also ? found(1, `${also} counts too; marked is ${city.name}`) : found(0, `“${a.text}”`);
        }
        const picked = a.type === 'territory' && options.find(c => c.id === a.id);
        return picked ? found(picked.id === city.id ? 1 : 0, picked.label) : null;
      },
    };
  },
};
