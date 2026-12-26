import { useEffect, useState } from 'react';
import { linkedRoom } from '../net/serverUrl.ts';
import { go, useApp } from '../ui/app.ts';
import { Page } from '../ui/Page.tsx';
import { playerName, savePlayerName } from '../ui/setup.ts';

export function Online() {
  const { server, setups: { versus }, join } = useApp();
  const [name, setName] = useState(() => playerName() || versus.names[0] || '');
  const [code, setCode] = useState(() => linkedRoom() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (server === null) go('#/'); }, [server]);
  if (!server) return <Page title="Online"><p className="sr-only" role="status">Looking</p></Page>;
  const connect = async (room?: string) => {
    savePlayerName(name.trim());
    setBusy(true); setError('');
    try { await join({ name: name.trim() || 'Player', ...(room ? { room } : {}) }, room ? undefined : versus.config); }
    catch (e) { setError(e instanceof Error ? explain(e) : 'That did not work.'); setBusy(false); }
  };
  return (
    <Page title="Online" go={<>
      <p role="alert" className={error ? 'stop' : 'sr-only'}>{error}</p>
      {/* The main button does what the code asks for. */}
      <button className="btn primary big" disabled={busy} onClick={() => void connect(code.length === 4 ? code : undefined)}>{code.length === 4 ? 'Join' : 'Create room'}</button>
    </>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (code.length === 4) void connect(code); }}>
        {server.foreign && (server.source === 'link'
          ? <p className="notice">New server <b className="num">{new URL(server.url).host}</b> Trust the sender?</p>
          : <p className="notice">Server <b className="num">{new URL(server.url).host}</b> <a href="#/settings">Change</a></p>)}
        <div className="cards">
          <div className="panel">
            <label className="label" htmlFor="o-name">Name</label>
            <input id="o-name" className="field" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="panel">
            <label className="label" htmlFor="o-code">Code</label>
            <input id="o-code" className="field code num" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} />
          </div>
        </div>
      </form>
    </Page>
  );
}

export function explain(e: Error & { reason?: string }): string {
  switch (e.reason) {
    case 'no-room': return 'No such room.';
    case 'full': return 'Room is full.';
    case 'version': return 'New version: reload.';
    case 'unreachable': return 'No answer. Try again.';
    case 'replaced': return 'Open in another tab.';
    case 'idle': return 'Nobody was playing.';
    case 'rate': return 'Too fast. Join again.';
    default: return e.message || 'That did not work.';
  }
}
