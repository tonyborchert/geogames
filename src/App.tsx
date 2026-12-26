import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { GameData } from '@shared/data.ts';
import type { GameConfig } from '@shared/types.ts';
import { initDiscord, type DiscordIdentity } from './net/discord.ts';
import { isDiscord } from './net/frame.ts';
import type { LocalGameClient } from './net/local.ts';
import { resumable, RoomConnection } from './net/online.ts';
import { findServer, linkedRoom, type FoundServer } from './net/serverUrl.ts';
import { AppCtx, go, useApp, type AppState } from './ui/app.ts';
import { loadSetup, playerName, savePlayerName, saveSetup, type Setup } from './ui/setup.ts';
import { Duel } from './screens/Duel.tsx';
import { Game } from './screens/Game.tsx';
import { Home } from './screens/Home.tsx';
import { Online } from './screens/Online.tsx';
import { Profiles } from './screens/Profiles.tsx';
import { Room } from './screens/Room.tsx';
import { Settings } from './screens/Settings.tsx';
import { SetupScreen } from './screens/Setup.tsx';

const data = new GameData(async (path) => {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json() as Promise<unknown>;
});

const onHash = (f: () => void) => { window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); };
const useHash = () => useSyncExternalStore(onHash, () => location.hash);

interface LocalRun { config: GameConfig; names: string[]; n: number }

export function App() {
  const [setup, setSetupState] = useState(loadSetup);
  const [server, setServer] = useState<FoundServer | null | undefined>(undefined);
  const [conn, setConn] = useState<RoomConnection | null>(null);
  const [run, setRun] = useState<LocalRun | null>(null);
  const [discord, setDiscord] = useState<DiscordIdentity | null>(null);
  const connRef = useRef<RoomConnection | null>(null);
  const [path = '', query = ''] = useHash().replace(/^#\/?/, '').split('?');

  const setSetup = useCallback((s: Setup) => { setSetupState(s); saveSetup(s); }, []);
  const play = useCallback((config: GameConfig, names: string[]) => { setRun((r) => ({ config, names, n: (r?.n ?? 0) + 1 })); go('#/play'); window.scrollTo(0, 0); }, []);

  const connectTo = useCallback(async (url: string, o: Parameters<AppState['join']>[0], config?: GameConfig) => {
    connRef.current?.leave();
    const c = new RoomConnection(url);
    connRef.current = c;
    await c.connect(o);
    if (config && c.isHost) c.setConfig(config);
    setConn(c);
    go('#/room');
  }, []);
  const join = useCallback<AppState['join']>((o, config) => (server ? connectTo(server.url, o, config) : Promise.reject(new Error('No server.'))), [server, connectTo]);
  const leaveRoom = useCallback(() => {
    connRef.current?.leave();
    connRef.current = null;
    setConn(null);
    const u = new URL(location.href);
    u.searchParams.delete('room'); // otherwise a reload would ask to join again
    u.hash = isDiscord() ? '#/' : '#/online';
    history.replaceState(null, '', u);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }, []);

  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      const found = await findServer();
      setServer(found);
      if (isDiscord()) {
        const me = await initDiscord(found?.url);
        if (!me || !found) return;
        if (me.name || playerName()) await connectTo(found.url, { name: me.name ?? playerName(), avatar: me.avatar, instanceId: me.instanceId }).catch(() => setDiscord(me));
        else setDiscord(me);
        return;
      }
      if (!found) return;
      const seat = resumable(found.url), invited = linkedRoom();
      const inRoom = location.hash.startsWith('#/room');
      if (seat && (inRoom || invited === seat.room)) await connectTo(found.url, seat).catch(() => go(invited ? '#/online' : '#/'));
      else if (invited || inRoom) go('#/online');
    })();
  }, [connectTo]);

  // Nothing survives a reload of a local game, and a room needs its connection.
  useEffect(() => {
    if (path === 'play' && !run) go('#/');
    if (path === 'room' && !conn && server === null) go('#/');
  }, [path, run, conn, server]);
  useEffect(() => { window.scrollTo(0, 0); }, [path]);

  const app = useMemo<AppState>(() => ({ setup, setSetup, server, setServer, play, conn, join, leaveRoom }), [setup, setSetup, server, play, conn, join, leaveRoom]);

  const screen = () => {
    if (discord && !conn && server) return <NameGate onName={(name) => connectTo(server.url, { name, instanceId: discord.instanceId })} />;
    switch (path) {
      case 'setup': return <SetupScreen query={query} />;
      case 'duel': return <Duel />;
      case 'profiles': return <Profiles />;
      case 'settings': return <Settings />;
      case 'online': return <Online />;
      case 'room': return conn ? <Room conn={conn} data={data} /> : <p className="wait" role="status">Joining the room…</p>;
      case 'play': return run ? <LocalGame key={run.n} run={run} /> : null;
      default: return <Home />;
    }
  };
  return <AppCtx value={app}>{screen()}</AppCtx>;
}

function NameGate({ onName }: { onName(name: string): Promise<void> }) {
  const [name, setName] = useState(playerName);
  const [error, setError] = useState('');
  return (
    <div className="page"><main className="narrow">
      <form className="panel" onSubmit={(e) => { e.preventDefault(); savePlayerName(name.trim()); onName(name.trim() || 'Player').catch(() => setError('The server does not answer. Try again in a moment.')); }}>
        <h1>Join the game</h1>
        <label className="label" htmlFor="gate">Your name</label>
        <div className="row"><input id="gate" className="field" autoFocus maxLength={24} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary">Join</button></div>
        {error && <p className="stop" role="alert">{error}</p>}
      </form>
    </main></div>
  );
}

function LocalGame({ run }: { run: LocalRun }) {
  const { play, setSetup, setup } = useApp();
  const [client, setClient] = useState<LocalGameClient | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let c: LocalGameClient | null = null, gone = false;
    // The engine and the globe load only when a game starts, so that Home paints fast.
    Promise.all([import('./net/local.ts'), import('./map/index.ts')]).then(([local, map]) => {
      if (gone) return;
      c = local.createLocalGame(run.config, run.names, data, map.googlePanoResolver() ?? undefined);
      setClient(c);
    }).catch((e: unknown) => { console.error(e); if (!gone) setFailed(true); });
    return () => { gone = true; c?.dispose(); };
  }, [run]);
  if (failed) return <div className="veil" role="alert"><div className="panel veil-card"><h2>The game could not load</h2><p>Check your connection, then try again.</p><a className="btn" href="#/">Home</a><button className="btn primary" onClick={() => location.reload()}>Reload</button></div></div>;
  if (!client) return <p className="wait" role="status">Loading the globe…</p>;
  return <RunningLocal client={client} onQuit={() => go('#/')} again={() => play(run.config, run.names)} change={() => { setSetup({ ...setup, config: run.config }); go('#/setup'); }} />;
}

function RunningLocal({ client, onQuit, again, change }: { client: LocalGameClient; onQuit(): void; again(): void; change(): void }) {
  const view = useSyncExternalStore(client.subscribe, client.getView);
  if (!view) return <p className="wait" role="status">Loading…</p>;
  return <Game client={client} view={view} data={data} turn={client.turn} beginTurn={() => client.beginTurn()} canFinish onQuit={onQuit}
    resultActions={<><button className="btn" onClick={onQuit}>Home</button><button className="btn" onClick={change}>Change setup</button><button className="btn primary big" onClick={again}>Play again</button></>} />;
}
