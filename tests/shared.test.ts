import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, decodeConfig, encodeConfig, quickDuel, validateConfig } from '../shared/config.ts';
import { GameData } from '../shared/data.ts';
import { bearing, destination, distanceKm, greatCircle, offLineKm, QUARTER_KM } from '../shared/geo.ts';
import { connection, fewestSteps, shortestRoute } from '../shared/path.ts';
import { parseAnswer } from '../shared/answer.ts';
import { matchBest, matchesEntity, matchesName, normalize, search } from '../shared/text.ts';
import { MINIGAME_IDS, type BorderPoints, type LngLat } from '../shared/types.ts';
import { borders, countries, fixtureData } from './fixtures/engine.ts';

it('a skip keeps only a true `failed`, other answers never', () => {
  expect(parseAnswer({ type: 'skip', failed: true, x: 1 })).toEqual({ type: 'skip', failed: true });
  for (const failed of [false, 1, 'yes', null]) expect(parseAnswer({ type: 'skip', failed })).toEqual({ type: 'skip' });
  expect(parseAnswer({ type: 'text', text: 'a', failed: true })).toEqual({ type: 'text', text: 'a' });
});

describe('config', () => {
  it('round-trips through share links, URL safe', () => {
    const c = { ...DEFAULT_CONFIG, regions: ['europe', 'DEU'], minigames: ['flag-name', 'stat-match'] as const, perRegion: { DEU: ['line-city'], 'south-asia': [] }, timeLimit: null };
    const valid = validateConfig(c)!;
    for (const x of [DEFAULT_CONFIG, valid, quickDuel('flag-name', 'world'), { ...valid, timeLimit: 45, options: { answerMode: 'map', borders: false, cities: 'big' } as const }]) {
      const s = encodeConfig(x);
      expect(s).toMatch(/^[\w.-]+$/);
      expect(new URLSearchParams({ s }).toString()).toBe(`s=${s}`);
      expect(decodeConfig(s)).toEqual(x);
    }
  });
  it('links and profiles from before "Outline" still mean the same', () => {
    const old = decodeConfig('1_survival_world_abcdefghijk_europe.cg_1_1_type_1_capitals_10_auto')!;
    expect(old.minigames).toEqual(MINIGAME_IDS.filter(g => g !== 'outline-name'));
    expect(old.perRegion).toEqual({ europe: ['territory-name', 'territory-click'] });
    expect(validateConfig(structuredClone(old))).toEqual(old);
    expect(encodeConfig({ ...DEFAULT_CONFIG, minigames: ['outline-name'] })).toContain('_l_');
  });
  it('rejects anything malformed without throwing', () => {
    const bad: unknown[] = [null, 1, 'x', [], {}, { ...DEFAULT_CONFIG, mode: 'constructor' }, { ...DEFAULT_CONFIG, regions: [] }, { ...DEFAULT_CONFIG, regions: ['constructor'] },
      { ...DEFAULT_CONFIG, regions: ['__proto__'] }, { ...DEFAULT_CONFIG, regions: Array(1000).fill('world') }, { ...DEFAULT_CONFIG, minigames: ['toString'] },
      { ...DEFAULT_CONFIG, minigames: [] }, { ...DEFAULT_CONFIG, tier: 4 }, { ...DEFAULT_CONFIG, tier: '1' }, { ...DEFAULT_CONFIG, rounds: 1e9 }, { ...DEFAULT_CONFIG, rounds: NaN },
      { ...DEFAULT_CONFIG, timeLimit: Infinity }, { ...DEFAULT_CONFIG, timeLimit: undefined }, { ...DEFAULT_CONFIG, options: null }, { ...DEFAULT_CONFIG, perRegion: { valueOf: [] } },
      JSON.parse(`{"mode":"casual","regions":["world"],"minigames":["flag-name"],"perRegion":{"__proto__":["flag-name"]},"tier":1,"difficulty":1,"options":{"answerMode":"type","borders":true,"cities":"big"},"rounds":5,"timeLimit":null}`),
      new Proxy({}, { get() { throw new Error('no'); } })];
    for (const b of bad) expect(validateConfig(b)).toBeNull();
    for (const s of ['', '1', '1_a_b', encodeConfig(DEFAULT_CONFIG).slice(0, -3), encodeConfig(DEFAULT_CONFIG).replace('world', 'w!'), 'x'.repeat(1e5)]) expect(decodeConfig(s)).toBeNull();
  });
  it('drops unknown fields', () => expect(validateConfig({ ...DEFAULT_CONFIG, evil: 1 })).toEqual(DEFAULT_CONFIG));
});

