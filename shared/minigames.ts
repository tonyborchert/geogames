import type { MinigameId, MinigameMeta, Region } from './types.ts';

const ALL: Region['kind'][] = ['world', 'area', 'country'];
/** Need the rest of the planet: a 10,000 km line, or a route between countries. */
const WIDE: Region['kind'][] = ['world', 'area'];

const meta = (id: MinigameId, name: string, blurb: string, seconds: number, regionKinds = ALL): MinigameMeta =>
  ({ id, name, blurb, seconds, regionKinds });

export const MINIGAMES: Record<MinigameId, MinigameMeta> = {
  'streetview': meta('streetview', 'Where am I?', 'You are dropped somewhere. Look around, then click the globe as close as you can.', 90),
  'flag-name': meta('flag-name', 'Flags', 'See a flag, name the place it belongs to.', 20),
  'territory-name': meta('territory-name', 'Name the shape', 'One place lights up on the globe. What is it called?', 20),
  'capital-name': meta('capital-name', 'Capitals', 'A capital is marked. Name the city.', 25),
  'city-locate': meta('city-locate', 'Pin the city', 'Read a city name and click as close to it as you can.', 25),
  'line-city': meta('line-city', 'On the line', 'A line runs a quarter of the way around the Earth. Name a city as close to it as possible.', 45, WIDE),
  'territory-click': meta('territory-click', 'Find it', 'Read a name and click the right place.', 15),
  'country-path': meta('country-path', 'Border hop', 'Connect two places over land by naming as few in between as you can.', 120),
  'city-path': meta('city-path', 'Shortest trip', 'Link two cities through neighbouring countries on the shortest route.', 120, WIDE),
  'stat-guess': meta('stat-guess', 'Guess the figure', 'Population, area, income and more: how close can you get?', 30),
  'stat-match': meta('stat-match', 'Match the stats', 'A table of figures without names. Which row is which place?', 75),
};
