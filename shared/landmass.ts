import type { LngLat } from './types.ts';
import { LINKS, PARTS, UNCLEAR } from './landmass.table.ts';

/**
 * Territories in parts that hang together only across water or foreign land: Russia and Kaliningrad, the United States and Alaska, Bremen
 * and Bremerhaven. "RUS" stands for the main part, "RUS/1" for the next one. Found from the map's outlines by scripts/build-parts.ts:
 * a part counts when it touches somebody; water up to 1.5 km does not separate; islands that border nobody belong to the part they lie beside.
 */
const boxesOf = (id: string) => (Object.hasOwn(PARTS, id) ? PARTS[id]! : null);

/** Part of the territory in which a place of it lies. Holds for all outlines the map draws, also those cut at the edge of a map cell. */
export function landmassOf(id: string, [x, y]: LngLat): string {
  const i = boxesOf(id)?.findIndex(boxes => boxes.some(b => x >= b[0]! && x <= b[2]! && y >= b[1]! && y <= b[3]!)) ?? -1;
  return i < 0 ? id : `${id}/${i + 1}`;
}

/** All parts, the main one first. */
export const partsOf = (id: string): string[] => [id, ...(boxesOf(id) ?? []).map((_, i) => `${id}/${i + 1}`)];
export const countryOf = (part: string): string => { const i = part.indexOf('/'); return i < 0 ? part : part.slice(0, i); };

const unclear = new Set(UNCLEAR.split(' '));
/** The part where ways start and end, or null when none is clearly the main one (Malaysia, Indonesia). */
export const mainPart = (id: string): string | null => (unclear.has(id) ? null : id);

/** part → neighbouring territory → its parts that touch. */
const touching = new Map<string, Map<string, string[]>>();
for (const link of LINKS.split(' ')) {
  const [a, b] = link.split('|') as [string, string];
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const m = touching.get(x) ?? new Map<string, string[]>(), id = countryOf(y);
    touching.set(x, m.set(id, [...(m.get(id) ?? []), y]));
  }
}

/** Parts that touch this part. `neighborsOf` gives the neighbours of whole territories and may leave some out. */
export function partNeighbors(part: string, neighborsOf: (id: string) => readonly string[]): string[] {
  const id = countryOf(part), split = !!boxesOf(id);
  return neighborsOf(id).flatMap(n => (split || boxesOf(n) ? touching.get(part)?.get(n) ?? [] : n));
}
