/** Cuts a topology into cells of the lat/lng grid, so that a map can load only what is in view. */
import type { LngLat } from '../../shared/types';
import type { Topo } from './geo';

type Box = [number, number, number, number];
export interface Cell { bbox: Box; topo: Topo; points: number }
interface Step { arc: number; back: boolean }
interface PolyRef { id: string; rings: Step[][]; box: Box }
/** A topology prepared for cutting: arcs with the territories on both sides. */
export interface Net { arcs: LngLat[][]; boxes: Box[]; sides: string[][]; polys: PolyRef[] }

const boxOf = (l: LngLat[]): Box => {
  let a = 999, b = 999, c = -999, d = -999;
  for (const [x, y] of l) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return [a, b, c, d];
};
const join = (l: Box[]): Box => [Math.min(...l.map((b) => b[0])), Math.min(...l.map((b) => b[1])), Math.max(...l.map((b) => b[2])), Math.max(...l.map((b) => b[3]))];
const meets = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export function net(topo: Topo): Net {
  const arcs = topo.arcs, boxes = arcs.map(boxOf), sides: string[][] = arcs.map(() => []), polys: PolyRef[] = [];
  for (const g of topo.objects.territories!.geometries) {
    const list: number[][][] = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
    for (const p of list) {
      const rings = p.map((r) => r.map((i) => ({ arc: i < 0 ? ~i : i, back: i < 0 })));
      for (const r of rings) for (const s of r) if (!sides[s.arc]!.includes(g.id!)) sides[s.arc]!.push(g.id!);
      polys.push({ id: g.id!, rings, box: join(rings[0]!.map((s) => boxes[s.arc]!)) });
    }
  }
  return { arcs, boxes, sides, polys };
}

/** Number of points per cell decides how far the grid is split. Cell edges avoid round numbers, where real borders run, and are multiples of every storage unit, so neighbouring cells round alike. */
export function grid(n: Net, opts: { size: number; maxPoints: number; minSize: number; wanted?: (b: Box) => boolean }): Box[] {
  const OFF = 0.0137, out: Box[] = [];
  const split = (b: Box, arcs: number[]) => {
    let points = 0;
    const here = arcs.filter((i) => meets(n.boxes[i]!, b));
    // Without an outline the cell is all land or all sea; cutCell drops the sea.
    if (!here.length) { if (!opts.wanted || opts.wanted(b)) out.push(b); return; }
    for (const i of here) for (const [x, y] of n.arcs[i]!) if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) points++;
    const w = b[2] - b[0], h = b[3] - b[1];
    if (points <= opts.maxPoints || Math.max(w, h) <= opts.minSize) { if (!opts.wanted || opts.wanted(b)) out.push(b); return; }
    // Always halve the longer side as seen on the map, where degrees of longitude shrink towards the poles.
    if (w * Math.cos(((b[1] + b[3]) / 2) * Math.PI / 180) >= h) { const m = Math.round((b[0] + b[2]) * 5000) / 10_000; split([b[0], b[1], m, b[3]], here); split([m, b[1], b[2], b[3]], here); }
    else { const m = Math.round((b[1] + b[3]) * 5000) / 10_000; split([b[0], b[1], b[2], m], here); split([b[0], m, b[2], b[3]], here); }
  };
  const all = n.arcs.map((_, i) => i);
  for (let x = -180; x < 180; x += opts.size) for (let y = -60; y < 84; y += opts.size) {
    const e = [x === -180 ? -180 : x + OFF, y + OFF, x + opts.size === 180 ? 180 : x + opts.size + OFF, Math.min(84.5, y + opts.size + OFF)].map((v) => Math.round(v * 10_000) / 10_000) as Box;
    split(e, all);
  }
  return out;
}

const STEP = 1e-5;
interface Piece { arc: number; from: number; to: number; line: LngLat[]; key: string }

/**
 * One cell. Polygons are cut exactly: the pieces of their outline inside the cell are joined along the cell's edge.
 * Objects: `territories` (polygons, id) and `lines` (coasts and borders without the cut edges, properties a and b).
 * What no territory covers is sea.
 */
