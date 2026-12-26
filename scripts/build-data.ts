/** Builds everything in public/data from the sources listed in docs/DATA.md. Run: npm run data */
import type { SubdivisionData, WorldData } from '../shared/types';
import { REGIONS, STAT_DEFS } from './data/config';
import { buildCountries } from './data/countries';
import { assignSubs, buildCities, loadAltNames, loadPlaces } from './data/cities';
import { buildFlags } from './data/flags';
import { buildSubs, subShapes } from './data/subs';
import { writeOut } from './data/util';

console.log('countries');
const world = await buildCountries();
const places = await loadPlaces(world.iso2);

console.log('subdivisions');
const outlines = await subShapes();
assignSubs(places, new Map(outlines.map((o) => [o.country, o.shapes])));
const subs = await buildSubs(outlines, places);

console.log('cities');
for (const p of subs.flatMap((s) => s.newPlaces)) if (!places.some((q) => q.id === p.id)) places.push(p);
const alt = await loadAltNames(places);
const cities = buildCities(places, alt, world.territories, new Map(subs.flatMap((s) => [...s.capitals])), 18_000);
console.log(`  ${cities.length} cities`);

console.log('flags');
await buildFlags(world.territories, subs);

const sovereign = world.territories.filter((t) => t.tier < 3);
const statDefs = STAT_DEFS.filter((d) => {
  const share = sovereign.filter((t) => t.stats[d.id]).length / sovereign.length;
  if (share < 0.8) console.log(`  stat ${d.id} left out: ${(share * 100).toFixed(0)} % coverage`);
  return share >= 0.8;
});
writeOut('geo/world.topo.json', world.simplified);
writeOut('borders.json', world.borders);
writeOut('cities.json', cities);
writeOut('world.json', { regions: REGIONS, statDefs, countries: world.territories } satisfies WorldData);
for (const s of subs) {
  writeOut(`geo/sub-${s.country}.topo.json`, s.simplified);
  writeOut(`sub/${s.country}.json`, { country: s.country, territories: s.territories } satisfies SubdivisionData);
}
