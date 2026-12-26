import { useEffect, useState } from 'react';
import { Dialog, Page } from '../ui/bits.tsx';
import { Icon } from '../ui/icons.tsx';
import { SetupForm, Summary } from '../ui/SetupForm.tsx';
import { blocker, learnProgress, loadProfiles, newId, parseShare, saveProfiles } from '../ui/setup.ts';
import { useApp } from '../ui/app.ts';

export function SetupScreen({ query }: { query: string }) {
  const { setup, setSetup, play } = useApp();
  const [shared, setShared] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!query) return;
    const s = parseShare(`?${query}`);
    if (s) { setSetup({ ...setup, config: s.config }); setShared(s.name); } else setNote('This link does not hold a valid setup.');
    history.replaceState(null, '', '#/setup');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const stop = blocker(setup.config);
  const known = setup.config.mode === 'learn' ? learnProgress(setup.config) : null;
  return (
    <Page title="Set up a game" actions={<a className="btn" href="#/profiles"><Icon name="bookmark" size={18} />Profiles</a>}>
      <div className="with-side">
        <main>
          {shared && <p className="notice" role="status">Shared setup loaded: <b>{shared}</b>. Save it as a profile to keep it.</p>}
          {note && <p className="notice" role="status">{note}</p>}
          <SetupForm config={setup.config} onChange={(config) => setSetup({ ...setup, config })} names={setup.names} onNames={(names) => setSetup({ ...setup, names })} />
        </main>
        <aside className="side panel" aria-label="Summary">
          <Summary config={setup.config} onChange={(config) => setSetup({ ...setup, config })} />
          {known && !stop && <p className="known"><span><b className="num">{known.known.length}</b> of <span className="num">{known.total.toLocaleString('en')}</span> known already.</span>
            <button className="btn small" onClick={() => play(setup.config, setup.names, { fresh: true })}>Start over</button></p>}
          <div className="side-go">
            <button className="btn" onClick={() => setSaving(true)} disabled={!!stop}><Icon name="bookmark" size={18} /><span>Save<span className="wide-only"> as profile</span></span></button>
            <button className="btn primary big" disabled={!!stop} onClick={() => play(setup.config, setup.names)}>{known ? 'Continue' : 'Start'}</button>
          </div>
        </aside>
      </div>
      {saving && <SaveDialog initial={shared ?? ''} onClose={() => setSaving(false)} onSave={(name) => {
        const kept = saveProfiles([...loadProfiles(), { id: newId(), name, config: setup.config }]);
        setNote(kept ? `Saved as ${name}.` : `Saved as ${name}, but this browser blocks storage: it is gone when you close the tab.`);
        setShared(null); setSaving(false);
      }} />}
    </Page>
  );
}

export function SaveDialog({ initial, title = 'Save as profile', onSave, onClose }: { initial: string; title?: string; onSave(name: string): void; onClose(): void }) {
  const [name, setName] = useState(initial);
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
        <label className="label" htmlFor="pname">Name</label>
        <input id="pname" className="field" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <div className="dialog-go"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()}>Save</button></div>
      </form>
    </Dialog>
  );
}
