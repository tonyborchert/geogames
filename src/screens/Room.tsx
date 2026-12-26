import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameData } from '@shared/data.ts';
import type { GameConfig } from '@shared/types.ts';
import type { RoomConnection } from '../net/online.ts';
import { inviteLink } from '../net/serverUrl.ts';
import { isDiscord } from '../net/frame.ts';
import { go, useApp, useEnter } from '../ui/app.ts';
import { CopyField } from '../ui/bits.tsx';
import { Icon } from '../ui/icons.tsx';
import { LeaveDialog, Page } from '../ui/Page.tsx';
import { Facts, Marks, SetupForm } from '../ui/SetupForm.tsx';
import { blocker } from '../ui/setup.ts';
import { Game } from './Game.tsx';
import { explain } from './Online.tsx';

/** The host's own version of the setup, ahead of what the server has confirmed; survives leaving the lobby page and games. */
const drafts = new WeakMap<RoomConnection, GameConfig>();
export const seedLobby = (conn: RoomConnection, config: GameConfig) => { drafts.set(conn, config); };

/** Seated in a room but looking at another page: the others may be waiting. */
export function RoomBar({ conn }: { conn: RoomConnection }) {
  const { leaveRoom } = useApp();
  useSyncExternalStore(conn.subscribe, conn.getSnapshot);
  if (!conn.room || conn.state === 'closed') return null;
  const playing = conn.client.getView();
  return (
    <aside className="room-bar panel" aria-label="Your room">
      <p role="status">{isDiscord() ? 'Lobby' : <>Room <b className="num">{conn.room.code}</b></>}</p>
      <a className="btn" href="#/room">Return</a>
      <button className="btn" onClick={() => leaveRoom(true)}>Leave</button>
    </aside>
  );
}

/** Says for a moment who has left for good. */
function Left({ conn }: { conn: RoomConnection }) {
  const [name, setName] = useState('');
  const players = conn.room?.players, before = useRef(players);
  useEffect(() => {
    const left = before.current?.filter((p) => p.id !== conn.meId && !players?.some((x) => x.id === p.id)) ?? [];
    before.current = players;
    if (left.length) setName(left.map((p) => p.name).join(', '));
  }, [players, conn]);
  useEffect(() => { if (!name) return; const t = setTimeout(() => setName(''), 4000); return () => clearTimeout(t); }, [name]);
  return <p className={name ? 'notice toast' : 'sr-only'} role="status">{name && `${name} left`}</p>;
}

export function Room({ conn, data }: { conn: RoomConnection; data: GameData }) {
  const { leaveRoom } = useApp();
  useSyncExternalStore(conn.subscribe, conn.getSnapshot);
  const [refused, setRefused] = useState('');
  useEffect(() => conn.on('error', (e) => { setRefused(e.message); }), [conn]);
  const leaveHome = () => { leaveRoom(true); go('#/'); };
  const room = conn.room;
  const view = conn.client.getView();
  if (conn.state === 'closed') return (
    <Page title="Room" go={<button className="btn primary big" onClick={() => leaveRoom()}>New room</button>}>
      <p className="notice" role="alert">{explain(Object.assign(new Error(''), { reason: conn.closedReason ?? undefined }))}</p>
    </Page>
  );
  if (!room) return <Page title="Room"><p role="status">Joining…</p></Page>;
  if (view) return <>
    <Left conn={conn} />
    <Game client={conn.client} view={view} data={data} canFinish={conn.isHost} reconnecting={conn.state === 'reconnecting'} onQuit={leaveHome} again={conn.isHost ? () => conn.start() : undefined}
      resultActions={<>
        {conn.isHost ? <><button className="btn big" onClick={() => conn.toLobby()}><Icon name="sliders" size={18} />Customize</button><button className="btn primary big" onClick={() => conn.start()}>Rematch</button></>
          : <p className="muted" role="status">Waiting for host</p>}
      </>} />
  </>;
  return <><Left conn={conn} /><Lobby conn={conn} refused={refused} onLeave={leaveHome} /></>;
}

function Lobby({ conn, refused, onLeave }: { conn: RoomConnection; refused: string; onLeave(): void }) {
  const [leaving, setLeaving] = useState(false);
  const room = conn.room!;
  // The host edits a local copy, so typing does not wait for the server.
  const [draft, setDraft] = useState<GameConfig | null>(() => drafts.get(conn) ?? null);
  if (!conn.isHost) drafts.delete(conn); // somebody else decides now
  const config = conn.isHost ? (draft ?? room.config) : room.config;
  const stop = blocker(config);
  const change = (c: GameConfig) => { setDraft(c); drafts.set(conn, c); if (!blocker(c)) conn.setConfig(c); };
  const start = conn.isHost && !stop && conn.state === 'online' ? () => conn.start() : null;
  useEnter(start);
  return (
    <Page title={isDiscord() ? 'Lobby' : 'Room'} ask={() => setLeaving(true)} go={<>
      {conn.isHost ? <Marks config={config} onChange={change} /> : <p className="muted" role="status">Waiting for host</p>}
      {refused && <p className="stop" role="alert">{refused}</p>}
      {conn.isHost && <button className="btn primary big" disabled={!start} onClick={() => start?.()}>Start</button>}
    </>}>
      <div className="stack">
        {conn.state === 'reconnecting' && <p className="notice" role="alert"><Icon name="offline" size={18} />Reconnecting…</p>}
        <section className="panel room-card">
          {!isDiscord() && <div className="room-code"><b className="num" aria-label={room.code.split('').join(' ')}>{room.code}</b></div>}
          <ul className="chips" aria-label="Players">{room.players.map((p) => <li key={p.id} className="chip"><span><i className="dot" style={{ background: p.color }} />{p.name}{p.id === conn.meId && <small>you</small>}{p.id === room.hostId && <i title="Host"><Icon name="crown" size={16} /></i>}</span></li>)}</ul>
          {!isDiscord() && <CopyField value={inviteLink(conn.url, room.code)} />}
        </section>
        {conn.isHost ? <SetupForm modes config={config} onChange={change} /> : <Facts config={config} />}
      </div>
      {leaving && <LeaveDialog onStay={() => setLeaving(false)} onLeave={onLeave} />}
    </Page>
  );
}
