import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameData } from '@shared/data.ts';
import { formatStat } from '@shared/games/stats.ts';
import type { Answer, GameClient, SessionView } from '@shared/types.ts';
import type { Turn } from '../net/local.ts';
import { modeName } from '../ui/catalog.ts';
import { heatOf } from '../ui/EnergyBar.tsx';
import { play } from '../ui/feel.ts';
import { Icon } from '../ui/icons.tsx';
import { LeaveDialog } from '../ui/Page.tsx';
import { VERDICTS, verdictOf } from '../ui/Verdict.tsx';
import { Gain, Hud, pointsOf } from './Hud.tsx';
import { Results } from './Results.tsx';
import { MinigameStage, StageBoundary } from './stage.tsx';

const SOUNDS = { perfect: 'perfect', good: 'right', fair: 'close', miss: 'wrong' } as const;

/** A keypress or double click that ended the question must not also skip the solution, or answer the next question. */
const GUARD_MS = 300;
/** From here on an answer was quick enough for a flash. */
const FAST = 0.5;

/**
 * Questions and solutions follow each other by themselves. For a moment after a question appears, keys and
 * presses still belong to the solution before it, and so does a press that began there. A key that is held never answers.
 */
function useStrayInput(stage: { current: HTMLElement | null }, questionId: string | undefined, on: boolean): void {
  const since = useRef(0), pressed = useRef(0);
  useEffect(() => { since.current = performance.now(); }, [questionId]);
  useEffect(() => {
    if (!on) return;
    const fresh = () => performance.now() - since.current < GUARD_MS;
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as Element | null)?.matches?.('input, textarea');
      if (!(e.key === 'Enter' || (!typing && /^[\d ]$/.test(e.key)))) return;
      if (e.repeat || fresh()) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const down = () => { pressed.current = performance.now(); };
    const click = (e: MouseEvent) => { if (e.isTrusted && e.detail > 0 && pressed.current - since.current < GUARD_MS) { e.preventDefault(); e.stopPropagation(); } };
    const el = stage.current;
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    el?.addEventListener('click', click, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', down, true); el?.removeEventListener('click', click, true); };
  }, [on, stage]);
}

