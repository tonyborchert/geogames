import { readFileSync } from 'node:fs';
import type { LandFile } from '../../shared/land.ts';
import { GameData } from '../../shared/data.ts';
import { DEFAULT_CONFIG } from '../../shared/config.ts';
import type { GameSession } from '../../shared/session.ts';
import type { Round } from '../../shared/games/common.ts';
import type { Answer, City, GameConfig, LngLat, PlayerInfo, Question, Solution, StatDef, Territory, WorldData } from '../../shared/types.ts';

// id, name, capital, centre, capital position, neighbours
const ROWS: [string, string, string, LngLat, LngLat, string][] = [
  ['PRT', 'Portugal', 'Lisbon', [-8, 39.5], [-9.14, 38.72], 'ESP'],
  ['ESP', 'Spain', 'Madrid', [-4, 40], [-3.7, 40.42], 'PRT FRA'],
  ['FRA', 'France', 'Paris', [2.5, 46.5], [2.35, 48.85], 'ESP BEL LUX DEU CHE'],
  ['BEL', 'Belgium', 'Brussels', [4.6, 50.6], [4.35, 50.85], 'FRA LUX DEU NLD'],
  ['LUX', 'Luxembourg', 'Luxembourg', [6.1, 49.8], [6.13, 49.61], 'FRA BEL DEU'],
  ['NLD', 'Netherlands', 'Amsterdam', [5.5, 52.2], [4.9, 52.37], 'BEL DEU'],
  ['DEU', 'Germany', 'Berlin', [10.4, 51.1], [13.4, 52.52], 'FRA BEL LUX NLD CHE AUT CZE POL'],
  ['CHE', 'Switzerland', 'Bern', [8.2, 46.8], [7.45, 46.95], 'FRA DEU AUT'],
  ['AUT', 'Austria', 'Vienna', [14, 47.6], [16.37, 48.21], 'DEU CHE CZE'],
  ['CZE', 'Czechia', 'Prague', [15.3, 49.8], [14.42, 50.09], 'DEU AUT POL'],
  ['POL', 'Poland', 'Warsaw', [19.4, 52.1], [21.01, 52.23], 'DEU CZE'],
  ['GBR', 'United Kingdom', 'London', [-2, 54], [-0.13, 51.51], ''],
];
export const STATS: StatDef[] = [
  { id: 'population', label: 'Population', unit: 'people', decimals: 0, source: 'test' },
  { id: 'gdpPerCapita', label: 'GDP per person', unit: 'US$', decimals: 0, source: 'test' },
  { id: 'urban', label: 'Urban population', unit: '%', decimals: 1, source: 'test' },
];

