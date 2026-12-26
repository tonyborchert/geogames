import type { MinigameId, Region } from '@shared/types.ts';

/**
 * Region names the setup needs before (or without) loading world.json, which is large.
 * tests/ui-catalog.test.tsx checks this list against the real data.
 */
export interface RegionInfo { id: string; name: string; kind: Region['kind']; units: string; group: string }

const areas = (group: string, list: [string, string][]): RegionInfo[] => list.map(([id, name]) => ({ id, name, kind: 'area', units: 'countries', group }));

export const REGIONS: RegionInfo[] = [
  { id: 'world', name: 'World', kind: 'world', units: 'countries', group: 'World and Europe' },
  ...areas('World and Europe', [['europe', 'Europe']]),
  ...areas('Americas', [['north-america', 'North America'], ['central-america', 'Central America'], ['caribbean', 'Caribbean'], ['south-america', 'South America']]),
  ...areas('Asia', [['asia', 'Asia'], ['east-asia', 'East Asia'], ['southeast-asia', 'Southeast Asia'], ['south-asia', 'South Asia'], ['central-asia', 'Central Asia'], ['middle-east', 'Middle East']]),
  ...areas('Africa', [['africa', 'Africa'], ['north-africa', 'North Africa'], ['west-africa', 'West Africa'], ['central-africa', 'Central Africa'], ['east-africa', 'East Africa'], ['southern-africa', 'Southern Africa']]),
  ...areas('Oceania', [['oceania', 'Oceania & Pacific'], ['pacific-islands', 'Pacific Islands']]),
  ...([
    ['DEU', 'Germany', 'Bundesländer'], ['USA', 'United States', 'states'], ['FRA', 'France', 'regions'],
    ['ESP', 'Spain', 'autonomous communities'], ['CAN', 'Canada', 'provinces and territories'], ['MEX', 'Mexico', 'states'],
    ['GBR', 'United Kingdom', 'nations and regions'], ['ITA', 'Italy', 'regions'], ['BRA', 'Brazil', 'states'],
    ['ARG', 'Argentina', 'provinces'], ['AUS', 'Australia', 'states and territories'], ['IND', 'India', 'states and territories'],
    ['CHN', 'China', 'provinces'], ['JPN', 'Japan', 'prefectures'], ['CHE', 'Switzerland', 'cantons'],
    ['AUT', 'Austria', 'Bundesländer'], ['NLD', 'Netherlands', 'provinces'], ['POL', 'Poland', 'voivodeships'],
    ['TUR', 'Turkey', 'provinces'], ['RUS', 'Russia', 'federal subjects'], ['ZAF', 'South Africa', 'provinces'],
    ['IDN', 'Indonesia', 'provinces'], ['COL', 'Colombia', 'departments'], ['SWE', 'Sweden', 'counties'],
    ['NOR', 'Norway', 'counties'], ['KOR', 'South Korea', 'provinces and metropolitan cities'],
  ] as [string, string, string][]).map(([id, name, units]): RegionInfo => ({ id, name, kind: 'country', units, group: 'Inside one country' })),
];
const BY_ID = new Map(REGIONS.map((r) => [r.id, r]));
export const regionInfo = (id: string): RegionInfo => BY_ID.get(id) ?? { id, name: id, kind: 'area', units: 'countries', group: 'Other' };

export const MODES = [
  { id: 'survival', name: 'Survival', blurb: 'Energy drains faster every round. Good answers refill it.' },
  { id: 'casual', name: 'Just for fun', blurb: 'No clock and no end. Stop when you like.' },
  { id: 'versus', name: 'Versus', blurb: 'Everyone gets the same questions. Highest total wins.' },
  { id: 'learn', name: 'Learn', blurb: 'Every item once. Misses come back until you know them.' },
] as const;
export const modeName = (id: string) => MODES.find((m) => m.id === id)?.name ?? id;

/** Games answered with a name, so the answer style applies. */
export const NAME_GAMES: MinigameId[] = ['flag-name', 'territory-name', 'capital-name'];
