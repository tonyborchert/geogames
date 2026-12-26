import { OUTLINES } from './outlines.table.ts';

let levels: Map<string, 1 | 2 | 3> | null = null;

/** How hard a place is to tell by its bare outline: 1 easy … 3 hard, 0 = no usable outline. */
export function outlineLevel(id: string): 0 | 1 | 2 | 3 {
  levels ??= new Map(OUTLINES.flatMap((ids, i) => ids.split(' ').map(x => [x, (i + 1) as 1 | 2 | 3] as const)));
  return levels.get(id) ?? 0;
}