describe('geo', () => {
  const berlin: LngLat = [13.4, 52.52], paris: LngLat = [2.35, 48.85];
  it('measures', () => {
    expect(distanceKm(berlin, paris)).toBeCloseTo(878, -1);
    const d = destination(berlin, bearing(berlin, paris), distanceKm(berlin, paris));
    expect(distanceKm(d, paris)).toBeLessThan(0.001);
  });
  it('distance to a line, along it and past its ends', () => {
    expect(offLineKm([0, 0], 90, QUARTER_KM, [45, 1])).toBeCloseTo(111.2, 0);
    expect(offLineKm([0, 0], 90, QUARTER_KM, [-10, 0])).toBeCloseTo(1112, 0);
    expect(offLineKm([0, 0], 90, QUARTER_KM, [100, 0])).toBeCloseTo(1112, 0);
    for (const b of [0, 37, 200]) expect(offLineKm(berlin, b, QUARTER_KM, destination(berlin, b, 7000))).toBeLessThan(0.001);
  });
  it('great circles are continuous across the antimeridian', () => {
    const l = greatCircle([170, 0], [-170, 10], 10);
    expect(l).toHaveLength(11);
    expect(l.at(-1)![0]).toBeCloseTo(190);
    for (let i = 1; i < l.length; i++) expect(Math.abs(l[i]![0] - l[i - 1]![0])).toBeLessThan(5);
  });
});

describe('text', () => {
  it('normalises', () => {
    expect(normalize('  Côte d’Ivoire ')).toBe('cote divoire');
    expect(normalize('St. Kitts & Nevis')).toBe(normalize('Saint Kitts and Nevis'));
    expect(normalize('The Gambia')).toBe('gambia');
    expect(normalize('Łódź')).toBe('lodz');
  });
  it('tolerates typos', () => {
    for (const [a, b] of [['switzerlnad', 'Switzerland'], ['kazakstan', 'Kazakhstan'], ['Thueringen', 'Thüringen'], ['washington', 'Washington, D.C.'], ['FRANCE', 'France'], ['argentna', 'Argentina']]) {
      expect(matchesName(a!, [b!]), a).toBe(true);
    }
    for (const bad of ['', '   ', 'x', '!!!', 'a'.repeat(1e5)]) expect(matchesName(bad, ['France'])).toBe(false);
  });
  it('never takes one country for another', () => {
    const pairs = ['Niger/Nigeria', 'Austria/Australia', 'Iran/Iraq', 'Mali/Malawi', 'Mali/Malta', 'Dominica/Dominican Republic', 'Guinea/Equatorial Guinea', 'Guinea/Guinea-Bissau',
      'Guinea/Papua New Guinea', 'Republic of the Congo/Democratic Republic of the Congo', 'North Korea/South Korea', 'Slovakia/Slovenia', 'Iceland/Ireland', 'Gambia/Zambia',
      'Mauritius/Mauritania', 'North Carolina/South Carolina', 'Virginia/West Virginia', 'Kansas/Arkansas', 'Samoa/American Samoa'].map(p => p.split('/') as [string, string]);
    for (const [a, b] of pairs) for (const [x, y] of [[a, b], [b, a]] as const) {
      expect(matchesName(x, [y]), `${x} for ${y}`).toBe(false);
      expect(matchesEntity(x, [y], [[x]]), `${x} for ${y}`).toBe(false);
      expect(matchesEntity(x, [x], [[y]])).toBe(true);
    }
    expect(matchesEntity('Korea', ['South Korea', 'Korea, Republic of'], [])).toBe(false);
    expect(matchesEntity('Nigera', ['Niger'], [['Nigeria']])).toBe(false);
  });
  it('finds the best item or none', () => {
    const items = ['Niger', 'Nigeria', 'Slovakia', 'Slovenia'];
    expect(matchBest('slovenja', items, x => [x])).toBe('Slovenia');
    expect(matchBest('nigera', items, x => [x])).toBeNull();
  });
  it('searches by rank', () => {
    const items = ['Guinea-Bissau', 'Papua New Guinea', 'Guinea', 'Germany'];
    expect(search('guinea', items, x => [x], 10)).toEqual(['Guinea', 'Guinea-Bissau', 'Papua New Guinea']);
    expect(search('germny', items, x => [x], 10)).toEqual(['Germany']);
    expect(search('', items, x => [x], 10)).toEqual([]);
  });
});

