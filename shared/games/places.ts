import { CORRECT_THRESHOLD, type City, type LngLat } from '../types.ts';
import { destination, distanceKm, nearestOnLine, offLineKm, QUARTER_KM, sectorScore, type Sector } from '../geo.ts';
import { cityObscurity, isClear, knownCities, namesakes, pickNear, worldObscurity } from '../fame.ts';
import { capitalOf, givesAway } from './names.ts';
import type { Rng } from '../rng.ts';
import { formatKm, gradePoint, remember, pinScale, type Ctx, type Difficulty, type GameDef, type Round } from './common.ts';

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
/** The subdivision or country a city is in; empty when that says no more than the city's own name. */
function placeOf(ctx: Ctx, c: City): string {
  const t = (ctx.region.kind === 'country' && c.sub && ctx.all.get(c.sub)) || ctx.countries.get(c.country);
  return t && !givesAway(c.name, t) ? t.name : '';
}

export const cityLocate: GameDef = {
  items(ctx, difficulty) {
    const list = new Map<string, City>();
    if (ctx.config.options.cities === 'big') {
      for (const c of knownCities(ctx, difficulty)) list.set(c.id, c);
    }
    for (const t of ctx.pool) {
      const c = capitalOf(ctx, t);
      if (c) list.set(c.id, c);
    }
    // The question only says the name. Capitals of the chosen territories are known to be capitals.
    if (ctx.config.options.cities === 'big') {
      const clear = [...list.values()].filter(c => isClear(ctx, c));
      if (clear.length) for (const c of list.values()) if (!isClear(ctx, c)) list.delete(c.id);
    }
    return [...list.values()].sort((a, b) => cityObscurity(ctx, a) - cityObscurity(ctx, b)).map(c => c.id);
  },
  make(ctx, key, _rng, _difficulty, strictness = 0) {
    const c = ctx.cityById.get(key);
    if (!c) return null;
    const territoryName = placeOf(ctx, c);
    // "Where is Vatican City? Capital of Vatican City" helps nobody, so then there is no note at all.
    const isCapital = territoryName !== '' && ctx.pool.some(t => t.capitalId === c.id);
    return {
      question: { game: 'city-locate', cityName: c.name, territoryName, isCapital },
      solution: { type: 'point', at: c.at, label: c.name },
      label: c.name,
      grade(a) {
        const scale = pinScale(ctx, 700, strictness), own = gradePoint(a, c.at, scale);
        // Well placed on another city of that name is no miss.
        for (const x of namesakes(ctx, c)) {
          const other = gradePoint(a, x.at, scale);
          if (own && other && other.score >= CORRECT_THRESHOLD && other.score > own.score) return { ...other, detail: `${other.detail}, other ${c.name}` };
        }
        return own;
      },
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
  draw(ctx, rng, difficulty, heat) {
    const cities = remember(ctx, `covered/${difficulty}`, () => { const all = knownCities(ctx, difficulty), list = all.filter(c => COVERED.has(c.country)); return list.length >= 10 ? list : all; });
    const c = pickNear(cities, heat, rng);
    if (!c) return null;
    return spotNear(c, rng, { 1: 2, 2: 4, 3: 6 }[difficulty]);
  },
  // Not ready to be asked: the session puts the real scene in with atPano.
  make(ctx, key, _rng, _difficulty, strictness = 0) {
    const [id, lng, lat] = key.split('|');
    const c = ctx.cityById.get(id!);
    return c ? drop(ctx, c, [Number(lng), Number(lat)], '', strictness) : null;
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

function drop(ctx: Ctx, near: City, at: LngLat, pano: string, strictness: number): Round {
  const label = [near.name, placeOf(ctx, near)].filter(Boolean).join(', ');
  return {
    question: { game: 'streetview', at, pano },
    solution: { type: 'point', at, label },
    label,
    grade: a => gradePoint(a, at, pinScale(ctx, 1500, strictness)),
  };
}
/** The drop at a real Street View scene. */
export function atPano(ctx: Ctx, key: string, pano: { pano: string; at: LngLat }, strictness = 0): Round | null {
  const c = ctx.cityById.get(key.split('|')[0]!);
  return c ? drop(ctx, c, pano.at, pano.pano, strictness) : null;
}

export const LINE_MIN_KM = 500;
/** The sector narrows as strictness goes from 0 to 1, for all to see. */
const HALF_ANGLE = [45, 25] as const;
const sectorOf = (origin: LngLat, bearing: number, strictness = 0): Sector =>
  ({ origin, bearing, lengthKm: QUARTER_KM, minKmFromOrigin: LINE_MIN_KM, halfAngle: Math.round(HALF_ANGLE[0] + (HALF_ANGLE[1] - HALF_ANGLE[0]) * strictness) });
/** Near the line, in degrees: the example shown as the answer, and what makes a direction worth asking about. */
const LINE_BEST = 3, LINE_NEAR = 8;

const cell = ([lng, lat]: LngLat) => `${Math.floor(lng / 4)},${Math.floor(lat / 4)}`;
/** Share of the line, from where answers count, that runs past towns and not over open sea, desert or ice. */
function inhabited(ctx: Ctx, origin: LngLat, bearing: number): number {
  const cells = remember(ctx, 'inhabited', () => new Set(ctx.allCities.map(c => cell(c.at))));
  let n = 0, all = 0;
  for (let km = LINE_MIN_KM; km <= QUARTER_KM; km += 250) { all++; if (cells.has(cell(destination(origin, bearing, km)))) n++; }
  return n / all;
}

/** Known enough to be thought of, best known first, and close to the line. */
function lineCandidates(ctx: Ctx, origin: City, bearing: number, difficulty: Difficulty) {
  const out: { city: City; angle: number }[] = [], sector = sectorOf(origin.at, bearing);
  const known = remember(ctx, `line/${difficulty}`, () => {
    const list = [...bigCities(ctx.allCities, { 1: 1.5e6, 2: 7e5, 3: 3e5 }[difficulty], { 1: 8, 2: 15, 3: 30 }[difficulty]), ...ctx.allCities.filter(c => worldObscurity(ctx, c) < 0.45)];
    return [...new Set(list)].sort((a, b) => worldObscurity(ctx, a) - worldObscurity(ctx, b));
  });
  for (const city of known) {
    const { angle, score } = sectorScore(sector, city.at);
    if (score && angle <= LINE_NEAR) out.push({ city, angle });
  }
  return out;
}
/** For lines past nothing well known: there is always an answer to show. */
function nearestTo(ctx: Ctx, origin: LngLat, bearing: number): { city: City; angle: number } | undefined {
  let best: { city: City; angle: number } | undefined;
  for (const city of ctx.allCities) {
    const { angle, score } = sectorScore(sectorOf(origin, bearing), city.at);
    if (score && angle < (best?.angle ?? Infinity)) best = { city, angle };
  }
  return best;
}
export const lineCity: GameDef = {
  draw(ctx, rng, difficulty, heat) {
    const origins = knownCities(ctx, difficulty);
    if (!origins.length) return null;
    // Several known cities to choose from, and most of the way over land.
    const wanted = { 1: 12, 2: 8, 3: 5 }[difficulty];
    let best: string | null = null, most = 0;
    for (let i = 0; i < 40 || (!best && i < 300); i++) {
      const c = i < 60 ? pickNear(origins, heat, rng)! : rng.pick(origins), bearing = rng.int(360);
      const land = inhabited(ctx, c.at, bearing);
      if (land < 0.5 && i < 60) continue;
      const near = lineCandidates(ctx, c, bearing, difficulty);
      if (!near.some(x => x.angle <= LINE_BEST)) continue;
      const worth = Math.min(near.length, wanted) * land;
      if (worth > most) [best, most] = [`${c.id}|${bearing}`, worth];
      if (near.length >= wanted) break;
    }
    return best;
  },
  make(ctx, key, _rng, difficulty, strictness) {
    const [id, deg] = key.split('|');
    const origin = ctx.cityById.get(id!), bearing = Number(deg);
    if (!origin) return null;
    // The example is the best-known city that is as good as on the line.
    const near = lineCandidates(ctx, origin, bearing, difficulty);
    const example = near.find(x => x.angle <= LINE_BEST) ?? near[0] ?? nearestTo(ctx, origin.at, bearing), sector = sectorOf(origin.at, bearing, strictness);
    return {
      question: { game: 'line-city', originName: origin.name, ...sector },
      solution: { type: 'line', ...(example && { example: { name: example.city.name, at: example.city.at, offLineKm: offLineKm(origin.at, bearing, QUARTER_KM, example.city.at) } }) },
      label: `${origin.name}, ${bearing}°`,
      grade(a) {
        const city = a.type === 'city' ? ctx.cityById.get(a.id) : undefined;
        if (!city) return null;
        const { angle, km, score } = sectorScore(sector, city.at);
        if (km < LINE_MIN_KM) return { score: 0, detail: 'Too close', at: city.at };
        if (km > QUARTER_KM) return { score: 0, detail: 'Too far', at: city.at };
        const foot = nearestOnLine(origin.at, bearing, QUARTER_KM, city.at);
        return { score, detail: `${angle < 1 ? '<1' : Math.round(angle)}°`, at: city.at, line: [city.at, foot] };
      },
    };
  },
};
