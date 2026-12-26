import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameData } from '@shared/data.ts';
import type { GameClient, SessionView } from '@shared/types.ts';
import type { Turn } from '../net/local.ts';
import { Dialog } from '../ui/bits.tsx';
import { modeName } from '../ui/catalog.ts';
import { DesignPicker } from '../ui/DesignPicker.tsx';
import { Icon } from '../ui/icons.tsx';
import { Results } from './Results.tsx';

const MinigameStage = lazy(() => import('../map/index.ts').then((m) => ({ default: m.MinigameStage })));
/** A keypress or double click that ended the question must not also skip the solution. */
const GUARD_MS = 350;

class StageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    return this.state.failed
      ? <div className="veil" role="alert"><div className="panel veil-card"><h2>The globe could not load</h2><p>Reload the page to try again. The globe needs WebGL, which some browsers switch off.</p><button className="btn primary" onClick={() => location.reload()}>Reload</button></div></div>
      : this.props.children;
  }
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

export interface GameProps {
  client: GameClient & { readonly viewTime: number };
  view: SessionView;
  data: GameData;
  turn?: Turn | null;
  beginTurn?(): void;
  /** May end an endless game: always on this device, only the host online. */
  canFinish: boolean;
  reconnecting?: boolean;
  onQuit(): void;
  resultActions: ReactNode;
}

export function Game({ client, view, data, turn, beginTurn, canFinish, reconnecting, onQuit, resultActions }: GameProps) {
  const [menu, setMenu] = useState<'' | 'menu' | 'quit'>('');
  const [showPlayers, setShowPlayers] = useState(false);
  // Pass and play has nobody's turn during the solution; staying with the last player keeps the stage from remounting.
  const lastTurn = useRef<string | null>(null);
  if (turn) lastTurn.current = turn.playerId;
  const hotseat = lastTurn.current !== null;
  const meId = turn === null && lastTurn.current ? lastTurn.current : client.meId;
  const me = view.players.find((p) => p.id === meId);
  const revealAt = useRef(0);
  const played = useRef<number | null>(null);
  if (view.phase === 'question' || view.phase === 'loading') played.current = Math.max(0, view.round - (view.phase === 'question' ? 1 : 0));
  if (view.phase === 'reveal') played.current = view.round;
  const roundKey = `${view.round}:${view.phase}`;
  useEffect(() => {
    if (view.phase !== 'reveal') return;
    revealAt.current = performance.now();
    // The answer button that still has the focus is now disabled and would swallow Enter.
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.matches(':disabled')) el.blur();
  }, [roundKey, view.phase]);
  useEffect(() => { document.title = `${modeName(view.config.mode)} · GeoGames`; }, [view.config.mode]);

  const next = useCallback(() => { if (performance.now() - revealAt.current >= GUARD_MS) client.next(); }, [client]);
  useEffect(() => {
    if (view.phase !== 'reveal' || menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('button:not(:disabled, [aria-disabled=true]), a, dialog')) return; // the focused control handles its own Enter
      next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view.phase, menu, next]);

  if (view.phase === 'finished') return <Results view={view} played={played.current ?? view.round} actions={resultActions} />;

  const waitingTurn = turn?.waiting ?? false;
  const result = view.reveal?.results[meId];
  const others = view.players.filter((p) => p.connected && p.id !== meId);
  const endless = view.config.mode === 'casual' || view.config.mode === 'learn';
  return (
    <div className={`game${hotseat ? ' hotseat' : ''}`}>
      <div className="stage" inert={waitingTurn || undefined}>
        <StageBoundary>
          <Suspense fallback={<p className="wait" role="status">Loading the globe…</p>}>
            <MinigameStage view={view} meId={meId} data={data} onSubmit={client.submit} />
          </Suspense>
        </StageBoundary>
      </div>

      <Hud view={view} viewTime={client.viewTime} meId={meId} hotseat={hotseat} paused={waitingTurn} onMenu={() => setMenu('menu')} showPlayers={showPlayers} onPlayers={() => setShowPlayers((v) => !v)} />

      {!waitingTurn && (view.phase === 'question' || view.phase === 'reveal') && (
        <div className="hud-go">
          {endless && canFinish && <button className="btn" onClick={() => client.finish()}>Finish</button>}
          {view.phase === 'reveal'
            ? me?.ready && others.length && !hotseat ? <WaitChip n={others.filter((p) => !p.ready).length} /> : <button className="btn primary" onClick={next}>Next<Icon name="next" size={18} /></button>
            : me?.answered ? <WaitChip n={others.filter((p) => !p.answered).length} /> : <button className="btn" onClick={() => client.submit({ type: 'skip' })}>Skip</button>}
        </div>
      )}

      {/* The stage announces the verdict; this adds what it only draws. */}
      <p className="sr-only" aria-live="polite">{result && `${solutionText(view)} ${Math.round(result.score * 1000)} points.`}</p>
      {reconnecting && <p className="notice lost" role="alert"><Icon name="offline" size={18} />Connection lost. Trying to get back in; your seat is kept.</p>}

      {waitingTurn && turn && <Handover turn={turn} color={me?.color} round={view.round} onReady={beginTurn!} />}
      {view.phase === 'error' && (
        <div className="veil" role="alert"><div className="panel veil-card"><h2>The game stopped</h2><p>{view.error ?? 'Something went wrong.'}</p><button className="btn primary" onClick={onQuit}>Leave the game</button></div></div>
      )}

      {menu === 'menu' && (
        <Dialog title="Menu" wide onClose={() => setMenu('')}>
          {view.msLeft !== null && <p className="hint">The clock keeps running.</p>}
          <DesignPicker />
          <div className="dialog-go">
            <button className="btn" onClick={() => setMenu('quit')}>Leave the game</button>
            {canFinish && <button className="btn" onClick={() => { setMenu(''); client.finish(); }}>End and show results</button>}
            <button className="btn primary" onClick={() => setMenu('')}>Keep playing</button>
          </div>
        </Dialog>
      )}
      {menu === 'quit' && (
        <Dialog title="Leave this game?" onClose={() => setMenu('')}>
          <p>{others.length && !hotseat ? 'The others play on without you.' : 'This run will not be saved.'}</p>
          <div className="dialog-go"><button className="btn" onClick={onQuit}>Leave</button><button className="btn primary" autoFocus onClick={() => setMenu('')}>Keep playing</button></div>
        </Dialog>
      )}
    </div>
  );
}