describe('path', () => {
  const near = (id: string) => countries.find(c => c.id === id)?.neighbors ?? [];
  it('colours named countries by the end they hang on', () => {
    const c = connection(['ESP', 'CZE', 'BEL'], 'PRT', 'POL', near);
    expect([c.colorOf('ESP'), c.colorOf('CZE'), c.colorOf('BEL'), c.colorOf('DEU'), c.connected]).toEqual(['from', 'to', 'none', 'none', false]);
    expect(connection(['ESP', 'FRA', 'DEU'], 'PRT', 'POL', near).connected).toBe(true);
    expect(connection([], 'DEU', 'POL', near).connected).toBe(true);
    expect(fewestSteps('PRT', 'POL', near)).toHaveLength(5);
    expect(fewestSteps('PRT', 'GBR', near)).toBeNull();
  });
  it('finds the shortest route and respects the allowed set', () => {
    const pts: BorderPoints = { 'A|B': [[1, 0], [1, 5]], 'B|C': [[2, 0]], 'A|D': [[1, -9]], 'C|D': [[2, -9]] };
    const [a, c] = [{ at: [0, 0] as LngLat, country: 'A' }, { at: [3, 0] as LngLat, country: 'C' }];
    const best = shortestRoute(a, c, pts)!;
    expect(best.ids).toEqual(['B']);
    expect(best.lengthKm).toBeCloseTo(distanceKm(a.at, c.at), 3);
    expect(shortestRoute(a, c, pts, ['D'])!.ids).toEqual(['D']);
    expect(shortestRoute(a, c, pts, [])).toBeNull();
    expect(shortestRoute(a, { at: [0, 0], country: 'Z' }, pts)).toBeNull();
  });
  it('agrees with brute force', () => {
    const at = (id: string) => ({ at: countries.find(x => x.id === id)!.center, country: id });
    const brute = (id: string, p: LngLat, goal: string, seen: string[]): number => (id === goal ? distanceKm(p, at(goal).at)
      : Math.min(Infinity, ...near(id).filter(n => !seen.includes(n)).flatMap(n => borders[[id, n].sort().join('|')]!.map(b => distanceKm(p, b) + brute(n, b, goal, [...seen, n])))));
    for (const [f, t] of [['ESP', 'DEU'], ['NLD', 'AUT'], ['FRA', 'CZE']] as const) {
      expect(shortestRoute(at(f), at(t), borders)!.lengthKm).toBeCloseTo(brute(f, at(f).at, t, [f]), 3);
    }
  });
});

describe('answers', () => {
  it('accepts clean ones, copies them, and rejects the rest', () => {
    expect(parseAnswer({ type: 'point', at: [190, 10], x: 1 })).toEqual({ type: 'point', at: [-170, 10] });
    expect(parseAnswer({ type: 'path', ids: ['A', 'A'] })).toEqual({ type: 'path', ids: ['A'] });
    const bad: unknown[] = [null, undefined, 5, 'skip', {}, { type: 'toString' }, { type: 'point' }, { type: 'point', at: [NaN, 0] }, { type: 'point', at: ['1', 0] }, { type: 'point', at: [0, 91] },
      { type: 'point', at: [Infinity, 0] }, { type: 'text', text: 'x'.repeat(101) }, { type: 'text', text: ' ' }, { type: 'text', text: {} }, { type: 'territory', id: '__proto__' },
      { type: 'city', id: 5 }, { type: 'path', ids: Array(61).fill('A') }, { type: 'path', ids: ['constructor'] }, { type: 'path', ids: 'ABC' }, { type: 'number', value: Infinity },
      { type: 'number', value: '5' }, { type: 'match', assign: [] }, { type: 'match', assign: JSON.parse('{"__proto__":"x"}') }, { type: 'match', assign: { a: 1 } },
      new Proxy({}, { get() { throw new Error('no'); } })];
    for (const b of bad) expect(parseAnswer(b)).toBeNull();
  });
});

describe('data', () => {
  it('caches, decodes geometry, and retries after a failure', async () => {
    const geo = await fixtureData().geo('world');
    expect(geo.features[0]!.id).toBe('FRA');
    const load = vi.fn<(p: string) => Promise<unknown>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    const d = new GameData(load);
    await expect(d.cities()).rejects.toThrow('offline');
    await Promise.all([d.cities(), d.cities()]);
    expect(load).toHaveBeenCalledTimes(2);
    await expect(d.sub('../x')).rejects.toThrow();
  });
  it('knows all minigames', () => expect(MINIGAME_IDS).toHaveLength(12));
});
