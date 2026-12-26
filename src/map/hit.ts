import type { LngLat, Territory } from '@shared/types';

/** Click → territory, done on the geometry itself so it behaves the same at every zoom and needs no rendered layer. */
export interface HitItem { id: string; center: LngLat; sizeDeg: number; rings: LngLat[][]; boxes: [number, number, number, number][] }
export interface HitOptions { degPerPx: number; tolerancePx: number; dots: ReadonlySet<string>; target?: string }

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
 * Order: the asked territory if the click could plausibly mean it (tiny states inside or beside big ones),
 * then a visible dot, then the shape under the pointer, then the nearest shape within tolerance. null = open water.
 */
export function hitTerritory(at: LngLat, items: readonly HitItem[], o: HitOptions): string | null {
  const tol = o.tolerancePx * o.degPerPx;
  const inside = items.find((i) => contains(i, at))?.id;
  const tiny = items
    .filter((i) => i.sizeDeg / o.degPerPx < TINY_PX)
    .map((i) => ({ id: i.id, d: planar(at, i.center) })).filter((x) => x.d <= tol).sort((a, b) => a.d - b.d);
  const near = inside ? [] : items.map((i) => ({ id: i.id, d: edgeDistance(i, at, tol) })).filter((x) => x.d <= tol).sort((a, b) => a.d - b.d);
  if (o.target && (inside === o.target || [...tiny, ...near].some((x) => x.id === o.target))) return o.target;
  return tiny.find((x) => o.dots.has(x.id))?.id ?? inside ?? [...near, ...tiny].sort((a, b) => a.d - b.d)[0]?.id ?? null;
}
