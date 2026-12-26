import { spread } from './outline.ts';
import type { LngLat, Region, Territory } from '@shared/types';

/** Camera maths for a north-up globe. MapLibre keeps ground scale equal to Mercator at the centre latitude, hence the cos(lat). */
const RAD = Math.PI / 180;
export interface View { center: LngLat; zoom: number }

export const radiusPx = (zoom: number, lat: number) => (512 * 2 ** zoom) / (2 * Math.PI * Math.cos(lat * RAD));
const zoomFor = (r: number, lat: number) => Math.log2((r * 2 * Math.PI * Math.cos(lat * RAD)) / 512);
/** Degrees of arc one pixel covers at the view centre. */
export const degPerPx = (zoom: number, lat: number) => 1 / (radiusPx(zoom, lat) * RAD);

/** Apparent radius of the sphere seen from `d` px above its surface, and its inverse. */
export const silhouette = (r: number, d: number) => (d * r) / Math.sqrt(d * d + 2 * d * r);
const radiusForSilhouette = (s: number, d: number) => (s * s) / d + s * Math.sqrt((s * s) / (d * d) + 1);
/** MapLibre's default field of view puts the camera 1.5 viewport heights away. */
export const cameraDistance = (height: number) => 1.5 * height;

const vec = ([lng, lat]: LngLat): [number, number, number] => {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lng * RAD), c * Math.sin(lng * RAD), Math.sin(lat * RAD)];
};
const toLngLat = ([x, y, z]: number[]): LngLat => [Math.atan2(y!, x!) / RAD, Math.atan2(z!, Math.hypot(x!, y!)) / RAD];

/** Orthographic position of p on the unit sphere seen from above c: x east, y north, z towards the viewer. */
export function ortho(p: LngLat, c: LngLat): [number, number, number] {
  const dl = (p[0] - c[0]) * RAD, a = p[1] * RAD, b = c[1] * RAD;
  return [
    Math.cos(a) * Math.sin(dl),
    Math.cos(b) * Math.sin(a) - Math.sin(b) * Math.cos(a) * Math.cos(dl),
    Math.sin(b) * Math.sin(a) + Math.cos(b) * Math.cos(a) * Math.cos(dl),
  ];
}

/** The point on the way from a to b, at most `max` degrees from a. */
function towards(a: LngLat, b: LngLat, max: number): LngLat {
  const u = vec(a), v = vec(b), d = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
  if (d < 1e-6 || Math.PI - d < 1e-6) return a;
  const t = Math.min(1, (max * RAD) / d), k = Math.sin((1 - t) * d) / Math.sin(d), l = Math.sin(t * d) / Math.sin(d);
  return toLngLat([0, 1, 2].map((i) => u[i]! * k + v[i]! * l));
}

/** Centre of the smallest cap holding all points: steps of shrinking size towards whichever point is farthest. */
function middle(points: LngLat[], start: LngLat): LngLat {
  let c = start;
  for (let i = 1; i <= 80; i++) {
    const far = points.reduce((a, b) => (ortho(b, c)[2] < ortho(a, c)[2] ? b : a));
    c = towards(c, far, Math.acos(Math.max(-1, Math.min(1, ortho(far, c)[2]))) / RAD / (i + 1));
  }
  return c;
}

export function globeView(center: LngLat, w: number, h: number, viewportH = h, fill = 0.94): View {
  const s = (Math.min(w, h) / 2) * fill;
  return { center, zoom: zoomFor(radiusForSilhouette(Math.max(s, 40), cameraDistance(viewportH)), center[1]) };
}

