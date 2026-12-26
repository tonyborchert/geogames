import type { LngLat } from '../../shared/types';
import { distanceKm } from '../../shared/geo';
import { toPolys } from '../../scripts/data/geo';

const CELL = 0.1;
const key = (x: number, y: number) => (((Math.floor(x / CELL) + 1800) % 3600) + 3600) % 3600 * 10_000 + Math.floor(y / CELL);

/** Drawn territories, for "how far is this point from that country's land". */
export class Shapes {
  /** Per territory its sides by the row of latitude they pass, to cast rays along. */
  private rows = new Map<string, Map<number, number[]>>();
  private sides = new Map<number, { id: string; a: LngLat; b: LngLat }[]>();

  constructor(features: { id: string; geometry: unknown }[]) {
    for (const { id, geometry } of features) {
      const rows = this.rows.get(id) ?? new Map<number, number[]>(); // cells hold one territory in many pieces
      this.rows.set(id, rows);
      for (const poly of toPolys(geometry)) for (const ring of poly) {
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i - 1]!, b = ring[i]!, n = Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / (CELL / 2)) || 1;
          for (let r = Math.floor(Math.min(a[1], b[1]) / CELL); r <= Math.floor(Math.max(a[1], b[1]) / CELL); r++) {
            const l = rows.get(r);
            if (l) l.push(...a, ...b); else rows.set(r, [...a, ...b]);
          }
          let last = NaN;
          for (let k = 0; k <= n; k++) {
            const at = key(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
            if (at === last) continue;
            last = at;
            const l = this.sides.get(at);
            if (l) l.push({ id, a, b }); else this.sides.set(at, [{ id, a, b }]);
          }
        }
      }
    }
  }

  inside(p: LngLat, id: string): boolean {
    const s = this.rows.get(id)?.get(Math.floor(p[1] / CELL)) ?? [];
    let odd = false;
    for (let i = 0; i < s.length; i += 4) if (s[i + 1]! > p[1] !== s[i + 3]! > p[1] && p[0] < ((s[i + 2]! - s[i]!) * (p[1] - s[i + 1]!)) / (s[i + 3]! - s[i + 1]!) + s[i]!) odd = !odd;
    return odd;
  }

  /** 0 inside one of the territories, else the distance to the nearest of them, Infinity beyond `limit` km. */
  offKm(p: LngLat, ids: Iterable<string>, limit = 15): number {
    const wanted = new Set(ids);
    for (const id of wanted) if (this.inside(p, id)) return 0;
    const k = Math.max(0.02, Math.cos((p[1] * Math.PI) / 180)), h = Math.ceil(limit / 111.2 / CELL), w = Math.ceil(h / k);
    let best = Infinity;
    for (let i = -w; i <= w; i++) for (let j = -h; j <= h; j++) for (const { id, a, b } of this.sides.get(key(p[0] + i * CELL, p[1] + j * CELL)) ?? []) {
      if (!wanted.has(id)) continue;
      const near = (v: number) => ((v + 540) % 360) - 180;
      const ax = near(a[0] - p[0]) * k, ay = a[1] - p[1], dx = (b[0] - a[0]) * k, dy = b[1] - a[1], l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy) * 111.195);
    }
    return best <= limit ? best : Infinity;
  }
}

/** Points along a line about every `km`. Longitudes come back within ±180. */
export function* along(line: LngLat[], km: number): Generator<LngLat> {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, n = Math.max(1, Math.ceil(distanceKm(a, b) / km));
    for (let k = 0; k < n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n;
      yield [((((x + 180) % 360) + 360) % 360) - 180, a[1] + ((b[1] - a[1]) * k) / n];
    }
  }
}