const WaitChip = ({ n }: { n: number }) => <span className="wait-chip" role="status">{n > 0 ? `Waiting for ${n} more` : 'One moment'}</span>;

function solutionText(v: SessionView): string {
  const s = v.reveal?.solution;
  if (s?.type === 'territory' || s?.type === 'city') return `The answer is ${s.name}.`;
  if (s?.type === 'number') return `The figure is ${s.value.toLocaleString('en')}.`;
  return s?.type === 'point' && s.label ? `It is ${s.label}.` : '';
}

function Handover({ turn, color, round, onReady }: { turn: Turn; color?: string; round: number; onReady(): void }) {
  const since = useRef(performance.now());
  useEffect(() => { since.current = performance.now(); }, [turn.playerId, round]);
  return (
    <div className="veil solid">
      <div className="handover">
        <p className="muted">Round <span className="num">{round}</span>, player <span className="num">{turn.index + 1}</span> of <span className="num">{turn.count}</span></p>
        <h2><i className="dot" style={{ background: color }} />Pass the device to {turn.name}</h2>
        <button key={turn.playerId} className="btn primary big" autoFocus onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }}
          onClick={() => { if (performance.now() - since.current >= GUARD_MS) onReady(); }}>I am {turn.name}, go</button>
      </div>
    </div>
  );
}

