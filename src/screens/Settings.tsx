import { useEffect, useId, useState, type ReactNode } from 'react';
import { isDiscord } from '../net/frame.ts';
import { findServer, saveServer, tryServer } from '../net/serverUrl.ts';
import { useApp } from '../ui/app.ts';
import { DesignPicker } from '../ui/DesignPicker.tsx';
import { Icon } from '../ui/icons.tsx';
import { Page } from '../ui/Page.tsx';
import { Profiles } from './Profiles.tsx';
import { playerName, savePlayerName } from '../ui/setup.ts';

const Section = ({ title, children }: { title: string; children: ReactNode }) => {
  const id = useId();
  return <section className="panel" aria-labelledby={id}><h2 id={id}>{title}</h2>{children}</section>;
};
/** What few people need stays behind its name. */
const Fold = ({ title, state, children }: { title: string; state?: string; children: ReactNode }) =>
  <details className="panel fold"><summary><h2>{title}</h2>{state && <span className="muted">{state}</span>}<Icon name="down" size={18} /></summary><div className="stack">{children}</div></details>;

export function Settings() {
  const [name, setName] = useState(playerName);
  return (
    <Page title="Settings">
      <div className="stack settings">
        <section aria-labelledby="s-design"><h2 id="s-design">Design</h2><DesignPicker /></section>
        <div className="cards">
        <Section title="Profiles"><Profiles /></Section>
        <div className="stack tight">
        <Section title="Name">
          <input id="s-name" aria-label="Your name" className="field" maxLength={24} value={name} onChange={(e) => { setName(e.target.value); savePlayerName(e.target.value.trim()); }} />
        </Section>
        {!isDiscord() && <MapsKey />}
        {!isDiscord() && <Server />}
        <Fold title="Sources">
          <ul className="sources">
            <Source href="https://www.naturalearthdata.com" name="Natural Earth">borders, public domain</Source>
            <Source href="https://www.geonames.org" name="GeoNames">cities, CC BY 4.0</Source>
            <Source href="https://data.worldbank.org" name="World Bank">figures, CC BY 4.0</Source>
            <Source href="https://ec.europa.eu/eurostat" name="Eurostat">European regions, © European Union, CC BY 4.0</Source>
            <Source href="https://www.wikidata.org" name="Wikidata">states, CC0</Source>
            <Source href="https://github.com/mledoze/countries" name="mledoze/countries">countries, ODbL 1.0</Source>
            <Source href="https://www.geoboundaries.org" name="geoBoundaries">detailed borders, CC BY 4.0; also BPS / OCHA and ISTAT</Source>
            <Source href="https://www.openstreetmap.org/copyright" name="© OpenStreetMap contributors">detailed coasts, small states and some regions, ODbL</Source>
            <Source href="https://flagicons.lipis.dev" name="flag-icons">country flags, MIT</Source>
            <Source href="https://commons.wikimedia.org" name="Wikimedia Commons">state flags, see below</Source>
            <Source href="https://maplibre.org" name="MapLibre">globe, BSD 3-Clause</Source>
          </ul>
          <FlagCredits />
        </Fold>
        </div>
        </div>
      </div>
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
    <Fold title="Street View" state={works ? 'On' : 'Off'}>
      <form onSubmit={(e) => { e.preventDefault(); save(key.trim()); }}>
        <label className="label" htmlFor="s-key">Google Maps API key</label>
        <div className="row"><input id="s-key" className="field num" autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); setNote(''); }} /><button className="btn" disabled={!api}>Save</button>
          {key && <button type="button" className="btn quiet" disabled={!api} onClick={() => save('')}>Remove</button>}</div>
      </form>
      <p className="hint">Off without a server or your own key. The key stays in this browser and goes only to Google, who may bill its use: restrict it to this site.</p>
      <p role="status" className="hint">{note}</p>
    </Fold>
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
    <Fold title="Server" state={server ? 'On' : 'Off'}>
      <form onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <label className="label" htmlFor="s-url">Address</label>
        <div className="row"><input id="s-url" className="field num" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" value={url} onChange={(e) => { setUrl(e.target.value); setState(''); }} />
          <button className="btn" disabled={!url.trim() || state === 'busy'}>Connect</button>
          {server?.source === 'saved' && <button type="button" className="btn quiet" onClick={() => void forget()}>Forget</button>}</div>
      </form>
      <p role="status" className={state === 'fail' ? 'stop' : 'hint'}>
        {state === 'busy' ? 'Looking…' : state === 'fail' ? 'No server there. Use https://' : server ? <>Connected. <a href="#/online">Play</a></> : 'Not connected'}
      </p>
    </Fold>
  );
}
