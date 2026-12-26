import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { DESIGNS, getDesign, getMode, loadFonts, resolvedMode, setDesign, setMode, subscribeDesign, type Mode } from './design.ts';
import { Dialog, Segmented } from './bits.tsx';
import { Icon } from './icons.tsx';
import { MiniGlobe } from './MiniGlobe.tsx';

export function DesignPicker() {
  const design = useSyncExternalStore(subscribeDesign, getDesign);
  const mode = useSyncExternalStore(subscribeDesign, getMode);
  const shown = useSyncExternalStore(subscribeDesign, resolvedMode);
  const name = useId();
  useEffect(() => DESIGNS.forEach((d) => loadFonts(d.id)), []);
  return (
    <div className="designs">
      <Segmented<Mode> label="Light or dark" hideLabel value={mode} onChange={setMode} options={[
        { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }, { value: 'system', label: 'System', icon: 'system' },
      ]} />
      <div className="previews" role="radiogroup" aria-label="Design">
        {DESIGNS.map((d) => (
          <label key={d.id} className="preview-pick">
            <input type="radio" name={name} checked={design === d.id} onChange={() => setDesign(d.id)} aria-label={d.name} />
            <span className="preview themed" data-design={d.id} data-mode={shown}><strong>{d.name}</strong><span className="pv-btn" /><MiniGlobe /></span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** One of the tools in the header; opens the picker. */
export function DesignButton() {
  const [open, setOpen] = useState(false);
  const design = useSyncExternalStore(subscribeDesign, getDesign);
  return (
    <>
      <button className="btn square" onClick={() => setOpen(true)} aria-label={`Design: ${DESIGNS.find((d) => d.id === design)!.name}. Change`}><Icon name="palette" /></button>
      {open && <Dialog title="Design" wide onClose={() => setOpen(false)}><DesignPicker /></Dialog>}
    </>
  );
}
