import type { AnswerResult, Verdict } from '@shared/types.ts';
import { Icon } from './icons.tsx';

/** How an answer went. Right is the normal case and has no sign, everything else has one, so that nobody needs the colours. Red and the cross only stand for a miss. */
export const VERDICTS: Record<Verdict, { word: string; tone: 'gold' | 'good' | 'fair' | 'bad'; icon: 'star' | 'near' | 'close' | null }> = {
  perfect: { word: 'Perfect', tone: 'gold', icon: 'star' },
  good: { word: 'Right', tone: 'good', icon: null },
  fair: { word: 'Close', tone: 'fair', icon: 'near' },
  miss: { word: 'Wrong', tone: 'bad', icon: 'close' },
};
export const verdictOf = (r: Pick<AnswerResult, 'verdict' | 'correct'>): Verdict => r.verdict ?? (r.correct ? 'good' : 'miss');

/** The badge of an answer, everywhere the same. `big` for the headline of the question card, `decorative` where the word stands beside it. */
export const VerdictBadge = ({ of, big, decorative }: { of: Verdict; big?: boolean; decorative?: boolean }) => {
  const { word, tone, icon } = VERDICTS[of];
  if (!icon) return decorative ? null : <span className="sr-only">{word}</span>;
  return <span className={`badge ${tone}${big ? ' big' : ''}`} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': word })}><Icon name={icon} size={big ? 20 : 16} /></span>;
};
