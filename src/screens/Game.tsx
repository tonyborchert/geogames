import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameData } from '@shared/data.ts';
import type { GameClient, SessionView } from '@shared/types.ts';
import type { Turn } from '../net/local.ts';
import { Dialog } from '../ui/bits.tsx';
import { modeName } from '../ui/catalog.ts';
import { CountUp } from '../ui/CountUp.tsx';
import { EnergyBar } from '../ui/EnergyBar.tsx';
import { flyTo, play } from '../ui/feel.ts';
import { Icon } from '../ui/icons.tsx';
import { Results } from './Results.tsx';
import { MinigameStage, StageBoundary } from './stage.tsx';

/** A keypress or double click that ended the question must not also skip the solution, or answer the next question. */
const GUARD_MS = 350;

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

/**
 * In survival one question follows the other at once. For a moment after a question appears, keys and clicks still belong
 * to the one before; letters are let through, so that typing goes on without a break. A key that is held never answers.
 */
function useStrayInput(stage: { current: HTMLElement | null }, questionId: string | undefined, on: boolean): void {
  const since = useRef(0);
  useEffect(() => { since.current = performance.now(); }, [questionId]);
  useEffect(() => {
    if (!on) return;
    const fresh = () => performance.now() - since.current < GUARD_MS;
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as Element | null)?.matches?.('input, textarea');
      if (!(e.key === 'Enter' || (!typing && /^[\d ]$/.test(e.key)))) return;
      if (e.repeat || fresh()) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const click = (e: MouseEvent) => { if (fresh() && e.isTrusted && e.detail > 0) { e.preventDefault(); e.stopPropagation(); } };
    const el = stage.current;
    window.addEventListener('keydown', key, true);
    el?.addEventListener('click', click, true);
    return () => { window.removeEventListener('keydown', key, true); el?.removeEventListener('click', click, true); };
  }, [on, stage]);
}

export interface GameProps {
  client: GameClient & { readonly viewTime: number };
  view: SessionView;
  data: GameData;
  turn?: Turn | null;
  beginTurn?(): void;
  /** The host may end the game for everybody and see its results. */
  canFinish: boolean;
  reconnecting?: boolean;
  /** Stops the clock; only games on this device can, and survival never does. */
  pause?(on: boolean): void;
  paused?: boolean;
  /** The globe has drawn the first question. */
  onDrawn?(): void;
  /** Each increase opens the question whether to leave. */
  askQuit?: number;
  onQuit(): void;
  /** The main action of the results, also on Enter. */
  again?(): void;
  resultActions: ReactNode;
}

