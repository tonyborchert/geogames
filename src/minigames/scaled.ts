import type { Scale } from '@shared/games/stats';
import { parseNumber } from './number.ts';

/**
 * A figure typed into a field that already stands for thousands, millions or billions. `plain`: read in that scale, as "84" beside "million".
 * Whoever types it out ("84000000") or names the size ("84m", "1.4 billion") is understood as well.
 */
export function readScaled(text: string, scale: Scale, decimals = 0): { value: number; plain: boolean } | null {
  const read = parseNumber(text, { decimals: Math.max(decimals, scale > 1 ? 2 : 0) });
  if (!read) return null;
  const digits = parseNumber(text.replace(/[^\d.,'’\s]/g, ''), { decimals: 2 });
  if (!digits || digits.value !== read.value) return { value: read.value, plain: false };
  // "1,400" beside "million" is 1.4 million, as nobody counts more than 999 of them.
  const n = scale > 1 && read.alternative !== undefined ? Math.min(read.value, read.alternative) : read.value;
  // Four digits and more: whichever reading lies closer to 1 to 999 of this scale.
  const out = n >= 1000 && n * n >= 1000 * scale;
  return { value: out ? n : n * scale, plain: !out };
}
