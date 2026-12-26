/** Geometry: mapshaper runs, topology, areas, label points. */
import mapshaper from 'mapshaper';
import type { LngLat } from '../../shared/types';
import { round } from './util';

export type Ring = LngLat[];
export type Poly = Ring[];
export interface Shape { id: string; polys: Poly[] }
interface TopoGeometry { type: string; id?: string; properties?: any; arcs?: any }
export interface Topo { type: 'Topology'; arcs: LngLat[][]; transform?: any; objects: Record<string, { type: string; geometries: TopoGeometry[] }>; bbox?: number[] }

const RAD = Math.PI / 180;
export const R = 6371.0088;
export function distanceKm(a: LngLat, b: LngLat): number {
  const s = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
function ringArea(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[i]![0] - r[j]![0]) * RAD * (2 + Math.sin(r[i]![1] * RAD) + Math.sin(r[j]![1] * RAD));
  return Math.abs((s * R * R) / 2);
}
export const polyArea = (p: Poly) => ringArea(p[0]!) - p.slice(1).reduce((s, h) => s + ringArea(h), 0);
export const shapeArea = (s: Shape) => s.polys.reduce((a, p) => a + polyArea(p), 0);

export function toPolys(g: any): Poly[] {
  if (!g) return [];
  return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
}

export async function run(commands: string, input: Record<string, unknown>): Promise<Record<string, Buffer>> {
  const files = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return mapshaper.applyCommands(commands, files);
}

const inRing = (p: LngLat, r: Ring) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[i]!, [bx, by] = r[j]!;
    if (ay > p[1] !== by > p[1] && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
};
export const inPoly = (p: LngLat, poly: Poly) => inRing(p, poly[0]!) && !poly.slice(1).some((h) => inRing(p, h));
export const inShape = (p: LngLat, s: Shape) => s.polys.some((q) => inPoly(p, q));

/** Distance in km from a point to the outline of a shape. */
export function outlineKm(p: LngLat, s: Shape): number {
  const k = Math.cos(p[1] * RAD);
  let best = Infinity;
  for (const poly of s.polys) for (const r of poly) for (let i = 1; i < r.length; i++) {
    const ax = (((r[i - 1]![0] - p[0] + 540) % 360) - 180) * k, ay = r[i - 1]![1] - p[1];
    const bx = (((r[i]![0] - p[0] + 540) % 360) - 180) * k, by = r[i]![1] - p[1];
    if (Math.abs(ax - bx) > 180) continue;
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    best = Math.min(best, (ax + t * dx) ** 2 + (ay + t * dy) ** 2);
  }
  return Math.sqrt(best) * RAD * R;
}

/** Point deep inside a polygon (grid refinement of the pole of inaccessibility). */
export function innerPoint(poly: Poly): LngLat {
  let [x0, y0, x1, y1] = ringBox(poly[0]!);
  const [w, s, e, n0] = [x0, y0, x1, y1];
  const shape = { id: '', polys: [poly] };
  let best: LngLat | null = null, bestD = -1;
  for (let step = 0; step < 6; step++) {
    const n = step === 0 ? 24 : 8;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const p: LngLat = [x0 + ((x1 - x0) * (i + 0.5)) / (n + 1), y0 + ((y1 - y0) * (j + 0.5)) / (n + 1)];
      if (!inPoly(p, poly)) continue;
      const d = outlineKm(p, shape);
      if (d > bestD) { bestD = d; best = p; }
    }
    if (!best) return poly[0]![0]!;
    const wx = (x1 - x0) / (step === 0 ? 10 : 3), wy = (y1 - y0) / (step === 0 ? 10 : 3);
    x0 = Math.max(w, best[0] - wx / 2); x1 = Math.min(e, best[0] + wx / 2);
    y0 = Math.max(s, best[1] - wy / 2); y1 = Math.min(n0, best[1] + wy / 2);
  }
  return [round(best![0], 4), round(best![1], 4)];
}
function ringBox(r: Ring): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of r) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return [a, b, c, d];
}

