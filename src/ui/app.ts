import { createContext, useContext } from 'react';
import type { GameConfig } from '@shared/types.ts';
import type { ConnectOptions, RoomConnection } from '../net/online.ts';
import type { FoundServer } from '../net/serverUrl.ts';
import type { Setup } from './setup.ts';

export interface AppState {
  setup: Setup;
  setSetup(s: Setup): void;
  /** undefined while probing, null when nothing answered. Online play is mentioned only when this is set. */
  server: FoundServer | null | undefined;
  setServer(s: FoundServer | null): void;
  /** Starts a game on this device. */
  play(config: GameConfig, names: string[], opts?: { fresh?: boolean }): void;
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
