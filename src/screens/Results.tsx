import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameData } from '@shared/data.ts';
import type { SessionView } from '@shared/types.ts';
import { useEnter } from '../ui/app.ts';
import { Burst } from '../ui/Burst.tsx';
import { CountUp } from '../ui/CountUp.tsx';
import { play } from '../ui/feel.ts';
import { Icon } from '../ui/icons.tsx';
import { MiniGlobe } from '../ui/MiniGlobe.tsx';
import { recordRun, runOf } from '../ui/setup.ts';
import { ReviewList } from './Review.tsx';

export function Results({ view, data, meId, again, actions }: { view: SessionView; data: GameData; meId: string; again?(): void; actions: ReactNode }) {
  const { config, players, learn, history } = view;
  const run = runOf(view);
  const [before] = useState(() => (run ? recordRun(config, run.value) : null));
  const h = useRef<HTMLHeadingElement>(null);
  const versus = config.mode === 'versus' && players.length > 1;
  const ranked = [...players].sort((a, b) => b.score - a.score);
  const place = (score: number) => 1 + ranked.filter((p) => p.score > score).length;
  const winners = ranked.filter((p) => p.score === ranked[0]?.score);
  const complete = !!learn && learn.mastered >= learn.total;
  const best = Math.max(before ?? 0, run?.value ?? 0);
  const newBest = !versus && !!run && run.value > (before ?? 0);
  const title = versus ? (winners.length > 1 ? 'Draw' : `${winners[0]!.name} wins`) : learn ? (complete ? 'All known' : 'Saved') : newBest ? 'New best' : config.mode === 'survival' ? 'Out of energy' : 'Finished';
  useEffect(() => {
    document.title = 'Results · GeoGames'; h.current?.focus();
    if (newBest || complete) play('record'); else if (versus) play('win');
    // Once, when the results appear.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEnter(again ?? null);
  return (
    <div className="page results">
      <MiniGlobe className="hero-globe" />
      <main className="stack narrow">
        <header>
          <h1 ref={h} tabIndex={-1} className={newBest || complete ? 'stamp' : ''}>{title}</h1>
        </header>
        {versus ? (
          <ol className="podium">
            {ranked.map((p) => (
              <li key={p.id} className={`panel${place(p.score) === 1 ? ' first' : ''}`}>
                {place(p.score) === 1 && winners.length === 1 && <Burst color={p.color} />}
                <span className="place num">{place(p.score)}</span><i className="dot" style={{ background: p.color }} />
                <span className="who">{p.name}{place(p.score) === 1 && p.score > 0 && <Icon name="crown" size={20} />}<small className="muted num"><Icon name="check" size={14} />{p.correct}</small></span>
                <b className="num"><CountUp from={0} value={p.score} ms={900} /></b>
              </li>
            ))}
          </ol>
        ) : (
          <section className={`panel score${newBest ? ' record' : ''}`}>
            {newBest && <span className="trophy" aria-hidden="true"><Burst /><Icon name="crown" size={36} /></span>}
            {learn ? <p className="score-big"><b className="num"><CountUp from={0} value={learn.mastered} /></b><span className="num">/ {learn.total}</span></p>
              : run && <p className="score-big"><b className="num"><CountUp from={0} value={run.value} ms={900} /></b><span>{run.label}</span></p>}
            {run && !newBest && best > 0 && <p className="score-best"><Icon name="crown" size={18} />Best <span className="num">{best.toLocaleString('en')}</span></p>}
          </section>
        )}
        <div className="result-go">{actions}</div>
        {learn && learn.missed.length > 0 && <section><h2 className="section">Missed</h2><ul className="missed">{learn.missed.map((m) => <li key={m}>{m}</li>)}</ul></section>}
        {history && history.length > 0 && <ReviewList view={view} history={history} data={data} meId={meId} />}
      </main>
    </div>
  );
}
