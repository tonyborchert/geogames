/** localStorage that never throws: blocked storage falls back to memory, corrupt or unexpected values to the default. */
const memory = new Map<string, string>();
const key = (k: string) => `geogames.${k}`;

export function read<T>(k: string, fallback: T, ok: (v: unknown) => boolean = () => true): T {
  let raw: string | null | undefined = memory.get(k);
  if (raw === undefined) try { raw = localStorage.getItem(key(k)); } catch { /* blocked */ }
  if (raw == null) return fallback;
  try {
    const v: unknown = JSON.parse(raw);
    return ok(v) ? (v as T) : fallback;
  } catch { return fallback; }
}

/** Returns false when the value only lives until the tab closes. */
export function write(k: string, v: unknown): boolean {
  const raw = JSON.stringify(v);
  try { localStorage.setItem(key(k), raw); memory.delete(k); return true; } catch { memory.set(k, raw); return false; }
}
