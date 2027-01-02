import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AnswerResult, SessionView } from '@shared/types.ts';
import { CountUp } from '../ui/CountUp.tsx';
import { EnergyBar } from '../ui/EnergyBar.tsx';
import { animate, play, reducedMotion } from '../ui/feel.ts';
import { Icon } from '../ui/icons.tsx';
import { HomeButton } from '../ui/Page.tsx';
import { VerdictBadge, VERDICTS, verdictOf } from '../ui/Verdict.tsx';

/** What a round adds to the score; it depends on the minigame, not only on the answer. */
export const pointsOf = (r: AnswerResult) => r.points ?? Math.round(r.score * 1000);

/** The top of every game screen: Home, one bar, one count. */
export const HudFrame = ({ onHome, children }: { onHome?(): void; children?: ReactNode }) =>
  <header className="hud"><div className="hud-row"><HomeButton ask={onHome} />{children}</div></header>;

/** The bar for time and progress, 0..1; it looks like the energy bar. */
export function Bar({ value, tone = 'accent', badge, label, role = 'progressbar', ms }: { value: number; /** Takes this long to get to its value. */ ms?: number; tone?: 'accent' | 'good' | 'low'; badge?: ReactNode; label: string; role?: 'progressbar' | 'timer' }) {
  const x = Math.min(1, Math.max(0, value));
  return (
    <div className="bar-box">
      <div className="bar" data-level={tone} role={role} aria-label={label} {...(role === 'progressbar' && { 'aria-valuenow': Math.round(x * 100) })}><span className="bar-fill" style={{ transform: `translateX(${(x - 1) * 100}%)`, ...(ms && { transition: `transform ${ms}ms cubic-bezier(.3, 0, .3, 1)` }) }} /></div>
      {badge !== undefined && <b className="bar-badge num" aria-hidden="true">{badge}</b>}
    </div>
  );
}

/** Counts a server- or session-side value down between two views. */
function useElapsed(viewTime: number, running: boolean): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [running]);
  return running ? Math.max(0, performance.now() - viewTime) : 0;
}

interface HudProps { view: SessionView; viewTime: number; meId: string; hotseat: boolean; paused: boolean; onHome(): void; showPlayers: boolean; onPlayers(): void }

