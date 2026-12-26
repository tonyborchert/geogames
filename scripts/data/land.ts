/**
 * The land a route may use, for the way in "Short trip" (shared/land.ts): the finer world outlines with narrow water closed,
 * simplified to about a kilometre and cut into convex pieces.
 */
import earcut from 'earcut';
import type { City, LngLat, Territory } from '../../shared/types';
import { toVec, type Vec3 } from '../../shared/geo';
import type { LandFile } from '../../shared/land';
import { landmassOf, partNeighbors, partsOf } from '../../shared/landmass';
import { inPoly, polyArea, run, type Topo } from './geo';
import { boxOf, groupBy, Near, polysOf, ringOf, STRAIT_KM, type Piece as Bare } from './parts';

/** The coarse map and the finer one disagree about some shores (northern Caspian, Nile delta): land counts when both have some this close. */
const AGREE_KM = 2;
/** The same for the water closed after that. */
const CLOSED_KM = 2.5;
/** Cities on one landmass in the finer map stay on one, when clipping to the coarse map has made a strait between them wider: up to this width. */
const CLIPPED_KM = 5;
/** Inlets and river mouths up to this width are closed. */
const MOUTH_KM = 3;
/** Simplification in metres; less for tiny countries. */
const ERROR = 2000;
/** Islands with cities that lie this close are kept as land of their own, so that their cities are not taken for the mainland's. */
const NEAR_KM = 12;

type Piece = Bare & { cities: City[] };

/** Every polygon with its landmass: pieces that share a border or face each other across a narrow strait. `before`: cities by landmass before clipping. */
function landmasses(topo: Topo, countries: Territory[], cities: City[], before?: Map<City, number>) {
  const linked = new Set(countries.filter((c) => c.neighbors.length).map((c) => c.id));
  const pieces: Piece[] = topo.objects.territories!.geometries.filter((g) => linked.has(g.id!)).flatMap((g) => polysOf(g).map((arcs) => {
    const poly = arcs.map((r) => ringOf(topo, r));
    return { id: g.id!, arcs, poly, area: polyArea(poly), box: boxOf(poly[0]!), land: -1, cities: [] as City[] };
  }));
  const root = pieces.map((_, i) => i);
  const top = (i: number): number => (root[i] === i ? i : (root[i] = top(root[i]!)));
  const same = new Map<string, number>();
  const join = (key: string, i: number) => { const j = same.get(key); if (j === undefined) same.set(key, i); else root[top(i)] = top(j); };
  pieces.forEach((p, i) => {
    for (const a of p.arcs.flat()) join(`${a < 0 ? ~a : a}`, i);
    // Cut at the date line.
    for (const r of p.poly) for (const q of r) if (Math.abs(q[0]) > 179.9999) join(`${p.id} ${q[1].toFixed(4)}`, i);
  });
  const byCountry = groupBy(pieces, (p) => p.id);
  for (const c of cities) {
    const [x, y] = c.at;
    byCountry.get(c.country)?.find((p) => x >= p.box[0] && x <= p.box[2] && y >= p.box[1] && y <= p.box[3] && inPoly(c.at, p.poly))?.cities.push(c);
  }
  const countriesOf = new Map<number, Set<string>>();
  pieces.forEach((p, i) => (countriesOf.get(top(i)) ?? countriesOf.set(top(i), new Set()).get(top(i))!).add(p.id));
  // Only what is worth crossing a strait for.
  const wanted = pieces.map((p, i) => countriesOf.get(top(i))!.size > 1 || p.area > 100 || p.cities.length > 0);
  const near = new Near();
  pieces.forEach((p, i) => { if (wanted[i]) near.add(p.poly[0]!, i); });
  const crossings = pieces.flatMap((p, i) => (wanted[i] ? [...near.of(p.poly[0]!, before && p.cities.length && p.area < 20_000 ? CLIPPED_KM : STRAIT_KM, i)].map(([j, at]) => ({ i, j, ...at })) : [])).sort((a, b) => a.km - b.km);
  const straits: string[] = [], bridges: { id: string; land: number; ring: LngLat[] }[] = [];
  for (const { i, j, km, from, to } of crossings) {
    if (top(i) === top(j)) continue;
    const [p, q] = [pieces[i]!, pieces[j]!];
    if (km > STRAIT_KM && (p.id !== q.id || !p.cities.some((c) => q.cities.some((d) => before!.has(c) && before!.get(c) === before!.get(d))))) continue;
    if (Math.min(p.area, q.area) > 2000) straits.push(`${p.id} ${Math.round(p.area)} km² – ${q.id} ${Math.round(q.area)} km²: ${km.toFixed(2)} km`);
    if (p.id !== q.id) { straits.push(`${p.id} – ${q.id} at ${from}`); continue; }
    root[top(i)] = top(j);
    bridges.push({ id: p.id, land: i, ring: bridge(from, to) });
  }
  for (const b of bridges) b.land = top(b.land);
  countriesOf.clear();
  pieces.forEach((p, i) => { p.land = top(i); if (wanted[i]) (countriesOf.get(p.land) ?? countriesOf.set(p.land, new Set()).get(p.land)!).add(p.id); });
  const main = pieces.filter((p, i) => wanted[i] && countriesOf.get(p.land)!.size > 1);
  const coast = new Near();
  for (const p of main) coast.add(p.poly[0]!, 0);
  const islands = pieces.filter((p, i) => wanted[i] && !main.includes(p) && p.cities.length && coast.of(p.poly[0]!, NEAR_KM).size);
  return { main, islands, straits, bridges, byCity: new Map(pieces.flatMap((p) => p.cities.map((c) => [c, p.land] as const))) };
}

