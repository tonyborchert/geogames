import { CORRECT_THRESHOLD, type MinigameId, type Solution, type Verdict } from './types.ts';
import { usualSeconds } from './minigames.ts';

/** Points for a perfect answer: in proportion to the time it usually takes, in round hundreds. */
export const fullPoints = (...of: Parameters<typeof usualSeconds>): number => 100 * Math.round((70 * usualSeconds(...of)) / 100);
/** Minigames where an answer can be nearly right. The others only know right and wrong. */
const GRADED = new Set<MinigameId>(['streetview', 'city-locate', 'line-city', 'country-path', 'city-path', 'stat-guess', 'stat-match']);
/** Scores in graded games: from here on as good as exact; from here on it wins energy; below this it was a wild guess and costs some. */
const PERFECT = 0.9, FAIR = 0.15, WILD = 0.08;

/** Every bit closer pays: 0.3 → 0.3, 0.5 → 0.5, 0.8 → 0.7, and a last jump up to 1 for near-perfect answers. */
const curve = (x: number) => (1.75 * x - 0.75 * x ** 2 + 0.4 * x ** 8) / 1.4;
/** In these games a good answer is hardly ever a perfect one, so in survival a perfect one wins this much more than the usual plus. */
const HARD_TO_HIT = new Set<MinigameId>(['streetview', 'city-locate', 'line-city', 'stat-guess']), BULLSEYE = 1.4;
/** Border hop and Short trip: every step closer wins its even share at once, see GameSession.progress. */
export const PATH_GAMES = new Set<MinigameId>(['country-path', 'city-path']);
/** How quick an answer was: 1 in half the usual time or less, 0.5 in the usual time, 0 from one and a half of it on. */
export const speedOf = (seconds: number, usual: number): number => Math.min(1, Math.max(0, 1.5 - seconds / usual));
/** The quickest right answer is worth this much more, in points and in energy. */
export const SPEED_BONUS = 0.5;
/** What a round adds to a player's score. */
export const pointsFor = (q: Parameters<typeof usualSeconds>[0], score: number, solution?: Solution): number => Math.round(fullPoints(q, solution) * (GRADED.has(q.game) ? curve(score) : score));

/** Survival: what the answer earns, as a share of the usual plus, or, below 0, of what a miss costs. Nothing for a weak answer; no jumps in graded games. */
export function energyShare(game: MinigameId, score: number): number {
  if (!GRADED.has(game)) return score >= CORRECT_THRESHOLD ? score : -1;
  if (score >= WILD && PATH_GAMES.has(game)) return score;
  return score < WILD ? score / WILD - 1 : (HARD_TO_HIT.has(game) ? BULLSEYE : 1) * curve(Math.max(0, score - FAIR) / (1 - FAIR));
}
/** How an answer is shown. Only a miss is red and ends the row of right answers. */
export function verdictOf(game: MinigameId, score: number): Verdict {
  if (GRADED.has(game) && score >= PERFECT) return 'perfect';
  return score >= CORRECT_THRESHOLD ? 'good' : GRADED.has(game) && score >= WILD ? 'fair' : 'miss';
}
