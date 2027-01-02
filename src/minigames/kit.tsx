import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GameData } from '@shared/data';
import { sameName, search } from '@shared/text';
import type { Answer, AnswerResult, Choice, City, LngLat, Question, Region, Reveal, SessionView, Territory, Verdict } from '@shared/types';
import { type Camera, type ClickInfo, type Globe, type Mark, type Scene } from '../map/globe.ts';
import { bboxPoints } from '../map/view.ts';
import { animate } from '../ui/feel.ts';
import { VerdictBadge, VERDICTS, verdictOf } from '../ui/Verdict.tsx';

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
  /** false: not sent, because an answer is already on its way. */
  submit(a: Answer): boolean;
  /** Border hop and Short trip: what has been named so far. */
  progress(a: Answer): void;
  assets: Assets;
  globe: Globe | null;
  layout: 'full' | 'corner';
  setLayout(l: 'full' | 'corner'): void;
}
export const PlayContext = createContext<Play | null>(null);
export const usePlay = () => useContext(PlayContext)!;

export function useScene(scene: Scene, onClick?: (c: ClickInfo) => void, onDrag?: (id: string, at: LngLat) => void): void {
  const { globe } = usePlay();
  useEffect(() => {
    if (!globe) return;
    globe.onClick = onClick ?? null;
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
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.('input, select, textarea, [role=dialog]')) return;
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
  const key = `${q.id}:${phase}`;
  return { base: 'borders', country: region.country, members, camera: region.kind === 'world' ? { key, globe: startAt(q.id) } : { key, region } };
}
/** Any side of the world but the open Pacific, where next to nothing would show, whatever is asked: the place comes from the question's id alone, so it says nothing about the answer and is the same for everybody. */
export function startAt(id: string): LngLat {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const next = () => { h = Math.imul(h ^ (h >>> 15), 2246822519); h = Math.imul(h ^ (h >>> 13), 3266489917); return ((h ^= h >>> 16) >>> 0) / 2 ** 32; };
  return [next() * 265 - 115, next() * 65 - 20];
}
export const lookAt = (q: Question, phase: string, points: LngLat[], minHalf?: number): Camera => ({ key: `${q.id}:${phase}`, points, minHalf });
/** One place, always near enough to see its shape. It fills a good part of the free space; a small one keeps some surroundings, an island more. */
export const showPlace = (q: Question, phase: string, t: Territory, share = 0.5, more?: LngLat[], { at, minHalf = t.areaKm2 > 5000 ? 1 : t.neighbors.length ? 1.2 : 3.5 }: { at?: LngLat; minHalf?: number } = {}): Camera =>
  ({ key: `${q.id}:${phase}`, place: t.id, share, more, at, minHalf, quick: phase === 'r' });
/** The one kind of label for a place. */
export const nameOf = (t: Territory, color: string, id = `n-${t.id}`, label = t.name): Mark => ({ id, kind: 'label', at: t.center, label, color, box: t.bbox, of: t.id });

/** "the United States", as it stands in a sentence. */
const THE = /^(United |Netherlands|Philippines|Maldives|Bahamas|Gambia|Comoros|Seychelles|DR Congo|Democratic Republic|Dominican Republic|Central African Republic|Czech Republic|Republic of)|Islands$/;
export const the = (name: string): string => (THE.test(name) ? `the ${name}` : name);
/** A city with its country, for the solution only. City states are named once. */
export const placed = (city: string, home?: string) => (home && home !== city ? `${city}, ${home}` : city);

// ───────────────────────── Card ─────────────────────────

export interface CardProps {
  /** The task in one line. */
  ask: ReactNode;
  /** The answer itself, which takes the place of the task on reveal. */
  solution: ReactNode;
  /** What the question is about: a flag, figures, a legend. */
  thing?: ReactNode;
  input?: ReactNode;
  /** Answers what the player just did, never explains the task. */
  note?: ReactNode;
  /** The one button that sends the answer; games that answer with a single click or tap have none. */
  answer?: { ready: boolean; send(): void; /** Enter does it as well, so only fingers get a button. */ typed?: boolean };
  /** Shows a player's answer in a way of its own; undefined leaves it to the card. */
  told?(a: Answer): ReactNode;
  wide?: boolean;
}

/** The best verdict among some answers, none without any. */
export const bestOf = (results: AnswerResult[]): Verdict | null => { const all = results.map(verdictOf); return (Object.keys(VERDICTS) as Verdict[]).find((v) => all.includes(v)) ?? null; };

/** The question card of every minigame: headline, thing, input, players, always in this order. */
export function Card({ ask, solution, thing, input, note, answer, told, wide }: CardProps) {
  const { reveal, locked, view, meId, shared } = usePlay();
  const others = view.players.filter((p) => p.connected && !p.answered && p.id !== meId);
  // Taking turns on one device, nobody is "you", so the best answer counts.
  const verdict = reveal && bestOf(shared ? Object.values(reveal.results) : reveal.results[meId] ? [reveal.results[meId]] : []);
  const waiting = locked && others.length > 0 && (others.length > 3 ? `${others.length} players` : others.map((p) => p.name).join(', '));
  return (
    <section className={`panel gg-card${wide ? ' wide' : ''}`} data-verdict={verdict ?? undefined} aria-label="Question">
      <h2 className="gg-title" data-slot="headline">{reveal ? <>{verdict && <VerdictBadge of={verdict} big />}<span>{solution ?? ask}</span>{view.players.length === 1 && <span className="sr-only"> {reveal.results[meId]?.detail}</span>}</> : ask}</h2>
      {thing && <div className="gg-thing" data-slot="thing">{thing}</div>}
      {reveal ? <Players reveal={reveal} told={told} /> : (input || note || answer || waiting) && (
        <div className={`gg-input${answer?.typed ? ' typed' : ''}`} data-slot="input">
          {input}
          {note && <p className="gg-note" role="status">{note}</p>}
          {waiting ? <p className="gg-note" role="status">Waiting for {waiting}</p>
            : answer && !locked && <button type="button" className="btn primary gg-answer" disabled={!answer.ready} onClick={answer.send}>Answer</button>}
        </div>
      )}
    </section>
  );
}

export const Swatch = ({ color }: { color: string }) => <i className="gg-swatch" style={{ '--mark': color.startsWith('--') ? `var(${color})` : color } as React.CSSProperties} />;

function Players({ reveal, told }: { reveal: Reveal; told?: CardProps['told'] }) {
  const { view, meId, shared } = usePlay();
  const rows = view.players.flatMap((p) => { const r = reveal.results[p.id]; return r ? [{ p, r }] : []; }), many = view.players.length > 1;
  const versus = view.config.mode === 'versus', choices = view.question && 'choices' in view.question ? view.question.choices : undefined;
  /** The player's own wrong word, or one figure. */
  const said = (r: AnswerResult): ReactNode => {
    const a = r.answer, own = told?.(a);
    if (own !== undefined) return own;
    switch (a.type) {
      case 'skip': return null;
      case 'text': case 'territory': { const word = a.type === 'text' ? a.text : choices?.find((c) => c.id === a.id)?.label; return r.correct || !word ? null : <s>{word}</s>; }
      case 'number': return r.detail;
      case 'point': case 'city': if (!many) return null; // it stands at the pin; falls through
      case 'path': if (r.correct && !/ k?m\b/.test(r.detail) && r.score === 1) return null; // falls through
      default: return /less than 1°/.test(r.detail) ? '<1°' : (/\d+°/.exec(r.detail) ?? /[\d.,]+ k?m\b/.exec(r.detail) ?? /^\d+ (of \d+|\S+)/.exec(r.detail))?.[0].replace(/,$/, '') ?? null;
    }
  };
  if (!rows.length || (!many && !said(rows[0]!.r) && !versus)) return null;
  return (
    <ul className="gg-results" data-slot="players">
      {rows.map(({ p, r }) => (
        <li key={p.id} className={p.id === meId && !shared && many ? 'me' : ''}>
          {many && <Swatch color={p.color} />}<div>{many && <b>{p.name}</b>}<span className="num">{said(r)}</span></div>
          {versus && <b className="gg-points num">+{(r.points ?? Math.round(1000 * r.score)).toLocaleString('en')}</b>}{many && <VerdictBadge of={verdictOf(r)} />}
        </li>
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

/** Enter that sends: not one that is held down, and not the one that ends an input method's composition. */
const sends = (e: React.KeyboardEvent) => e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing && e.keyCode !== 229;
/** The answer is no answer: the field shakes, nothing is sent, nothing is lost. */
export const refuse = () => animate(document.querySelector('.gg-input .field'), [0, -7, 6, -5, 3, 0].map((x) => ({ translate: `${x}px 0` })), { duration: 300 });

/** A name typed out, for the card's `input` and `answer`. One Enter sends it, unless nothing on earth has a name like that. */
export function useText(label: string, onSubmit: (text: string) => void, known: (text: string) => boolean): Pick<CardProps, 'input' | 'answer'> {
  const { locked } = usePlay();
  const [text, setText] = useState('');
  useDraft(text.trim() ? { type: 'text', text: text.trim() } : null);
  const send = () => { const t = text.trim(); if (t && !locked) { if (known(t)) onSubmit(t); else refuse(); } };
  return { input: <TextField label={label} value={text} onChange={setText} onEnter={send} />, answer: { ready: !!text.trim(), send, typed: true } };
}
export function TextField({ label, value, onChange, onEnter, number }: { label: string; value: string; onChange(v: string): void; onEnter(): void; /** Digits first on phones. */ number?: 'text' | 'decimal' }) {
  const { locked } = usePlay(), ref = useRef<HTMLInputElement>(null);
  useTypeAnywhere(ref, locked);
  useEffect(() => focusSoon(ref.current), []);
  return <input ref={ref} className={`field${number ? ' num' : ''}`} value={value} onChange={(e) => onChange(e.target.value)} readOnly={locked} aria-label={label}
    onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { claim(e); if (sends(e)) onEnter(); } }} inputMode={number}
    autoComplete="off" autoCorrect="off" autoCapitalize={number ? undefined : 'words'} spellCheck={false} enterKeyHint="send" maxLength={80} />;
}

export function Choices({ choices, onPick }: { choices: Choice[]; onPick(id: string): boolean }) {
  const { locked } = usePlay();
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (id: string) => { if (!locked && onPick(id)) setPicked(id); };
  useKey(locked ? null : (e) => { const c = choices[Number(e.key) - 1]; if (c) pick(c.id); return !!c; });
  return (
    <div className="gg-choices">
      {choices.map((c, i) => (
        <button key={c.id} type="button" className={`btn gg-choice${c.id === picked ? ' primary' : ''}`} disabled={locked && c.id !== picked} aria-disabled={locked} aria-pressed={c.id === picked} onClick={() => pick(c.id)}>
          <kbd>{i + 1}</kbd><span>{c.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Text box with suggestions from two letters on. The best match is always marked, and one Enter or one tap is the choice.
 * `onPick` returns false to refuse; the text then stays.
 */
export function Combo<T extends { id: string; name: string; aliases: string[] }>({ items, label, hint, prefer, onPick, onActive, onEmptyBackspace, disabled }: {
  items: readonly T[]; label: string; hint?: (item: T, shown: T[]) => string | undefined;
  /** Which of several places with the same name comes first. */ prefer?(a: T, b: T): number;
  onPick(item: T): boolean | void; /** The suggestion Enter would take. */ onActive?(item: T | null): void; onEmptyBackspace?(): void; disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const id = useId(), ref = useRef<HTMLInputElement>(null);
  useTypeAnywhere(ref, !!disabled);
  useEffect(() => focusSoon(ref.current), []);
  const found = useMemo(() => {
    const list = text.trim().length >= 2 ? search(text, items, names, 7) : [], first = list[0];
    if (!prefer || !first) return list;
    const twin = (x: T) => sameName(x.name, first.name);
    return [...list.filter(twin).sort(prefer), ...list.filter((x) => !twin(x))];
  }, [text, items]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onActive?.(found[active] ?? null); }, [found, active]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (item: T | undefined) => {
    if (disabled) return;
    ref.current?.focus({ preventScroll: true });
    if (!item || onPick(item) === false) return void refuse();
    setText(''); setOpen(false); setActive(0);
  };
  const shown = open && !disabled && text.trim().length >= 2;
  return (
    <div className="gg-combo">
      <input ref={ref} className="field" role="combobox" aria-expanded={shown} aria-controls={`${id}l`} aria-activedescendant={shown && found[active] ? `${id}${active}` : undefined}
        aria-autocomplete="list" aria-label={label} value={text} readOnly={disabled}
        autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="send" maxLength={80}
        onChange={(e) => { setText(e.target.value); setActive(0); setOpen(true); }} onBlur={() => setOpen(false)} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setActive((active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length); }
          else if (e.key === 'Enter') { claim(e); if (sends(e) && text.trim()) pick(found[active]); }
          else if (e.key === 'Escape' && text) { e.stopPropagation(); setText(''); }
          else if (e.key === 'Backspace' && !text && !e.repeat) onEmptyBackspace?.();
        }} />
      {shown && (
        <ul id={`${id}l`} role="listbox" className="gg-list" aria-label={label}>
          {found.map((item, i) => (
            <li key={item.id} id={`${id}${i}`} role="option" aria-selected={i === active} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(item)}>
              <span>{item.name}</span><small>{hint?.(item, found)}</small>
            </li>
          ))}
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
