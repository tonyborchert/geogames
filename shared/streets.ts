import type { LngLat } from './types.ts';

/** A point some kilometres away in the direction `angle` (radians), never off the globe. */
export function away([lng, lat]: LngLat, km: number, angle: number): LngLat {
  const north = lat + (km / 111) * Math.cos(angle), east = lng + ((km / 111) * Math.sin(angle)) / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  return [((east + 540) % 360) - 180, Math.max(-89, Math.min(89, north))];
}

/**
 * Where to look for a street of a city: small circles round about its centre, not the centre itself. There the nearest picture is often
 * inside a museum, which says nothing about the city. Every time in other directions, so a city does not always show the same street.
 */
export const STREET_M = 120;
export function streetSpots(centre: LngLat, random: () => number = Math.random): LngLat[] {
  const turn = random() * 2 * Math.PI;
  return [0.6, 0.9, 1.3, 1.8, 2.5, 3.5].map((km, i) => away(centre, km, turn + i * 2.4));
}
