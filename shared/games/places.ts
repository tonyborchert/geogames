import type { City, LngLat } from '../types.ts';
import { destination, distanceKm, nearestOnLine, offLineKm, QUARTER_KM, toVec, type Vec3 } from '../geo.ts';
import { capitalOf, givesAway } from './names.ts';
import type { Rng } from '../rng.ts';
import { formatKm, gradePoint, remember, scaleKm, viewFor, type Ctx, type Difficulty, type GameDef, type Round } from './common.ts';

/**
 * Cities worth asking about, biggest first: above a population floor and among the biggest `perCountry` of their country
 * (otherwise half the world's list would be Chinese prefectures), topped up so that small regions have `atLeast` some.
 */
export function bigCities(cities: City[], floor: number, perCountry: number, atLeast = 0): City[] {
  const count = new Map<string, number>();
  const out: City[] = [], spare: City[] = [];
  for (const c of cities) {
    if (c.pop < floor && out.length + spare.length >= atLeast) break;
    const n = (count.get(c.country) ?? 0) + 1;
    count.set(c.country, n);
    if (c.pop >= floor && n <= perCountry) out.push(c);
    else if (spare.length < atLeast) spare.push(c);
  }
  return [...out, ...spare.slice(0, Math.max(0, atLeast - out.length))];
}
/** Within one country's own map there is no need to spread. */
const perCountry = (ctx: Ctx, d: Difficulty) => (ctx.region.kind === 'country' ? Infinity : { 1: 3, 2: 5, 3: 8 }[d]);

/** The subdivision or country a city is in; empty when that says no more than the city's own name. */
function placeOf(ctx: Ctx, c: City): string {
  const t = (ctx.region.kind === 'country' && c.sub && ctx.all.get(c.sub)) || ctx.countries.get(c.country);
  return t && !givesAway(c.name, t) ? t.name : '';
}

export const cityLocate: GameDef = {
  items(ctx, difficulty) {
    const list = new Map<string, City>();
    if (ctx.config.options.cities === 'big') {
      const floor = { 1: 1.5e6, 2: 7e5, 3: 2e5 }[difficulty];
      for (const c of bigCities(ctx.cities, floor, perCountry(ctx, difficulty), { 1: 12, 2: 25, 3: 50 }[difficulty])) list.set(c.id, c);
    }
    for (const t of ctx.pool) {
      const c = capitalOf(ctx, t);
      if (c) list.set(c.id, c);
    }
    return [...list.values()].sort((a, b) => b.pop - a.pop).map(c => c.id);
  },
  make(ctx, key) {
    const c = ctx.cityById.get(key);
    if (!c) return null;
    const territoryName = placeOf(ctx, c);
    // "Where is Vatican City? Capital of Vatican City" helps nobody, so then there is no note at all.
    const isCapital = territoryName !== '' && ctx.pool.some(t => t.capitalId === c.id);
    return {
      question: { game: 'city-locate', cityName: c.name, territoryName, isCapital, ...viewFor(ctx, c.at) },
      solution: { type: 'point', at: c.at, label: c.name },
      label: c.name,
      grade: a => gradePoint(a, c.at, scaleKm(ctx, 700)),
    };
  },
};

/** Where Google's own cars have been, so that few lookups are wasted. Only a preference: regions without any of these still get their chance. */
const COVERED = new Set((
  'USA CAN MEX GTM CRI PAN DOM PRI VIR CUW BMU COL ECU PER BOL BRA PRY URY ARG CHL GRL ISL FRO NOR SWE FIN DNK EST LVA LTU POL DEU NLD BEL LUX FRA MCO '
  + 'AND ESP PRT GIB GBR IRL IMN JEY CHE LIE AUT ITA SMR MLT SVN HRV BIH MNE SRB MKD ALB GRC BGR ROU HUN SVK CZE UKR RUS TUR CYP ISR PSE JOR QAT ARE OMN '
  + 'KAZ KGZ MNG IND LKA BGD BTN THA KHM LAO VNM MYS SGP IDN PHL TWN HKG MAC JPN KOR AUS NZL GUM MNP ASM TUN SEN GHA NGA KEN UGA RWA NAM BWA ZAF SWZ LSO REU').split(' '));

/** Key: city id, longitude, latitude. Drops land in and around towns, where there is something to see. */
export const streetview: GameDef = {
  draw(ctx, rng, difficulty) {
    const covered = remember(ctx, 'covered', () => { const list = ctx.cities.filter(c => COVERED.has(c.country)); return list.length >= 10 ? list : ctx.cities; });
    const cities = bigCities(covered, { 1: 1e6, 2: 2e5, 3: 0 }[difficulty], difficulty === 3 ? 60 : perCountry(ctx, difficulty) * 2, 20);
    if (!cities.length) return null;
    const c = rng.pick(cities);
    return spotNear(c, rng, { 1: 2, 2: 4, 3: 6 }[difficulty]);
  },
  // Not ready to be asked: the session puts the real scene in with atPano.
  make(ctx, key) {
    const [id, lng, lat] = key.split('|');
    const c = ctx.cityById.get(id!);
    return c ? drop(ctx, c, [Number(lng), Number(lat)], '') : null;
  },
};

