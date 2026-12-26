import { useEffect, useState } from 'react';
import { linkedRoom } from '../net/serverUrl.ts';
import { go, useApp } from '../ui/app.ts';
import { Page } from '../ui/bits.tsx';
import { playerName, savePlayerName } from '../ui/setup.ts';

export function Online() {
  const { server, setup, join } = useApp();
  const [name, setName] = useState(() => playerName() || setup.names[0] || '');
  const [code, setCode] = useState(() => linkedRoom() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (server === null) go('#/'); }, [server]);
  if (!server) return <p className="wait" role="status">Looking for the server…</p>;
  const connect = async (room?: string) => {
    savePlayerName(name.trim());
    setBusy(true); setError('');
    try { await join({ name: name.trim() || 'Player', ...(room ? { room } : {}) }, room ? undefined : { ...setup.config, mode: 'versus' }); }
    catch (e) { setError(e instanceof Error ? explain(e) : 'That did not work.'); setBusy(false); }
  };
  return (
    <Page title="Play online">
      <main className="narrow stack">
        {server.foreign && (server.source === 'link'
          ? <p className="notice">This link connects you to the server <b className="num">{new URL(server.url).host}</b>. Go on only if you trust who sent it.</p>
          : <p className="notice">You are still using the server <b className="num">{new URL(server.url).host}</b> from an earlier visit. You can forget it in the settings.</p>)}
        <div className="panel">
          <label className="label" htmlFor="o-name">Your name</label>
          <input id="o-name" className="field" maxLength={24} value={name} placeholder="Player" onChange={(e) => setName(e.target.value)} />
        </div>
        <form className="panel" onSubmit={(e) => { e.preventDefault(); if (code.length === 4) void connect(code); }}>
          <h2>Join a room</h2>
          <label className="label" htmlFor="o-code">Room code</label>
          <div className="row">
            <input id="o-code" className="field code num" autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="ABCD" value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} />
            <button className={`btn ${code.length === 4 ? 'primary' : ''}`} disabled={busy || code.length !== 4}>Join</button>
          </div>
        </form>
        <div className="panel">
          <h2>Open a room</h2>
          <p className="muted">You get a code and a link to send. You choose what is played.</p>
          <button className={`btn ${code.length === 4 ? '' : 'primary'}`} disabled={busy} onClick={() => void connect()}>Create a room</button>
        </div>
        <p role="alert" className={error ? 'stop' : 'sr-only'}>{error}</p>
        <p className="hint">Server: <span className="num">{server.url}</span></p>
      </main>
    </Page>
  );
}

export function explain(e: Error & { reason?: string }): string {
  switch (e.reason) {
    case 'no-room': return 'There is no room with that code. It may have closed.';
    case 'full': return 'That room is full.';
    case 'version': return 'This page and the server have different versions. Reload the page.';
    case 'unreachable': return 'The server does not answer. Try again in a moment.';
    case 'replaced': return 'You opened this room in another tab.';
    case 'idle': return 'The room was closed because nobody was playing.';
    case 'rate': return 'Too many messages were sent. Join again in a moment.';
    default: return e.message || 'That did not work.';
  }
}