const countries: Territory[] = ROWS.map(([id, name, , center, , near], i) => ({
  id, kind: 'country', name, aliases: id === 'DEU' ? ['Deutschland'] : [], tier: 1, regions: ['world', 'west'], center,
  bbox: [center[0] - 2, center[1] - 2, center[0] + 2, center[1] + 2], areaKm2: 1e5, capitalId: `c-${id}`, neighbors: near ? near.split(' ') : [],
  flag: `flags/${id}.svg`,
  stats: { population: { value: 1e6 * 2 ** (i % 6), year: 2024 }, gdpPerCapita: { value: 1000 * 3 ** (i % 5) }, urban: { value: 10 + ((i * 37) % 80) } },
}));
const far: [string, LngLat][] = [
  ['Moscow', [37.62, 55.75]], ['Istanbul', [28.98, 41.01]], ['Cairo', [31.24, 30.04]], ['Lagos', [3.4, 6.45]], ['Delhi', [77.2, 28.6]], ['Beijing', [116.4, 39.9]],
  ['New York', [-74, 40.7]], ['São Paulo', [-46.6, -23.5]], ['Kinshasa', [15.3, -4.3]], ['Tehran', [51.4, 35.7]], ['Karachi', [67, 24.9]], ['Tokyo', [139.7, 35.7]],
  ['Algiers', [3.06, 36.75]], ['Khartoum', [32.5, 15.5]], ['Baghdad', [44.4, 33.3]], ['Toronto', [-79.4, 43.7]], ['Chicago', [-87.6, 41.9]], ['Nairobi', [36.8, -1.3]],
];
const cities: City[] = [
  ...far.map(([name, at], i): City => ({ id: `w-${i}`, name, aliases: [], at, pop: 2e7 - i * 1e5, country: 'XXX', capitalOf: [] })),
  ...ROWS.map(([id, , name, , at], i): City => ({ id: `c-${id}`, name, aliases: [], at, pop: 3e6 - i, country: id, capitalOf: [id] })),
];
// The real land of these countries.
const real = JSON.parse(readFileSync(new URL('../../public/data/land.json', import.meta.url), 'utf8')) as LandFile;
const land: LandFile = { ...real, pieces: Object.fromEntries(ROWS.map(([id]) => [id, real.pieces[id] ?? []])) };
const world: WorldData = {
  statDefs: STATS, countries,
  regions: [
    { id: 'world', name: 'World', kind: 'world', unit: 'country', unitPlural: 'countries', center: [0, 20], zoom: 1 },
    { id: 'west', name: 'West', kind: 'area', unit: 'country', unitPlural: 'countries', center: [5, 48], zoom: 3 },
    { id: 'DEU', name: 'Germany', kind: 'country', country: 'DEU', unit: 'Bundesland', unitPlural: 'Bundesländer', center: [10, 51], zoom: 5 },
  ],
};
const sub = {
  country: 'DEU',
  territories: ([['DE-BY', 'Bavaria', [11.4, 48.9], 'DE-BW DE-HE'], ['DE-BW', 'Baden-Württemberg', [9, 48.5], 'DE-BY DE-HE'], ['DE-HE', 'Hesse', [9, 50.6], 'DE-BY DE-BW DE-NI'],
    ['DE-NI', 'Lower Saxony', [9.4, 52.8], 'DE-HE']] as [string, string, LngLat, string][]).map(([id, name, center, near], i): Territory => ({
    id, kind: 'subdivision', parent: 'DEU', name, aliases: [], tier: 1, regions: ['DEU'], center, bbox: [center[0] - 1, center[1] - 1, center[0] + 1, center[1] + 1],
    areaKm2: 3e4, neighbors: near.split(' '), stats: { population: { value: 1e6 * 3 ** i } },
  })),
};
const topo = { type: 'Topology', arcs: [[[0, 0], [1, 0], [1, 1], [0, 0]]], objects: { territories: { type: 'GeometryCollection', geometries: [{ type: 'Polygon', id: 'FRA', arcs: [[0]] }] } } };

export const FILES: Record<string, unknown> = { 'world.json': world, 'cities.json': cities, 'land.json': land, 'sub/DEU.json': sub, 'geo/world.topo.json': topo };
export const fixtureData = () => new GameData(async path => {
  if (!(path in FILES)) throw new Error(`404 ${path}`);
  return FILES[path];
});
export { cities, countries };

export const config = (over: Partial<GameConfig> = {}): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), ...over });
export const players = (n: number): PlayerInfo[] => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, color: '#fff' }));

/** Every place has a Street View scene. */
export const panos = async (at: LngLat) => ({ pano: 'fake', at });

/** A clock that only moves when told to. */
export function clock(t = 1000) {
  return { now: () => t, add(ms: number) { t += ms; } };
}

/** The perfect answer to a question, given its solution. */
export function rightAnswer(q: Pick<Question, 'game'> & { answerMode?: string }, s: Solution, all: City[]): Answer {
  switch (s.type) {
    case 'point': return { type: 'point', at: s.at };
    case 'territory': return q.answerMode === 'type' ? { type: 'text', text: s.name } : { type: 'territory', id: s.id };
    case 'city': return q.answerMode === 'type' ? { type: 'text', text: s.name } : { type: 'territory', id: s.id };
    case 'line': return { type: 'city', id: all.find(c => c.name === s.example!.name && c.at === s.example!.at)!.id };
    case 'path': return { type: 'path', ids: s.ids };
    case 'number': return { type: 'number', value: s.value };
    case 'match': return { type: 'match', assign: s.assign };
  }
}
/** What the session keeps to itself during a question. */
export const secret = (s: GameSession): Round => (s as unknown as { round: Round }).round;
export const solve = (s: GameSession, all = cities) => rightAnswer(s.view().question!, secret(s).solution, all);

/** Next, as if the solution had been looked at for long enough. */
export function go(s: GameSession, id = 'p1'): void {
  (s as unknown as { revealedAt: number }).revealedAt = -Infinity;
  s.next(id);
}
