/**
 * Games on this device: createLocalGame(config, names, data, resolvePano?) runs GameSession in the browser.
 *
 * ── One person, or a team (survival, casual, learn with several names) ──
 * A plain GameClient. A team shares the screen and gives one answer together, so it is one player called "Anna & Ben".
 *
 * ── Pass and play (versus with several names) ──
 * `hotseat` is true and `turn` tells whose turn it is while phase === 'question':
 *
 *   turn = { playerId, name, index, count, waiting }
 *
 * 1. waiting === true: show a "Pass the device to <name>" screen with a button that calls `beginTurn()`.
 *    The clock stands still and view.question is absent, so nobody can study the question in between.
 * 2. waiting === false: `meId` is that player. Render the stage as usual with a key that includes meId, or the previous
 *    player's input stays:  <MinigameStage key={view.question.id + client.meId} meId={client.meId} … />
 *    Each player gets the full time. submit() passes the turn on; so does running out of time (counts as a skip).
 * 3. After the last player the phase becomes 'reveal' with everybody's results at once. `turn` is null, one next()
 *    counts for all.
 * While somebody still has to answer, the view shows only that others have answered, never what.
 *
 * `getView()` returns the same object until something changes, so it works with useSyncExternalStore. `meId`, `turn` and
 * the view always change together. msLeft and energy are as of `viewTime` (performance.now()); count down from there.
 */
import type { GameData } from '@shared/data';
import { GameSession, REVEAL_LEAST_MS, type SessionDeps } from '@shared/session';
import type { GameClient, GameConfig, PlayerInfo, SessionView } from '@shared/types';
import { cleanName, pickColor, uniqueName } from './players';

export interface Turn {
  playerId: string;
  name: string;
  /** 0-based position within this question, and how many people play. */
  index: number;
  count: number;
  /** The device is being passed on; call beginTurn() when the player is ready. */
  waiting: boolean;
}

export interface LocalGameClient extends GameClient {
  readonly hotseat: boolean;
  readonly turn: Turn | null;
  /** Starts the clock for the player named in `turn`. Does nothing when nobody is waiting. */
  beginTurn(): void;
  readonly viewTime: number;
  /**
   * Stops the clock, e.g. while a menu covers the question. While paused the view has msLeft null and no energy drain,
   * and answers are ignored; cover the question, or the pause becomes thinking time.
   */
  setPaused(on: boolean): void;
  readonly paused: boolean;
  /**
   * Stops the clock without covering anything: before the first question can be seen (an answer ends it), or during the reveal
   * while somebody looks around on the globe (next() ends it and goes on).
   */
  hold(on: boolean): void;
  /** Learn mode: what is known so far; pass it to a later createLocalGame with the same config to go on from there. */
  masteredKeys(): string[];
}

const TICK_MS = 200;

