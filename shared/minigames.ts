import type { MinigameId, MinigameMeta, Region } from './types.ts';

const ALL: Region['kind'][] = ['world', 'area', 'country'];
/** Need the rest of the planet: a 10,000 km line, or a route between countries. */
const WIDE: Region['kind'][] = ['world', 'area'];

const meta = (id: MinigameId, name: string, blurb: string, seconds: number, regionKinds = ALL): MinigameMeta =>
  ({ id, name, blurb, seconds, regionKinds });

export const MINIGAMES: Record<MinigameId, MinigameMeta> = {
  'streetview': meta('streetview', 'Where am I?', 'Find where you landed.', 90),
  'flag-name': meta('flag-name', 'Flags', 'Name the flag.', 20),
  'territory-name': meta('territory-name', 'Name the shape', 'Name the lit-up place.', 20),
  'outline-name': meta('outline-name', 'Outline', 'Name the outline.', 25),
  'capital-name': meta('capital-name', 'Capitals', 'Name the marked capital.', 25),
  'city-locate': meta('city-locate', 'Pin the city', 'Click the city.', 25),
  'line-city': meta('line-city', 'On the line', 'Name a city near the line.', 45, WIDE),
  'territory-click': meta('territory-click', 'Find it', 'Click the place.', 15),
  'country-path': meta('country-path', 'Border hop', 'Fewest places in between.', 120),
  'city-path': meta('city-path', 'Shortest trip', 'Shortest way over land.', 120, WIDE),
  'stat-guess': meta('stat-guess', 'Guess the figure', 'Get close to the number.', 30),
  'stat-match': meta('stat-match', 'Match the stats', 'Match figures to places.', 75),
};
