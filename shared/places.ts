import { search } from './text.ts';
import type { Region, Territory } from './types.ts';

/** Areas have no other names in the data. */
const AREA_ALIASES: Record<string, string[]> = {
  world: ['Welt', 'Erde', 'Earth', 'Globe', 'Everywhere'], europe: ['Europa'], 'north-america': ['Nordamerika'], 'central-america': ['Mittelamerika', 'Zentralamerika', 'Middle America'],
  caribbean: ['Karibik', 'West Indies'], 'south-america': ['Südamerika', 'Latin America', 'Lateinamerika'], asia: ['Asien'], 'east-asia': ['Ostasien'],
  'southeast-asia': ['Südostasien', 'South East Asia'], 'south-asia': ['Südasien'], 'central-asia': ['Zentralasien', 'Mittelasien'], 'middle-east': ['Naher Osten', 'Nahost', 'Vorderasien', 'Western Asia', 'Westasien'],
  africa: ['Afrika'], 'north-africa': ['Nordafrika'], 'west-africa': ['Westafrika'], 'central-africa': ['Zentralafrika'], 'east-africa': ['Ostafrika'],
  'southern-africa': ['Südliches Afrika'], oceania: ['Ozeanien', 'Pazifik'], 'pacific-islands': ['Pazifikinseln', 'Südsee', 'Polynesia', 'Melanesia', 'Micronesia'],
};

/** `via`: the country that was meant, where it has no map of its own and the region is only one it lies in. */
export interface PlaceHit { id: string; via?: string }

/**
 * Regions to play in, best match first, under every name answers know: "schweiz", "Südamerika". A country without a map
 * of its own finds the smallest areas it is in ("Portugal" → Europe). Without `countries` only area names and main names are searched.
 */
export function searchPlaces(query: string, regions: readonly Pick<Region, 'id' | 'name' | 'kind'>[], countries: readonly Territory[] = [], limit = 20): PlaceHit[] {
  const byId = new Map(countries.map(t => [t.id, t]));
  const own = search(query, regions, r => [r.name, ...(byId.get(r.id)?.aliases ?? AREA_ALIASES[r.id] ?? [])], limit).map((r): PlaceHit => ({ id: r.id }));
  const seen = new Set(own.map(h => h.id)), maps = new Set(regions.map(r => r.id));
  const size = new Map<string, number>();
  for (const t of countries) for (const r of t.regions) size.set(r, (size.get(r) ?? 0) + 1);
  for (const t of search(query, countries.filter(c => !maps.has(c.id)), c => [c.name, ...c.aliases], 5)) {
    const inside = t.regions.filter(r => r !== 'world' && maps.has(r)).sort((a, b) => size.get(a)! - size.get(b)!).slice(0, 2);
    for (const id of inside) if (!seen.has(id)) { seen.add(id); own.push({ id, via: t.name }); }
  }
  return own.slice(0, limit);
}