export function cutCell(n: Net, b: Box, unit = STEP): Cell | null {
  // At 180 degrees shapes end by themselves; cutting there again would only add points.
  const r: Box = [b[0] === -180 ? -181 : b[0], b[1], b[2] === 180 ? 181 : b[2], b[3]];
  const inside = (p: LngLat) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3];
  const pieces = new Map<number, Piece[]>();
  const piecesOf = (arc: number): Piece[] => {
    const known = pieces.get(arc);
    if (known) return known;
    const out: Piece[] = [];
    if (meets(n.boxes[arc]!, r)) {
      const a = n.arcs[arc]!;
      let line: LngLat[] | null = inside(a[0]!) ? [a[0]!] : null, from = 0;
      for (let i = 1; i < a.length; i++) {
        const p = a[i - 1]!, q = a[i]!, t = through(p, q, r);
        if (!t) { if (line) { out.push({ arc, from, to: i - 1, line, key: '' }); line = null; } continue; }
        if (!line) { line = [t[0] > 0 ? at(p, q, t[0], r) : p]; from = t[0] > 0 ? i - 1 + t[0] : i - 1; }
        if (t[1] < 1) { line.push(at(p, q, t[1], r)); out.push({ arc, from, to: i - 1 + t[1], line, key: '' }); line = null; } else line.push(q);
      }
      if (line) out.push({ arc, from, to: a.length - 1, line, key: '' });
      out.forEach((p, k) => (p.key = `${arc}/${k}`));
    }
    pieces.set(arc, out);
    return out;
  };

  const arcs: LngLat[][] = [], index = new Map<string, number>();
  const useArc = (key: string, line: LngLat[]) => index.get(key) ?? (index.set(key, arcs.length), arcs.push(line) - 1);
  const shapes = new Map<string, number[][][]>();
  for (const poly of n.polys) {
    if (!meets(poly.box, r)) continue;
    const closed: number[][] = [];
    const chains: { arcs: number[]; start: LngLat; end: LngLat }[] = [];
    for (const ring of poly.rings) {
      // Walk the ring once, collecting runs of consecutive pieces.
      const runs: { arcs: number[]; start: LngLat; end: LngLat; open: boolean; opened: boolean }[] = [];
      for (const s of ring) {
        const last = n.arcs[s.arc]!.length - 1, list = piecesOf(s.arc);
        for (const p of s.back ? [...list].reverse() : list) {
          const i = useArc(p.key, p.line), start = s.back ? p.line.at(-1)! : p.line[0]!, end = s.back ? p.line[0]! : p.line.at(-1)!;
          const begins = s.back ? p.to === last : p.from === 0, ends = s.back ? p.from === 0 : p.to === last;
          const run = runs.at(-1);
          if (begins && run?.open) { run.arcs.push(s.back ? ~i : i); run.end = end; run.open = ends; }
          else runs.push({ arcs: [s.back ? ~i : i], start, end, open: ends, opened: begins });
        }
      }
      if (!runs.length) continue;
      const first = runs[0]!, tail = runs.at(-1)!;
      if (runs.length === 1 && first.opened && first.open) { closed.push(first.arcs); continue; }
      if (first.opened && tail.open && runs.length > 1) { tail.arcs.push(...first.arcs); tail.end = first.end; runs.shift(); }
      chains.push(...runs);
    }
    if (!chains.length && !closed.length) { if (covers(n, poly, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2])) add(shapes, poly.id, [[useArc('edge', edgeWalk(r, null, null))]]); continue; }
    const rings: number[][] = [];
    if (chains.length) {
      // Rings run clockwise with the land on the right, so an exit is joined to the next entry clockwise along the edge.
      const entry = chains.map((c) => ({ c, at: along(c.start, r) })).sort((x, y) => x.at - y.at);
      const left = new Set(chains);
      while (left.size) {
        const first = [...left][0]!, ring: number[] = [];
        for (let c = first; ; ) {
          left.delete(c);
          ring.push(...c.arcs);
          const from = along(c.end, r), next = (entry.find((e) => e.at >= from - 1e-12) ?? entry[0]!).c;
          const walk = edgeWalk(r, c.end, next.start);
          if (walk.length > 1) { arcs.push(walk); ring.push(arcs.length - 1); }
          if (next === first) break;
          if (!left.has(next)) throw new Error(`Cell ${b}: outline of ${poly.id} does not close`);
          c = next;
        }
        rings.push(ring);
      }
    } else if (covers(n, poly, corner(r)) && !isOuter(closed[0]!, arcs)) rings.push([useArc('edge', edgeWalk(r, null, null))]);
    group(rings, closed, arcs).forEach((p) => add(shapes, poly.id, p));
  }
  if (!shapes.size) return null;

  const lines: { arcs: number[][]; a: string; b?: string }[] = [];
  const byPair = new Map<string, number[][]>();
  for (const [key, i] of index) {
    if (key === 'edge') continue;
    const s = [...n.sides[Number(key.split('/')[0])]!].sort();
    // The cut at 180 degrees is no coast.
    const runs = offSeam(arcs[i]!);
    const list = byPair.get(s.join('|')) ?? byPair.set(s.join('|'), []).get(s.join('|'))!;
    if (runs === null) list.push([i]);
    else for (const l of runs) list.push([arcs.push(l) - 1]);
  }
  for (const [k, list] of byPair) if (list.length) { const [a, c] = k.split('|'); lines.push({ arcs: list, a: a!, ...(c ? { b: c } : {}) }); }

  const x0 = Math.max(-180, b[0]), y0 = b[1];
  let points = 0;
  const packed = arcs.map((l) => {
    let px = 0, py = 0;
    const out: LngLat[] = [];
    for (const [x, y] of l) {
      const qx = Math.round((Math.max(-180, Math.min(180, x)) - x0) / unit), qy = Math.round((y - y0) / unit);
      if (out.length && qx === px && qy === py && !(out.length === 1 && l.length === 2)) continue;
      out.push([qx - px, qy - py]); px = qx; py = qy;
    }
    if (out.length === 1) out.push([0, 0]);
    points += out.length;
    return out;
  });
  const topo: Topo = {
    type: 'Topology', transform: { scale: [unit, unit], translate: [x0, y0] }, arcs: packed,
    objects: {
      territories: { type: 'GeometryCollection', geometries: [...shapes].map(([id, polys]) => ({ type: 'MultiPolygon', id, arcs: polys })) },
      lines: { type: 'GeometryCollection', geometries: lines.map(({ arcs: l, ...properties }) => ({ type: 'MultiLineString', properties, arcs: l })) },
    },
  };
  return { bbox: b, topo, points };
}

