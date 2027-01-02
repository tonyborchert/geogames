import { useEffect, type RefObject } from 'react';
import type { LngLat, Question, SessionView, Solution, Territory } from '@shared/types';
import { verdictOf } from '../ui/Verdict.tsx';
import { fly, middleOf, type Spot } from '../ui/sparks.ts';
import type { Globe } from '../map/globe.ts';
import { bestOf } from './kit.tsx';

/** Where on earth the answer lies, and the land that belongs to it. Match up has no single place. */
function placeOf(q: Question, s: Solution, byId: Map<string, Territory>): { at: LngLat | null; ids: string[] } {
  const land = (id: string) => ({ at: byId.get(id)?.center ?? null, ids: [id] });
  switch (s.type) {
    case 'point': case 'city': return { at: s.at, ids: [] };
    case 'territory': return land(s.id);
    case 'number': return q.game === 'stat-guess' ? land(q.territoryId) : { at: null, ids: [] };
    case 'line': return { at: s.example?.at ?? null, ids: [] };
    // The way lights up by itself (`chain` in globe.ts).
    case 'path': return { at: s.line?.[Math.floor(s.line.length / 2)] ?? byId.get(s.ids[Math.floor(s.ids.length / 2)] ?? '')?.center ?? null, ids: [] };
    case 'match': return { at: null, ids: Object.values(s.assign) };
  }
}

/** The globe answers to right and wrong, and what was won flies from the place on earth to where it counts. */
export function useEffects({ globe, view, meId, byId, named, stage }: {
  globe: Globe | null; view: SessionView; meId: string; byId?: Map<string, Territory>; /** The place named last in a path game. */ named: RefObject<string | undefined>; stage: RefObject<HTMLElement | null>;
}): void {
  const { question: q, reveal, last, energy, phase } = view;
  const game = () => stage.current?.closest('.game');
  /** The tip of the energy bar, or the score. */
  const goal = () => middleOf(game()?.querySelector('.bar-gain:not([hidden])') ?? game()?.querySelector('.hud-count'));
  const onScreen = (at: LngLat | null): Spot | null => {
    const p = at && globe?.screenAt(at), box = stage.current?.getBoundingClientRect();
    return p && box ? { x: box.left + p.x, y: box.top + p.y } : middleOf(game()?.querySelector('.gg-card'));
  };

  const shown = phase === 'reveal' && q ? q.id : null;
  useEffect(() => {
    if (!shown || !globe || !q || !reveal || !byId) return;
    const own = reveal.results[meId], survival = !!energy;
    const verdict = survival && last ? verdictOf(last) : bestOf(own ? [own] : Object.values(reveal.results)) ?? 'miss', speed = (survival ? last?.speed : own?.speed) ?? 0;
    const { at, ids } = placeOf(q, reveal.solution, byId);
    globe.react(verdict, at, ids);
    const won = survival ? (last?.delta ?? 0) > 0.5 : view.config.mode === 'versus' && (own?.points ?? 0) > 0, into = game();
    if (!won || !into) return;
    return fly({ from: () => onScreen(at), to: goal, count: verdict === 'fair' ? 5 : Math.round(10 + 8 * speed), ms: (view.revealMs ?? 1600) * 0.55, paint: verdict === 'perfect' || speed >= 0.5 ? '--gold' : verdict === 'fair' ? '--accent' : '--good', into });
    // Once for each solution.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, globe, !!byId]);

  const step = energy?.step?.n ?? 0;
  useEffect(() => {
    const t = named.current && byId?.get(named.current), into = game();
    if (!step || !globe || !t || !into) return;
    globe.nudge(t.id);
    return fly({ from: () => onScreen(t.center), to: goal, count: 6, ms: 260, paint: '--good', into });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, globe]);
}
