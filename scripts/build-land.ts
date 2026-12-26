/**
 * Writes public/data/land.json, the land that ways in "Short trip" may use (shared/land.ts), from the outlines in .cache/detail and public/data/geo.
 * Run after `npm run data:detail`: npx tsx scripts/build-land.ts
 */
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { City, WorldData } from '../shared/types';
import type { Topo } from './data/geo';
import { closeWater, pack, simplify, verify } from './data/land';
import { OUT, readJson, writeOut } from './data/util';

const world = readJson<WorldData>(path.join(OUT, 'world.json')).countries, cities = readJson<City[]>(path.join(OUT, 'cities.json'));
const fine = readJson<Topo>(path.join(import.meta.dirname, '../.cache/detail/mid-topo.json')), coarse = readJson<Topo>(path.join(OUT, 'geo/world.topo.json'));
const { land, islands, straits } = await closeWater(fine, coarse, world, cities);
console.log(`Joined across narrow water: ${straits.join('; ')}`);
console.log(`Islands of their own: ${islands.map((p) => `${p.id} ${p.cities[0]!.name}`).join(', ')}`);
const { file, points, pieces } = pack(await simplify(land));
verify(points, pieces, world);
writeOut('land.json', file);
console.log(`land.json: ${points.length} points, ${[...pieces.values()].flat().length} pieces, ${(gzipSync(JSON.stringify(file)).length / 1024).toFixed(0)} kB gzipped`);
