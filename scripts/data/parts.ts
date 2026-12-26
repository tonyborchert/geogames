/** Separate parts of countries and regions: Kaliningrad, Alaska, Bremerhaven (shared/landmass.table.ts). */
import type { LngLat, Territory } from '../../shared/types';
import { distanceKm, inPoly, polyArea, toPolys, type Poly, type Topo } from './geo';

export type Box = [west: number, south: number, east: number, north: number];
/** Parts this close belong together: Bosphorus, Suez and Corinth Canal, Manhattan, Abu Dhabi. Sicily (3 km) and Zealand (4 km) stay apart. */
export const STRAIT_KM = 1.5;

export interface Piece { id: string; arcs: number[][]; poly: Poly; area: number; box: Box; land: number }

export const boxOf = (ring: LngLat[]): Box => {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
};

/** Points of outlines in cells of about 5 km for quick "who is near" questions. */
export class Near {
  private cells = new Map<string, { at: LngLat; land: number }[]>();
  private spots(p: LngLat, km: number) {
    const w = Math.max(1, Math.ceil(km / 5.5 / Math.max(0.05, Math.cos((p[1] * Math.PI) / 180)))), h = Math.ceil(km / 5.5);
    const x = Math.floor(p[0] * 20), y = Math.floor(p[1] * 20), out: string[] = [];
    for (let i = -w; i <= w; i++) for (let j = -h; j <= h; j++) out.push(`${(((x + i + 3600) % 7200) + 7200) % 7200},${y + j}`);
    return out;
  }
  add(ring: LngLat[], land: number) {
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1]!, b = ring[i]!, n = Math.max(1, Math.ceil(distanceKm(a, b) / 0.3));
      for (let k = 0; k < n; k++) {
        const at: LngLat = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        const key = `${(((Math.floor(at[0] * 20) + 3600) % 7200) + 7200) % 7200},${Math.floor(at[1] * 20)}`;
        (this.cells.get(key) ?? this.cells.set(key, []).get(key)!).push({ at, land });
      }
    }
  }
  /** Per land but `own` the nearest place within `km` of any point of the ring. */
  of(ring: LngLat[], km: number, own?: number): Map<number, { km: number; from: LngLat; to: LngLat }> {
    const out = new Map<number, { km: number; from: LngLat; to: LngLat }>();
    for (const p of ring) for (const s of this.spots(p, km)) for (const q of this.cells.get(s) ?? []) {
      if (q.land === own) continue;
      const d = distanceKm(p, q.at);
      if (d <= km && d < (out.get(q.land)?.km ?? Infinity)) out.set(q.land, { km: d, from: p, to: q.at });
    }
    return out;
  }
}

export const ringOf = (topo: Topo, arcs: number[]): LngLat[] => {
  const out: LngLat[] = [];
  for (const a of arcs) { const p = a < 0 ? [...topo.arcs[~a]!].reverse() : topo.arcs[a]!; for (let i = out.length ? 1 : 0; i < p.length; i++) out.push(p[i]!); }
  return out;
};
export const polysOf = (g: { type: string; arcs?: any }): number[][][] => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []);

export const groupBy = <T, K>(list: T[], key: (x: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const x of list) { const k = key(x), l = out.get(k); if (l) l.push(x); else out.set(k, [x]); }
  return out;
};


/** Islands that border nobody belong to the part they lie beside (Kodiak to Alaska), beyond this to the main part. */
const OFFSHORE_KM = 400;
/** Separate parts count from this size on, or from 50 km² when that is a twentieth of the main part; smaller ones only when they touch somebody whom the main part does not. */
const MIN_KM2 = 200;
/** Parts that only river mouths divide, which the way over land may cross as well: Zeeland on the Westerschelde, Delaware on its river. */
const TOGETHER = new Set(['NLD', 'NL-ZE', 'US-DE']);

export interface Parts {
  /** Boxes around each separate part, for places in "RUS/1", "RUS/2", … */
  boxes: Record<string, Box[][]>;
  /** Which parts touch, for every pair of neighbours in which one has separate parts: "RUS/1|POL". */
  links: string[];
  /** No part that is clearly the main one. */
  unclear: string[];
}

