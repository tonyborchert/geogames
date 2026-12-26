/** Web storage that never throws: it can be blocked (private mode, sandboxed frames) or full. */
const wrap = (get: () => Storage) => ({
  get(key: string): string | null { try { return get().getItem(key); } catch { return null; } },
  set(key: string, value: string | null): void {
    try { if (value === null) get().removeItem(key); else get().setItem(key, value); } catch { /* not saved */ }
  },
});
export const local = wrap(() => localStorage);
export const session = wrap(() => sessionStorage);