/** Smallest view containing all points in a w × h px window. `minHalf` is the least half-width shown, in degrees. */
export function fitView(points: LngLat[], w: number, h: number, viewportH = h, minHalf = 4, margin = 0.84, even = false): View {
  const sum = [0, 0, 0];
  for (const p of points) vec(p).forEach((v, i) => { sum[i]! += v; });
  let c = Math.hypot(...sum) < 1e-6 ? points[0]! : toLngLat(sum);
  const extent = () => {
    const o = points.map((p) => ortho(p, c));
    const xs = o.map((v) => v[0]), ys = o.map((v) => v[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), back: o.some((v) => v[2] < 0.3) };
  };
  let e = extent();
  for (let i = 0; i < 3 && !e.back; i++) { // recentre on the middle of the extent instead of the mean
    const x = (e.x0 + e.x1) / 2, y = (e.y0 + e.y1) / 2, z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    const b = c[1] * RAD, sinLat = y * Math.cos(b) + z * Math.sin(b);
    c = [c[0] + Math.atan2(x, z * Math.cos(b) - y * Math.sin(b)) / RAD, Math.asin(Math.max(-1, Math.min(1, sinLat))) / RAD];
    e = extent();
  }
  c = [((c[0] + 540) % 360) - 180, Math.max(-78, Math.min(78, c[1]))];
  // Too far apart to show at once: keep the first point (the answer) well in front, turned towards the others.
  if (e.back) c = even ? middle(points, c) : towards(points[0]!, c, 50);
  const whole = globeView(c, w, h, viewportH);
  if (e.back) return whole;
  const min = Math.sin(minHalf * RAD);
  const hx = Math.max(-e.x0, e.x1, min), hy = Math.max(-e.y0, e.y1, min);
  return { center: c, zoom: Math.max(whole.zoom, zoomFor(Math.min((w / 2) / hx, (h / 2) / hy) * margin, c[1])) };
}

/**
 * A single place, near enough to see the shape itself: `group` are its main islands, `core` is the one that has to be easy to see.
 * `more` is shown along with it as long as that leaves something to see.
 */
export function placeView(group: LngLat[], core: LngLat[], w: number, h: number, viewportH: number, minHalf: number, share: number, more: LngLat[] = []): View {
  const least = Math.min(w, h) < 420 ? 66 : 84, all = spread(group), one = spread(core), px = (deg: number, v: View) => deg / degPerPx(v.zoom, v.center[1]);
  if (more.length) { const v = fitView([...group, ...more], w, h, viewportH, minHalf, 0.8); if (px(all, v) >= 28 && px(one, v) >= 10) return v; }
  const v = fitView(group, w, h, viewportH, minHalf, share), need = Math.max(least / px(all, v), (0.7 * least) / px(one, v));
  if (!(need > 1)) return v;
  const closer = { ...v, zoom: v.zoom + Math.log2(need) };
  return px(all, closer) < 0.9 * Math.min(w, h) ? closer : { ...closer, center: fitView(core, w, h, viewportH, 0).center };
}

/** Region zooms are meant for a map about 760 px across. */
export function regionView(region: Pick<Region, 'kind' | 'center' | 'zoom'>, w: number, h: number, viewportH = h): View {
  if (region.kind === 'world') return globeView([region.center[0], 18], w, h, viewportH);
  return { center: region.center, zoom: Math.max(globeView(region.center, w, h, viewportH).zoom, region.zoom + Math.log2(Math.min(w, h * 1.25) / 760)) };
}
/** Least half-width in degrees worth showing in a region: close-ups in Switzerland must be closer than in Europe. */
export const closeUp = (region: Pick<Region, 'zoom'>, most: number) => Math.min(most, (0.35 * 267) / 2 ** region.zoom);

/** The same for one place: a tiny one with land neighbours is shown from near enough to see its shape. An island needs its sea around it to be told apart. */
export const around = (t: Pick<Territory, 'areaKm2' | 'neighbors'>, region: Pick<Region, 'zoom'>, most: number) =>
  Math.min(closeUp(region, most), t.neighbors.length ? (35 * Math.sqrt(Math.max(t.areaKm2, 0.01))) / 111.2 : Infinity);

export function bboxPoints([w, s, e, n]: [number, number, number, number]): LngLat[] {
  const east = e < w ? e + 360 : e, mid = (w + east) / 2;
  return [[w, s], [w, n], [east, s], [east, n], [mid, s], [mid, n]];
}
