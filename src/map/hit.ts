import type { LngLat, Territory } from '@shared/types';

/** Click → territory, done on the geometry itself so it behaves the same at every zoom and needs no rendered layer. */
export interface HitItem { id: string; center: LngLat; sizeDeg: number; rings: LngLat[][]; boxes: [number, number, number, number][] }
export interface HitOptions { degPerPx: number; touch: boolean; /** Territories drawn as a dot while tiny; empty when borders are hidden. */ dots: ReadonlySet<string>; target?: string }
/** `zoomBy` > 0: two places are too close together here to tell which was meant. */
export interface Hit { id: string; zoomBy: number }

/** Below this on-screen size a territory counts as tiny: it gets a dot, or a ring when highlighted. */
export const TINY_PX = 14;
export const sizeDeg = (t: Pick<Territory, 'areaKm2'>) => Math.sqrt(Math.max(t.areaKm2, 0.01)) / 111.2;

export function hitItem(t: Territory, g: GeoJSON.Geometry): HitItem {
  const rings = (g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []) as LngLat[][];
  const boxes = rings.map((r) => {
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of r) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    return b;
  });
  return { id: t.id, center: t.center, sizeDeg: sizeDeg(t), rings, boxes };
}

/** Radius of a dot as drawn, a little generous. */
const DOT_PX = 8;
/** Smaller than this nobody can hit the shape itself, so its whole surroundings count. */
const MICRO_PX = 5;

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
 * The shape under the pointer counts. Exceptions: on a visible dot the dot counts, and around a real microstate the
 * microstate does (with hidden borders only if it was asked for). Both only when its centre is nearer than the centre
 * of the shape itself, so the middle of A never counts as B. On water, the nearest place within reach. null = open water.
 */
export function hitTerritory(at: LngLat, items: readonly HitItem[], o: HitOptions): Hit | null {
  const reach = o.touch ? 16 : 11, slop = o.touch ? 9 : 3, finger = o.touch ? 30 : 12;
  const px = (i: HitItem) => i.sizeDeg / o.degPerPx, away = (i: HitItem) => planar(at, i.center) / o.degPerPx;
  const edge = (i: HitItem, limit: number) => edgeDistance(i, at, limit * o.degPerPx) / o.degPerPx;
  const tiny = items.filter((i) => px(i) < TINY_PX).map((i) => ({ i, d: away(i) })).filter((x) => x.d <= reach).sort((a, b) => a.d - b.d);
  const inside = items.find((i) => contains(i, at));

  let hit = inside;
  if (inside) {
    const seen = tiny.find((x) => o.dots.has(x.i.id)), dot = seen ?? (tiny[0]?.i.id === o.target ? tiny[0] : undefined);
    const onDot = !!seen && seen.d <= DOT_PX;
    if (dot && dot.d < away(inside) && (onDot || (px(dot.i) < MICRO_PX && inside.id !== o.target))) hit = dot.i;
  } else {
    let best = reach;
    for (const i of items) { const d = Math.min(edge(i, reach), px(i) < TINY_PX ? away(i) : Infinity); if (d <= best) { best = d; hit = i; } }
  }
  if (!hit) return null;

  const isDot = (i: HitItem) => o.dots.has(i.id) && px(i) < TINY_PX;
  const chosen = hit, onDot = isDot(chosen) && away(chosen) <= DOT_PX;
  // With hidden borders a closer look is offered only for small places, never as a hint that a big one hides a microstate.
  const rival = (o.dots.size > 0 || px(chosen) < finger) && items.some((i) => i !== chosen && (isDot(i)
    ? away(i) - DOT_PX <= slop
    : ((px(i) < finger && o.dots.size > 0) || (px(chosen) < finger && !onDot)) && (i === inside || edge(i, slop) <= slop)));
  return { id: chosen.id, zoomBy: rival ? Math.min(3.5, Math.max(1.5, Math.log2(60 / px(chosen)))) : 0 };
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
