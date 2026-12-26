import { useState } from 'react';
import type { Profile } from '@shared/types.ts';
import { go, useApp } from '../ui/app.ts';
import { CopyField, Dialog, Page } from '../ui/bits.tsx';
import { Icon } from '../ui/icons.tsx';
import { loadProfiles, newId, parseShare, PRESETS, saveProfiles, shareLink, shortLine } from '../ui/setup.ts';
import { SaveDialog } from './Setup.tsx';

export function Profiles() {
  const { setup, setSetup, play } = useApp();
  const [mine, setMine] = useState(loadProfiles);
  const [renaming, setRenaming] = useState<Profile | null>(null);
  const [sharing, setSharing] = useState<Profile | null>(null);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [gone, setGone] = useState<{ p: Profile; at: number } | null>(null);
  const save = (next: Profile[], message: string) => {
    setMine(next);
    setNote(saveProfiles(next) ? message : `${message} This browser blocks storage, so it is gone when you close the tab.`);
  };
  const edit = (p: Profile) => { setSetup({ ...setup, config: p.config }); go('#/setup'); };
  const copy = (p: Profile) => { setGone(null); save([...mine, { ...p, id: newId(), name: `${p.name} copy` }], `Added ${p.name} copy.`); };
  const imported = () => {
    const s = parseShare(link);
    if (!s) return setNote('That is not a GeoGames setup link.');
    setLink(''); setGone(null);
    save([...mine, { id: newId(), ...s }], `Added ${s.name}.`);
  };
  const card = (p: Profile, own: boolean) => (
    <li key={p.id} className="profile panel">
      <div><h3>{p.name}</h3><p className="muted">{shortLine(p.config)}</p></div>
      <div className="profile-go">
        <button className="btn primary" onClick={() => play(p.config, setup.names)} aria-label={`Play ${p.name}`}>Play</button>
        <button className="btn" onClick={() => edit(p)} aria-label={`Open ${p.name} in setup`}>Open</button>
        <span className="tools">
          {own && <button className="btn quiet square" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => setRenaming(p)}><Icon name="edit" size={18} /></button>}
          <button className="btn quiet square" aria-label={`Duplicate ${p.name}`} title="Duplicate" onClick={() => copy(p)}><Icon name="copy" size={18} /></button>
          <button className="btn quiet square" aria-label={`Share ${p.name}`} title="Share" onClick={() => setSharing(p)}><Icon name="link" size={18} /></button>
          {own && <button className="btn quiet square" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => { setGone({ p, at: mine.indexOf(p) }); save(mine.filter((x) => x.id !== p.id), `Deleted ${p.name}.`); }}><Icon name="trash" size={18} /></button>}
        </span>
      </div>
    </li>
  );
  return (
    <Page title="Profiles">
      <main className="stack">
        <p className={note ? 'notice' : 'sr-only'} role="status">{note}{gone && <button className="btn quiet small" onClick={() => { save(mine.toSpliced(gone.at, 0, gone.p), `Restored ${gone.p.name}.`); setGone(null); }}>Undo</button>}</p>
        <section>
          <h2 className="section">Yours</h2>
          {mine.length ? <ul className="cards">{mine.map((p) => card(p, true))}</ul>
            : <p className="muted">Nothing saved yet. <a href="#/setup">Set up a game</a> and save it, or duplicate one below.</p>}
          <form className="import" onSubmit={(e) => { e.preventDefault(); imported(); }}>
            <label className="label" htmlFor="imp">Add from a link</label>
            <div className="row"><input id="imp" className="field" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a shared setup link" /><button className="btn" disabled={!link.trim()}>Add</button></div>
          </form>
        </section>
        <section><h2 className="section">Ready-made</h2><ul className="cards">{PRESETS.map((p) => card(p, false))}</ul></section>
      </main>
      {renaming && <SaveDialog title="Rename profile" initial={renaming.name} onClose={() => setRenaming(null)} onSave={(name) => { save(mine.map((x) => (x.id === renaming.id ? { ...x, name } : x)), `Renamed to ${name}.`); setRenaming(null); }} />}
      {sharing && <Dialog title={`Share ${sharing.name}`} onClose={() => setSharing(null)}><CopyField label="Link to this setup" value={shareLink(sharing.name, sharing.config)} /></Dialog>}
    </Page>
  );
}
