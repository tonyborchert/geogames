import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { isDiscord } from '../net/frame.ts';
import { findServer, saveServer, tryServer } from '../net/serverUrl.ts';
import { useApp } from '../ui/app.ts';
import { Page, Switch } from '../ui/bits.tsx';
import { DesignPicker } from '../ui/DesignPicker.tsx';
import { isMuted, setMuted, subscribeMuted } from '../ui/feel.ts';
import { Profiles } from './Profiles.tsx';
import { playerName, savePlayerName } from '../ui/setup.ts';

const Section = ({ title, children }: { title: string; children: ReactNode }) => {
  const id = useId();
  return <section aria-labelledby={id}><h2 id={id}>{title}</h2>{children}</section>;
};

export function Settings() {
  const [name, setName] = useState(playerName);
  const muted = useSyncExternalStore(subscribeMuted, isMuted);
  return (
    <Page title="Settings">
      <main className="settings">
        <Section title="Design"><DesignPicker /></Section>
        <Section title="Sound"><Switch label="Sounds" checked={!muted} onChange={(on) => setMuted(!on)} /></Section>
        <Section title="Profiles"><Profiles /></Section>
        <Section title="Name">
          <input id="s-name" aria-label="Your name" className="field" maxLength={24} value={name} placeholder="Player" onChange={(e) => { setName(e.target.value); savePlayerName(e.target.value.trim()); }} />
        </Section>
        {!isDiscord() && <MapsKey />}
        {!isDiscord() && <Server />}
        <Section title="Sources">
          <details className="credits"><summary>Data and licences</summary><ul className="sources">
            <Source href="https://www.naturalearthdata.com" name="Natural Earth">borders, public domain</Source>
            <Source href="https://www.geonames.org" name="GeoNames">cities, CC BY 4.0</Source>
            <Source href="https://data.worldbank.org" name="World Bank">figures, CC BY 4.0</Source>
            <Source href="https://ec.europa.eu/eurostat" name="Eurostat">European regions, © European Union, CC BY 4.0</Source>
            <Source href="https://www.wikidata.org" name="Wikidata">states, CC0</Source>
            <Source href="https://github.com/mledoze/countries" name="mledoze/countries">countries, ODbL 1.0</Source>
            <Source href="https://www.geoboundaries.org" name="geoBoundaries">detailed borders, CC BY 4.0; also BPS / OCHA, IGN Argentina and ISTAT</Source>
            <Source href="https://www.openstreetmap.org/copyright" name="© OpenStreetMap contributors">detailed coasts, small states and some regions, ODbL</Source>
            <Source href="https://flagicons.lipis.dev" name="flag-icons">country flags, MIT</Source>
            <Source href="https://commons.wikimedia.org" name="Wikimedia Commons">state flags, see below</Source>
            <Source href="https://maplibre.org" name="MapLibre">globe, BSD 3-Clause</Source>
          </ul></details>
          <FlagCredits />
        </Section>
      </main>
    </Page>
  );
}

const Source = ({ href, name, children }: { href: string; name: string; children: ReactNode }) => (
  <li><a href={href} target="_blank" rel="noreferrer">{name}</a>: {children}</li>
);

interface Credit { file: string; licence: string; author: string }
function FlagCredits() {
  const [list, setList] = useState<Credit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}data/flags/credits.json`);
      setList(Object.values((await res.json()) as Record<string, Credit>)); setFailed(false);
    } catch { setFailed(true); }
  };
  return (
    <details className="credits" onToggle={(e) => { if (e.currentTarget.open && !list) void load(); }}>
      <summary>State flags</summary>
      {list ? <ul className="sources">{list.map((c) => (
        <li key={c.file}><a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(c.file)}`} target="_blank" rel="noreferrer">{c.file.replace(/\.\w+$/, '')}</a>: {c.author}, {c.licence}</li>
      ))}</ul> : <p className="hint" role="status">{failed ? 'Did not load. Close and open again.' : 'Loading…'}</p>}
    </details>
  );
}

const ownKey = () => { try { return localStorage.getItem('geogames.mapsKey') ?? ''; } catch { return ''; } };

function MapsKey() {
  // The key lives in the globe module, which is large, so it is loaded on its own here.
  const [api, setApi] = useState<typeof import('../map/google.ts') | null>(null);
  // Only the player's own key is shown; one that came with the site must not appear in the field.
  const [key, setKey] = useState(ownKey);
  const [note, setNote] = useState('');
  useEffect(() => { void import('../map/google.ts').then((m) => { setApi(m); }).catch(() => setNote('Did not load. Reload the page.')); }, []);
  const save = (k: string) => {
    api?.setMapsKey(k); setKey(k);
    setNote(k ? 'Saved' : 'Removed');
  };
  const works = !!api?.streetViewReady();
  return (
    <Section title="Google Street View">
      <p className="muted">{works ? 'On' : 'Off: needs a server or your own key'}</p>
      <form onSubmit={(e) => { e.preventDefault(); save(key.trim()); }}>
        <label className="label" htmlFor="s-key" style={{ marginTop: 14 }}>Google Maps API key</label>
        <div className="row"><input id="s-key" className="field num" autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); setNote(''); }} /><button className="btn" disabled={!api}>Save</button>
          {key && <button type="button" className="btn quiet" disabled={!api} onClick={() => save('')}>Remove</button>}</div>
      </form>
      <p className="hint">Stays in this browser, sent only to Google. Google may bill its use: restrict it to this site.</p>
      <p role="status" className="hint">{note}</p>
    </Section>
  );
}

function Server() {
  const { server, setServer } = useApp();
  const [url, setUrl] = useState(server?.url ?? '');
  const [state, setState] = useState<'' | 'busy' | 'fail'>('');
  useEffect(() => { if (server) setUrl(server.url); }, [server]);
  const connect = async () => {
    setState('busy');
    const found = await tryServer(url);
    if (found) setServer(found);
    setState(found ? '' : 'fail');
  };
  const forget = async () => { saveServer(null); setUrl(''); setServer(await findServer()); };
  return (
    <Section title="Server">
      <form onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <label className="label" htmlFor="s-url">Address</label>
        <div className="row"><input id="s-url" className="field num" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" value={url} onChange={(e) => { setUrl(e.target.value); setState(''); }} />
          <button className="btn" disabled={!url.trim() || state === 'busy'}>Connect</button>
          {server?.source === 'saved' && <button type="button" className="btn quiet" onClick={() => void forget()}>Forget</button>}</div>
      </form>
      <p role="status" className={state === 'fail' ? 'stop' : 'hint'}>
        {state === 'busy' ? 'Looking…' : state === 'fail' ? 'No server there. Use https://' : server ? <>Connected. <a href="#/online">Play</a></> : 'Not connected'}
      </p>
    </Section>
  );
}