export function createLocalGame(config: GameConfig, names: string[], data: GameData, resolvePano?: SessionDeps['resolvePano'], mastered?: string[]): LocalGameClient {
  const clean: string[] = [];
  for (const n of names.length ? names : ['']) clean.push(uniqueName(cleanName(n, names.length > 1 ? `Player ${clean.length + 1}` : 'You'), clean));
  const hotseat = config.mode === 'versus' && clean.length > 1;
  const players: PlayerInfo[] = [];
  for (const name of hotseat ? clean : [clean.join(' & ')]) players.push({ id: `p${players.length + 1}`, name, color: pickColor(players.map((p) => p.color)) });

  // The session sees this clock instead of real time. In pass and play it is stopped between turns and set back for each player.
  let clockAt = 0;
  let runningSince: number | null = performance.now();
  const now = (): number => clockAt + (runningSince === null ? 0 : performance.now() - runningSince);
  const setClock = (at: number, run: boolean): void => { clockAt = at; runningSince = run ? performance.now() : null; };

  const session = new GameSession(config, players, { data, now, seed: crypto.getRandomValues(new Uint32Array(1))[0]!, resolvePano, mastered });

  const listeners = new Set<() => void>();
  let view: SessionView | null = null;
  let viewTime = 0;
  let turn: Turn | null = null;
  let questionId: string | null = null;
  let questionStart = 0;
  let queued = false;
  let disposed = false;
  let paused = false;
  let held = false;
  const still = (): boolean => paused || held;
  /** Whether the clock goes on after that; it stands still anyway while the device is passed on. */
  let resume = false;

  const turnOf = (index: number, waiting: boolean): Turn => ({ playerId: players[index]!.id, name: players[index]!.name, index, count: players.length, waiting });

  function refresh(): void {
    if (disposed) return;
    const v = session.view();
    if (hotseat) {
      if (v.phase !== 'question') {
        turn = null;
        if (runningSince === null) { if (still()) resume = true; else setClock(clockAt, true); }
      } else if (session.questionId() !== questionId || !turn) {
        questionId = session.questionId();
        questionStart = now();
        setClock(questionStart, false);
        resume = false;
        turn = turnOf(0, true);
      }
      if (turn?.waiting) delete v.question;
    }
    view = still() ? { ...v, msLeft: null, ...(v.energy && { energy: { ...v.energy, drainPerSec: 0 } }) } : v;
    viewTime = performance.now();
    for (const cb of [...listeners]) cb();
  }
  function stop(change: () => void): void {
    if (disposed) return;
    const before = still();
    change();
    if (still() !== before) {
      if (!before) resume = runningSince !== null;
      setClock(now(), before && resume);
    }
    refresh();
  }
  session.onChange = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; refresh(); });
  };

  function submit(answer: Parameters<GameClient['submit']>[0]): void {
    if (disposed || paused) return;
    if (held) stop(() => { held = false; });
    if (!hotseat) return session.submit(players[0]!.id, answer);
    if (!turn || turn.waiting) return;
    const { playerId, index } = turn;
    const last = index + 1 === players.length;
    // Earlier players answer "at the start", with a stopped clock, so one player's time never eats into another's.
    const at = now(), took = (at - questionStart) / 1000;
    if (!last) setClock(questionStart, false);
    session.submit(playerId, answer, undefined, took);
    if (last) return;
    // The session may refuse an answer, e.g. a city it does not know; then it is still this player's turn.
    if (session.view().players[index]!.answered) turn = turnOf(index + 1, true);
    else setClock(at, true);
  }

  const timer = setInterval(() => {
    if (still()) return;
    if (!hotseat || !turn) return session.tick();
    // The session would end the round for everybody, so the time limit of a turn is handled here.
    if (turn.waiting) return;
    const left = session.view().msLeft;
    if (left !== null && left <= 0) submit({ type: 'skip' });
  }, TICK_MS);

  view = session.view();
  viewTime = performance.now();
  session.start().catch((e: unknown) => {
    if (disposed) return;
    console.error('The game could not start', e);
    clearInterval(timer);
    session.onChange = null;
    view = { ...session.view(), phase: 'error', error: 'The game could not start. Check your connection and try again.' };
    for (const cb of [...listeners]) cb();
  });

  return {
    hotseat,
    get meId() { return turn?.playerId ?? players[0]!.id; },
    get turn() { return turn; },
    get viewTime() { return viewTime; },
    getView: () => view,
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    submit,
    progress(answer) {
      if (disposed || still() || (hotseat && (!turn || turn.waiting))) return;
      session.progress(turn?.playerId ?? players[0]!.id, answer);
    },
    beginTurn() {
      if (!turn?.waiting || paused) return;
      turn = { ...turn, waiting: false };
      if (held) resume = true; else setClock(questionStart, true);
      refresh();
    },
    next() {
      if (held && session.view().phase === 'reveal') {
        stop(() => { held = false; });
        // Whoever held it has seen enough.
        setClock(now() + REVEAL_LEAST_MS, runningSince !== null);
      }
      for (const p of players) session.next(p.id);
    },
    finish() { session.finish(); },
    get paused() { return paused; },
    setPaused(on) { if (on !== paused) stop(() => { paused = on; }); },
    hold(on) { if (on !== held) stop(() => { held = on; }); },
    masteredKeys: () => session.masteredKeys(),
    dispose() {
      disposed = true;
      clearInterval(timer);
      session.onChange = null;
      listeners.clear();
    },
  };
}