/** `fine`: outlines that share their borders. `drawn`: all other shapes the map has of the same territories. */
export function findParts(territories: Territory[], fine: Topo, drawn: () => { id: string; geometry: unknown }[], say = (_: string) => {}): Parts {
  const known = new Map(territories.map((t) => [t.id, t]));
  const pieces: Piece[] = fine.objects.territories!.geometries.filter((g) => known.has(g.id!)).flatMap((g) => polysOf(g).map((arcs) => {
    const poly = arcs.map((r) => ringOf(fine, r));
    return { id: g.id!, arcs, poly, area: polyArea(poly), box: boxOf(poly[0]!), land: -1 };
  }));
  const root = pieces.map((_, i) => i);
  const top = (i: number): number => (root[i] === i ? i : (root[i] = top(root[i]!)));
  // Within a territory: cut at the date line, or only a narrow strait apart.
  const seam = new Map<string, number>(), users = new Map<number, number[]>();
  pieces.forEach((p, i) => {
    for (const a of p.arcs.flat()) { const k = a < 0 ? ~a : a, l = users.get(k); if (l) l.push(i); else users.set(k, [i]); }
    for (const r of p.poly) for (const q of r) if (Math.abs(q[0]) > 179.9999) { const k = `${p.id} ${q[1].toFixed(4)}`, j = seam.get(k); if (j === undefined) seam.set(k, i); else root[top(i)] = top(j); }
  });
  const byId = groupBy(pieces.map((_, i) => i), (i) => pieces[i]!.id);
  const near = new Map([...byId].filter(([, l]) => l.length > 1).map(([id, l]) => { const n = new Near(); for (const i of l) n.add(pieces[i]!.poly[0]!, i); return [id, n]; }));
  for (const [id, n] of near) for (const i of byId.get(id)!) for (const j of n.of(pieces[i]!.poly[0]!, STRAIT_KM).keys()) root[top(i)] = top(j);

  for (const id of TOGETHER) for (const i of byId.get(id) ?? []) if (pieces[i]!.area > 1) root[top(i)] = top(byId.get(id)!.find((j) => pieces[j]!.area > 1)!);

  // Which connected parts touch.
  const touch = new Map<string, Map<string, number>>(), pairOf = (a: number, b: number) => (pieces[a]!.id < pieces[b]!.id ? [a, b] : [b, a]) as [number, number];
  for (const [arc, l] of users) for (const i of l) for (const j of l) {
    if (i >= j || pieces[i]!.id === pieces[j]!.id || !known.get(pieces[i]!.id)!.neighbors.includes(pieces[j]!.id)) continue;
    const [a, b] = pairOf(i, j), key = `${pieces[a]!.id}|${pieces[b]!.id}`, m = touch.get(key) ?? touch.set(key, new Map()).get(key)!;
    const line = fine.arcs[arc]!, km = line.slice(1).reduce((s, p, k) => s + distanceKm(line[k]!, p), 0);
    m.set(`${top(a)}|${top(b)}`, (m.get(`${top(a)}|${top(b)}`) ?? 0) + km);
  }
  const areaOf = new Map<number, number>();
  pieces.forEach((p, i) => areaOf.set(top(i), (areaOf.get(top(i)) ?? 0) + p.area));
  const mainOf = new Map([...byId].map(([id, l]) => [id, l.map(top).sort((a, b) => areaOf.get(b)! - areaOf.get(a)!)[0]!]));
  // Neighbours only across water, such as Nunavut and Ontario: the main parts.
  for (const t of territories) for (const n of t.neighbors) if (t.id < n && known.has(n) && !touch.get(`${t.id}|${n}`)?.size) {
    say(`${t.id}|${n}: no common border in the shapes, the main parts are linked`);
    touch.set(`${t.id}|${n}`, new Map([[`${mainOf.get(t.id)}|${mainOf.get(n)}`, 0]]));
  }
  const next = new Map<number, Set<number>>();
  const link = (a: number, b: number) => (next.get(a) ?? next.set(a, new Set()).get(a)!).add(b);
  for (const m of touch.values()) for (const k of m.keys()) { const [a, b] = k.split('|').map(Number) as [number, number]; link(a, b); link(b, a); }

  // Which of them are kept apart.
  const nameOf = new Map<number, string>(), out: Parts = { boxes: {}, links: [], unclear: [] };
  const inPart = new Map<string, Poly[]>();
  let shapes: ReturnType<typeof drawn> | undefined;
  for (const [id, l] of byId) {
    const main = mainOf.get(id)!, all = [...new Set(l.map(top))], mainTouches = new Set([...(next.get(main) ?? [])].map((x) => pieces[x]!.id));
    nameOf.set(main, id);
    const apart = all.filter((g) => g !== main && next.has(g) && (areaOf.get(g)! >= Math.min(MIN_KM2, Math.max(50, areaOf.get(main)! / 20)) || [...next.get(g)!].some((x) => !mainTouches.has(pieces[x]!.id)))).sort((a, b) => areaOf.get(b)! - areaOf.get(a)!);
    apart.forEach((g, i) => nameOf.set(g, `${id}/${i + 1}`));
    if (!apart.length) { for (const g of all) nameOf.set(g, id); continue; }
    if (areaOf.get(apart[0]!)! > areaOf.get(main)! / 2) out.unclear.push(id);
    // Everything else goes to the nearest of these, step by step along chains of islands.
    let rest = all.filter((g) => !nameOf.has(g));
    const members = groupBy(l, top), dist = new Map<number, Map<string, number>>(rest.map((g) => [g, new Map()]));
    const some = (g: number, n: number) => members.get(g)!.flatMap((i) => pieces[i]!.poly[0]!.filter((_, k, r) => k % Math.ceil(r.length / n) === 0));
    const ends = new Map(rest.map((g) => { const points = some(g, 30); return [g, { points, box: boxOf(points) }]; }));
    const spread = (from: number, name: string) => {
      const points = some(from, 400), b = boxOf(points);
      for (const g of rest) {
        const { points: mine, box } = ends.get(g)!, y = Math.max(0, b[1] - box[3], box[1] - b[3]), x = Math.max(0, b[0] - box[2], box[0] - b[2]);
        let d = dist.get(g)!.get(name) ?? Infinity;
        // Only what may be nearer than what is known.
        if (y * 111 >= d || (d < 1000 && x * 111 * Math.cos((Math.max(Math.abs(box[1]), Math.abs(box[3])) * Math.PI) / 180) >= d * 1.1)) continue;
        for (const p of mine) for (const q of points) if (Math.abs(p[1] - q[1]) * 111 < d) d = Math.min(d, distanceKm(p, q));
        dist.get(g)!.set(name, d);
      }
    };
    for (const g of [main, ...apart]) spread(g, nameOf.get(g)!);
    while (rest.length) {
      let best: { g: number; name: string; d: number } | null = null;
      for (const g of rest) for (const [name, d] of dist.get(g)!) if (!best || d < best.d) best = { g, name, d };
      const { g, name, d } = best!, goes = d > OFFSHORE_KM ? id : name;
      nameOf.set(g, goes); rest = rest.filter((x) => x !== g);
      spread(g, goes);
    }
    for (const g of all) for (const i of members.get(g)!) { const n = nameOf.get(g)!; (inPart.get(n) ?? inPart.set(n, []).get(n)!).push(pieces[i]!.poly); }
    // The other shapes of the same places.
    const names = [id, ...apart.map((g) => nameOf.get(g)!)], where = new Near();
    names.forEach((n, k) => { for (const p of inPart.get(n)!) where.add(p[0]!, k); });
    shapes ??= drawn();
    for (const { geometry } of shapes.filter((f) => f.id === id)) for (const poly of toPolys(geometry)) {
      if (polyArea(poly) < 1) continue; // an islet more or less
      const votes = names.map(() => 0);
      for (const p of poly[0]!.filter((_, k, r) => k % Math.ceil(r.length / 40) === 0)) { const [hit] = [...where.of([p], 6)].sort((a, b) => a[1].km - b[1].km); if (hit) votes[hit[0]]!++; }
      // Natural Earth draws some a long way off (Mahé by 30 km).
      if (!Math.max(...votes)) { const d = names.map((n) => Math.min(...inPart.get(n)!.map((p) => distanceKm(p[0]![0]!, poly[0]![0]!)))); if (Math.min(...d) < 60) votes[d.indexOf(Math.min(...d))] = 1; }
      if (Math.max(...votes) > 0) inPart.get(names[votes.indexOf(Math.max(...votes))]!)!.push(poly);
    }
    out.boxes[id] = apart.map((g) => {
      const n = nameOf.get(g)!, mine = inPart.get(n)!.map((p) => p[0]!), other = names.filter((x) => x !== n).flatMap((x) => inPart.get(x)!.map((p) => p[0]!));
      return cover(mine, other);
    });
    say(`${id} ${Math.round(areaOf.get(main)!)} km²${out.unclear.includes(id) ? ' (unclear)' : ''}: ${apart.map((g, i) => `${nameOf.get(g)} ${Math.round(areaOf.get(g)!)} km² at ${pieces[g]!.poly[0]![0]!.map((x) => x.toFixed(1))}, ${out.boxes[id]![i]!.length} boxes, touches ${[...new Set([...next.get(g)!].map((x) => pieces[x]!.id))].join(' ')}`).join('; ')}`);
  }
  for (const [pair, m] of touch) {
    const [a, b] = pair.split('|') as [string, string];
    if (!out.boxes[a] && !out.boxes[b]) continue;
    out.links.push(...new Set([...m.keys()].map((k) => k.split('|').map((x) => nameOf.get(Number(x))!).join('|'))));
  }
  out.links.sort();
  return out;
}