/** A strip 3 km wide from shore to shore and 2 km into the land on both sides. */
function bridge(a: LngLat, b: LngLat): LngLat[] {
  const k = Math.cos((a[1] * Math.PI) / 180), x = (b[0] - a[0]) * k, y = b[1] - a[1], l = Math.hypot(x, y) || 1e-9, d = 2 / 111.2, w = 1.5 / 111.2;
  const at = (p: LngLat, along: number, side: number): LngLat => [p[0] + ((x / l) * along - (y / l) * side) / k, p[1] + (y / l) * along + (x / l) * side];
  return [at(a, -d, w), at(b, d, w), at(b, d, -w), at(a, -d, -w), at(a, -d, w)];
}

const layer = (topo: Topo, pieces: Piece[]) => JSON.stringify({
  type: 'Topology', arcs: topo.arcs,
  objects: { land: { type: 'GeometryCollection', geometries: [...groupBy(pieces, (p) => p.id)].map(([id, list]) => ({ type: 'MultiPolygon', properties: { id }, arcs: list.map((p) => p.arcs) })) } },
});

type Tri = [number, number, number];
const det = (a: Vec3, b: Vec3, c: Vec3) => a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

/** Triangles of a polygon whose sides are great circles: in the gnomonic projection those are straight lines. */
function triangulate(poly: number[][], at: LngLat[], vec: Vec3[]): Tri[] {
  const mid = poly[0]!.reduce<Vec3>((s, i) => [s[0] + vec[i]![0], s[1] + vec[i]![1], s[2] + vec[i]![2]], [0, 0, 0]);
  const len = Math.hypot(...mid), z = mid.map((x) => x / len) as Vec3;
  const e: Vec3 = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const x0 = cross(e, z), xl = Math.hypot(...x0), x = x0.map((v) => v / xl) as Vec3, y = cross(z, x);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const flat: number[] = [], holes: number[] = [], ids: number[] = [], xy = new Map<number, [number, number]>();
  poly.forEach((ring, k) => {
    if (k) holes.push(ids.length);
    for (const i of ring) {
      const d = dot(vec[i]!, z);
      if (d < 0.1) throw new Error(`${at[i]} is too far from the middle of its country`);
      const p: [number, number] = [dot(vec[i]!, x) / d, dot(vec[i]!, y) / d];
      xy.set(i, p); flat.push(...p); ids.push(i);
    }
  });
  // earcut turns all triangles the same way. Asking each one alone would go wrong for those without area, with three corners in line; flipping removes them.
  const t = earcut(flat, holes), tris: Tri[] = [];
  for (let i = 0; i < t.length; i += 3) tris.push([ids[t[i]!]!, ids[t[i + 1]!]!, ids[t[i + 2]!]!]);
  if (tris.reduce((s, [a, b, c]) => s + det(vec[a]!, vec[b]!, vec[c]!), 0) < 0) for (const q of tris) q.reverse();
  // Flip diagonals until every triangle is as round as possible (Delaunay), the outline stays.
  const N = at.length, edge = (a: number, b: number) => a * N + b;
  const fixed = new Set<number>();
  for (const ring of poly) ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; fixed.add(edge(a, b)); fixed.add(edge(b, a)); });
  const side = new Map<number, number>();
  tris.forEach((q, i) => { for (let k = 0; k < 3; k++) side.set(edge(q[k]!, q[(k + 1) % 3]!), i); });
  const orient = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const queue = [...side.keys()];
  for (let n = 0; queue.length && n < 5e6; n++) {
    const key = queue.pop()!, a = Math.floor(key / N), b = key % N;
    if (fixed.has(key)) continue;
    const i = side.get(key), j = side.get(edge(b, a));
    if (i === undefined || j === undefined) continue;
    const c = tris[i]!.find((v) => v !== a && v !== b)!, d = tris[j]!.find((v) => v !== a && v !== b)!;
    const [A, B, C, D] = [xy.get(a)!, xy.get(b)!, xy.get(c)!, xy.get(d)!];
    if (orient(D, B, C) <= 1e-13 || orient(C, A, D) <= 1e-13) continue;
    const ax = A[0] - D[0], ay = A[1] - D[1], bx = B[0] - D[0], by = B[1] - D[1], cx = C[0] - D[0], cy = C[1] - D[1];
    const inCircle = (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
    if (inCircle <= 1e-16) continue;
    side.delete(key); side.delete(edge(b, a));
    tris[i] = [d, b, c]; tris[j] = [c, a, d];
    for (const [u, v, q] of [[d, b, i], [b, c, i], [c, d, i], [c, a, j], [a, d, j], [d, c, j]] as const) side.set(edge(u, v), q);
    queue.push(edge(b, c), edge(d, b), edge(c, a), edge(a, d));
  }
  return tris;
}

