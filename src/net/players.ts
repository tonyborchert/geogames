/** Names and colours for players; used by local play and by the server, so no DOM here. */
export const PLAYER_COLORS = [
  '#ffc629', '#4fa8d8', '#e8583a', '#3ecf8e', '#c58af9', '#ff9d5c', '#7fe0e6', '#f48fb1',
  '#b5d334', '#9fa8ff', '#d9a066', '#f3efe4', '#5fb7a5', '#ff7a90', '#c9b458', '#8fb8d0',
] as const;

export const MAX_NAME = 24;

/** First free colour, so a colour is unique while there are at most 16 players. */
export const pickColor = (taken: string[]): string =>
  PLAYER_COLORS.find((c) => !taken.includes(c)) ?? PLAYER_COLORS[taken.length % PLAYER_COLORS.length]!;

/** Drops control, zero-width and direction-changing characters, collapses spaces and limits the length. */
export function cleanName(raw: string, fallback = 'Player'): string {
  const s = raw.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, MAX_NAME).join('').trim() || fallback;
}

/** "Anna" → "Anna 2" when somebody already uses it. */
export function uniqueName(name: string, taken: string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let out = name;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${name} ${i}`;
  return out;
}