const inBox = (p: LngLat, b: Box) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];

/** Points along outlines at most `step` degrees apart. */
function dense(rings: LngLat[][], step: number): LngLat[] {
  return rings.flatMap((r) => r.slice(1).flatMap((b, i) => {
    const a = r[i]!, n = Math.max(1, Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / step));
    return Array.from({ length: n }, (_, k): LngLat => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }));
}

/** Few boxes that hold all of `mine`, with a margin where there is room, and nothing of `other`. */
function cover(mine: LngLat[][], other: LngLat[][]): Box[] {
  const all = boxOf(mine.flat()), room: Box = [all[0] - 0.02, all[1] - 0.02, all[2] + 0.02, all[3] + 0.02];
  const STEP = 0.004, rivals = dense(other.filter((r) => { const b = boxOf(r); return b[0] < room[2] && b[2] > room[0] && b[1] < room[3] && b[3] > room[1]; }), STEP).filter((p) => inBox(p, room));
  const rounded = (b: Box) => b.map((x) => Math.round(x * 1e4) / 1e4) as Box;
  if (!rivals.length) return [rounded(room)];
  // The inside counts as well: outlines are cut along the edges of map cells.
  const large = mine.map((r) => ({ r: r.length > 3000 ? r.filter((_, k) => k % Math.ceil(r.length / 3000) === 0) : r, b: boxOf(r) })).filter(({ b }) => Math.max(b[2] - b[0], b[3] - b[1]) > STEP);
  const points = dense(mine, STEP), nx = Math.min(300, Math.ceil((all[2] - all[0]) / STEP)), ny = Math.min(300, Math.ceil((all[3] - all[1]) / STEP));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const p: LngLat = [all[0] + ((all[2] - all[0]) * i) / nx, all[1] + ((all[3] - all[1]) * j) / ny];
    if (large.some(({ r, b }) => inBox(p, b) && inPoly(p, [r]))) points.push(p);
  }
  const gap = 2 * Math.max(STEP, (all[2] - all[0]) / nx, (all[3] - all[1]) / ny);
  const split = (region: Box, own: LngLat[], foes: LngLat[]): Box[] => {
    if (!own.length) return [];
    const t = boxOf(own), size = Math.max(t[2] - t[0], t[3] - t[1]);
    for (const margin of [0.02, 0.01, 0.005, 0.0025, 0.001]) {
      // Up to the cut when that is near, so that no gap stays between two boxes.
      const b = t.map((x, i) => { const out = i < 2 ? x - margin : x + margin; return Math.abs(region[i]! - x) < gap || (i < 2 ? out < region[i]! : out > region[i]!) ? region[i]! : out; }) as Box;
      if (!foes.some((p) => inBox(p, b))) return [rounded(b)];
    }
    if (size < STEP) return []; // a corner of the rough outline that lies on another part's finer one
    // The cut that leaves the least of the others in the way.
    let best: { axis: 0 | 1; cut: number } | null = null, cost = Infinity;
    for (const axis of [0, 1] as const) for (const at of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const cut = t[axis] + (t[axis + 2]! - t[axis]) * at;
      const c = [own.filter((p) => p[axis] < cut), own.filter((p) => p[axis] >= cut)].reduce((sum, half) => {
        if (!half.length) return Infinity;
        const h = boxOf(half);
        return sum + (foes.some((p) => inBox(p, h)) ? (h[2] - h[0]) * (h[3] - h[1]) : 0);
      }, 0);
      if (c < cost) { cost = c; best = { axis, cut }; }
    }
    const { axis, cut } = best!, lo = [...region] as Box, hi = [...region] as Box;
    lo[axis + 2] = cut; hi[axis] = cut;
    return [...split(lo, own.filter((p) => p[axis] < cut), foes), ...split(hi, own.filter((p) => p[axis] >= cut), foes)];
  };
  return split(room, points, rivals);
}
