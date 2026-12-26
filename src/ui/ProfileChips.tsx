import { useState } from 'react';
import { encodeConfig } from '@shared/config.ts';
import type { GameConfig, Profile } from '@shared/types.ts';
import { Dialog } from './bits.tsx';
import { Icon } from './icons.tsx';
import { blocker, loadProfiles, newId, PRESETS, saveProfiles } from './setup.ts';

export function SaveDialog({ initial, title, onSave, onClose }: { initial: string; title: string; onSave(name: string): void; onClose(): void }) {
  const [name, setName] = useState(initial);
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
        <label className="label" htmlFor="pname">Name</label>
        <input id="pname" className="field" data-focus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <div className="dialog-go"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()}>Save</button></div>
      </form>
    </Dialog>
  );
}

/** One tap applies a profile to the mode being set up. `shared` is the name of a setup that came with a link. */
export function ProfileChips({ config, onChange, shared = '' }: { config: GameConfig; onChange(c: GameConfig): void; shared?: string }) {
  const [mine, setMine] = useState(loadProfiles);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [gone, setGone] = useState<{ p: Profile; at: number } | null>(null);
  const store = (next: Profile[], removed: typeof gone = null) => { setMine(next); setGone(removed); setNote(saveProfiles(next) ? '' : 'Storage is blocked: kept until you close this tab'); };
  const applied = (c: GameConfig): GameConfig => ({ ...structuredClone(c), mode: config.mode });
  const now = config.regions.length ? encodeConfig(config) : '';
  const all = [...mine, ...PRESETS], current = all.find((p) => encodeConfig(applied(p.config)) === now);
  return (
    <section className="step" aria-label="Profiles">
      <div className="chips profile-chips">
        {all.map((p) => {
          const at = mine.indexOf(p);
          const chip = <button key={p.id} type="button" className="chip" aria-pressed={p === current} onClick={() => onChange(applied(p.config))}><span><Icon name="check" size={16} />{p.name}</span></button>;
          return at < 0 ? chip : (
            <span key={p.id} className="chip-own">{chip}<button type="button" className="btn quiet square" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => store(mine.filter((x) => x !== p), { p, at })}><Icon name="close" size={16} /></button></span>
          );
        })}
        <button type="button" className="chip chip-save" disabled={!!blocker(config) || !!current} onClick={() => setSaving(true)}><span><Icon name="bookmark" size={16} />{shared && !current ? `Save “${shared}”` : 'Save'}</span></button>
      </div>
      <p className={note || gone ? 'hint' : 'sr-only'} role="status">{note}{gone && <>Deleted {gone.p.name} <button type="button" className="btn small" autoFocus onClick={() => store(mine.toSpliced(gone.at, 0, gone.p))}>Undo</button></>}</p>
      {saving && <SaveDialog title="Save profile" initial={shared} onClose={() => setSaving(false)} onSave={(name) => {
        store([...mine, { id: newId(), name, config }]); setSaving(false);
      }} />}
    </section>
  );
}
