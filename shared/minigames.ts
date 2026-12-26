import type { GameConfig, MinigameId, MinigameMeta, Question, Region, Solution } from './types.ts';

const ALL: Region['kind'][] = ['world', 'area', 'country'];
/** Need the rest of the planet: a 10,000 km line, or a route between countries. */
const WIDE: Region['kind'][] = ['world', 'area'];

const meta = (id: MinigameId, level: MinigameMeta['level'], name: string, blurb: string, seconds: number, regionKinds = ALL): MinigameMeta =>
  ({ id, level, name, blurb, seconds, regionKinds });

export const MINIGAMES: Record<MinigameId, MinigameMeta> = {
  'streetview': meta('streetview', 3, 'Where am I?', 'Find where you landed.', 90),
  'flag-name': meta('flag-name', 1, 'Flags', 'Name the flag.', 20),
  'territory-name': meta('territory-name', 1, 'Name it', 'Name the lit-up place.', 20),
  'outline-name': meta('outline-name', 2, 'Outline', 'Name the outline.', 25),
  'capital-name': meta('capital-name', 2, 'Capitals', 'Name the marked capital.', 25),
  'city-locate': meta('city-locate', 2, 'Pin the city', 'Click the city.', 25),
  'line-city': meta('line-city', 3, 'On the line', 'Name a city near the line.', 45, WIDE),
  'territory-click': meta('territory-click', 1, 'Find it', 'Click the place.', 15),
  'country-path': meta('country-path', 3, 'Border hop', 'Fewest places in between.', 120),
  'city-path': meta('city-path', 3, 'Short trip', 'Shortest way over land.', 120, WIDE),
  'stat-guess': meta('stat-guess', 3, 'Figures', 'Get close to the number.', 30),
  'stat-match': meta('stat-match', 3, 'Match up', 'Match figures to places.', 75),
};

/**
 * How long a question usually takes someone who knows it, in seconds from appearing to the answer. The one measure for what is at stake:
 * the drain and the plus in survival, and the points in versus. Estimated: taking in the question 1 s, recognising 1-2 s, turning the
 * globe to a place 3 s, typing a name (some letters and a suggestion, or about ten letters on a phone) 3 s, picking one of four 1 s.
 * Apart from the number of countries on a trip it never depends on anything that would tell about the answer.
 */
export function usualSeconds(q: Pick<Question, 'game'> & { answerMode?: GameConfig['options']['answerMode']; optimal?: number; stats?: unknown[]; options?: unknown[] }, solution?: Solution): number {
  switch (q.game) {
    case 'territory-click': return 5;
    case 'flag-name': case 'territory-name': return q.answerMode === 'choice' ? 3.5 : 5.5;
    case 'outline-name': case 'capital-name': return q.answerMode === 'choice' ? 4 : 6;
    case 'city-locate': return 6;
    case 'stat-guess': return 9;
    case 'line-city': return 14;
    // Reading and weighing every figure, then placing every name: 16 s for three places and three statistics, 21 s for four places.
    case 'stat-match': { const places = q.options?.length ?? 3; return Math.round(1 + places + (4 / 3) * places * (q.stats?.length ?? 3)); }
    case 'country-path': return 8 + 5 * (q.optimal ?? 3);
    case 'streetview': return 25;
    case 'city-path': return 13 + 4.5 * (solution?.type === 'path' ? solution.ids.length : 3);
  }
}
