/**
 * Finds a Street View panorama through the metadata endpoint, which is free of charge.
 * The server only looks up ids; the player's browser shows them, with the key from GET /api/maps.
 */
import type { LngLat } from '../shared/types';

export interface PanoResolver {
  resolve(near: LngLat): Promise<{ pano: string; at: LngLat } | null>;
  /** False once Google has refused the key. */
  readonly ok: boolean;
}

interface Metadata { status: string; pano_id?: string; copyright?: string; location?: { lat: number; lng: number }; error_message?: string }

/**
 * The endpoint returns one picture per search, and the wider the search, the more often it is a player's upload: indoors, a
 * whiteboard, a hotel room. So: small circles, first around the point itself, then around points up to 10 km away.
 */
const RADIUS_M = [100, 1_000] as const, AROUND = 8;
const isGoogles = (copyright = '') => /^\s*©?\s*(\d{4}\s*)?google\s*$/i.test(copyright);

function around([lng, lat]: LngLat, i: number): LngLat {
  const km = 2 + i, angle = i * 2.4, north = lat + (km / 111) * Math.cos(angle);
  const east = lng + ((km / 111) * Math.sin(angle)) / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  return [((east + 540) % 360) - 180, Math.max(-89, Math.min(89, north))];
}

export function googlePanos(key: string, doFetch: typeof fetch = fetch): PanoResolver {
  let ok = true;
  const look = async ([lng, lat]: LngLat, radius: number): Promise<{ pano: string; at: LngLat } | null> => {
    let m: Metadata;
    try {
      const q = new URLSearchParams({ location: `${lat},${lng}`, radius: String(radius), source: 'outdoor', key });
      const res = await doFetch(`https://maps.googleapis.com/maps/api/streetview/metadata?${q}`, { signal: AbortSignal.timeout(4000) });
      m = (await res.json()) as Metadata;
    } catch {
      return null; // Never log the error itself: it can contain the URL, and with it the key.
    }
    if (m.status === 'REQUEST_DENIED' && ok) {
      ok = false;
      console.warn('Street View is off: Google refused GOOGLE_MAPS_API_KEY. Is "Street View Static API" enabled for it?');
    }
    return m.status === 'OK' && m.pano_id && m.location && isGoogles(m.copyright) ? { pano: m.pano_id, at: [m.location.lng, m.location.lat] } : null;
  };
  const first = async (looks: Promise<{ pano: string; at: LngLat } | null>[]) => (await Promise.all(looks)).find(Boolean) ?? null;
  return {
    get ok() { return ok; },
    async resolve(near) {
      if (!ok) return null;
      return (await first(RADIUS_M.map((r) => look(near, r))))
        ?? (ok ? first(Array.from({ length: AROUND }, (_, i) => look(around(near, i), 1_000))) : null);
    },
  };
}
