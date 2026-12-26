import { useEffect, useId, useState, type ReactNode } from 'react';
import { isDiscord } from '../net/frame.ts';
import { findServer, saveServer, tryServer } from '../net/serverUrl.ts';
import { useApp } from '../ui/app.ts';
import { Page } from '../ui/bits.tsx';
import { DesignPicker } from '../ui/DesignPicker.tsx';
import { playerName, savePlayerName } from '../ui/setup.ts';

const Section = ({ title, children }: { title: string; children: ReactNode }) => {
  const id = useId();
  return <section aria-labelledby={id}><h2 id={id}>{title}</h2>{children}</section>;
};

export function Settings() {
  const [name, setName] = useState(playerName);
  return (
    <Page title="Settings">
      <main className="settings">
        <Section title="Look"><DesignPicker /></Section>
        <Section title="Your name">
          <label className="label" htmlFor="s-name">Shown to others in online rooms</label>
          <input id="s-name" className="field" maxLength={24} value={name} placeholder="Player" onChange={(e) => { setName(e.target.value); savePlayerName(e.target.value.trim()); }} />
        </Section>
        {!isDiscord() && <MapsKey />}
        {!isDiscord() && <Server />}
        <Section title="Sources">
          <ul className="sources">
            <Source href="https://www.naturalearthdata.com" name="Natural Earth">outlines and borders, public domain. Made with Natural Earth.</Source>
            <Source href="https://www.geonames.org" name="GeoNames">city data, © GeoNames, CC BY 4.0</Source>
            <Source href="https://data.worldbank.org" name="World Bank">country figures, CC BY 4.0</Source>
            <Source href="https://ec.europa.eu/eurostat" name="Eurostat">population of European regions, © European Union, CC BY 4.0</Source>
            <Source href="https://www.wikidata.org" name="Wikidata">names, capitals, areas and population of states, CC0</Source>
            <Source href="https://github.com/mledoze/countries" name="mledoze/countries">country names and areas, ODbL 1.0</Source>
            <Source href="https://www.geoboundaries.org" name="geoBoundaries">Indonesian boundaries by BPS and OCHA, CC BY 3.0 IGO</Source>
            <Source href="https://flagicons.lipis.dev" name="flag-icons">country flags, MIT</Source>
            <Source href="https://commons.wikimedia.org" name="Wikimedia Commons">state flags by its contributors, listed below</Source>
            <Source href="https://www.esri.com" name="Esri World Imagery">satellite pictures by Esri, Maxar, Earthstar Geographics and the GIS User Community</Source>
            <Source href="https://maplibre.org" name="MapLibre">draws the globe, BSD 3-Clause</Source>
          </ul>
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
      <summary>Authors of the state flags</summary>
      {list ? <ul className="sources">{list.map((c) => (
        <li key={c.file}><a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(c.file)}`} target="_blank" rel="noreferrer">{c.file.replace(/\.\w+$/, '')}</a>: {c.author}, {c.licence}</li>
      ))}</ul> : <p className="hint" role="status">{failed ? 'The list did not load. Close and open it to try again.' : 'Loading…'}</p>}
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
  useEffect(() => { void import('../map/google.ts').then((m) => { setApi(m); }).catch(() => setNote('This part did not load. Reload the page.')); }, []);
  const save = (k: string) => {
    api?.setMapsKey(k); setKey(k);
    setNote(k ? 'Saved. Reload the page to use it.' : api?.getMapsKey() ? 'Removed. The key of this site is used again after a reload.' : 'Removed. Where am I? shows satellite pictures.');
  };
  const siteKey = !key && !!api?.getMapsKey();
  return (
    <Section title="Google Street View">
      {siteKey ? <p>Street View already works in Where am I?, with a key that belongs to this site. You can use your own instead.</p>
        : <p>Where am I? shows Street View when you add your own Google Maps key. Without one it shows a satellite picture of the place instead. Everything else works the same.</p>}
      <form onSubmit={(e) => { e.preventDefault(); save(key.trim()); }}>
        <label className="label" htmlFor="s-key" style={{ marginTop: 14 }}>Google Maps JavaScript API key</label>
        <div className="row"><input id="s-key" className="field num" autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); setNote(''); }} /><button className="btn" disabled={!api}>Save</button>
          {key && <button type="button" className="btn quiet" disabled={!api} onClick={() => save('')}>Remove</button>}</div>
      </form>
      <p className="hint">Your key is stored only in this browser and sent only to Google. Restrict the key to this website in the Google Cloud console, because Google may bill its use.</p>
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
    <Section title="Connect to a server">
      <p className="muted">Online rooms need a game server. Paste the address you were given.</p>
      <form onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <label className="label" htmlFor="s-url" style={{ marginTop: 14 }}>Server address</label>
        <div className="row"><input id="s-url" className="field num" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" value={url} onChange={(e) => { setUrl(e.target.value); setState(''); }} />
          <button className="btn" disabled={!url.trim() || state === 'busy'}>Connect</button>
          {server?.source === 'saved' && <button type="button" className="btn quiet" onClick={() => void forget()}>Forget</button>}</div>
      </form>
      <p role="status" className={state === 'fail' ? 'stop' : 'hint'}>
        {state === 'busy' ? 'Looking for the server…' : state === 'fail' ? 'No GeoGames server answers at that address. It must start with https://.' : server ? <>Connected. <a href="#/online">Play online</a></> : 'Not connected.'}
      </p>
    </Section>
  );
}