function spotNear(c: City, rng: Rng, km: number): string {
  const [lng, lat] = destination(c.at, rng.next() * 360, rng.next() * km);
  return `${c.id}|${lng.toFixed(5)}|${lat.toFixed(5)}`;
}
/** Another spot in the same town. */
export function moveNearby(ctx: Ctx, key: string, rng: Rng): string {
  const c = ctx.cityById.get(key.split('|')[0]!);
  return c ? spotNear(c, rng, 3) : key;
}

function drop(ctx: Ctx, near: City, at: LngLat, pano: string): Round {
  const label = [near.name, placeOf(ctx, near)].filter(Boolean).join(', ');
  return {
    question: { game: 'streetview', at, pano },
    solution: { type: 'point', at, label },
    label,
    grade: a => gradePoint(a, at, scaleKm(ctx, 1500)),
  };
}
/** The drop at a real Street View scene. */
export function atPano(ctx: Ctx, key: string, pano: { pano: string; at: LngLat }): Round | null {
  const c = ctx.cityById.get(key.split('|')[0]!);
  return c ? drop(ctx, c, pano.at, pano.pano) : null;
}

export const LINE_BANDS = [{ km: 50, score: 1 }, { km: 150, score: 0.8 }, { km: 400, score: 0.5 }, { km: 1000, score: 0.2 }];
export const LINE_MIN_KM = 500;

const vecs = new WeakMap<City, Vec3>();
function vecOf(c: City): Vec3 {
  let v = vecs.get(c);
  if (!v) vecs.set(c, (v = toVec(c.at)));
  return v;
}

/** Famous enough to be thought of, and near enough to score at least 0.8. */
function lineCandidates(ctx: Ctx, origin: City, bearing: number, difficulty: Difficulty) {
  const out: { city: City; off: number }[] = [];
  const axis = toVec(destination(origin.at, bearing + 90, QUARTER_KM));
  for (const city of bigCities(ctx.allCities, { 1: 1.5e6, 2: 7e5, 3: 3e5 }[difficulty], { 1: 8, 2: 15, 3: 30 }[difficulty])) {
    const v = vecOf(city);
    if (Math.abs(v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]) > 0.03) continue; // over 190 km off the full circle
    if (distanceKm(city.at, origin.at) < LINE_MIN_KM) continue;
    const off = offLineKm(origin.at, bearing, QUARTER_KM, city.at);
    if (off <= 150) out.push({ city, off });
  }
  return out;
}

export const lineCity: GameDef = {
  draw(ctx, rng, difficulty) {
    const origins = bigCities(ctx.cities, { 1: 1e6, 2: 7e5, 3: 2e5 }[difficulty], perCountry(ctx, difficulty), 10);
    if (!origins.length) return null;
    const wanted = { 1: 6, 2: 3, 3: 1 }[difficulty];
    let best: string | null = null, most = 0;
    for (let i = 0; i < 30 || (!best && i < 300); i++) {
      const c = rng.pick(origins), bearing = rng.int(360);
      const near = lineCandidates(ctx, c, bearing, difficulty);
      if (!near.some(x => x.off <= 50)) continue;
      if (near.length > most) [best, most] = [`${c.id}|${bearing}`, near.length];
      if (most >= wanted) break;
    }
    return best;
  },
  make(ctx, key, _rng, difficulty) {
    const [id, deg] = key.split('|');
    const origin = ctx.cityById.get(id!), bearing = Number(deg);
    if (!origin) return null;
    // The example is the biggest city in the best band.
    const near = lineCandidates(ctx, origin, bearing, difficulty);
    const example = near.find(x => x.off <= 50) ?? near[0];
    return {
      question: {
        game: 'line-city', originName: origin.name, origin: origin.at, bearing, lengthKm: QUARTER_KM,
        minKmFromOrigin: LINE_MIN_KM, bands: LINE_BANDS.map(b => ({ ...b })),
      },
      solution: { type: 'line', ...(example && { example: { name: example.city.name, at: example.city.at, offLineKm: example.off } }) },
      label: `${origin.name}, ${bearing}°`,
      grade(a) {
        const city = a.type === 'city' ? ctx.cityById.get(a.id) : undefined;
        if (!city) return null;
        const start = distanceKm(city.at, origin.at);
        if (start < LINE_MIN_KM) return { score: 0, detail: `${city.name} is only ${formatKm(start)} from ${origin.name}`, at: city.at };
        const foot = nearestOnLine(origin.at, bearing, QUARTER_KM, city.at), off = distanceKm(foot, city.at);
        const score = LINE_BANDS.find(b => off <= b.km)?.score ?? 0;
        return { score, detail: `${city.name}, ${formatKm(off)} off the line`, at: city.at, line: [city.at, foot] };
      },
    };
  },
};