/** Joins neighbouring triangles while the result stays convex: fewer pieces to search and to load. */
function merge(tris: Tri[], vec: Vec3[]): number[][] {
  const N = vec.length, polys: (number[] | null)[] = tris.map((t) => [...t]), side = new Map<number, number>();
  const link = (p: number[], i: number) => p.forEach((a, k) => side.set(a * N + p[(k + 1) % p.length]!, i));
  polys.forEach((p, i) => link(p!, i));
  const arc = (a: number, b: number) => Math.hypot(vec[a]![0] - vec[b]![0], vec[a]![1] - vec[b]![1], vec[a]![2] - vec[b]![2]);
  const diagonals = [...side.keys()].map((k) => [Math.floor(k / N), k % N] as const).filter(([a, b]) => a < b && side.has(b * N + a));
  diagonals.sort((p, q) => arc(...q) - arc(...p));
  for (const [a, b] of diagonals) {
    const i = side.get(a * N + b)!, j = side.get(b * N + a)!;
    if (i === j) continue;
    const p = polys[i]!, q = polys[j]!;
    const pi = p.indexOf(b), qi = q.indexOf(a);
    // p from b round to a, then q from a round to b.
    const joined = [...p.slice(pi), ...p.slice(0, pi)];
    const rest = [...q.slice(qi), ...q.slice(0, qi)];
    const out = [...joined, ...rest.slice(1, -1)];
    if (new Set(out).size !== out.length) continue;
    const ok = [a, b].every((v) => {
      const k = out.indexOf(v), before = out[(k + out.length - 1) % out.length]!, after = out[(k + 1) % out.length]!;
      return det(vec[before]!, vec[v]!, vec[after]!) > 1e-14;
    });
    if (!ok) continue;
    side.delete(a * N + b); side.delete(b * N + a);
    polys[i] = out; polys[j] = null;
    link(out, i);
  }
  return polys.filter((p) => p !== null);
}

interface Closed { type: 'Feature'; properties: { id: string }; geometry: unknown }

