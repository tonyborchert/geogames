import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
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

/** Copies a link; where the browser does not allow it, shows it to copy by hand. */
export function CopyField({ value }: { value: string }) {
  const [state, setState] = useState<'' | 'done' | 'hand'>('');
  useEffect(() => { if (state !== 'done') return; const t = setTimeout(() => setState(''), 2000); return () => clearTimeout(t); }, [state]);
  if (state === 'hand') return <input className="field" aria-label="Link" readOnly autoFocus value={value} onFocus={(e) => e.target.select()} />;
  return (
    <button type="button" className="btn" value={value} onClick={() => { navigator.clipboard.writeText(value).then(() => setState('done')).catch(() => setState('hand')); }}>
      <Icon name={state ? 'check' : 'link'} size={18} /><span aria-live="polite">{state ? 'Copied' : 'Copy link'}</span>
    </button>
  );
}
