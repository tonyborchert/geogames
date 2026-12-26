import { distanceKm } from './geo.ts';
import type { LngLat } from './types.ts';

/** Where the globe may start when a place anywhere on earth is to be found: Americas, Europe and Africa, Asia and the Pacific. */
export const VIEWS: LngLat[] = [[-95, 12], [15, 18], [125, 5]];

export function nearestView(at: LngLat): 0 | 1 | 2 {
  const km = VIEWS.map(v => distanceKm(v, at));
  return km.indexOf(Math.min(...km)) as 0 | 1 | 2;
}
