import { bearing as bearingTo, destination } from '@shared/geo';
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

export interface ZoneSpec { origin: LngLat; bearing: number; lengthKm: number; bands: { km: number }[] }

/**
 * Zones around a great-circle line as small quads that never overlap, so each band keeps its exact tint and a band
 * crossing a pole or the antimeridian stays valid geometry. Property `band` = index into bands.
 */
export function zoneQuads({ origin, bearing, lengthKm, bands }: ZoneSpec): GeoJSON.Feature<GeoJSON.Polygon, { band: number }>[] {
  const STEPS = Math.max(8, Math.round(lengthKm / 150)), CAP = 10;
  // Each spoke is a base point on the line plus the direction to walk away from it; caps fan around the ends.
  const spoke = (s: number, off: number) => {
    const at = s ? destination(origin, bearing, s) : origin;
    const course = s ? bearingTo(at, origin) + 180 : bearing;
    return { at, dir: course + off };
  };
  const spokes: { at: LngLat; dir: number }[] = [];
  for (let i = 0; i <= STEPS; i++) spokes.push(spoke((lengthKm * i) / STEPS, -90));
  for (let i = 1; i < CAP; i++) spokes.push(spoke(lengthKm, -90 + (180 * i) / CAP));
  for (let i = STEPS; i >= 0; i--) spokes.push(spoke((lengthKm * i) / STEPS, 90));
  for (let i = 1; i < CAP; i++) spokes.push(spoke(0, 90 + (180 * i) / CAP));
  spokes.push(spokes[0]!);

  const levels: { km: number; band: number }[] = [];
  let inner = 0;
  bands.forEach(({ km }, band) => {
    const n = Math.max(1, Math.ceil((km - inner) / 300));
    for (let i = 1; i <= n; i++) levels.push({ km: inner + ((km - inner) * i) / n, band });
    inner = km;
  });
  const grid = [{ km: 0 }, ...levels].map(({ km }) => spokes.map((s) => (km ? destination(s.at, s.dir, km) : s.at)));
  const out: GeoJSON.Feature<GeoJSON.Polygon, { band: number }>[] = [];
  levels.forEach(({ band }, l) => {
    for (let i = 0; i + 1 < spokes.length; i++) {
      const ring = unwrap([grid[l]![i]!, grid[l + 1]![i]!, grid[l + 1]![i + 1]!, grid[l]![i + 1]!, grid[l]![i]!]);
      if (Math.abs(ring[4]![0] - ring[0]![0]) > 1) continue; // wraps the pole itself
      out.push({ type: 'Feature', properties: { band }, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
  });
  return out;
}
