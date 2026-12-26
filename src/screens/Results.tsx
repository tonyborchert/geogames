import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SessionView } from '@shared/types.ts';
import { Icon } from '../ui/icons.tsx';
import { MiniGlobe } from '../ui/MiniGlobe.tsx';
import { recordRun, runOf, shortLine } from '../ui/setup.ts';

export function Results({ view, actions }: { view: SessionView; actions: ReactNode }) {
  const { config, players, learn } = view;
  const run = runOf(view);
  const [before] = useState(() => (run ? recordRun(config, run.value) : null));
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.title = 'Results · GeoGames'; h.current?.focus(); }, []);
  const versus = config.mode === 'versus' && players.length > 1;
  const ranked = [...players].sort((a, b) => b.score - a.score);
  const place = (score: number) => 1 + ranked.filter((p) => p.score > score).length;
  const winners = ranked.filter((p) => p.score === ranked[0]?.score);
  const team = players.reduce((n, p) => Math.max(n, p.correct), 0);
  const title = versus ? (winners.length > 1 ? 'A draw' : `${winners[0]!.name} wins`)
    : { survival: (view.energy?.value ?? 0) > 0 ? 'Run ended' : 'Out of energy', casual: 'That was fun', versus: 'Run complete', learn: learn && learn.mastered >= learn.total ? 'All known' : 'Session over' }[config.mode];
  const newBest = run && run.value > (before ?? 0);
  return (
    <div className="page results">
      <MiniGlobe className="hero-globe" />
      <main className="stack narrow">
        <header>
          <h1 ref={h} tabIndex={-1}>{title}</h1>
          <p className="muted">{shortLine(config)}</p>
        </header>
        {versus ? (
          <ol className="podium">
            {ranked.map((p) => (
              <li key={p.id} className={`panel${place(p.score) === 1 ? ' first' : ''}`}>
                <span className="place num">{place(p.score)}</span><i className="dot" style={{ background: p.color }} />
                <span className="who">{p.name}{place(p.score) === 1 && p.score > 0 && <Icon name="crown" size={20} />}<small className="muted">{p.correct} correct{p.wins > 0 && `, best in ${p.wins} ${p.wins === 1 ? 'round' : 'rounds'}`}</small></span>
                <b className="num">{p.score.toLocaleString('en')}</b>
              </li>
            ))}
          </ol>
        ) : (
          <section className="panel score">
            {learn ? <p className="score-big"><b className="num">{learn.mastered}</b><span>of <span className="num">{learn.total}</span> known</span></p>
              : run && <p className="score-big"><b className="num">{run.value.toLocaleString('en')}</b><span>{run.label}</span></p>}
            {run && <p className="score-best">{newBest ? <><Icon name="crown" size={18} />{before === null ? 'First run with this setup' : <>New best, up from <span className="num">{before.toLocaleString('en')}</span></>}</> : <>Best with this setup: <span className="num">{(before ?? run.value).toLocaleString('en')}</span></>}</p>}
            <dl className="facts">
              {config.mode !== 'survival' && <div><dt>Correct</dt><dd className="num">{team}</dd></div>}
              {config.mode === 'survival' && <div><dt>Rounds</dt><dd className="num">{view.round}</dd></div>}
              {config.mode !== 'casual' && <div><dt>Longest streak</dt><dd className="num">{view.bestStreak}</dd></div>}
              {config.mode !== 'versus' && <div><dt>Points</dt><dd className="num">{Math.max(0, ...players.map((p) => p.score)).toLocaleString('en')}</dd></div>}
            </dl>
          </section>
        )}
        {learn && <section><h2 className="section">Missed at least once</h2>
          {learn.missed.length ? <ul className="missed">{learn.missed.map((m) => <li key={m}>{m}</li>)}</ul> : <p className="muted">Nothing. Every answer was right the first time.</p>}</section>}
        <div className="result-go">{actions}</div>
      </main>
    </div>
  );
}