/** A click or tap anywhere on the stage, but not one that turned the globe or pressed a button of it. */
function useTap(stage: { current: HTMLElement | null }, action: (() => void) | null): void {
  const latest = useRef(action);
  latest.current = action;
  const on = !!action;
  useEffect(() => {
    const el = stage.current;
    if (!on || !el) return;
    let from: PointerEvent | null = null;
    const down = (e: PointerEvent) => { from = e.isPrimary && !(e.target as Element).closest('button:not(:disabled, [aria-disabled=true]), a') ? e : null; };
    const up = (e: PointerEvent) => { if (from?.pointerId === e.pointerId && Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < 8) latest.current?.(); from = null; };
    el.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    return () => { el.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up, true); };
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
  /** Learn: keeps the solution on screen while the player looks round; `next` goes on. */
  hold?(on: boolean): void;
  /** Each increase opens the question whether to leave. */
  askQuit?: number;
  onQuit(): void;
  /** The main action of the results, also on Enter. */
  again?(): void;
  resultActions: ReactNode;
}

export function Game({ client, view, data, turn, beginTurn, canFinish, reconnecting, pause, paused = false, onDrawn, hold, askQuit = 0, onQuit, again, resultActions }: GameProps) {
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
  useStrayInput(stage, view.question?.id, !finished);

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
  useTap(stage, view.phase === 'reveal' && !leaving ? next : null);
  useEffect(() => { if (askQuit) setLeaving(true); }, [askQuit]);
  useEffect(() => { if (finished) setLeaving(false); }, [finished]);

  // How it went, for the ears. The stage and the HUD show it.
  const result = view.reveal?.results[meId], shown = useRef('');
  useEffect(() => {
    const key = view.phase === 'reveal' ? roundKey : survival ? view.last?.questionId ?? '' : '';
    if (!key || key === shown.current) return;
    shown.current = key;
    const r = survival ? view.last : hotseat ? Object.values(view.reveal!.results).sort((a, b) => b.score - a.score)[0] : result;
    if (r) play(SOUNDS[verdictOf(r)], Math.max(1, view.streak));
    if (r && (r.speed ?? 0) >= FAST) play('fast');
    const e = view.energy;
    if (e && view.last && view.last.delta > 0 && (e.value - view.last.delta) / e.max < 0.2) play('air');
  }, [view, roundKey, survival, hotseat, result]);
  const boost = heatOf(view.energy?.boost.factor ?? 1), boosted = useRef(boost);
  useEffect(() => { if (boost > boosted.current) play('boost', boost); else if (!boost && boosted.current) play('break'); boosted.current = boost; }, [boost]);
  const steps = view.energy?.step?.n ?? 0;
  useEffect(() => { if (steps) play('step', steps); }, [steps]);

  // Border hop and Short trip: what has been named so far counts, so there is no "Skip" any more.
  const [begun, setBegun] = useState(''), turnKey = `${view.question?.id}|${meId}`;
  const progress = useCallback((a: Answer) => { client.progress?.(a); setBegun(a.type === 'path' && a.ids.length ? turnKey : ''); }, [client, turnKey]);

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

  const dialog = leaving && (
    <LeaveDialog className={survival && !finished ? 'low-dialog' : ''} onStay={() => setLeaving(false)} onLeave={onQuit}>
      {canFinish && !finished && <button className="btn" onClick={() => { setLeaving(false); client.finish(); }}>End game</button>}
    </LeaveDialog>
  );
  // Only a room is left by leaving its results.
  if (finished) return <><Results view={view} data={data} meId={client.meId} again={again} onHome={client.skipWaiting && (() => setLeaving(true))} actions={resultActions} />{dialog}</>;

  return (
    <div className={`game is-${mode}${hotseat ? ' hotseat' : ''}`}>
      <div ref={stage} className="stage" inert={waitingTurn || paused || undefined}>
        <StageBoundary>
          <Suspense fallback={null}>
            <MinigameStage view={view} meId={meId} data={data} onSubmit={client.submit} onProgress={progress} effects viewTime={client.viewTime} onDrawn={onDrawn} onTurn={mode === 'learn' ? () => hold?.(true) : undefined} paused={!survival && (waitingTurn || paused)} />
          </Suspense>
        </StageBoundary>
      </div>

      {survival && <div className="peril" aria-hidden="true" />}
      <Hud view={view} viewTime={client.viewTime} meId={meId} hotseat={hotseat} paused={waitingTurn || paused} onHome={() => setLeaving(true)} showPlayers={showPlayers} onPlayers={() => setShowPlayers((v) => !v)} />

      {!waitingTurn && view.phase === 'question' && !me?.answered && <div className="hud-go"><button className="btn" onClick={() => client.submit({ type: 'skip' })}>{begun === turnKey ? 'Done' : 'Skip'}</button></div>}
      {result && !hotseat && mode === 'versus' && <Gain key={roundKey} result={result} ms={view.revealMs ?? 2200} />}
      {view.phase === 'reveal' && !hotseat && ((survival ? view.last : result)?.speed ?? 0) >= FAST && <div key={`f${roundKey}`} className="flash" aria-hidden="true" />}

      {/* The stage announces the verdict; this adds what it only draws. */}
      <p className="sr-only" aria-live="polite">{result && `${survival ? `${VERDICTS[verdictOf(view.last ?? result)].word}. ` : ''}${solutionText(view)}${mode === 'versus' ? ` ${pointsOf(result)} points.` : ''}`}</p>
      {reconnecting && <p className="notice lost" role="alert"><Icon name="offline" size={18} />Reconnecting…</p>}

      {waitingTurn && turn && <Handover turn={turn} color={me?.color} view={view} onReady={() => { setAway(false); beginTurn!(); }} />}
      {paused && !waitingTurn && (
        <div className="veil solid"><div className="handover">{!leaving && <><h2>Paused</h2><button className="btn primary big" autoFocus onClick={() => setAway(false)}>Continue</button></>}</div></div>
      )}
      {stuck && holding.length > 0 && (
        <p className="notice lost" role="status"><button className="btn" onClick={() => client.skipWaiting?.()}>Skip {holding.map((p) => p.name).join(', ')}</button></p>
      )}
      {view.phase === 'error' && (
        <div className="veil" role="alert"><div className="panel veil-card"><h2>Game stopped</h2><p className="sr-only">{view.error}</p><button className="btn primary" onClick={onQuit}>Leave</button></div></div>
      )}

      {dialog}
    </div>
  );
}

function solutionText(v: SessionView): string {
  const s = v.reveal?.solution, q = v.question;
  if (s?.type === 'territory' || s?.type === 'city') return `The answer is ${s.name}.`;
  if (s?.type === 'number') return `The figure is ${q?.game === 'stat-guess' ? formatStat(s.value, q.stat, q.scale) : s.value}.`;
  return s?.type === 'point' && s.label ? `It is ${s.label}.` : '';
}

function Handover({ turn, color, view, onReady }: { turn: Turn; color?: string; view: SessionView; onReady(): void }) {
  const since = useRef(performance.now());
  useEffect(() => { since.current = performance.now(); }, [turn.playerId, view.round]);
  return (
    <div className="veil solid">
      <div className="handover" key={`${view.round}${turn.playerId}`}>
        <h2><i className="dot" style={{ background: color }} />{turn.name}</h2>
        <button className="btn primary big" autoFocus onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }}
          onClick={() => { if (performance.now() - since.current >= GUARD_MS) onReady(); }}>Ready</button>
      </div>
    </div>
  );
}

