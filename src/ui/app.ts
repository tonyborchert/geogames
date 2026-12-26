import { createContext, useContext, useEffect, useRef } from 'react';
import type { GameConfig } from '@shared/types.ts';
import type { ConnectOptions, RoomConnection } from '../net/online.ts';
import type { FoundServer } from '../net/serverUrl.ts';
import type { PlayMode, Setup, Setups } from './setup.ts';

export interface AppState {
  setups: Setups;
  setSetup(mode: PlayMode, s: Setup): void;
  /** undefined while probing, null when nothing answered. Online play is mentioned only when this is set. */
  server: FoundServer | null | undefined;
  setServer(s: FoundServer | null): void;
  /** Starts a game on this device. */
  play(config: GameConfig, names: string[]): void;
  conn: RoomConnection | null;
  /** Rejects with a ConnectError when it cannot join. `config` is sent to a freshly created room. */
  join(o: ConnectOptions, config?: GameConfig): Promise<void>;
  /** `stay`: leave without changing the page. */
  leaveRoom(stay?: boolean): void;
}
export const AppCtx = createContext<AppState>(null!);
export const useApp = () => useContext(AppCtx);
/** Lets a running game keep the page: `block` returns true when it took care of the change itself. */
export const nav: { block: (() => boolean) | null } = { block: null };
/** Goes somewhere without leaving the current page in the history. */
export function replaceTo(hash: string): void {
  history.replaceState(null, '', hash);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
export const go = (hash: string) => { location.hash = hash; };

/** The screen's main action on Enter, unless a focused control wants the key. A press that belongs to the screen before does not count. */
export function useEnter(action: (() => void) | null): void {
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    const from = performance.now() + 700;
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.defaultPrevented || performance.now() < from) return;
      if ((e.target as Element | null)?.closest?.('button, a, input, select, textarea, summary, dialog') || document.querySelector('dialog[open]')) return;
      latest.current?.();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}
