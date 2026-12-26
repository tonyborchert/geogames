import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS } from '@shared/types.ts';
import { MODES } from './catalog.ts';
import { Icon, type IconName } from './icons.tsx';

/** A radio group that looks like one control. Real radios, so arrow keys work. */
export function Segmented<T extends string | number>({ label, value, options, onChange, hideLabel, hint }: {
  label: string; value: T; options: { value: T; label: string; icon?: IconName }[]; onChange(v: T): void; hideLabel?: boolean; hint?: string;
}) {
  const name = useId();
  return (
    <fieldset className="seg-set">
      <legend className={hideLabel ? 'sr-only' : 'label'}>{label}</legend>
      <div className="seg">
        {options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.icon && <Icon name={o.icon} size={18} />}{o.label}</span>
          </label>
        ))}
      </div>
      {hint && <p className="hint">{hint}</p>}
    </fieldset>
  );
}

export function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange(v: boolean): void }) {
  const id = useId();
  return (
    <div className="switch">
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}h` : undefined} />
      <label htmlFor={id}>{label}</label>
      {hint && <p className="hint" id={`${id}h`}>{hint}</p>}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide, ask, className = '' }: { title: string; onClose(): void; children: ReactNode; wide?: boolean; /** A question whose buttons are its only ways out. */ ask?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
    // showModal() takes the focus to the close button, whatever autoFocus said; `data-focus` marks where it belongs.
    const first = d.querySelector<HTMLElement>('[data-focus]') ?? (ask ? d.querySelector<HTMLElement>('.dialog-go .primary') : null);
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
    return () => { d.close?.(); before?.focus?.(); };
  }, []);
  return (
    <dialog ref={ref} className={`panel dialog${wide ? ' wide' : ''}${ask ? ' ask' : ''} ${className}`} aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-in">
        <header><h2 id={id}>{title}</h2>{!ask && <button className="btn quiet square" onClick={onClose} aria-label="Close"><Icon name="close" /></button>}</header>
        {children}
      </div>
    </dialog>
  );
}

const wide = typeof matchMedia === 'function' ? matchMedia('(min-width: 900px)') : null;
/** Room for two columns. */
export const useWide = () => useSyncExternalStore((f) => { wide?.addEventListener('change', f); return () => wide?.removeEventListener('change', f); }, () => wide?.matches ?? true);

const hovers = globalThis.matchMedia?.('(hover: hover)');
/** For a field that would bring up the keyboard of a phone unasked. */
export const focusHere = () => hovers?.matches || undefined;

export function Page({ title, back = '#/', children, actions }: { title: string; back?: string | (() => void); children: ReactNode; actions?: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.title = `${title} · GeoGames`; h.current?.focus(); }, [title]);
  return (
    <div className="page">
      <header className="page-head">
        {typeof back === 'string'
          ? <a className="btn square" href={back} aria-label="Back"><Icon name="back" /></a>
          : <button className="btn square" onClick={back} aria-label="Back"><Icon name="back" /></button>}
        <h1 ref={h} tabIndex={-1}>{title}</h1>
        <div className="page-actions">{actions}</div>
      </header>
      {children}
    </div>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'' | 'Copied' | 'Copy the selected text'>('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setState('Copied'); }
    catch { input.current?.select(); setState('Copy the selected text'); }
  };
  return (
    <div className="copy">
      <label className="label" htmlFor={id}>{label}</label>
      <div className="row"><input id={id} ref={input} className="field" readOnly value={value} onFocus={(e) => e.target.select()} />
        <button className="btn" onClick={copy}><Icon name="copy" size={18} />Copy</button></div>
      <p className="hint" role="status">{state}</p>
    </div>
  );
}

/** The only place that explains the games. */
export function Help({ mode }: { mode?: string }) {
  const [open, setOpen] = useState(false);
  const rule = MODES.find((m) => m.id === mode);
  return (
    <>
      <button className="btn quiet square" aria-label="Help" onClick={() => setOpen(true)}><Icon name="help" /></button>
      {open && (
        <Dialog title="Help" onClose={() => setOpen(false)}>
          <ul className="help">
            {rule && <li><Icon name={rule.id} size={26} /><b>{rule.name}</b><span>{rule.blurb}</span></li>}
            {MINIGAME_IDS.map((g) => <li key={g}><Icon name={g} size={26} /><b>{MINIGAMES[g].name}</b><span>{MINIGAMES[g].blurb}</span></li>)}
          </ul>
        </Dialog>
      )}
    </>
  );
}
