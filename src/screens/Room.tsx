import { useEffect, useState, useSyncExternalStore } from 'react';
import type { GameData } from '@shared/data.ts';
import type { GameConfig } from '@shared/types.ts';
import type { RoomConnection } from '../net/online.ts';
import { inviteLink } from '../net/serverUrl.ts';
import { isDiscord } from '../net/frame.ts';
import { useApp } from '../ui/app.ts';
import { CopyField, Page } from '../ui/bits.tsx';
import { Icon } from '../ui/icons.tsx';
import { SetupForm, Summary } from '../ui/SetupForm.tsx';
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
      <p role="status">You are still in {isDiscord() ? 'the lobby' : <>room <b className="num">{conn.room.code}</b></>}{playing && playing.phase !== 'finished' && <>, and the others are playing</>}.</p>
      <a className="btn primary" href="#/room">Return</a>
      <button className="btn" onClick={() => leaveRoom(true)}>Leave</button>
    </aside>
  );
}

export function Room({ conn, data }: { conn: RoomConnection; data: GameData }) {
  const { leaveRoom } = useApp();
  useSyncExternalStore(conn.subscribe, conn.getSnapshot);
  const [refused, setRefused] = useState('');
  useEffect(() => conn.on('error', (e) => { setRefused(e.message); }), [conn]);
  const room = conn.room;
  const view = conn.client.getView();
  if (conn.state === 'closed') return (
    <Page title="Room closed" back={() => leaveRoom()}><main className="narrow"><p>{explain(Object.assign(new Error(''), { reason: conn.closedReason ?? undefined }))}</p>
      <button className="btn primary" onClick={() => leaveRoom()}>Back</button></main></Page>
  );
  if (!room) return <p className="wait" role="status">Joining the room…</p>;
  if (view) return (
    <Game client={conn.client} view={view} data={data} canFinish={conn.isHost} reconnecting={conn.state === 'reconnecting'} onQuit={() => leaveRoom()}
      resultActions={<>
        <button className="btn" onClick={() => leaveRoom()}>Leave the room</button>
        {conn.isHost ? <><button className="btn" onClick={() => conn.toLobby()}>Change setup</button><button className="btn primary big" onClick={() => conn.start()}>Rematch</button></>
          : <p className="muted" role="status">The host decides whether there is a rematch.</p>}
      </>} />
  );
  return <Lobby conn={conn} refused={refused} />;
}

function Lobby({ conn, refused }: { conn: RoomConnection; refused: string }) {
  const { leaveRoom } = useApp();
  const room = conn.room!;
  // The host edits a local copy, so typing does not wait for the server.
  const [draft, setDraft] = useState<GameConfig | null>(() => drafts.get(conn) ?? null);
  if (!conn.isHost) drafts.delete(conn); // somebody else decides now
  const config = conn.isHost ? (draft ?? room.config) : room.config;
  const stop = blocker(config);
  const change = (c: GameConfig) => { setDraft(c); drafts.set(conn, c); if (!blocker(c)) conn.setConfig(c); };
  return (
    <Page title={isDiscord() ? 'Lobby' : `Room ${room.code}`} back={() => leaveRoom()}>
      <div className="with-side">
        <main>
          {conn.state === 'reconnecting' && <p className="notice" role="alert"><Icon name="offline" size={18} />Connection lost. Trying to get back in.</p>}
          <section className="panel room-card">
            {!isDiscord() && <div className="room-code"><span className="label">Room code</span><b className="num" aria-label={room.code.split('').join(' ')}>{room.code}</b></div>}
            <div className="room-people">
              <h2 className="label">{room.players.length === 1 ? 'Only you so far' : `${room.players.length} players`}</h2>
              <ul>{room.players.map((p) => <li key={p.id}><i className="dot" style={{ background: p.color }} />{p.name}{p.id === conn.meId && ' (you)'}{p.id === room.hostId && <small className="muted">host</small>}</li>)}</ul>
            </div>
            {!isDiscord() && <CopyField label="Invite link" value={inviteLink(conn.url, room.code)} />}
          </section>
          {conn.isHost ? <SetupForm config={config} onChange={change} /> : <section className="step"><div className="step-head"><h2>What you will play</h2></div><Summary config={config} /></section>}
        </main>
        <aside className="side panel" aria-label="Start">
          {conn.isHost ? <Summary config={config} onChange={change} /> : <p className="muted">The host sets up the game and starts it.</p>}
          {refused && <p className="stop" role="alert">{refused}</p>}
          <div className="side-go">
            <button className="btn" onClick={() => leaveRoom()}>Leave</button>
            {conn.isHost && <button className="btn primary big" disabled={!!stop || conn.state !== 'online'} onClick={() => conn.start()}>Start</button>}
          </div>
        </aside>
      </div>
    </Page>
  );
}