/** Closing must not join what counts as separate parts of a country: the narrow bay between Pelješac and the rest of Croatia stays water. */
async function reopen(closed: Closed[], pieces: Piece[]): Promise<Closed[]> {
  const out: Closed[] = [];
  for (const f of closed) {
    const id = f.properties.id, own = pieces.filter((p) => p.id === id), names = own.map((p) => landmassOf(id, p.poly[0]![0]!));
    if (new Set(names).size < 2) { out.push(f); continue; }
    const res = await run('-i a.json name=closed -i b.json name=land -erase land target=closed -explode -filter "this.area > 0" -o c.json format=topojson no-quantization target=closed',
      { 'a.json': { type: 'FeatureCollection', features: [f] }, 'b.json': { type: 'FeatureCollection', features: own.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p.poly } })) } });
    const topo: Topo = JSON.parse(String(res['c.json'])), shores = new Near(), order = [...new Set(names)];
    own.forEach((p, i) => p.poly.forEach((r) => shores.add(r, order.indexOf(names[i]!))));
    const fills = Object.values(topo.objects)[0]!.geometries.flatMap((g) => polysOf(g).map((arcs) => ({ arcs, poly: arcs.map((r) => ringOf(topo, r)) })));
    // Fills that share a side are one stretch of water.
    const root = fills.map((_, i) => i), top = (i: number): number => (root[i] === i ? i : top(root[i]!)), first = new Map<number, number>();
    fills.forEach((w, i) => { for (const a of w.arcs.flat()) { const k = a < 0 ? ~a : a, j = first.get(k); if (j === undefined) first.set(k, i); else root[top(i)] = top(j); } });
    const bad = [...groupBy(fills.map((w, i) => ({ w, i })), ({ i }) => top(i)).values()].filter((g) => new Set(g.flatMap(({ w }) => w.poly.flatMap((r) => [...shores.of(r, 0.05).keys()]))).size > 1).flat();
    if (!bad.length) { out.push(f); continue; }
    console.log(`  ${id}: ${bad.length} pieces of water between its parts stay open, near ${bad[0]!.w.poly[0]![0]!.map((x) => x.toFixed(2))}`);
    const cut = await run('-i a.json name=closed -i b.json name=water -erase water target=closed -o c.json format=geojson target=closed',
      { 'a.json': { type: 'FeatureCollection', features: [f] }, 'b.json': { type: 'FeatureCollection', features: bad.map(({ w }) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: w.poly } })) } });
    out.push(...JSON.parse(String(cut['c.json'])).features);
  }
  return out;
}

/** The land with narrow water closed, not yet simplified. `fine` and `coarse` are the outlines the map draws when zoomed in and from afar. */
export async function closeWater(fine: Topo, coarse: Topo, countries: Territory[], cities: City[]) {
  const agreed = await run(
    `-i coarse.json name=coarse -dissolve2 -buffer ${AGREE_KM}km -i fine.json name=territories -clip coarse -o target=territories t.json format=topojson no-quantization id-field=id`,
    { 'coarse.json': coarse, 'fine.json': fine });
  const topo: Topo = JSON.parse(String(agreed['t.json']));
  const { main, islands, straits, bridges } = landmasses(topo, countries, cities, landmasses(fine, countries, cities).byCity);
  const closed: Closed[] = [];
  for (const [land, part] of groupBy(main, (p) => p.land)) {
    const strips = bridges.filter((b) => b.land === land).map((b) => ({ type: 'Feature', properties: { id: b.id }, geometry: { type: 'Polygon', coordinates: [b.ring] } }));
    // The strips only fill water: land that is there already keeps its owner.
    const join = strips.length ? '-i s.json name=strips -erase land target=strips -merge-layers target=land,strips force name=land -clean -dissolve2 id' : '';
    const out = await run(`-i a.json name=land ${join} -buffer ${MOUTH_KM}km fill-gaps max-widening=1 merge-islands -clean -o b.json format=geojson`, { 'a.json': layer(topo, part), 's.json': { type: 'FeatureCollection', features: strips } });
    closed.push(...(await reopen(JSON.parse(String(out['b.json'])).features, part)));
  }
  const all = await run(
    `-i coarse.json name=coarse -dissolve2 -buffer ${CLOSED_KM}km -i a.json name=land -clip coarse -o target=land c.json format=geojson -i b.json -o d.json format=geojson`,
    { 'coarse.json': coarse, 'a.json': { type: 'FeatureCollection', features: closed }, 'b.json': layer(topo, islands) });
  const features = ['c.json', 'd.json'].flatMap((f) => JSON.parse(String(all[f])).features);
  return { land: { type: 'FeatureCollection', features }, main, islands, straits };
}

export async function simplify(land: unknown): Promise<Topo> {
  const out = await run(
    `-i a.json name=territories -clean -explode -each "iv=Math.max(10, Math.min(${ERROR}, Math.sqrt(this.area) / 15))" -simplify dp variable interval=iv keep-shapes`
    + ' -filter "this.area > 1e6 || Math.sqrt(this.area) < 1e3 && this.area > 1e5" -clean -dissolve2 id -o t.json format=topojson precision=0.001 no-quantization fix-geometry id-field=id', { 'a.json': land });
  return JSON.parse(String(out['t.json']));
}

