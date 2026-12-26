import { useEffect, useState } from 'react';
import { linkedRoom } from '../net/serverUrl.ts';
import { go, useApp } from '../ui/app.ts';
import { Page } from '../ui/bits.tsx';
import { Icon } from '../ui/icons.tsx';
import { playerName, savePlayerName } from '../ui/setup.ts';

export function Online() {
  const { server, setups: { versus }, join } = useApp();
  const [name, setName] = useState(() => playerName() || versus.names[0] || '');
  const [code, setCode] = useState(() => linkedRoom() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (server === null) go('#/'); }, [server]);
  if (!server) return <p className="wait" role="status">Looking…</p>;
  const connect = async (room?: string) => {
    savePlayerName(name.trim());
    setBusy(true); setError('');
    try { await join({ name: name.trim() || 'Player', ...(room ? { room } : {}) }, room ? undefined : versus.config); }
    catch (e) { setError(e instanceof Error ? explain(e) : 'That did not work.'); setBusy(false); }
  };
  return (
    <Page title="Online">
      <main className="narrow stack">
        {server.foreign && (server.source === 'link'
          ? <p className="notice">Server from this link: <b className="num">{new URL(server.url).host}</b>. Only join if you trust the sender.</p>
          : <p className="notice">Saved server: <b className="num">{new URL(server.url).host}</b> <a href="#/settings">Change</a></p>)}
        <div className="panel">
          <label className="label" htmlFor="o-name">Your name</label>
          <input id="o-name" className="field" maxLength={24} value={name} placeholder="Player" onChange={(e) => setName(e.target.value)} />
        </div>
        <form className="panel" onSubmit={(e) => { e.preventDefault(); if (code.length === 4) void connect(code); }}>
          <label className="label" htmlFor="o-code">Room code</label>
          <div className="row">
            <input id="o-code" className="field code num" autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="ABCD" value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} />
            <button className={`btn ${code.length === 4 ? 'primary' : ''}`} disabled={busy || code.length !== 4}>Join</button>
          </div>
        </form>
        <button className={`btn big ${code.length === 4 ? '' : 'primary'}`} disabled={busy} onClick={() => void connect()}><Icon name="plus" />Create room</button>
        <p role="alert" className={error ? 'stop' : 'sr-only'}>{error}</p>
      </main>
    </Page>
  );
}

export function explain(e: Error & { reason?: string }): string {
  switch (e.reason) {
    case 'no-room': return 'No room with that code.';
    case 'full': return 'That room is full.';
    case 'version': return 'New version. Reload the page.';
    case 'unreachable': return 'No answer. Try again.';
    case 'replaced': return 'Open in another tab.';
    case 'idle': return 'Nobody was playing.';
    case 'rate': return 'Too fast. Join again.';
    default: return e.message || 'That did not work.';
  }
}