/** Box of the largest polygon plus everything reachable from it by hops of up to `gap` degrees. Handles the antimeridian. */
export function mainBox(s: Shape, gap = 4): [number, number, number, number] {
  const items = s.polys.map((p) => ({ box: ringBox(p[0]!), area: polyArea(p) })).sort((a, b) => b.area - a.area);
  let [w, so, e, n] = items[0]!.box;
  const rest = items.slice(1);
  for (let grew = true; grew; ) {
    grew = false;
    for (let i = rest.length - 1; i >= 0; i--) {
      const b = rest[i]!.box;
      for (const sh of [0, 360, -360]) {
        const bw = b[0] + sh, be = b[2] + sh;
        if (bw - e > gap || w - be > gap || b[1] - n > gap || so - b[3] > gap) continue;
        w = Math.min(w, bw); e = Math.max(e, be); so = Math.min(so, b[1]); n = Math.max(n, b[3]);
        rest.splice(i, 1); grew = true;
        break;
      }
    }
  }
  if (e - w >= 360) { w = -180; e = 180; }
  const wrap = (x: number) => (x > 180 ? x - 360 : x < -180 ? x + 360 : x);
  return [round(wrap(w), 3), round(so, 3), round(wrap(e), 3), round(n, 3)];
}

/** Neighbour pairs and their shared arcs, from an unsimplified, unquantised topology. */
export function sharedBorders(topo: Topo): Map<string, LngLat[][]> {
  const owners = new Map<number, Set<string>>();
  for (const g of topo.objects.territories!.geometries) {
    const walk = (a: any) => { if (typeof a === 'number') { const i = a < 0 ? ~a : a; (owners.get(i) ?? owners.set(i, new Set()).get(i)!).add(g.id!); } else a?.forEach(walk); };
    walk(g.arcs);
  }
  const out = new Map<string, LngLat[][]>();
  for (const [i, ids] of owners) {
    if (ids.size !== 2) continue;
    const k = [...ids].sort().join('|');
    (out.get(k) ?? out.set(k, []).get(k)!).push(topo.arcs[i]!);
  }
  return out;
}
export const lineKm = (l: LngLat[]) => l.slice(1).reduce((s, p, i) => s + distanceKm(l[i]!, p), 0);

/** 1..max points spread evenly by length over all pieces of a border. */
export function sampleBorder(arcs: LngLat[][], max = 40): LngLat[] {
  const total = arcs.reduce((s, a) => s + lineKm(a), 0);
  const n = Math.max(1, Math.min(max, Math.ceil(total / 25)));
  const out: LngLat[] = [];
  let next = total / n / 2, walked = 0;
  for (const a of arcs) for (let i = 1; i < a.length; i++) {
    const from = a[i - 1]!, to = a[i]!, d = distanceKm(from, to);
    while (out.length < n && next <= walked + d && d > 0) {
      const t = (next - walked) / d;
      out.push([round(from[0] + t * (to[0] - from[0]), 4), round(from[1] + t * (to[1] - from[1]), 4)]);
      next += total / n;
    }
    walked += d;
  }
  if (!out.length) out.push(arcs[0]![0]!.map((x) => round(x, 4)) as LngLat);
  return out;
}

/**
 * Dissolves the input by `id`, returns the exact topology and the simplified one.
 * `interval`: simplification in metres as an expression of a territory's size `sz`, so small ones keep finer outlines.
 * Every island is simplified on its own, or keep-shapes would only save the largest one of each territory;
 * islands below `minIslandKm2` go, unless they make up more than 1 % of their territory.
 */
export async function buildTopology(features: { id: string; geometry: unknown }[], opts: { interval: string; quantization: number; minIslandKm2: number }) {
  const input = { type: 'FeatureCollection', features: features.map((f) => ({ type: 'Feature', properties: { id: f.id }, geometry: f.geometry })) };
  const base = '-i in.json snap name=territories -clean -dissolve2 id';
  const [full, small] = await Promise.all([
    run(`${base} -o full.json format=topojson no-quantization id-field=id -o geo.json format=geojson id-field=id`, { 'in.json': input }),
    run(`${base} -each "whole=this.area, sz=Math.sqrt(whole), iv=${opts.interval}" -explode -filter "this.area > ${opts.minIslandKm2 * 1e6} || this.area > whole / 100" -simplify variable interval=iv weighted keep-shapes -clean -dissolve2 id -filter-fields id -o small.json format=topojson quantization=${opts.quantization} id-field=id drop-table`, { 'in.json': input }),
  ]);
  const topo = JSON.parse(String(full['full.json'])) as Topo;
  const shapes: Shape[] = JSON.parse(String(full['geo.json'])).features.map((f: any) => ({ id: f.id, polys: toPolys(f.geometry) }));
  return { topo, shapes, simplified: JSON.parse(String(small['small.json'])) as Topo };
}
