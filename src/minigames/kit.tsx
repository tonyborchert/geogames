import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GameData } from '@shared/data';
import { search } from '@shared/text';
import type { Answer, AnswerResult, Choice, City, LngLat, PlayerState, Question, Region, Reveal, SessionView, Territory } from '@shared/types';
import { VIEWS } from '@shared/views';
import type { Camera, ClickInfo, Globe, Scene } from '../map/globe.ts';

export type Q<G extends Question['game']> = Extract<Question, { game: G }>;

/** Static data for the region being played. */
export interface Assets {
  data: GameData;
  region: Region;
  /** Territories in play, already limited by tier. */
  pool: Territory[];
  /** Everything that can be named: all countries, or the region's subdivisions. */
  all: Territory[];
  byId: Map<string, Territory>;
}

export interface Play {
  view: SessionView;
  meId: string;
  reveal: Reveal | null;
  /** Answer sent, or the round is over: controls stay visible but do nothing. */
  locked: boolean;
  /** What to send if time runs out now. */
  draft: { current: Answer | null };
  /** Several people take turns on this device, so nobody is "you". */
  shared: boolean;
  /** false: not sent, because the question had only just appeared and this was meant for the one before. */
  submit(a: Answer): boolean;
  early(): boolean;
  /** Typed while this question was on its way; text boxes start with it. */
  typed: string;
  assets: Assets;
  globe: Globe | null;
  layout: 'full' | 'corner' | 'hidden';
  setLayout(l: 'full' | 'corner' | 'hidden'): void;
}
export const PlayContext = createContext<Play | null>(null);
export const usePlay = () => useContext(PlayContext)!;

export function useScene(scene: Scene, onClick?: (c: ClickInfo) => void, onDrag?: (id: string, at: LngLat) => void): void {
  const { globe, early } = usePlay();
  useEffect(() => {
    if (!globe) return;
    globe.onClick = onClick ? (c) => { if (early()) return false; onClick(c); return true; } : null;
    globe.onDrag = onDrag ?? null;
    globe.apply(scene);
  });
  useEffect(() => () => { if (globe) { globe.cancelWait(); globe.onClick = globe.onDrag = null; } }, [globe]);
}

/** Registers the unsent answer; the stage submits it just before time is up. */
export function useDraft(answer: Answer | null): void {
  const { draft } = usePlay();
  useEffect(() => { draft.current = answer; });
  useEffect(() => () => { draft.current = null; }, [draft]);
}

const coarse = typeof matchMedia === 'function' ? matchMedia('(hover: none)') : null;
export const Tap = () => (coarse?.matches ? 'Tap' : 'Click');

