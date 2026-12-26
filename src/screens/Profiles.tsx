import { useState } from 'react';
import type { Profile } from '@shared/types.ts';
import { CopyField, Dialog } from '../ui/bits.tsx';
import { Icon } from '../ui/icons.tsx';
import { SaveDialog } from '../ui/ProfileChips.tsx';
import { loadProfiles, newId, parseShare, PRESETS, saveProfiles, shareLink, shortLine } from '../ui/setup.ts';

/** Rename, duplicate, share, import and delete; profiles are used in Customize. */
export function Profiles() {
  const [mine, setMine] = useState(loadProfiles);
  const [renaming, setRenaming] = useState<Profile | null>(null);
  const [sharing, setSharing] = useState<Profile | null>(null);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [gone, setGone] = useState<{ p: Profile; at: number } | null>(null);
  const save = (next: Profile[], message: string) => {
    setMine(next);
    setNote(saveProfiles(next) ? message : `${message}. Storage is blocked: kept until you close this tab`);
  };
  const copy = (p: Profile) => { setGone(null); save([...mine, { ...p, id: newId(), name: `${p.name} copy` }], `Added ${p.name} copy`); };
  const imported = () => {
    const s = parseShare(link);
    if (!s) return setNote('Not a GeoGames link');
    setLink(''); setGone(null);
    save([...mine, { id: newId(), ...s }], `Added ${s.name}`);
  };
  const row = (p: Profile, own: boolean) => (
    <li key={p.id} className="profile">
      <div><h3>{p.name}</h3><small className="muted">{shortLine(p.config)}</small></div>
      <span className="tools">
        {own && <button className="btn quiet square" aria-label={`Rename ${p.name}`} title="Rename" onClick={() => setRenaming(p)}><Icon name="edit" size={18} /></button>}
        <button className="btn quiet square" aria-label={`Duplicate ${p.name}`} title="Duplicate" onClick={() => copy(p)}><Icon name="copy" size={18} /></button>
        <button className="btn quiet square" aria-label={`Share ${p.name}`} title="Share" onClick={() => setSharing(p)}><Icon name="link" size={18} /></button>
        {own && <button className="btn quiet square" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => { setGone({ p, at: mine.indexOf(p) }); save(mine.filter((x) => x.id !== p.id), `Deleted ${p.name}`); }}><Icon name="trash" size={18} /></button>}
      </span>
    </li>
  );
  return (
    <>
      <p className={note ? 'notice' : 'sr-only'} role="status">{note}{gone && <button className="btn quiet small" onClick={() => { save(mine.toSpliced(gone.at, 0, gone.p), `Restored ${gone.p.name}`); setGone(null); }}>Undo</button>}</p>
      <ul className="profiles">{mine.map((p) => row(p, true))}{PRESETS.map((p) => row(p, false))}</ul>
      <form className="import" onSubmit={(e) => { e.preventDefault(); imported(); }}>
        <label className="label" htmlFor="imp">Import link</label>
        <div className="row"><input id="imp" className="field" value={link} onChange={(e) => setLink(e.target.value)} /><button className="btn" disabled={!link.trim()}>Add</button></div>
      </form>
      {renaming && <SaveDialog title="Rename" initial={renaming.name} onClose={() => setRenaming(null)} onSave={(name) => { save(mine.map((x) => (x.id === renaming.id ? { ...x, name } : x)), `Renamed to ${name}`); setRenaming(null); }} />}
      {sharing && <Dialog title={sharing.name} onClose={() => setSharing(null)}><CopyField label="Link" value={shareLink(sharing.name, sharing.config)} /></Dialog>}
    </>
  );
}
