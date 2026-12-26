import { MINIGAME_IDS, type MinigameId, type Tier } from './types.ts';
import { PLAYABLE } from './playable.table.ts';

/**
 * About how many different things a game can ask about in a region; 0 = cannot be played there and must not be offered.
 * Holds for every difficulty and option. Games without natural items (puzzles, tables, places) count up to about 30.
 * Tiers make no difference for a single country's subdivisions.
 */
export function itemCount(regionId: string, game: MinigameId, tier: Tier): number {
  const row = Object.hasOwn(PLAYABLE, regionId) ? PLAYABLE[regionId]! : [];
  return (row[tier - 1] ?? row[0])?.[MINIGAME_IDS.indexOf(game)] ?? 0;
}
