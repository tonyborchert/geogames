import { MINIGAME_IDS, type MinigameId, type Tier } from './types.ts';
import { LEARN, PLAYABLE } from './playable.table.ts';

const lookup = (table: Record<string, number[][]>, regionId: string, game: MinigameId, tier: Tier): number => {
  const row = Object.hasOwn(table, regionId) ? table[regionId]! : [];
  return (row[tier - 1] ?? row[0])?.[MINIGAME_IDS.indexOf(game)] ?? 0;
};

/**
 * About how many different things a game can ask about in a region; 0 = cannot be played there and must not be offered.
 * Holds for every difficulty and option. Games without natural items (puzzles, tables, places) count up to about 30.
 * Tiers make no difference for a single country's subdivisions.
 */
export const itemCount = (regionId: string, game: MinigameId, tier: Tier): number => lookup(PLAYABLE, regionId, game, tier);

/** Exactly how many items a learn session of one region and one minigame has, at difficulty 1 and with `cities: 'capitals'`. */
export const learnCount = (regionId: string, game: MinigameId, tier: Tier): number => lookup(LEARN, regionId, game, tier);
