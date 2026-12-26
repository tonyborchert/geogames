/**
 * Finds a Street View panorama through the metadata endpoint, which is free of charge.
 * The server only looks up ids; showing one needs a Maps JavaScript key in the player's browser. Players without a key
 * get the satellite view of the same place, because a streetview question always carries `at`.
 */
import type { LngLat } from '../shared/types';

export interface PanoResolver {
  resolve(near: LngLat): Promise<{ pano: string; at: LngLat } | null>;
  /** False once Google has refused the key. */
  readonly ok: boolean;
}

interface Metadata { status: string; pano_id?: string; copyright?: string; location?: { lat: number; lng: number }; error_message?: string }

const RADII_M = [1_000, 10_000, 50_000];

export function googlePanos(key: string, doFetch: typeof fetch = fetch): PanoResolver {
  let ok = true;
  return {
    get ok() { return ok; },
    async resolve([lng, lat]) {
      let userPhoto: { pano: string; at: LngLat } | null = null;
      for (const radius of ok ? RADII_M : []) {
        let m: Metadata;
        try {
          const q = new URLSearchParams({ location: `${lat},${lng}`, radius: String(radius), source: 'outdoor', key });
          const res = await doFetch(`https://maps.googleapis.com/maps/api/streetview/metadata?${q}`, { signal: AbortSignal.timeout(4000) });
          m = (await res.json()) as Metadata;
        } catch {
          break; // Never log the error itself: it can contain the URL, and with it the key.
        }
        if (m.status === 'REQUEST_DENIED') {
          ok = false;
          console.warn('Street View is off: Google refused GOOGLE_MAPS_API_KEY. Is "Street View Static API" enabled for it?');
          break;
        }
        if (m.status === 'ZERO_RESULTS') continue;
        if (m.status !== 'OK' || !m.pano_id || !m.location) break;
        const hit = { pano: m.pano_id, at: [m.location.lng, m.location.lat] as LngLat };
        if (/google/i.test(m.copyright ?? '')) return hit;
        userPhoto ??= hit;
      }
      return userPhoto;
    },
  };
}
