import type { LngLat, Territory } from '@shared/types';

/** Click → territory, done on the geometry itself so it behaves the same at every zoom and needs no rendered layer. */
export interface HitItem { id: string; center: LngLat; sizeDeg: number; rings: LngLat[][]; boxes: [number, number, number, number][] }
export interface HitOptions { degPerPx: number; touch: boolean; /** Whether outlines are drawn, so that a tight spot can be seen as one. */ borders: boolean; /** The place asked for. */ target?: string }
/**
 * `id` null: open water, but look closer. `zoomBy` > 0: too close to call. `far`: the asked place is too small to see at
 * this zoom and something just as small is around here, so nobody could have aimed better.
 */
export interface Hit { id: string | null; zoomBy: number; far?: boolean }

/** Below this on-screen size a highlighted territory gets a ring, or nobody would notice it. */
export const TINY_PX = 14;
export const sizeDeg = (t: Pick<Territory, 'areaKm2'>) => Math.sqrt(Math.max(t.areaKm2, 0.01)) / 111.2;

export function hitItem(t: Territory, g: GeoJSON.Geometry): HitItem {
  return withRings({ id: t.id, center: t.center, sizeDeg: sizeDeg(t) }, (g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []) as LngLat[][]);
}
const boxesOf = new WeakMap<LngLat[], [number, number, number, number]>();
export function withRings({ id, center, sizeDeg }: Pick<HitItem, 'id' | 'center' | 'sizeDeg'>, rings: LngLat[][]): HitItem {
  const boxes = rings.map((r) => {
    const known = boxesOf.get(r);
    if (known) return known;
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of r) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    boxesOf.set(r, b);
    return b;
  });
  return { id, center, sizeDeg, rings, boxes };
}

/** Smaller than this on screen, a place cannot really be seen. */
export const SEEN_PX = 4;

const wrap = (d: number) => ((d + 540) % 360 + 360) % 360 - 180;
const planar = (a: LngLat, b: LngLat) => Math.hypot(wrap(a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180), a[1] - b[1]);

function contains(item: HitItem, [px, py]: LngLat): boolean {
  let inside = false; // even-odd over all rings, so holes work
  for (let k = 0; k < item.rings.length; k++) {
    const b = item.boxes[k]!, x = px < b[0] ? px + 360 : px > b[2] ? px - 360 : px;
    if (py < b[1] || py > b[3] || x < b[0] || x > b[2]) continue;
    const r = item.rings[k]!;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i]!, [xj, yj] = r[j]!;
      if ((yi > py) !== (yj > py) && x < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function edgeDistance(item: HitItem, p: LngLat, limit: number): number {
  const kx = Math.cos(p[1] * Math.PI / 180), lx = limit / Math.max(kx, 0.05);
  let best = Infinity;
  for (let k = 0; k < item.rings.length; k++) {
    const b = item.boxes[k]!;
    for (const x of [p[0], p[0] + 360, p[0] - 360]) {
      if (p[1] < b[1] - limit || p[1] > b[3] + limit || x < b[0] - lx || x > b[2] + lx) continue;
      const r = item.rings[k]!;
      for (let i = 1; i < r.length; i++) {
        const ax = (r[i - 1]![0] - x) * kx, ay = r[i - 1]![1] - p[1], dx = (r[i]![0] - x) * kx - ax, dy = r[i]![1] - p[1] - ay;
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
  }
  return best;
}

/**
 * The shape under the pointer counts, the innermost if there are several. On water it is the nearest shape large enough to
 * see, within a few pixels; the same few pixels help the asked place when it is small, unless the tap is nearer to the
 * middle of the shape it landed in. null = open water.
 */
export function hitTerritory(at: LngLat, items: readonly HitItem[], o: HitOptions): Hit | null {
  const reach = o.touch ? 12 : 6, slop = o.touch ? 9 : 3, finger = o.touch ? 30 : 12, around = o.touch ? 34 : 24;
  const px = (i: HitItem) => i.sizeDeg / o.degPerPx, away = (i: HitItem) => planar(at, i.center) / o.degPerPx;
  const edge = (i: HitItem, limit: number) => edgeDistance(i, at, limit * o.degPerPx) / o.degPerPx;
  let chosen = items.filter((i) => contains(i, at)).sort((a, b) => a.sizeDeg - b.sizeDeg)[0];
  const target = items.find((i) => i.id === o.target);

  if (target && chosen !== target && px(target) < SEEN_PX && items.some((i) => px(i) < SEEN_PX && away(i) <= around)) return { id: chosen?.id ?? null, zoomBy: 2.5, far: true };
  if (!chosen) {
    let best = reach;
    for (const i of items) { const d = px(i) < SEEN_PX ? Infinity : edge(i, reach); if (d <= best) { best = d; chosen = i; } }
  } else if (target && chosen !== target && px(target) >= SEEN_PX && px(target) < TINY_PX && px(chosen) >= TINY_PX && away(target) < away(chosen) && edge(target, reach) <= reach) chosen = target;
  if (!chosen) return null;

  // With hidden borders a closer look is offered only for small places, never as a hint that a big one hides a tiny one.
  const it = chosen, small = px(it) < finger;
  const rival = (o.borders || small) && items.some((i) => i !== it && px(i) >= SEEN_PX && ((px(i) < finger && o.borders) || small) && (contains(i, at) || edge(i, slop) <= slop));
  return { id: it.id, zoomBy: rival ? Math.min(3.5, Math.max(1.5, Math.log2(60 / px(it)))) : 0 };
}

/** The stretches of an outline that run along 180° only because the shape was cut there. */
export function seamLines(g: GeoJSON.Geometry | null): GeoJSON.Position[][] {
  const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
  const at = (p: GeoJSON.Position) => Math.abs(p[0]!) > 179.999;
  const out: GeoJSON.Position[][] = [];
  for (const ring of polys.flat()) for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!, b = ring[i]!, last = out.at(-1);
    if (!at(a) || !at(b) || a[1] === b[1]) continue;
    if (last?.at(-1) === a) last.push(b); else out.push([a, b]);
  }
  return out;
}
