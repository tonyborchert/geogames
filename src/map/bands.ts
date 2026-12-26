import { distanceKm } from '@shared/geo';
import type { LngLat } from '@shared/types';

/** Makes longitudes continuous so lines and rings may cross the antimeridian. */
export function unwrap(points: readonly LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const [lng, lat] of points) {
    const prev = out.at(-1);
    out.push([prev ? lng + 360 * Math.round((prev[0] - lng) / 360) : lng, lat]);
  }
  return out;
}

/** Tiles stop at 85°, so a line over a pole is cut there instead of smearing along the edge. */
export function lineParts(points: readonly LngLat[]): LngLat[][] {
  const parts: LngLat[][] = [[]];
  for (const p of points) Math.abs(p[1]) < 85 ? parts.at(-1)!.push(p) : parts.at(-1)!.length && parts.push([]);
  return parts.filter((p) => p.length > 1).map(unwrap);
}

const lengths = new WeakMap<readonly LngLat[], number[]>();
/** The first part of a line, `share` of its length and not of its points: a coast has many, a plain has few. */
export function partOf(points: readonly LngLat[], share: number): readonly LngLat[] {
  if (share >= 1 || points.length < 2) return points;
  if (share <= 0) return [];
  let far = lengths.get(points);
  if (!far) { let km = 0; lengths.set(points, far = points.map((p, i) => (km += i ? distanceKm(points[i - 1]!, p) : 0))); }
  const want = far.at(-1)! * share, i = Math.max(1, far.findIndex((km) => km >= want)), a = points[i - 1]!, b = points[i]!, k = (want - far[i - 1]!) / (far[i]! - far[i - 1]! || 1);
  const dx = ((b[0] - a[0] + 540) % 360) - 180;
  return [...points.slice(0, i), [a[0] + dx * k, a[1] + (b[1] - a[1]) * k]];
}