export function Hud({ view, viewTime, meId, hotseat, paused, onHome, showPlayers, onPlayers }: HudProps) {
  const { energy, last, learn, totalRounds } = view, versus = view.config.mode === 'versus';
  const asking = view.phase === 'question' && !paused;
  const me = view.players.find((p) => p.id === meId), many = view.players.length > 1;
  const round = Math.max(1, view.round);
  const rank = me ? 1 + view.players.filter((p) => p.score > me.score).length : 0;

  const bar = energy ? <EnergyBar value={energy.value} max={energy.max} drainPerSec={view.phase === 'question' ? energy.drainPerSec : 0} since={viewTime} boost={energy.boost} last={last} step={energy.step} revealMs={view.revealMs} tone={last && !energy.step ? VERDICTS[verdictOf(last)].tone : 'good'} onBeat={(n) => play('beat', n)} onTick={(n) => play('tick', n)} />
    : learn ? <Bar tone="good" value={learn.mastered / learn.total} label="Progress" />
    : view.config.timeLimit !== null ? <Clock key={`${view.round}:${meId}`} msLeft={view.msLeft} since={viewTime} running={asking} revealMs={view.revealMs} />
    : <Bar value={(view.round - (view.phase === 'question' ? 1 : 0)) / (totalRounds ?? 1)} label="Progress" />;
  // The points run up while the plus is on its way: in survival along with the energy, in versus once they have flown over.
  const showing = view.revealMs ?? 1600;
  const count = energy ? <span className="hud-count num"><b><CountUp value={me?.score ?? 0} ms={showing * 0.7} /></b><span className="sr-only"> points</span></span>
    : versus && me && <span className="hud-count num"><b><CountUp value={me.score} ms={showing * 0.35} delay={showing * 0.32} /></b>{many && !hotseat && <small key={rank} className="pop">#{rank}</small>}</span>;
  return (
    <HudFrame onHome={onHome}>
      {bar}
      {learn ? <span className="hud-round num" aria-label={`Round ${round}`}><b>{learn.mastered}</b>/{learn.total}</span>
        : totalRounds && <span className="hud-round num" aria-label={`Round ${round} of ${totalRounds}`}><b>{round}</b>/{totalRounds}</span>}
      {!many ? count : (
        <button className="btn quiet hud-players" onMouseDown={(ev) => ev.preventDefault() /* a mouse click must not take the keyboard from the question */} aria-expanded={showPlayers} onClick={onPlayers} aria-label="Players">
          <span className="dots">{view.players.slice(0, 5).map((p) => <i key={p.id} className={`dot${(view.phase === 'reveal' ? p.ready : p.answered) ? ' done' : ''}${p.connected ? '' : ' away'}`} style={{ background: p.color }} />)}</span>
          {hotseat ? asking && me && <b className="turn-name">{me.name}</b> : count}
        </button>
      )}
      {many && showPlayers && <Standings view={view} meId={hotseat ? '' : meId} />}
    </HudFrame>
  );
}

/** During the solution the time that was left runs out of the bar, into the points. */
function Clock({ msLeft, since, running, revealMs }: { msLeft: number | null; since: number; running: boolean; revealMs?: number }) {
  const elapsed = useElapsed(since, running && msLeft !== null);
  const left = msLeft === null ? null : Math.max(0, msLeft - elapsed);
  // The longest time seen in a question is its full time; the contract carries no total.
  const seen = useRef({ full: 0, left: 0 });
  if (left !== null) seen.current = { full: Math.max(seen.current.full, left), left };
  const { full, left: rest } = seen.current, secs = left === null ? null : Math.ceil(left / 1000), low = secs !== null && secs <= 5;
  return <>
    <Bar role="timer" tone={low ? 'low' : 'accent'} value={revealMs ? 0 : full ? rest / full : 1} ms={revealMs && revealMs * 0.6} label={secs === null ? 'Time' : `${secs} seconds left`} badge={running && secs !== null ? secs : undefined} />
    <span className="sr-only" aria-live="polite">{running && secs !== null && secs <= 10 && secs > 0 ? '10 seconds left' : ''}</span>
  </>;
}

/**
 * Versus: what the answer brought pops up beside the headline in the colour of the verdict, quickness with a flash, and flies to the score.
 * In survival the plus rides on the energy bar instead.
 */
export function Gain({ result, ms }: { result: AnswerResult; /** How long the solution shows. */ ms: number }) {
  const el = useRef<HTMLElement>(null), points = pointsOf(result), bonus = result.bonus ?? 0;
  useEffect(() => {
    const chip = el.current!, game = chip.closest('.game')!, card = game.querySelector('.gg-card')?.getBoundingClientRect();
    const to = game.querySelector('.hud-count')?.getBoundingClientRect();
    const { width: w, height: h } = chip.getBoundingClientRect(), right = card ? card.right + 14 + w < innerWidth : false;
    const x = right ? card!.right + 14 : (innerWidth - w) / 2, y = right ? card!.top + 6 : (card?.bottom ?? 80) + 12;
    chip.style.translate = `${x}px ${y}px`;
    if (!to || reducedMotion()) return;
    const by = [Math.max(to.left, Math.min(innerWidth - w - 4, to.left + to.width * 0.5 - w / 2)) - x, to.top + to.height / 2 - h / 2 - y] as const, there = `translate(${by[0]}px, ${by[1]}px)`;
    animate(chip, [
      { transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.2)', opacity: 1, offset: 0.1 }, { transform: 'none', offset: 0.16 }, { transform: 'none', opacity: 1, offset: 0.55, easing: 'ease-in' },
      // Where it has to cross the headline, it lets the answer shine through.
      { transform: `translate(${by[0] / 2}px, ${by[1] / 2}px) scale(.8)`, opacity: right ? 1 : 0.1, offset: 0.68, easing: 'ease-out' },
      { transform: `${there} scale(.6)`, opacity: 1, offset: 0.8 }, { transform: `${there} scale(.4)`, opacity: 0 },
    ], { duration: ms * 0.5, fill: 'forwards' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <b ref={el} className={`gain num ${VERDICTS[verdictOf(result)].tone}`} aria-hidden="true">+{points.toLocaleString('en')}{bonus > 0 && <span className="gain-bolt"><Icon name="survival" size={22} /></span>}</b>;
}

function Standings({ view, meId }: { view: SessionView; meId: string }) {
  const versus = view.config.mode === 'versus';
  const rows = versus ? [...view.players].sort((a, b) => b.score - a.score) : view.players;
  return (
    <ul className="standings panel">
      {rows.map((p) => {
        const r = view.reveal?.results[p.id];
        return (
          <li key={p.id} className={p.connected ? '' : 'away'}>
            <i className="dot" style={{ background: p.color }} /><span className="who">{p.name}{p.id === meId && <small> you</small>}</span>
            <span className="muted num">{!p.connected ? <Icon name="offline" size={16} /> : r ? <>{versus && `+${pointsOf(r).toLocaleString('en')}`}<VerdictBadge of={verdictOf(r)} /></> : p.answered && <Icon name="check" size={16} />}</span>
            {versus && <b className="num"><CountUp value={p.score} /></b>}
          </li>
        );
      })}
    </ul>
  );
}
