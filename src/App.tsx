import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MINIGAMES } from '@shared/minigames.ts';
import type { GameConfig } from '@shared/types.ts';
import { initDiscord, type DiscordIdentity } from './net/discord.ts';
import { isDiscord } from './net/frame.ts';
import type { LocalGameClient } from './net/local.ts';
import { resumable, RoomConnection } from './net/online.ts';
import { fetchMapsKey, findServer, linkedRoom, probeServer, type FoundServer } from './net/serverUrl.ts';
import { AppCtx, go, nav, replaceTo, useApp, type AppState } from './ui/app.ts';
import { data } from './ui/data.ts';
import { Icon } from './ui/icons.tsx';
import { MiniGlobe } from './ui/MiniGlobe.tsx';
import { Page } from './ui/Page.tsx';
import { play as playSound } from './ui/feel.ts';
import { lessonConfig, lessonOf, lessonState, loadLearnView, loadSetups, nextLesson, parseShare, playerName, playMode, saveLearnView, saveLesson, savePlayerName, saveSetups, setStreet, type PlayMode, type Setup } from './ui/setup.ts';
import { Game } from './screens/Game.tsx';
import { Home } from './screens/Home.tsx';
import { HudFrame } from './screens/Hud.tsx';
import { Launch } from './screens/Launch.tsx';
import { Learn } from './screens/Learn.tsx';
import { Online } from './screens/Online.tsx';
import { Room, RoomBar, seedLobby } from './screens/Room.tsx';
import { Settings } from './screens/Settings.tsx';
import { Customize } from './screens/Setup.tsx';

const onHash = (f: () => void) => {
  const changed = () => { if (!nav.block?.()) f(); };
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
};
const useHash = () => useSyncExternalStore(onHash, () => location.hash);

/** Addresses from before Survival and Versus had setups of their own; links to them are still around. */
function moved(path: string, query: string): string | null {
  if (path === 'setup') { const s = parseShare(`?${query}`); return `#/customize/${playMode(s?.config.mode ?? 'survival')}${query && `?${query}`}`; }
  if (path === 'duel') return '#/customize/versus';
  return path === 'profiles' ? '#/settings' : null;
}
const inGame = (path: string) => path === 'play' || path === 'results';

interface LocalRun { config: GameConfig; names: string[]; n: number }

