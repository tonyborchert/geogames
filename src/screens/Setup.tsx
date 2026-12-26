import { useEffect, useState } from 'react';
import type { GameConfig } from '@shared/types.ts';
import { useApp, useEnter } from '../ui/app.ts';
import { Help, Page } from '../ui/bits.tsx';
import { modeName } from '../ui/catalog.ts';
import { Marks, SetupForm } from '../ui/SetupForm.tsx';
import { blocker, parseShare, type PlayMode } from '../ui/setup.ts';
import { DeviceDialog } from './Home.tsx';

export function Customize({ mode, query }: { mode: PlayMode; query: string }) {
  const { setups, setSetup, play, server } = useApp();
  const setup = setups[mode];
  const [shared, setShared] = useState('');
  const [bad, setBad] = useState(false);
  const [where, setWhere] = useState(false);
  useEffect(() => {
    if (!query) return;
    const s = parseShare(`?${query}`);
    if (s) { setSetup(mode, { ...setup, config: { ...s.config, mode } }); setShared(s.name); } else setBad(true);
    history.replaceState(null, '', `#/customize/${mode}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const start = blocker(setup.config) ? null : () => { if (mode === 'versus' && server) setWhere(true); else play(setup.config, setup.names); };
  useEnter(start);
  const change = (config: GameConfig) => setSetup(mode, { ...setup, config });
  return (
    <Page title={modeName(mode)} actions={<Help mode={mode} />}>
      <main>
        {bad && <p className="notice" role="status">This link is broken</p>}
        <SetupForm config={setup.config} onChange={change} names={setup.names} onNames={(names) => setSetup(mode, { ...setup, names })} shared={shared} />
      </main>
      <div className="go-bar">
        <Marks config={setup.config} onChange={change} />
        <button className="btn primary big" disabled={!start} onClick={() => start?.()}>Start</button>
      </div>
      {where && <DeviceDialog onClose={() => setWhere(false)} />}
    </Page>
  );
}