/** Numbers the points along the outlines, so that neighbours in the file are neighbours on the map, and cuts the land into convex pieces. */
export function pack(topo: Topo): { file: LandFile; points: LngLat[]; pieces: Map<string, number[][]> } {
  const ids = new Map<string, number>(), at: LngLat[] = [];
  const idOf = ([x, y]: LngLat) => {
    const X = Math.round(x * 1000), Y = Math.round(y * 1000), key = `${X === -180_000 ? 180_000 : X},${Y}`;
    let i = ids.get(key);
    if (i === undefined) { i = at.length; ids.set(key, i); at.push([X / 1000, Y / 1000]); }
    return i;
  };
  // Points on a straight line, as on a border along a meridian: earcut drops them, on one side of the border and not on the other.
  const arcs = topo.arcs.map((arc) => {
    const out = [arc[0]!];
    for (let i = 1; i < arc.length - 1; i++) {
      const [a, b, c] = [toVec(out.at(-1)!), toVec(arc[i]!), toVec(arc[i + 1]!)];
      if (Math.abs(det(a, b, c)) > 1e-7 * Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2])) out.push(arc[i]!);
    }
    return [...out, arc.at(-1)!];
  });
  const lines = { ...topo, arcs };
  const rings = topo.objects.territories!.geometries.map((g) => ({
    id: g.id!,
    polys: polysOf(g).map((p) => p.map((r) => ringOf(lines, r).map(idOf).filter((v, i, l) => v !== l[(i + 1) % l.length])).filter((r) => r.length > 2)).filter((p) => p.length),
  })).sort((a, b) => (a.id < b.id ? -1 : 1));
  const vec = at.map(toVec);
  const pieces = new Map(rings.map(({ id, polys }) => [id, polys.flatMap((p) => merge(triangulate(p, at, vec), vec))]));
  const file: LandFile = { points: [], pieces: {} };
  let px = 0, py = 0;
  for (const [x, y] of at) { const X = Math.round(x * 1000), Y = Math.round(y * 1000); file.points.push(X - px, Y - py); px = X; py = Y; }
  for (const [id, list] of pieces) {
    // Each piece: number of points, then steps between their numbers.
    const nums: number[] = [];
    let last = 0;
    for (const p of list) {
      const low = p.indexOf(Math.min(...p)), turned = [...p.slice(low), ...p.slice(0, low)];
      nums.push(p.length);
      for (const v of turned) { nums.push(v - last); last = v; }
      last = turned[0]!;
    }
    file.pieces[id] = nums;
  }
  return { file, points: at, pieces };
}

/** Throws when the pieces do not fit together: turned or bent inwards, overlapping, or parts of countries that touch otherwise than shared/landmass.table.ts says. */
export function verify(at: LngLat[], pieces: Map<string, number[][]>, countries: Territory[]): void {
  const vec = at.map(toVec), owner = new Map<string, number>(), problems: string[] = [];
  const list = [...pieces].flatMap(([id, l]) => l.map((p) => ({ id, p })));
  list.forEach(({ id, p }, n) => p.forEach((a, i) => {
    const b = p[(i + 1) % p.length]!, c = p[(i + 2) % p.length]!, key = `${a} ${b}`;
    if (det(vec[a]!, vec[b]!, vec[c]!) <= 0) problems.push(`${id}: a piece is bent inwards at ${at[b]}`);
    if (owner.has(key)) problems.push(`${id} and ${list[owner.get(key)!]!.id} overlap at ${at[a]}`);
    owner.set(key, n);
  }));
  const beside = list.map(({ p }) => p.map((a, i) => owner.get(`${p[(i + 1) % p.length]} ${a}`)).filter((n) => n !== undefined));
  // Connected land within one country, named after the part most of its corners lie in.
  const partOf: string[] = [];
  list.forEach(({ id }, n) => {
    if (partOf[n]) return;
    const land = new Set([n]), votes = new Map<string, number>();
    for (const m of land) {
      for (const a of list[m]!.p) { const part = landmassOf(id, at[a]!); votes.set(part, (votes.get(part) ?? 0) + 1); }
      for (const o of beside[m]!) if (list[o]!.id === id) land.add(o);
    }
    const name = [...votes].sort((a, b) => b[1] - a[1])[0]![0];
    for (const m of land) partOf[m] = name;
  });
  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`), byId = new Map(countries.map((c) => [c.id, c.neighbors]));
  const touch = new Set(list.flatMap(({ id }, n) => beside[n]!.filter((o) => list[o]!.id !== id).map((o) => pair(partOf[n]!, partOf[o]!))));
  const wanted = new Set(countries.flatMap((c) => partsOf(c.id)).flatMap((part) => partNeighbors(part, (id) => byId.get(id) ?? []).map((n) => pair(part, n))));
  for (const k of touch) if (!wanted.has(k)) problems.push(`${k} touch but should not`);
  for (const k of wanted) if (!touch.has(k)) problems.push(`${k} should touch`);
  if (problems.length) throw new Error(`${problems.length} problems: ${problems.slice(0, 20).join('; ')}`);
}