export function App() {
  const [setups, setSetups] = useState(loadSetups);
  const [streetReady, setStreetReady] = useState(false);
  const [server, setServer] = useState<FoundServer | null | undefined>(undefined);
  const [conn, setConn] = useState<RoomConnection | null>(null);
  const [joining, setJoining] = useState(false);
  const [run, setRun] = useState<LocalRun | null>(null);
  const [discord, setDiscord] = useState<DiscordIdentity | null>(null);
  const connRef = useRef<RoomConnection | null>(null);
  const [path = '', query = ''] = useHash().replace(/^#\/?/, '').split('?');

  const setSetup = useCallback((mode: PlayMode, s: Setup) => setSetups((all) => { const next = { ...all, [mode]: s }; saveSetups(next); return next; }), []);
  const play = useCallback((config: GameConfig, names: string[]) => {
    playSound('go');
    setRun((r) => ({ config, names, n: (r?.n ?? 0) + 1 }));
    if (location.hash === '#/results') replaceTo('#/play'); else go('#/play');
    window.scrollTo(0, 0);
  }, []);

  const connectTo = useCallback(async (url: string, o: Parameters<AppState['join']>[0], config?: GameConfig) => {
    connRef.current?.leave();
    const c = new RoomConnection(url);
    connRef.current = c;
    setConn(null);
    setJoining(true);
    try { await c.connect(o); } finally { setJoining(false); }
    if (config && c.isHost) { seedLobby(c, config); c.setConfig(config); }
    setConn(c);
    go('#/room');
  }, []);
  const join = useCallback<AppState['join']>((o, config) => (server ? connectTo(server.url, o, config) : Promise.reject(new Error('No server.'))), [server, connectTo]);
  const leaveRoom = useCallback((stay = false) => {
    connRef.current?.leave();
    connRef.current = null;
    setConn(null);
    const u = new URL(location.href);
    u.searchParams.delete('room'); // otherwise a reload would ask to join again
    if (!stay) u.hash = isDiscord() ? '#/' : '#/online';
    replaceTo(u.href);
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

  // Nothing survives a reload of a local game, and a room needs its connection. A game that was left is over:
  // coming back to its page must not start another one.
  useEffect(() => {
    if (inGame(path)) { if (!run) replaceTo('#/'); } else if (run) setRun(null);
    if (path === 'room' && !conn && !joining && server !== undefined) replaceTo(server ? '#/online' : '#/');
  }, [path, run, conn, joining, server]);
  const to = moved(path, query);
  useEffect(() => { if (to) replaceTo(to); }, [to]);
  useEffect(() => { window.scrollTo(0, 0); }, [path]);

  // Street View needs a key: the player's own, or one the server lends while it is up. A server that only came with a link is asked once the player joins there.
  const lender = server && (server.source !== 'link' || conn) ? server.url : null;
  useEffect(() => {
    let off: (() => void) | undefined, gone = false;
    void import('./map/google.ts').then((m) => {
      if (gone) return;
      const update = () => setStreetReady(m.streetViewReady());
      off = m.subscribeStreetView(update);
      update();
    }).catch(() => { /* offline: no Street View either */ });
    return () => { gone = true; off?.(); };
  }, []);
  useEffect(() => {
    let gone = false;
    void import('./map/google.ts').then(async (m) => {
      m.setSessionMapsKey(null);
      const key = lender ? await fetchMapsKey(lender) : null;
      if (!gone) m.setSessionMapsKey(key);
    }).catch(() => {});
    return () => { gone = true; };
  }, [lender]);
  setStreet(streetReady && (!conn || server?.health.streetview) ? 'ok' : lender ? 'key' : 'server');
  // The host may have stopped in the meantime.
  useEffect(() => {
    if (path || !server || conn) return;
    let gone = false;
    void probeServer(server.url).then((h) => { if (!gone && !h) setServer(null); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // What every game needs, fetched while somebody is still choosing, so that the first start is as quick as the later ones.
  useEffect(() => {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const load = (url: string) => fetch(url).then((r) => r.blob());
    const t = setTimeout(() => {
      void Promise.all([import('./net/local.ts'), import('./map/index.ts'), data.world(), data.cities(), load(`${import.meta.env.BASE_URL}data/geo/world.topo.json`),
        import('maplibre-gl/dist/maplibre-gl-worker.mjs?url').then((m) => load(m.default))]).catch(() => { /* the start itself reports it */ });
    }, 1200);
    return () => clearTimeout(t);
  }, []);

  const app = useMemo<AppState>(() => ({ setups, setSetup, server, setServer, play, conn, join, leaveRoom }), [setups, setSetup, server, play, conn, join, leaveRoom]);

  const screen = () => {
    if (discord && !conn && server) return <NameGate onName={(name) => connectTo(server.url, { name, instanceId: discord.instanceId })} />;
    if (to) return null;
    switch (path) {
      case 'customize/survival': case 'customize/versus': return <Customize key={path} mode={path === 'customize/versus' ? 'versus' : 'survival'} query={query} />;
      case 'learn': return <Learn />;
      case 'settings': return <Settings />;
      case 'online': return <Online />;
      case 'room': return conn ? <Room conn={conn} data={data} /> : <Page title="Room"><p role="status">Joining…</p></Page>;
      case 'play': case 'results': return run ? <LocalGame key={run.n} run={run} /> : null;
      default: return <Home />;
    }
  };
  return <AppCtx value={app}>{path !== 'play' && <div className={`backdrop${path ? ' calm' : ''}`} aria-hidden="true"><MiniGlobe detail /></div>}{screen()}{conn && path !== 'room' && <RoomBar conn={conn} />}</AppCtx>;
}

function NameGate({ onName }: { onName(name: string): Promise<void> }) {
  const [name, setName] = useState(playerName);
  const [error, setError] = useState('');
  return (
    <div className="page gate">
      <form className="panel" onSubmit={(e) => { e.preventDefault(); savePlayerName(name.trim()); onName(name.trim() || 'Player').catch(() => setError('No answer. Try again.')); }}>
        <h1>Join</h1>
        <label className="label" htmlFor="gate">Your name</label>
        <div className="row"><input id="gate" className="field" autoFocus maxLength={24} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary">Join</button></div>
        {error && <p className="stop" role="alert">{error}</p>}
      </form>
    </div>
  );
}

function LocalGame({ run }: { run: LocalRun }) {
  const { play, setSetup } = useApp();
  const [client, setClient] = useState<LocalGameClient | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let c: LocalGameClient | null = null, gone = false;
    // The engine and the globe load only when a game starts, so that Home paints fast.
    Promise.all([import('./net/local.ts'), import('./map/index.ts')]).then(([local, map]) => {
      if (gone) return;
      const known = run.config.mode === 'learn' ? lessonState(lessonOf(run.config)).known : undefined;
      c = local.createLocalGame(run.config, run.names, data, map.googlePanoResolver() ?? undefined, known);
      setClient(c);
    }).catch((e: unknown) => { console.error(e); if (!gone) setFailed(true); });
    return () => { gone = true; c?.dispose(); };
  }, [run]);
  if (failed) return <div className="veil" role="alert"><div className="panel veil-card"><h2>Could not load</h2><button className="btn primary" onClick={() => location.reload()}>Reload</button></div><HudFrame /></div>;
  const leave = (to: string) => { nav.block = null; replaceTo(to); };
  return <>{!client && <HudFrame />}{client && <RunningLocal onReady={setReady} client={client} config={run.config} onQuit={() => leave('#/')} again={() => play(run.config, run.names)}
    change={() => { const mode = playMode(run.config.mode); setSetup(mode, { config: { ...run.config, mode }, names: run.names }); leave(`#/customize/${mode}`); }} />}<Launch done={ready} /></>;
}

function RunningLocal({ client, config, onReady, onQuit, again, change }: { client: LocalGameClient; config: GameConfig; onReady(on: boolean): void; onQuit(): void; again(): void; change(): void }) {
  const view = useSyncExternalStore(client.subscribe, client.getView);
  const { play } = useApp();
  const [askQuit, setAskQuit] = useState(0);
  const [drawn, setDrawn] = useState(false);
  const onDrawn = useCallback(() => setDrawn(true), []);
  const phase = view?.phase, learn = view?.learn;
  const running = phase === 'loading' || phase === 'question' || phase === 'reveal';
  useEffect(() => {
    if (phase === 'finished') replaceTo('#/results');
    if (!running) return;
    // The browser's Back would drop the game; put its page back and ask first.
    nav.block = () => {
      if (location.hash === '#/play') return false;
      history.pushState(null, '', '#/play');
      setAskQuit((n) => n + 1);
      return true;
    };
    return () => { nav.block = null; };
  }, [running, phase]);
  useEffect(() => {
    if (learn && (phase === 'reveal' || phase === 'finished')) saveLesson(lessonOf(config), client.masteredKeys(), learn.total);
  }, [client, config, learn, phase]);
  // The first question and its clock wait for the globe; the loading screen covers both until then.
  const ready = phase === 'error' || (drawn && !!phase && phase !== 'loading');
  useEffect(() => { client.hold(!ready); onReady(ready); }, [client, ready, onReady]);
  useEffect(() => { const t = setTimeout(onDrawn, 8000); return () => clearTimeout(t); }, [onDrawn]);
  if (!view) return null;
  // A finished lesson leads on to the next one of its place.
  const upcoming = learn && phase === 'finished' ? nextLesson(lessonOf(config)) : null;
  const main = upcoming ? () => { saveLearnView({ ...loadLearnView(), last: upcoming }); play(lessonConfig(upcoming, config.options.answerMode), ['']); } : again;
  return <Game client={client} view={view} data={data} turn={client.turn} beginTurn={() => client.beginTurn()} pause={client.setPaused} paused={client.paused} canFinish={false} onDrawn={onDrawn} hold={client.hold} askQuit={askQuit} onQuit={onQuit}
    again={main} resultActions={<>
      {learn ? <a className="btn big" href="#/learn">All minigames</a> : <button className="btn big" onClick={change}><Icon name="sliders" size={18} />Customize</button>}
      <button className={`btn big${upcoming ? '' : ' primary'}`} onClick={again}>Again</button>
      {upcoming && <button className="btn primary big" onClick={main}>{MINIGAMES[upcoming.game].name}<Icon name="next" size={18} /></button>}</>} />;
}
