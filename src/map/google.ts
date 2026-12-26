/// <reference types="google.maps" />
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import type { LngLat } from '@shared/types';
import { isDiscord } from '../net/frame.ts';

const STORE = 'geogames.mapsKey';
let session: string | null = null, bad = false;
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((f) => f());
/** The key a game server hands out. Never stored or logged; null once that server is gone. */
export function setSessionMapsKey(key: string | null): void { session = key?.trim() || null; changed(); }
/** Whether Street View can be offered: there is a key, Google has not refused it, and this is not Discord. */
export const streetViewReady = (): boolean => !bad && !!getMapsKey();
export function subscribeStreetView(f: () => void): () => void { watchers.add(f); return () => { watchers.delete(f); }; }

/** The player's own key wins, then the server's, then one from .env.local during development. Discord's sandbox blocks Google, so there is none there. */
export function getMapsKey(): string | null {
  if (isDiscord()) return null;
  let own: string | null = null;
  try { own = localStorage.getItem(STORE); } catch { /* storage blocked */ }
  return own?.trim() || session || (import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined)?.trim() || null;
}
export function setMapsKey(key: string): void {
  try { if (key.trim()) localStorage.setItem(STORE, key.trim()); else localStorage.removeItem(STORE); } catch { /* storage blocked */ }
  changed();
}

let lib: { key: string; loading: Promise<google.maps.StreetViewLibrary> } | null = null;
/** Google reports a refused key only through this global callback, possibly after the panorama was created. */
const refused = new Set<() => void>();
export function onKeyRefused(f: () => void): () => void { if (bad) f(); refused.add(f); return () => { refused.delete(f); }; }

/** The API can be configured once per page; a changed key takes effect after a reload. */
export function loadStreetView(): Promise<google.maps.StreetViewLibrary> {
  if (lib) return lib.loading;
  const key = getMapsKey();
  if (!key) return Promise.reject(new Error('No Google Maps key'));
  (window as Window & { gm_authFailure?: () => void }).gm_authFailure = () => { bad = true; refused.forEach((f) => f()); changed(); };
  setOptions({ key, v: 'weekly' });
  lib = { key, loading: importLibrary('streetView') };
  lib.loading.catch(() => { lib = null; });
  return lib.loading;
}

export type PanoResolver = (near: LngLat) => Promise<{ pano: string; at: LngLat } | null>;

/** For local play: finds a panorama near a point, or undefined when there is no usable key. */
export function googlePanoResolver(): PanoResolver | undefined {
  if (!streetViewReady()) return undefined;
  return async ([lng, lat]) => {
    if (bad) return null;
    const { StreetViewService } = await loadStreetView();
    const service = new StreetViewService();
    // Official Google outdoor coverage first; user photospheres cannot be walked and are often indoors.
    for (const [sources, radius] of [[['google', 'outdoor'], 5_000], [['google', 'outdoor'], 50_000], [['outdoor'], 50_000]] as const) {
      try {
        const { data } = await service.getPanorama({ location: { lat, lng }, radius, sources: [...sources], preference: 'best' as google.maps.StreetViewPreference });
        const at = data.location?.latLng, pano = data.location?.pano;
        if (pano && at) return { pano, at: [at.lng(), at.lat()] };
      } catch { /* nothing within this radius */ }
    }
    return null;
  };
}