const add = (m: Map<string, number[][][]>, id: string, p: number[][]) => { const l = m.get(id); if (l) l.push(p); else m.set(id, [p]); };
const corner = (r: Box): LngLat => [r[0] + 1e-9, r[1] + 1e-9];

/** Part of the segment p-q inside the box, as two fractions (Liang-Barsky). */
function through(p: LngLat, q: LngLat, r: Box): [number, number] | null {
  let a = 0, b = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [d, e] of [[-dx, p[0] - r[0]], [dx, r[2] - p[0]], [-dy, p[1] - r[1]], [dy, r[3] - p[1]]] as [number, number][]) {
    if (d === 0) { if (e <= 0) return null; continue; }
    const t = e / d;
    if (d < 0) { if (t > a) a = t; } else if (t < b) b = t;
    if (a >= b) return null;
  }
  return [a, b];
}
/** Point on the segment where it crosses the edge, exactly on that edge. */
function at(p: LngLat, q: LngLat, t: number, r: Box): LngLat {
  const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t;
  const d = [Math.abs(x - r[0]), Math.abs(x - r[2]), Math.abs(y - r[1]), Math.abs(y - r[3])], i = d.indexOf(Math.min(...d));
  return i === 0 ? [r[0], y] : i === 1 ? [r[2], y] : i === 2 ? [x, r[1]] : [x, r[3]];
}
/** Position on the box edge, clockwise from the south-west corner: west 0-1, north 1-2, east 2-3, south 3-4. */
function along([x, y]: LngLat, r: Box): number {
  const u = (x - r[0]) / (r[2] - r[0]), v = (y - r[1]) / (r[3] - r[1]);
  return x === r[0] ? v : y === r[3] ? 1 + u : x === r[2] ? 3 - v : 4 - u;
}
/** Way along the edge from one point clockwise to another; the whole edge without points. */
function edgeWalk(r: Box, from: LngLat | null, to: LngLat | null): LngLat[] {
  const corners: LngLat[] = [[r[0], r[1]], [r[0], r[3]], [r[2], r[3]], [r[2], r[1]]];
  if (!from || !to) return [...corners, corners[0]!];
  const a = along(from, r);
  let b = along(to, r);
  if (b < a) b += 4;
  const out: LngLat[] = [from];
  for (let k = Math.floor(a) + 1; k < b; k++) out.push(corners[k % 4]!);
  out.push(to);
  return a === b ? [] : out;
}
const ringPoints = (ring: number[], arcs: LngLat[][]) => ring.flatMap((i) => (i < 0 ? [...arcs[~i]!].reverse() : arcs[i]!));
function signed(l: LngLat[]): number { let s = 0; for (let i = 0, j = l.length - 1; i < l.length; j = i++) s += (l[j]![0] - l[i]![0]) * (l[j]![1] + l[i]![1]); return -s; }
/** Clockwise, as mapshaper writes outer rings. */
const isOuter = (ring: number[], arcs: LngLat[][]) => signed(ringPoints(ring, arcs)) > 0;
function inLine(p: LngLat, l: LngLat[]): boolean {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const [ax, ay] = l[i]!, [bx, by] = l[j]!; if (ay > p[1] !== by > p[1] && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) c = !c; }
  return c;
}
function covers(n: Net, poly: PolyRef, p: LngLat): boolean {
  let c = false;
  for (const ring of poly.rings) for (const s of ring) {
    const b = n.boxes[s.arc]!;
    if (b[1] > p[1] || b[3] < p[1] || b[2] < p[0]) continue;
    const l = n.arcs[s.arc]!;
    for (let i = 1; i < l.length; i++) { const [ax, ay] = l[i - 1]!, [bx, by] = l[i]!; if (ay > p[1] !== by > p[1] && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) c = !c; }
  }
  return c;
}
/** Sorts whole rings into polygons: holes go to the outer ring around them. */
function group(cut: number[][], closed: number[][], arcs: LngLat[][]): number[][][] {
  const outer = [...cut, ...closed.filter((r) => isOuter(r, arcs))].map((r) => ({ rings: [r], line: null as LngLat[] | null }));
  for (const h of closed.filter((r) => !isOuter(r, arcs))) {
    const p = ringPoints(h, arcs)[0]!;
    const o = outer.length === 1 ? outer[0] : outer.find((x) => inLine(p, (x.line ??= ringPoints(x.rings[0]!, arcs))));
    o?.rings.push(h);
  }
  return outer.map((o) => o.rings);
}
/** Null when the line keeps clear of 180 degrees, otherwise its parts that do not run along it. */
function offSeam(l: LngLat[]): LngLat[][] | null {
  const seam = (i: number) => Math.abs(l[i - 1]![0]) > 179.99999 && Math.abs(l[i]![0]) > 179.99999;
  let any = false;
  for (let i = 1; i < l.length && !any; i++) any = seam(i);
  if (!any) return null;
  const out: LngLat[][] = [];
  let cur: LngLat[] = [];
  for (let i = 1; i < l.length; i++) { if (seam(i)) { if (cur.length > 1) out.push(cur); cur = []; } else { if (!cur.length) cur.push(l[i - 1]!); cur.push(l[i]!); } }
  if (cur.length > 1) out.push(cur);
  return out;
}