function Hud({ view, viewTime, meId, hotseat, paused, onMenu, showPlayers, onPlayers }: {
  view: SessionView; viewTime: number; meId: string; hotseat: boolean; paused: boolean; onMenu(): void; showPlayers: boolean; onPlayers(): void;
}) {
  const asking = view.phase === 'question' && !paused;
  const elapsed = useElapsed(viewTime, asking && (view.msLeft !== null || !!view.energy));
  const left = view.msLeft === null ? null : Math.max(0, view.msLeft - elapsed);
  // The longest time seen in a question is its full time; the contract carries no total.
  const full = useRef({ key: '', ms: 0 });
  const key = `${view.round}:${meId}`;
  if (full.current.key !== key) full.current = { key, ms: 0 };
  if (left !== null) full.current.ms = Math.max(full.current.ms, left);

  const e = view.energy;
  const energy = e ? Math.max(0, e.value - (e.drainPerSec * elapsed) / 1000) : 0;
  const me = view.players.find((p) => p.id === meId);
  const result = view.reveal?.results[meId];
  const secs = left === null ? null : Math.ceil(left / 1000);
  const many = view.players.length > 1;
  const round = Math.max(1, view.round);
  const rank = me ? 1 + view.players.filter((p) => p.score > me.score).length : 0;
  const strip = e ? energy / e.max : left !== null && full.current.ms ? left / full.current.ms : null;
  return (
    <header className="hud">
      <div className="hud-row">
        <button className="btn quiet square" onClick={onMenu} aria-label="Menu"><Icon name="menu" /></button>
        <span className="hud-round num" aria-label={view.totalRounds ? `Round ${round} of ${view.totalRounds}` : `Round ${round}`}>
          {view.learn ? <><b>{view.learn.mastered}</b>/{view.learn.total}<small>known</small></> : <><b>{round}</b>{view.totalRounds ? `/${view.totalRounds}` : ''}<small>round</small></>}
        </span>
        <span className="hud-mid">
          {result && !hotseat ? <span className={`verdict ${result.correct ? 'good' : 'bad'}`}><Icon name={result.correct ? 'check' : 'close'} size={18} />{result.correct ? 'Correct' : 'Missed'}<b className="num">+{Math.round(result.score * 1000)}</b></span>
            : asking && secs !== null && <span className={`clock num${secs <= 5 ? ' low' : ''}`} role="timer" aria-label={`${secs} seconds left`}>{secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : secs}</span>}
        </span>
        {e && <span className={`hud-energy num${energy < 25 ? ' low' : ''}`} aria-label={`Energy ${Math.round(energy)}`}>
          <Icon name="survival" size={20} />{Math.round(energy)}{view.phase === 'reveal' && e.lastDelta !== 0 && <em>{e.lastDelta > 0 ? '+' : '−'}{Math.abs(Math.round(e.lastDelta))}</em>}</span>}
        {view.config.mode !== 'versus' && view.streak > 1 && <span className="hud-streak num" aria-label={`${view.streak} in a row`}><Icon name="flame" size={20} />{view.streak}</span>}
        {view.config.mode === 'versus' && !many && me && <span className="hud-score num"><b>{me.score.toLocaleString('en')}</b><small>points</small></span>}
        {many && (
          <button className="btn quiet hud-players" onMouseDown={(ev) => ev.preventDefault() /* a mouse click must not take Enter away from Next */} aria-expanded={showPlayers} onClick={onPlayers} aria-label="Players">
            <span className="dots">{view.players.slice(0, 5).map((p) => <i key={p.id} className={`dot${p.answered ? ' done' : ''}${p.connected ? '' : ' away'}`} style={{ background: p.color }} />)}</span>
            {view.config.mode === 'versus' && me && (hotseat ? view.phase === 'question' && !paused && <span className="turn-name">{me.name}</span>
              : <span className="num"><b>{me.score.toLocaleString('en')}</b><small>place {rank}</small></span>)}
          </button>
        )}
      </div>
      {strip !== null && <div className={`strip${e ? ' energy' : ''}${(e ? energy < 25 : (secs ?? 9) <= 5) ? ' low' : ''}`} aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, strip)})` }} /></div>}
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
            <span className="muted">{!p.connected ? 'offline' : r ? <>{r.correct ? 'correct' : 'missed'} <span className="num">+{Math.round(r.score * 1000)}</span></> : view.phase === 'question' ? (p.answered ? 'answered' : 'thinking') : ''}</span>
            {versus && <b className="num">{p.score.toLocaleString('en')}</b>}
          </li>
        );
      })}
    </ul>
  );
}