export function useAsync<T>(make: (() => Promise<T>) | null, deps: unknown[]): { value: T | null; failed: boolean; retry(): void } {
  const [state, set] = useState<{ value: T | null; failed: boolean }>({ value: null, failed: false });
  const [attempt, again] = useState(0);
  useEffect(() => {
    let on = true;
    set({ value: null, failed: false });
    make?.().then((value) => on && set({ value, failed: false }), () => on && set({ value: null, failed: true }));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  return { ...state, retry: () => again((n) => n + 1) };
}

/** Window-wide key, ignored while a control that uses the key itself has focus. */
export function useKey(handler: ((e: KeyboardEvent) => boolean) | null): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.('input, select, textarea, [role=dialog]')) return;
      if (e.key === 'Enter' && (e.target as HTMLElement).closest?.('button, a')) return;
      // The shell may use Enter for "Next"; the press that answers must not also skip the solution.
      if (ref.current?.(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
}

export const names = (t: { name: string; aliases: string[] }) => [t.name, ...t.aliases];
export { fmtKm } from '../map/format.ts';
export const assetUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`;

/** Base scene of a region; games add to it. */
export function useRegionScene(phase: string, q: Question): Pick<Scene, 'base' | 'country' | 'members' | 'camera'> {
  const { assets: { region, pool } } = usePlay();
  const members = useMemo(() => (region.kind === 'area' ? pool.map((t) => t.id) : undefined), [region, pool]);
  const key = `${q.id}:${phase}`, { view } = q as { view?: 0 | 1 | 2 };
  return { base: 'borders', country: region.country, members, camera: view === undefined ? { key, region } : { key, ...startView(q.id, VIEWS[view]!) } };
}
/** One of the three sides of the world, a little different each time. The variation comes from the question's id alone, so it says nothing about the answer. */
function startView(id: string, [lng, lat]: LngLat): { globe: LngLat; zoom: number } {
  let h = 2166136261;
  const next = () => { h = Math.imul(h ^ (h >>> 15), 2246822519) ^ Math.imul(h ^ (h >>> 13), 3266489917); return ((h ^= h >>> 16) >>> 0) / 2 ** 32 - 0.5; };
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return { globe: [((lng + next() * 24 + 540) % 360) - 180, lat + next() * 16], zoom: next() * 0.24 };
}
export const lookAt = (q: Question, phase: string, points: LngLat[], minHalf?: number): Camera => ({ key: `${q.id}:${phase}`, points, minHalf });

// ───────────────────────── Card ─────────────────────────

export function Card({ title, note, children, wide, answerText }: { title: ReactNode; note?: ReactNode; children?: ReactNode; wide?: boolean; answerText?: (a: Answer) => string | null }) {
  const { reveal, locked, view, meId } = usePlay();
  const others = view.players.filter((p) => p.connected && !p.answered && p.id !== meId);
  const mine = reveal?.results[meId];
  return (
    <section className={`panel gg-card${wide ? ' wide' : ''}`} data-verdict={!mine || view.config.mode === 'survival' ? undefined : mine.correct ? 'ok' : 'no'} aria-label="Question">
      <h2 className="gg-title">{title}</h2>
      {note && <p className="gg-note">{note}</p>}
      {children}
      <div role="status">
        {!reveal && locked && others.length > 0 && <p className="gg-wait">Waiting for {others.length > 3 ? `${others.length} players` : others.map((p) => p.name).join(', ')}</p>}
        {reveal && <Results reveal={reveal} answerText={answerText} />}
      </div>
    </section>
  );
}

export const Sign = ({ ok }: { ok: boolean }) => (
  <svg className={`gg-sign ${ok ? 'ok' : 'no'}`} viewBox="0 0 24 24" width="22" height="22" role="img" aria-label={ok ? 'Correct' : 'Wrong'}>
    <path d={ok ? 'M6 12.5l4 4L18 8' : 'M7.5 7.5l9 9M16.5 7.5l-9 9'} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const Swatch = ({ color }: { color: string }) => <i className="gg-swatch" style={{ '--mark': color.startsWith('--') ? `var(${color})` : color } as React.CSSProperties} />;

function Results({ reveal, answerText }: { reveal: Reveal; answerText?: (a: Answer) => string | null }) {
  const { view, meId, shared } = usePlay();
  const rows = view.players.flatMap((p) => { const r = reveal.results[p.id]; return r ? [{ p, r }] : []; });
  const versus = view.config.mode === 'versus', choices = view.question && 'choices' in view.question ? view.question.choices : undefined;
  const solved = 'label' in reveal.solution ? reveal.solution.label : 'name' in reveal.solution ? reveal.solution.name : undefined;
  const line = (p: PlayerState, r: AnswerResult) => {
    if (r.correct && r.detail === solved) return null; // the title says it already
    const a = r.answer, own = a.type === 'skip' ? null : answerText?.(a);
    // A wrong name is the player's word, not a fact.
    const word = r.correct ? null : a.type === 'text' ? a.text : a.type === 'territory' ? choices?.find((c) => c.id === a.id)?.label : null;
    if (word) return `${p.id === meId && !shared ? 'You said' : 'Said'} ${word}`;
    return [own, r.detail.replace(/, best is [\d.,]+( k?m)?/, '') || (a.type === 'skip' ? 'No answer' : null)].filter(Boolean).join(' · ');
  };
  const points = (r: AnswerResult) => `+${Math.round(r.score * 1000).toLocaleString('en')}`;
  if (rows.length < 2) {
    const one = rows[0];
    return one ? <p className="gg-verdict"><Sign ok={one.r.correct} /><span>{line(one.p, one.r) || (one.r.correct ? 'Correct' : 'Not this time')}{versus && <span className="muted">, {points(one.r)} points</span>}</span></p> : null;
  }
  return (
    <ul className="gg-results">
      {rows.map(({ p, r }) => (
        <li key={p.id} className={p.id === meId && !shared ? 'me' : ''}><Swatch color={p.color} /><b>{p.name}</b><span>{line(p, r)}</span>
          {versus && <span className="gg-points num"><b>{points(r)}</b></span>}<Sign ok={r.correct} /></li>
      ))}
    </ul>
  );
}

// ───────────────────────── Inputs ─────────────────────────

/** Focuses without scrolling the page under a phone keyboard. */
export const focusSoon = (el: HTMLElement | null) => el?.focus({ preventScroll: true });
/** Typing after turning the globe still lands in the box. */
export function useTypeAnywhere(ref: React.RefObject<HTMLInputElement | null>, off: boolean): void {
  useKey(off ? null : (e) => { if (e.key.length === 1 && !' +-='.includes(e.key)) focusSoon(ref.current); return false; });
}
/** Stops this Enter from also reaching the shell's shortcuts. */
export const claim = (e: React.KeyboardEvent | React.FormEvent) => { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); };

export function TextAnswer({ label, onSubmit }: { label: string; onSubmit(text: string): void }) {
  const { locked, typed } = usePlay();
  const [text, setText] = useState(typed);
  useDraft(text.trim() ? { type: 'text', text: text.trim() } : null);
  const ref = useRef<HTMLInputElement>(null);
  useTypeAnywhere(ref, locked);
  useEffect(() => focusSoon(ref.current), []);
  const send = () => { if (text.trim() && !locked) onSubmit(text.trim()); };
  return (
    <div className="gg-row">
      <input ref={ref} className="field" value={text} onChange={(e) => setText(e.target.value)} readOnly={locked} aria-label={label} placeholder={label}
        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { claim(e); if (!e.repeat) send(); } }}
        autoComplete="off" autoCorrect="off" autoCapitalize="words" spellCheck={false} enterKeyHint="send" maxLength={80} />
      {!locked && <button type="button" className="btn primary" onClick={send} disabled={!text.trim()}>Answer</button>}
    </div>
  );
}

export function Choices({ choices, rightId, onPick }: { choices: Choice[]; rightId?: string; onPick(id: string): boolean }) {
  const { locked, reveal, meId } = usePlay();
  const [picked, setPicked] = useState<string | null>(null);
  const mine = reveal?.results[meId]?.answer;
  const chosen = mine?.type === 'territory' ? mine.id : picked;
  const pick = (id: string) => { if (!locked && onPick(id)) setPicked(id); };
  useKey(locked ? null : (e) => { const c = choices[Number(e.key) - 1]; if (c) pick(c.id); return !!c; });
  return (
    <div className="gg-choices">
      {choices.map((c, i) => {
        const state = reveal ? (c.id === rightId ? 'right' : c.id === chosen ? 'wrong' : '') : c.id === chosen ? 'picked' : '';
        return (
          <button key={c.id} type="button" className={`btn gg-choice ${state}`} disabled={locked && !state} aria-disabled={locked} aria-pressed={c.id === chosen} onClick={() => pick(c.id)}>
            <kbd>{i + 1}</kbd><span>{c.label}</span>{(state === 'right' || state === 'wrong') && <Sign ok={state === 'right'} />}
          </button>
        );
      })}
    </div>
  );
}

/** Text box with suggestions from two letters on. Enter takes the highlighted one; Enter on an empty box calls onEmptyEnter. */
export function Combo<T extends { id: string; name: string; aliases: string[] }>({ items, label, hint, onPick, onActive, onEmptyEnter, onEmptyBackspace, disabled }: {
  items: readonly T[]; label: string; hint?: (item: T, shown: T[]) => string | undefined;
  onPick(item: T): void; /** The suggestion Enter would take. */ onActive?(item: T | null): void; onEmptyEnter?(): void; onEmptyBackspace?(): void; disabled?: boolean;
}) {
  const [text, setText] = useState(usePlay().typed);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const id = useId(), ref = useRef<HTMLInputElement>(null);
  useTypeAnywhere(ref, !!disabled);
  useEffect(() => focusSoon(ref.current), []);
  const found = useMemo(() => (text.trim().length >= 2 ? search(text, items, names, 7) : []), [text, items]);
  useEffect(() => { onActive?.(found[active] ?? null); }, [found, active]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (item: T | undefined) => { if (!item || disabled) return; onPick(item); setText(''); setOpen(false); setActive(0); ref.current?.focus({ preventScroll: true }); };
  const shown = open && !disabled && text.trim().length >= 2;
  return (
    <div className="gg-combo">
      <input ref={ref} className="field" role="combobox" aria-expanded={shown} aria-controls={`${id}l`} aria-activedescendant={shown && found[active] ? `${id}${active}` : undefined}
        aria-autocomplete="list" aria-label={label} placeholder={label} value={text} readOnly={disabled}
        autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={80}
        onChange={(e) => { setText(e.target.value); setActive(0); setOpen(true); }} onBlur={() => setOpen(false)} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setActive((active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length); }
          else if (e.key === 'Enter') { claim(e); if (!e.repeat) { if (text.trim()) pick(found[active]); else onEmptyEnter?.(); } }
          else if (e.key === 'Escape' && text) { e.stopPropagation(); setText(''); }
          else if (e.key === 'Backspace' && !text) onEmptyBackspace?.();
        }} />
      {shown && (
        <ul id={`${id}l`} role="listbox" className="gg-list" aria-label={label}>
          {found.map((item, i) => (
            <li key={item.id} id={`${id}${i}`} role="option" aria-selected={i === active} onPointerDown={(e) => e.preventDefault()} onPointerMove={() => i !== active && setActive(i)} onClick={() => pick(item)}>
              <span>{item.name}</span><small>{hint?.(item, found)}</small>
            </li>
          ))}
          {!found.length && <li className="none" role="option" aria-selected={false} aria-disabled>No match</li>}
        </ul>
      )}
    </div>
  );
}

/** Tells cities apart: country always, plus the state when two of the same name share it, plus size as a last resort. */
export function cityHint(byCountry: Map<string, Territory>) {
  return (c: City, shown: City[]) => {
    const country = byCountry.get(c.country)?.name ?? c.country;
    const twins = shown.filter((o) => o !== c && o.name === c.name && o.country === c.country);
    if (!twins.length) return country;
    const sub = /-([A-Z]{2,3})$/.exec(c.sub ?? '')?.[1]; // numeric codes say nothing
    return sub && !twins.some((o) => o.sub === c.sub) ? `${sub}, ${country}` : `${sub ? `${sub}, ` : ''}${country}, pop. ${c.pop.toLocaleString('en-US')}`;
  };
}
