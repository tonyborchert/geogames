import type { BorderPoints, City, LngLat } from '../../shared/types.ts';

type Box = [number, number, number, number];
/** Water narrower than this does not separate: Abu Dhabi, Montreal and Manhattan are islands too. The Strait of Gibraltar is 14 km. */
const BRIDGE_KM = 5;

const boxOf = (ring: LngLat[]): Box => ring.reduce<Box>((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [999, 999, -999, -999]);
const toSegment = (p: LngLat, a: LngLat, b: LngLat): number => {
  const k = Math.cos((p[1] * Math.PI) / 180);
  const [ax, ay, bx, by] = [(a[0] - p[0]) * k, a[1] - p[1], (b[0] - p[0]) * k, b[1] - p[1]];
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy) * 111.2;
};
const ringKm = (p: LngLat, r: LngLat[]) => { let m = Infinity; for (let i = 1; i < r.length; i++) m = Math.min(m, toSegment(p, r[i - 1]!, r[i]!)); return m; };
const inside = (p: LngLat, r: LngLat[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i]!, r[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};
const boxGapKm = (a: Box, b: Box) => {
  const y = Math.max(0, a[1] - b[3], b[1] - a[3]), lat = Math.min(89, Math.max(Math.abs(a[1]), Math.abs(a[3]), Math.abs(b[1]), Math.abs(b[3])));
  const x = Math.max(0, a[0] - b[2], b[0] - a[2]) * Math.cos((lat * Math.PI) / 180);
  return Math.hypot(x, y) * 111;
};

export interface Piece { box: Box; area: number; rings: LngLat[][] }
/** The separate landmasses of one country, biggest first. */
export function landmasses(g: GeoJSON.Geometry): Piece[] {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const parts = polys.map(p => { const ring = p[0] as LngLat[]; return { ring, box: boxOf(ring) }; });
  const root = parts.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  for (let i = 0; i < parts.length; i++) for (let j = 0; j < i; j++) {
    const a = parts[i]!, b = parts[j]!;
    if (find(i) === find(j) || boxGapKm(a.box, b.box) > BRIDGE_KM) continue;
    const near = (p: LngLat, box: Box) => boxGapKm([...p, ...p], box) <= BRIDGE_KM;
    if (a.ring.some(p => near(p, b.box) && ringKm(p, b.ring) <= BRIDGE_KM) || b.ring.some(p => near(p, a.box) && ringKm(p, a.ring) <= BRIDGE_KM)) root[find(i)] = find(j);
  }
  const groups = new Map<number, Piece>();
  parts.forEach(({ ring, box }, i) => {
    let area = 0;
    for (let k = 1; k < ring.length; k++) area += (ring[k]![0] - ring[k - 1]![0]) * (ring[k]![1] + ring[k - 1]![1]) / 2;
    area = Math.abs(area) * Math.cos((box[1] + box[3]) / 2 * Math.PI / 180);
    const g0 = groups.get(find(i));
    if (!g0) groups.set(find(i), { box, area, rings: [ring] });
    else { g0.area += area; g0.rings.push(ring); g0.box = [Math.min(g0.box[0], box[0]), Math.min(g0.box[1], box[1]), Math.max(g0.box[2], box[2]), Math.max(g0.box[3], box[3])]; }
  });
  return [...groups.values()].sort((a, b) => b.area - a.area);
}
export function pieceAt(pieces: Piece[], p: LngLat): number {
  let best = 0, km = Infinity;
  pieces.forEach((piece, i) => {
    if (boxGapKm([...p, ...p], piece.box) > Math.min(km, 200)) return;
    for (const r of piece.rings) { const d = inside(p, r) ? 0 : ringKm(p, r); if (d < km) [best, km] = [i, d]; }
  });
  return best;
}

/** Every place a route can touch, with the landmass it is on: border points, capitals and big cities. */
export function placesByCountry(borders: BorderPoints, cities: City[]): Map<string, { at: LngLat; what: string }[]> {
  const out = new Map<string, { at: LngLat; what: string }[]>();
  const add = (c: string, at: LngLat, what: string) => { const l = out.get(c); if (l) l.push({ at, what }); else out.set(c, [{ at, what }]); };
  for (const [k, pts] of Object.entries(borders)) for (const c of k.split('|')) for (const at of pts) add(c, at, k);
  for (const c of cities) if (out.has(c.country) && (c.pop >= 4e5 || c.capitalOf.includes(c.country))) add(c.country, c.at, c.name);
  return out;
}
