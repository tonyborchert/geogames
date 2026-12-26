import type { MinigameId } from '../types.ts';
import type { GameDef } from './common.ts';
import { capitalName, flagName, outlineName, territoryClick, territoryName } from './names.ts';
import { cityLocate, lineCity, streetview } from './places.ts';
import { cityPath, countryPath } from './routes.ts';
import { statGuess, statMatch } from './stats.ts';

export const GAMES: Record<MinigameId, GameDef> = {
  'streetview': streetview, 'flag-name': flagName, 'territory-name': territoryName, 'outline-name': outlineName, 'capital-name': capitalName,
  'city-locate': cityLocate, 'line-city': lineCity, 'territory-click': territoryClick, 'country-path': countryPath,
  'city-path': cityPath, 'stat-guess': statGuess, 'stat-match': statMatch,
};
