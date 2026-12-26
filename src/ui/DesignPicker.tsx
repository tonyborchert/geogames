import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { DESIGN_GROUPS, DESIGNS, getDesign, getMode, loadFonts, resolvedMode, setDesign, setMode, subscribeDesign, type Mode } from './design.ts';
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
      <Segmented<Mode> label="Light or dark" value={mode} onChange={setMode} options={[
        { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }, { value: 'system', label: 'System', icon: 'system' },
      ]} />
      {DESIGN_GROUPS.map((g) => (
      <fieldset key={g.name} className="seg-set">
        <legend className="label">{g.name}</legend>
        <div className="previews">
          {DESIGNS.filter((d) => g.ids.includes(d.id)).map((d) => (
            <label key={d.id} className="preview-pick">
              <input type="radio" name={name} checked={design === d.id} onChange={() => setDesign(d.id)} aria-label={`${d.name}: ${d.blurb}`} />
              <span className="preview themed" data-design={d.id} data-mode={shown}>
                <span className="pv-card">
                  <strong>{d.name}</strong>
                  <small>{d.blurb}</small>
                  <span className="pv-row"><span className="pv-btn">Play</span><span className="pv-num">1,204 km</span></span>
                </span>
                <MiniGlobe />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      ))}
    </div>
  );
}

/** Compact control: shows the active design as a tiny globe and opens the full picker. */
export function DesignButton({ iconOnly }: { iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const design = useSyncExternalStore(subscribeDesign, getDesign);
  const name = DESIGNS.find((d) => d.id === design)!.name;
  return (
    <>
      <button className={`btn ${iconOnly ? 'quiet square' : ''}`} onClick={() => setOpen(true)} aria-label={`Design: ${name}. Change`}>
        {iconOnly ? <Icon name="palette" /> : <><MiniGlobe className="tiny" /><span className="d-name">{name}</span></>}
      </button>
      {open && <Dialog title="Design" wide onClose={() => setOpen(false)}><DesignPicker /></Dialog>}
    </>
  );
}
