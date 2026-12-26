import type { Answer } from './types.ts';
import { normalizeLng } from './geo.ts';

export const MAX_TEXT = 100;
export const MAX_PATH = 60;
const MAX_ROWS = 20;

const isId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64 && !(x in {});

/** Sanitised copy of an untrusted answer, or null if malformed. Never throws. Whether ids exist is checked by the game. */
export function parseAnswer(input: unknown): Answer | null {
  try {
    if (typeof input !== 'object' || input === null) return null;
    const a = input as Record<string, unknown>;
    switch (a.type) {
      case 'skip': return a.failed === true ? { type: 'skip', failed: true } : { type: 'skip' };
      case 'point': {
        if (!Array.isArray(a.at) || a.at.length !== 2) return null;
        const [lng, lat] = a.at as unknown[];
        if (typeof lng !== 'number' || typeof lat !== 'number' || !(Math.abs(lng) <= 3600) || !(Math.abs(lat) <= 90)) return null;
        return { type: 'point', at: [normalizeLng(lng), lat] };
      }
      case 'text':
        return typeof a.text === 'string' && a.text.length <= MAX_TEXT && a.text.trim() ? { type: 'text', text: a.text.trim() } : null;
      case 'territory': case 'city':
        return isId(a.id) ? { type: a.type, id: a.id } : null;
      case 'path':
        return Array.isArray(a.ids) && a.ids.length <= MAX_PATH && a.ids.every(isId) ? { type: 'path', ids: [...new Set(a.ids as string[])] } : null;
      case 'number':
        return typeof a.value === 'number' && Number.isFinite(a.value) ? { type: 'number', value: a.value } : null;
      case 'match': {
        if (typeof a.assign !== 'object' || a.assign === null || Array.isArray(a.assign)) return null;
        const entries = Object.entries(a.assign);
        if (entries.length > MAX_ROWS || !entries.every(([k, v]) => isId(k) && isId(v))) return null;
        return { type: 'match', assign: Object.fromEntries(entries) as Record<string, string> };
      }
      default: return null;
    }
  } catch {
    return null;
  }
}
