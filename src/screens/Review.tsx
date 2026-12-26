import { Suspense, useEffect, useRef, useState } from 'react';
import type { GameData } from '@shared/data.ts';
import type { Question, Reveal, SessionView } from '@shared/types.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { Icon } from '../ui/icons.tsx';
import { MinigameStage, StageBoundary } from './stage.tsx';

type Item = NonNullable<SessionView['history']>[number];

/** The right answer in a few words. `name` finds a territory's name; routes carry only ids. */
export function answerLabel(q: Question, { solution: s }: Reveal, name: (id: string) => string): string {
  if (s.type === 'territory' || s.type === 'city') return s.name;
  switch (q.game) {
    case 'city-locate': return q.cityName;
    case 'line-city': return s.type === 'line' && s.example ? s.example.name : q.originName;
    case 'country-path': return `${name(q.from)} – ${name(q.to)}`;
    case 'city-path': return `${q.from.name} – ${q.to.name}`;
    case 'stat-guess': return `${q.territoryName}: ${s.type === 'number' ? s.value.toLocaleString('en', { maximumFractionDigits: q.stat.decimals }) : ''} ${q.stat.unit}`.trim();
    case 'stat-match': return q.options.map((o) => o.label).join(', ');
    default: return s.type === 'point' && s.label ? s.label : MINIGAMES[q.game].name;
  }
}
/** Teams share one result: right when anybody was. */
const wasRight = (i: Item) => Object.values(i.reveal.results).some((r) => r.correct);

export function ReviewList({ view, history: items, data, meId }: { view: SessionView; history: Item[]; data: GameData; meId: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const needsNames = items.some((i) => i.question.game === 'country-path');
  useEffect(() => {
    if (!needsNames) return;
    const countries = [...new Set(items.flatMap(({ question: q }) => (q.game === 'country-path' && q.from.includes('-') ? [q.regionId] : [])))];
    void Promise.all([data.world(), ...countries.map((c) => data.sub(c))]).then(([w, ...subs]) => setNames(new Map([...w.countries, ...subs.flatMap((s) => s.territories)].map((t) => [t.id, t.name])))).catch(() => {});
  }, [needsNames, items, data]);
  const label = (i: Item) => answerLabel(i.question, i.reveal, (id) => names.get(id) ?? id);
  // An entry of its own in the history, so that Back closes the globe and not the results.
  const show = (n: number) => { history.pushState({ review: true }, ''); setOpen(n); };
  useEffect(() => {
    const back = () => setOpen(null);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  return (
    <section className="review" aria-label="Review">
      <ol className="review-list">
        {items.map((i, n) => {
          const right = wasRight(i);
          return (
            <li key={n}>
              <button className={right ? 'right' : 'wrong'} onClick={() => show(n)} aria-label={`${n + 1}. ${MINIGAMES[i.question.game].name}: ${label(i)}, ${right ? 'right' : 'wrong'}`}>
                <Icon name={i.question.game} size={24} /><span>{label(i)}</span><i className="review-mark"><Icon name={right ? 'check' : 'close'} size={16} /></i>
              </button>
            </li>
          );
        })}
      </ol>
      {open !== null && <ReviewGlobe view={view} items={items} data={data} meId={meId} at={open} onMove={setOpen} />}
    </section>
  );
}

function ReviewGlobe({ view, items, data, meId, at, onMove }: { view: SessionView; items: Item[]; data: GameData; meId: string; at: number; onMove(n: number): void }) {
  const item = items[at]!, right = wasRight(item), box = useRef<HTMLDivElement>(null);
  const move = (by: number) => { if (items[at + by]) onMove(at + by); };
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') history.back(); else if (e.key === 'ArrowLeft') move(-1); else if (e.key === 'ArrowRight') move(1); else return;
      e.preventDefault(); e.stopPropagation();
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  });
  const { energy: _e, last: _l, history: _h, ...rest } = view;
  const shown: SessionView = { ...rest, phase: 'reveal', question: item.question, reveal: item.reveal, msLeft: null, round: at + 1 };
  return (
    <div ref={box} className="game review-globe" role="dialog" aria-modal="true" aria-label={`Question ${at + 1} of ${items.length}`} tabIndex={-1}>
      <div className="stage"><StageBoundary><Suspense fallback={null}><MinigameStage view={shown} meId={meId} data={data} onSubmit={() => {}} /></Suspense></StageBoundary></div>
      <header className="hud"><div className="hud-row">
        <button className="btn quiet square hud-leave" onClick={() => history.back()} aria-label="Close"><Icon name="close" size={20} /></button>
        <span className="hud-round num"><b>{at + 1}</b>/{items.length}</span>
        <span className="hud-mid"><span className={`verdict ${right ? 'good' : 'bad'}`}><Icon name={right ? 'check' : 'close'} size={18} />{right ? 'Correct' : 'Missed'}</span></span>
      </div></header>
      <div className="hud-go">
        <button className="btn square" aria-label="Previous" disabled={!at} onClick={() => move(-1)}><Icon name="back" /></button>
        <button className="btn square" aria-label="Next" disabled={at === items.length - 1} onClick={() => move(1)}><Icon name="next" /></button>
      </div>
    </div>
  );
}
