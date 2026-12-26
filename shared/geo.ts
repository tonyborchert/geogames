import type { LngLat } from './types.ts';

export const EARTH_RADIUS_KM = 6371.0088;
/** A quarter of the Earth's circumference. */
export const QUARTER_KM = (EARTH_RADIUS_KM * Math.PI) / 2;

const RAD = Math.PI / 180;
export type Vec3 = [number, number, number];

export function toVec([lng, lat]: LngLat): Vec3 {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lng * RAD), c * Math.sin(lng * RAD), Math.sin(lat * RAD)];
}
export const fromVec = ([x, y, z]: Vec3): LngLat => [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
/** Distance between unit vectors; the chord form stays exact for tiny distances. */
export function vecKm(a: Vec3, b: Vec3): number {
  const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(x * x + y * y + z * z) / 2));
}

export const normalizeLng = (lng: number) => (lng >= -180 && lng <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180);

export const distanceKm = (a: LngLat, b: LngLat) => vecKm(toVec(a), toVec(b));

/** Initial bearing from a to b, 0..360 clockwise from north. */
export function bearing(a: LngLat, b: LngLat): number {
  const d = (b[0] - a[0]) * RAD, la = a[1] * RAD, lb = b[1] * RAD;
  const deg = Math.atan2(Math.sin(d) * Math.cos(lb), Math.cos(la) * Math.sin(lb) - Math.sin(la) * Math.cos(lb) * Math.cos(d)) / RAD;
  return (deg + 360) % 360;
}

export function destination(from: LngLat, bearingDeg: number, km: number): LngLat {
  const d = km / EARTH_RADIUS_KM, b = bearingDeg * RAD, la = from[1] * RAD;
  const lat = Math.asin(Math.max(-1, Math.min(1, Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b))));
  const lng = from[0] * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
  return [normalizeLng(lng / RAD), lat / RAD];
}

/**
 * n + 1 points from a to b along the shorter great circle. Longitudes are unwrapped (each within 180° of the previous
 * one, so they may pass ±180), which is what map renderers need to draw across the antimeridian.
 */
export function greatCircle(a: LngLat, b: LngLat, n = 64): LngLat[] {
  const steps = Math.max(1, Math.floor(n));
  const total = distanceKm(a, b), dir = bearing(a, b);
  const out: LngLat[] = [];
  for (let i = 0; i <= steps; i++) {
    const p: LngLat = i === 0 ? [...a] : i === steps ? [...b] : destination(a, dir, (total * i) / steps);
    const prev = out.at(-1);
    if (prev) p[0] += 360 * Math.round((prev[0] - p[0]) / 360);
    out.push(p);
  }
  return out;
}

/** Joins great circles through all points into one line, a point about every `stepKm`. */
export function greatCirclePath(points: LngLat[], stepKm = 100): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    for (const p of greatCircle(a, b, Math.min(200, Math.ceil(distanceKm(a, b) / stepKm) || 1))) {
      const prev = out.at(-1);
      out.push(prev ? [p[0] + 360 * Math.round((prev[0] - p[0]) / 360), p[1]] : p);
    }
  }
  return out;
}

/** Closest point of a great-circle segment (start, bearing, length up to half the circumference) to p. */
export function nearestOnLine(origin: LngLat, bearingDeg: number, lengthKm: number, p: LngLat): LngLat {
  const o = toVec(origin), t = toVec(destination(origin, bearingDeg, QUARTER_KM)), v = toVec(p);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // o and t are perpendicular unit vectors spanning the circle's plane.
  const along = Math.atan2(dot(v, t), dot(v, o)) * EARTH_RADIUS_KM;
  if (along >= 0 && along <= lengthKm) return destination(origin, bearingDeg, along);
  const end = destination(origin, bearingDeg, lengthKm);
  return distanceKm(p, origin) <= distanceKm(p, end) ? origin : end;
}

/** Distance from p to that segment; beyond its ends, the distance to the nearer end. */
export const offLineKm = (origin: LngLat, bearingDeg: number, lengthKm: number, p: LngLat) =>
  distanceKm(p, nearestOnLine(origin, bearingDeg, lengthKm, p));

/** The sector of an "On the line" question: opens from `origin`, `halfAngle` degrees to both sides of `bearing`. */
export interface Sector { origin: LngLat; bearing: number; lengthKm: number; minKmFromOrigin: number; halfAngle: number }
/** Score of a direction `angle` degrees off: 1 on the line, 0 at the edge of the sector. */
export const angleScore = (angle: number, halfAngle: number) => Math.max(0, 1 - Math.abs(angle) / halfAngle) ** 2;
/** How far off the direction a point lies as seen from the origin (degrees, 0..180), and its score 0..1: 0 too near, too far or outside. */
export function sectorScore(s: Sector, at: LngLat): { angle: number; km: number; score: number } {
  const km = distanceKm(s.origin, at), angle = Math.abs(((bearing(s.origin, at) - s.bearing + 540) % 360) - 180);
  return { angle, km, score: km < s.minKmFromOrigin || km > s.lengthKm ? 0 : angleScore(angle, s.halfAngle) };
}