export function Game({ client, view, data, turn, beginTurn, canFinish, reconnecting, pause, paused = false, onDrawn, askQuit = 0, onQuit, again, resultActions }: GameProps) {
  const [leaving, setLeaving] = useState(false);
  const [away, setAway] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [showPlayers, setShowPlayers] = useState(false);
  // Pass and play has nobody's turn during the solution; staying with the last player keeps the stage from remounting.
  const lastTurn = useRef<string | null>(null);
  if (turn) lastTurn.current = turn.playerId;
  const hotseat = lastTurn.current !== null;
  const meId = turn === null && lastTurn.current ? lastTurn.current : client.meId;
  const me = view.players.find((p) => p.id === meId);
  const { mode, timeLimit } = view.config;
  const survival = mode === 'survival', finished = view.phase === 'finished';
  const revealAt = useRef(0), stage = useRef<HTMLDivElement>(null);
  const roundKey = `${view.round}:${view.phase}`;
  useEffect(() => {
    if (view.phase !== 'reveal') return;
    revealAt.current = performance.now();
    // The answer button that still has the focus is now disabled and would swallow Enter.
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.matches(':disabled')) el.blur();
  }, [roundKey, view.phase]);
  useEffect(() => { document.title = `${modeName(mode)} · GeoGames`; }, [mode]);
  useStrayInput(stage, view.question?.id, survival && !finished);

  const next = useCallback(() => { if (performance.now() - revealAt.current >= GUARD_MS) client.next(); }, [client]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.defaultPrevented || leaving || finished || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') { e.preventDefault(); setLeaving(true); return; }
      if (e.key !== 'Enter' || view.phase !== 'reveal') return;
      if ((e.target as Element | null)?.closest?.('button:not(:disabled, [aria-disabled=true]), a, dialog')) return; // the focused control handles its own Enter
      next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view.phase, leaving, finished, next]);
  useEffect(() => { if (askQuit) setLeaving(true); }, [askQuit]);
  useEffect(() => { if (finished) setLeaving(false); }, [finished]);

  // How it went, for the ears. The stage and the HUD show it.
  const result = view.reveal?.results[meId], shown = useRef('');
  useEffect(() => {
    const key = view.phase === 'reveal' ? roundKey : survival ? view.last?.questionId ?? '' : '';
    if (!key || key === shown.current) return;
    shown.current = key;
    const r = survival ? view.last : hotseat ? Object.values(view.reveal!.results).sort((a, b) => b.score - a.score)[0] : result;
    if (r) play(r.correct ? 'right' : r.score >= 0.1 ? 'close' : 'wrong', Math.max(1, view.streak));
  }, [view, roundKey, survival, hotseat, result]);
  const boost = view.energy?.boost.level ?? 0, boosted = useRef(boost);
  useEffect(() => { if (boost > boosted.current) play('boost', boost); boosted.current = boost; }, [boost]);

  const waitingTurn = turn?.waiting ?? false;
  const others = view.players.filter((p) => p.connected && p.id !== meId);
  const clocked = mode === 'versus' && timeLimit !== null;
  // From the config, not from msLeft, which is null while paused.
  const canPause = !!pause && clocked && !waitingTurn && (view.phase === 'question' || view.phase === 'loading');
  const shouldPause = canPause && (leaving || away);
  useEffect(() => { pause?.(shouldPause); }, [pause, shouldPause]);
  useEffect(() => {
    if (!canPause) return;
    const onHide = () => { if (document.visibilityState === 'hidden') { setAway(true); pause!(true); } };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [canPause, pause]);

  // Without a time limit one silent player would hold everybody up.
  const holding = !hotseat && !!client.skipWaiting && view.phase === 'question' && !clocked && !survival && !!me?.answered ? others.filter((p) => !p.answered) : [];
  const holdKey = holding.length ? roundKey : '';
  useEffect(() => {
    setStuck(false);
    if (!holdKey) return;
    const t = setTimeout(() => setStuck(true), 15_000);
    return () => clearTimeout(t);
  }, [holdKey]);

  // The list must not lie over the next question.
  const asked = view.phase === 'question' ? `${view.round}:${turn?.playerId}:${turn?.waiting}` : '';
  useEffect(() => { if (asked) setShowPlayers(false); }, [asked]);

  if (finished) return <Results view={view} data={data} meId={client.meId} again={again} actions={resultActions} />;

  const shared = others.length > 0 && !hotseat;
  return (
    <div className={`game is-${mode}${hotseat ? ' hotseat' : ''}`}>
      <div ref={stage} className="stage" inert={waitingTurn || paused || undefined}>
        <StageBoundary>
          <Suspense fallback={null}>
            <MinigameStage view={view} meId={meId} data={data} onSubmit={client.submit} viewTime={client.viewTime} onDrawn={onDrawn} paused={!survival && (waitingTurn || paused)} />
          </Suspense>
        </StageBoundary>
      </div>
      {survival && view.last && <div key={view.last.questionId} className={`edge ${view.last.correct ? 'good' : 'bad'}`} aria-hidden="true" />}
      {mode === 'versus' && view.phase === 'question' && !waitingTurn && !hotseat && (view.round === 1 || view.round === view.totalRounds) && (
        <p key={view.round} className="round-intro" aria-hidden="true">{view.round === view.totalRounds ? 'Last round' : 'Round 1'}</p>
      )}

      <Hud view={view} viewTime={client.viewTime} meId={meId} hotseat={hotseat} paused={waitingTurn || paused} onLeave={() => setLeaving(true)} showPlayers={showPlayers} onPlayers={() => setShowPlayers((v) => !v)} />

      {!waitingTurn && (view.phase === 'question' || view.phase === 'reveal') && (
        <div className="hud-go">
          {view.phase === 'reveal'
            ? me?.ready && shared ? <WaitChip n={others.filter((p) => !p.ready).length} /> : <button className="btn primary" onClick={next}>Next<Icon name="next" size={18} /></button>
            : !me?.answered && <button className="btn" onClick={() => client.submit({ type: 'skip' })}>Skip</button>}
        </div>
      )}

      {/* The stage announces the verdict; this adds what it only draws. */}
      <p className="sr-only" aria-live="polite">{survival ? view.last && (view.last.correct ? 'Right' : 'Wrong') : result && `${solutionText(view)}${mode === 'learn' ? '' : ` ${Math.round(result.score * 1000)} points.`}`}</p>
      {reconnecting && <p className="notice lost" role="alert"><Icon name="offline" size={18} />Reconnecting…</p>}

      {waitingTurn && turn && <Handover turn={turn} color={me?.color} view={view} onReady={() => { setAway(false); beginTurn!(); }} />}
      {paused && !waitingTurn && (
        <div className="veil solid"><div className="handover">{!leaving && <><h2>Paused</h2><button className="btn primary big" autoFocus onClick={() => setAway(false)}>Continue</button></>}</div></div>
      )}
      {stuck && holding.length > 0 && (
        <p className="notice lost" role="status"><button className="btn" onClick={() => client.skipWaiting?.()}>Go on without {holding.map((p) => p.name).join(', ')}</button></p>
      )}
      {view.phase === 'error' && (
        <div className="veil" role="alert"><div className="panel veil-card"><h2>Game stopped</h2><p>{view.error ?? 'Something went wrong.'}</p><button className="btn primary" onClick={onQuit}>Leave</button></div></div>
      )}

      {leaving && (
        <Dialog ask title="Leave?" className={survival ? 'low-dialog' : ''} onClose={() => setLeaving(false)}>
          {mode === 'learn' && <p>Progress is saved</p>}
          <div className="dialog-go">
            <button className="btn" onClick={onQuit}>Leave</button>
            {canFinish && <button className="btn" onClick={() => { setLeaving(false); client.finish(); }}>End for all</button>}
            <button className="btn primary" onClick={() => setLeaving(false)}>Continue</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** Some points without being right is not a miss. */
export const verdict = (r: { correct: boolean; score: number }) =>
  r.correct ? { word: 'Correct', tone: 'good' } : Math.round(r.score * 1000) > 0 ? { word: r.score >= 0.1 ? 'Close' : 'Far off', tone: 'close' } : { word: 'Missed', tone: 'bad' };

const WaitChip = ({ n }: { n: number }) => <span className="wait-chip" role="status">{n > 0 ? `Waiting for ${n} more` : 'One moment'}</span>;

function solutionText(v: SessionView): string {
  const s = v.reveal?.solution;
  if (s?.type === 'territory' || s?.type === 'city') return `The answer is ${s.name}.`;
  if (s?.type === 'number') return `The figure is ${s.value.toLocaleString('en')}.`;
  return s?.type === 'point' && s.label ? `It is ${s.label}.` : '';
}

function Handover({ turn, color, view, onReady }: { turn: Turn; color?: string; view: SessionView; onReady(): void }) {
  const since = useRef(performance.now());
  useEffect(() => { since.current = performance.now(); }, [turn.playerId, view.round]);
  return (
    <div className="veil solid">
      <div className="handover" key={`${view.round}${turn.playerId}`}>
        <p className="muted">{view.round === view.totalRounds ? 'Last round' : <>Round <span className="num">{view.round}</span></>}</p>
        <h2><i className="dot" style={{ background: color }} />{turn.name}</h2>
        <button className="btn primary big" autoFocus onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }}
          onClick={() => { if (performance.now() - since.current >= GUARD_MS) onReady(); }}>Ready</button>
      </div>
    </div>
  );
}

function Hud({ view, viewTime, meId, hotseat, paused, onLeave, showPlayers, onPlayers }: {
  view: SessionView; viewTime: number; meId: string; hotseat: boolean; paused: boolean; onLeave(): void; showPlayers: boolean; onPlayers(): void;
}) {
  const { energy: e, last } = view, { mode } = view.config;
  const asking = view.phase === 'question' && !paused;
  const elapsed = useElapsed(viewTime, asking && view.msLeft !== null);
  const left = view.msLeft === null ? null : Math.max(0, view.msLeft - elapsed);
  // The longest time seen in a question is its full time; the contract carries no total.
  const full = useRef({ key: '', ms: 0 });
  const key = `${view.round}:${meId}`;
  if (full.current.key !== key) full.current = { key, ms: 0 };
  if (left !== null) full.current.ms = Math.max(full.current.ms, left);

  const me = view.players.find((p) => p.id === meId);
  const result = view.reveal?.results[meId];
  const secs = left === null ? null : Math.ceil(left / 1000);
  const many = view.players.length > 1;
  const round = Math.max(1, view.round);
  const rank = me ? 1 + view.players.filter((p) => p.score > me.score).length : 0;
  const strip = left !== null && full.current.ms ? left / full.current.ms : null;

  const points = useRef<HTMLElement>(null), total = useRef<HTMLSpanElement>(null);
  const won = result && mode === 'versus' && !hotseat ? Math.round(result.score * 1000) : 0;
  useEffect(() => { if (won && points.current && total.current) flyTo(points.current, total.current); }, [won, view.round]);
  return (
    <header className="hud">
      <div className="hud-row">
        <button className="btn quiet square hud-leave" onClick={onLeave} aria-label="Leave"><Icon name="close" size={20} /></button>
        {e ? <>
          <EnergyBar value={e.value} max={e.max} drainPerSec={view.phase === 'question' ? e.drainPerSec : 0} since={viewTime} boost={e.boost} last={last} onLow={() => play('low')} />
          <span className="hud-right num" aria-label={`${me?.correct ?? 0} correct`}><Icon name="check" size={18} /><b key={me?.correct} className="pop">{me?.correct ?? 0}</b></span>
        </> : <>
          <span className="hud-round num" aria-label={view.totalRounds ? `Round ${round} of ${view.totalRounds}` : `Round ${round}`}>
            {view.learn ? <><Icon name="check" size={18} /><b>{view.learn.mastered}</b>/{view.learn.total}</> : <><b>{round}</b>{view.totalRounds ? `/${view.totalRounds}` : ''}</>}
          </span>
          <span className="hud-mid">
            {result ? mode === 'versus' && !hotseat && <span key={view.round} className={`verdict ${verdict(result).tone}`}><b ref={points} className="num">+{won.toLocaleString('en')}</b></span>
              : asking && secs !== null && <span className={`clock num${secs <= 5 ? ' low' : ''}`} role="timer" aria-label={`${secs} seconds left`}>{secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : secs}</span>}
          </span>
          {mode !== 'versus' && view.streak > 1 && <span key={view.streak} className="hud-streak num pop" aria-label={`${view.streak} in a row`}><Icon name="flame" size={20} />{view.streak}</span>}
          {mode === 'versus' && !many && me && <span ref={total} className="hud-score num"><CountUp value={me.score} /></span>}
        </>}
        {many && (
          <button className="btn quiet hud-players" onMouseDown={(ev) => ev.preventDefault() /* a mouse click must not take Enter away from Next */} aria-expanded={showPlayers} onClick={onPlayers} aria-label="Players">
            <span className="dots">{view.players.slice(0, 5).map((p) => <i key={p.id} className={`dot${p.answered ? ' done' : ''}${p.connected ? '' : ' away'}`} style={{ background: p.color }} />)}</span>
            {mode === 'versus' && me && (hotseat ? view.phase === 'question' && !paused && <span className="turn-name">{me.name}</span>
              : <span ref={total} className="num"><CountUp value={me.score} /><small key={rank} className="pop">#{rank}</small></span>)}
          </button>
        )}
      </div>
      {strip !== null && <div className={`strip${(secs ?? 9) <= 5 ? ' low' : ''}`} aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, strip)})` }} /></div>}
      <span className="sr-only" aria-live="polite">{asking && secs !== null && secs <= 10 && secs > 0 ? '10 seconds left' : ''}</span>
      {many && showPlayers && <Standings view={view} meId={hotseat ? '' : meId} />}
    </header>
  );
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
            <i className="dot" style={{ background: p.color }} /><span className="who">{p.name}{p.id === meId && ' (you)'}</span>
            <span className="muted">{!p.connected ? 'offline' : r ? <span className={`mini ${verdict(r).tone}`}><Icon name={r.correct ? 'check' : 'close'} size={14} /><span className="sr-only">{verdict(r).word}</span><span className="num">+{Math.round(r.score * 1000).toLocaleString('en')}</span></span> : p.answered && <Icon name="check" size={16} />}</span>
            {versus && <b className="num"><CountUp value={p.score} /></b>}
          </li>
        );
      })}
    </ul>
  );
}
