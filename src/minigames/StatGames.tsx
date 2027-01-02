import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Press } from 'react';
import { formatStat, formatStats, isBounded, unitOf } from '@shared/games/stats';
import type { StatDef, StatId, Territory } from '@shared/types';
import { animate, play } from '../ui/feel.ts';
import { VerdictBadge, verdictOf } from '../ui/Verdict.tsx';
import { cssPaint, VERDICT_PAINT } from '../map/globe.ts';
import { mainShape } from '../map/outline.ts';
import { closeUp } from '../map/view.ts';
import { assetUrl, Card, lookAt, nameOf, refuse, showPlace, TextField, the, useAsync, useDraft, useKey, usePlay, useRegionScene, useScene, type Q } from './kit.tsx';
import { readScaled } from './scaled.ts';
import './stats.css';

// ───────────────────────── Figures ─────────────────────────

const ASK: Partial<Record<StatId, string>> = { population: 'Population of', area: 'Area of', gdpPerCapita: 'Income per person in', lifeExpectancy: 'Life expectancy in', urban: 'City dwellers in', internet: 'Internet users in', forest: 'Forest in', gdp: 'GDP of', density: 'Population density of', birthRate: 'Births in', co2PerCapita: 'CO₂ per person in' };

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const at = (p: number, more: Record<string, string> = {}) => ({ '--p': p, ...more }) as CSSProperties;
/** Where a guess stands on the solution's line: the right figure in the middle, the ends a factor of ten, half of all or 25 years away. */
const beside = (guess: number, truth: number, { unit }: StatDef) =>
  clamp(0.5 + 0.5 * (isBounded({ unit }) ? (guess - truth) / (unit === '%' ? 50 : 25) : Math.log10(Math.max(guess, 1e-9) / truth)));

export function StatGuess({ q }: { q: Q<'stat-guess'> }) {
  const { reveal, locked, submit, view, meId, shared, assets: { byId } } = usePlay();
  const base = useRegionScene('q', q), t = byId.get(q.territoryId), { stat, scale = 1 } = q;
  const colour = reveal ? '--good' : '--map-highlight';
  useScene({
    ...base,
    fills: t ? [{ id: t.id, color: colour }] : [],
    glow: reveal && t ? [t.id] : [],
    marks: t ? [nameOf(t, colour)] : [],
    camera: t ? showPlace(q, 'q', t, 0.45) : base.camera,
  });
  const [text, setText] = useState('');
  const show = (v: number) => formatStat(v, stat, scale), { before, after } = unitOf(stat, scale);
  const read = readScaled(text, scale, stat.decimals), value = read?.value ?? null;
  useDraft(value === null ? null : { type: 'number', value });
  const send = () => { if (locked || !text.trim()) return; if (value === null) refuse(); else submit({ type: 'number', value }); };
  const truth = reveal?.solution.type === 'number' ? reveal.solution.value : null, alone = view.players.length < 2;
  const guesses = reveal ? view.players.flatMap((p) => { const r = reveal.results[p.id]; return r?.answer.type === 'number' ? [{ p, r, v: r.answer.value }] : []; }) : [];
  return <Card ask={`${ASK[stat.id] ?? `${stat.label} of`} ${the(q.territoryName)}?`} solution={truth !== null && <span className="num">{show(truth)}</span>} answer={{ ready: value !== null, send, typed: true }} told={(a) => (alone ? null : a.type === 'number' ? show(a.value) : null)}
    thing={truth !== null && guesses.length > 0 && (
      <div className="st-line">
        {guesses.map(({ p, r, v }) => (
          <div key={p.id} className="st-guess" data-me={(p.id === meId && !shared) || undefined} style={at(beside(v, truth, stat), { '--mark': alone ? cssPaint(VERDICT_PAINT[verdictOf(r)]) : p.color })}>
            {alone && <i className="st-gap" />}<i className="st-dot" />{alone && show(v) !== show(truth) && <span className="num">{show(v)}</span>}
          </div>
        ))}
        <i className="st-truth" />
      </div>
    )}
    input={
      <label className="st-entry" data-plain={read?.plain ?? true}>
        {before && <b>{before}</b>}
        <TextField label={[stat.label, after].filter(Boolean).join(', ')} number="decimal" value={text} onChange={setText} onEnter={send} />
        <b aria-live="polite">{read && !read.plain ? show(read.value) : after}</b>
      </label>
    } />;
}

// ───────────────────────── Match up ─────────────────────────

/** What a row of figures is about, said once beside it, with the unit unless the figures carry it. */
const ROW: Partial<Record<StatId, string>> = { population: 'People', area: 'Area', gdpPerCapita: 'Income', lifeExpectancy: 'Life', urban: 'Urban', internet: 'Online', gdp: 'GDP' };
/** A press that moves less than this is a click. */
const CLICK_PX = 6;
/** On a touch screen the card floats above the finger. */
const LIFT_PX = 62;

type Assign = Record<string, string>;
interface Drag { id: string; pointer: number; x: number; y: number; lift: number; moved: boolean; over: string | null; centre: [number, number]; spots: { row: string; box: DOMRect }[]; tray: number }

export function StatMatch({ q }: { q: Q<'stat-match'> }) {
  const { view, reveal, locked, submit, meId, shared, assets: { byId, region, data } } = usePlay();
  const base = useRegionScene('q', q);
  /** Which place lies on which figures: row id → place id. */
  const [assign, setAssign] = useState<Assign>({});
  const [chosen, setChosen] = useState<string | null>(null);
  const [held, setHeld] = useState<{ id: string; by: 'mouse' | 'touch' } | null>(null), [over, setOver] = useState<string | null>(null);
  const [look, setLook] = useState<string | null>(null), [news, setNews] = useState('');
  const right = reveal?.solution.type === 'match' ? reveal.solution.assign : null, off = locked || !!right;
  // Taking turns on one device, nobody's mistakes belong in the common picture.
  const answer = reveal?.results[meId]?.answer, mine = shared ? null : answer?.type === 'match' ? answer.assign : {};
  const spots = q.options.flatMap((o) => byId.get(o.id) ?? []), colour = reveal ? '--good' : '--map-highlight';
  useScene({
    ...base,
    fills: spots.map((t) => ({ id: t.id, color: colour })),
    marks: spots.map((t) => nameOf(t, colour)),
    camera: look && byId.has(look) ? showPlace(q, look, byId.get(look)!) : spots.length ? { ...lookAt(q, 'q', spots.map((t) => t.center), closeUp(region, 9)), even: true } : base.camera,
  });
  const flags = spots.every((t) => t.flag);
  const outlines = useAsync(flags ? null : () => data.geo(region.country ?? 'world'), [q.id]).value;

  const figures = q.stats.map((s, k) => formatStats(q.rows.map((r) => r.values[k] ?? null), s).map((text) => text.replace(` ${s.unit}`, '')));
  const rows = q.stats.map((s, k) => ({ word: ROW[s.id] ?? s.label, unit: figures[k]!.some((f) => /[$%]/.test(f)) || s.unit === 'people' ? '' : s.unit }));
  const told = q.rows.map((_, i) => figures.map((f, k) => `${rows[k]!.word} ${f[i]!} ${rows[k]!.unit}`.trim()).join(', '));
  const share = q.stats.map((_, k) => { const v = q.rows.map((r) => r.values[k] ?? 0), most = Math.max(...v); return v.map((x) => (most > 0 ? Math.max(0, x / most) : 0)); });
  const name = (id: string) => q.options.find((o) => o.id === id)?.label ?? '';
  const rowOf = (id: string, a: Assign = right ?? assign) => q.rows.find((r) => a[r.rowId] === id)?.rowId ?? null;
  const next = off ? null : chosen && !assign[chosen] ? chosen : q.rows.find((r) => !assign[r.rowId])?.rowId ?? null, done = q.rows.every((r) => assign[r.rowId]);

  // Cards rest in the tray or are moved onto a spot. Whenever that changes they travel there from where they were last seen.
  const cards = useRef(new Map<string, HTMLElement>()), slots = useRef(new Map<string, HTMLElement>()), whose = useRef(new Map<string, HTMLElement>()), board = useRef<HTMLDivElement>(null), seen = useRef(new Map<string, DOMRect>()), leaving = useRef(false);
  const lie = JSON.stringify(right ?? assign), lay = useRef(lie), shown = useRef(!!right);
  const leave = () => { cards.current.forEach((el, id) => seen.current.set(id, el.getBoundingClientRect())); leaving.current = true; };
  const settle = () => cards.current.forEach((el, id) => {
    const row = rowOf(id), spot = row ? slots.current.get(row) : undefined;
    // A spot may be narrower than the place in the tray.
    el.style.width = spot?.offsetWidth ? `${spot.offsetWidth}px` : '';
    el.style.translate = spot ? `${spot.offsetLeft - el.offsetLeft}px ${spot.offsetTop - el.offsetTop}px` : '';
  });
  const settled = useRef(settle);
  settled.current = settle;
  useEffect(() => {
    if (!board.current || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => settled.current());
    watch.observe(board.current);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    settle();
    if (drag.current?.moved) return;
    const go = leaving.current || lay.current !== lie, solved = !!right && !shown.current;
    lay.current = lie; leaving.current = false; shown.current = !!right;
    // The focus ring of the last card pressed would point at one of the answers.
    if (solved) cards.current.forEach((el) => el.blur());
    cards.current.forEach((el, id) => {
      if (go || solved) { el.style.transform = ''; el.getAnimations?.().forEach((a) => a.cancel()); }
      else if (el.getAnimations?.().length) return;
      const from = seen.current.get(id), to = el.getBoundingClientRect();
      seen.current.set(id, to);
      if (!from || !(go || solved) || Math.hypot(from.x - to.x, from.y - to.y) < 1) return;
      const start = { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` };
      // The solution: first it shows what was wrong, then the cards slide to where they belong.
      if (solved) animate(el, [start, { transform: 'none' }], { duration: 480, delay: 320, easing: 'cubic-bezier(.5, 0, .2, 1)', fill: 'backwards' });
      else animate(el, [start, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.25, 1.35, .45, 1)' });
    });
  });

  const put = (id: string, row: string) => {
    const from = rowOf(id, assign), there = assign[row], after = { ...assign, [row]: id };
    if (from && from !== row) { if (there) after[from] = there; else delete after[from]; }
    leave(); setAssign(after); setChosen(null); play('press');
    setNews(`${name(id)}: ${told[q.rows.findIndex((r) => r.rowId === row)]}`);
  };
  const takeBack = (id: string) => {
    const row = rowOf(id, assign);
    if (!row) return;
    const after = { ...assign };
    delete after[row];
    leave(); setAssign(after); setChosen(row); play('press'); setNews(`${name(id)} taken back`);
  };
  /** A click, tap or key: onto the marked spot, or back from where it lies. */
  const press = (id: string) => {
    if (right) setLook(id);
    else if (off) return;
    else if (rowOf(id, assign)) takeBack(id);
    else if (next) put(id, next);
  };
  useDraft(Object.keys(assign).length ? { type: 'match', assign } : null); // half a solution still earns its share
  const send = () => { if (done && !locked) submit({ type: 'match', assign }); };
  useKey(off ? null : (e) => { const o = q.options[Number(e.key) - 1]; if (drag.current?.moved) { if (e.key !== 'Escape') return false; drop(null, false); } else if (o) press(o.id); else if (e.key === 'Enter' && done) send(); else return false; return true; });

  // Dragging moves the card itself, past React, so that it never lags behind the finger.
  const drag = useRef<Drag | null>(null), dragged = useRef(false);
  const down = (e: Press<HTMLElement>, id: string) => {
    dragged.current = false;
    if (off || e.button || drag.current) return;
    const box = e.currentTarget.getBoundingClientRect(), spots = q.rows.map((r) => ({ row: r.rowId, box: whose.current.get(r.rowId)!.getBoundingClientRect() }));
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = {
      id, pointer: e.pointerId, x: e.clientX, y: e.clientY, lift: e.pointerType === 'mouse' ? 0 : LIFT_PX, moved: false, over: null, centre: [box.x + box.width / 2, box.y + box.height / 2],
      spots, tray: Math.max(...spots.map((s) => s.box.bottom)),
    };
  };
  const move = (e: Press<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y, el = e.currentTarget;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < CLICK_PX) return;
      d.moved = dragged.current = true;
      el.getAnimations?.().forEach((a) => a.finish());
      setHeld({ id: d.id, by: d.lift ? 'touch' : 'mouse' });
    }
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    const x = d.centre[0] + dx, y = d.centre[1] + dy - d.lift;
    const off = (b: DOMRect) => Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
    const near = [...d.spots].sort((a, b) => off(a.box) - off(b.box))[0]!, to = off(near.box) < 26 ? near.row : y > d.tray ? 'tray' : null;
    if (to !== d.over) { d.over = to; setOver(to); }
  };
  const drop = (e: Press<HTMLElement> | null, good: boolean) => {
    const d = drag.current;
    if (!d || (e && e.pointerId !== d.pointer)) return;
    drag.current = null;
    if (!d.moved) return;
    setHeld(null); setOver(null);
    if (good && !off && d.over === 'tray' && rowOf(d.id, assign)) takeBack(d.id);
    else if (good && !off && d.over && d.over !== 'tray') put(d.id, d.over);
    else leave();
  };
  // Time may run out with a card in the hand.
  useEffect(() => { if (off) drop(null, false); }, [off]); // eslint-disable-line react-hooks/exhaustive-deps

  const thing = (
    <div ref={board} className="st-match" style={{ '--figures': q.stats.length } as CSSProperties} data-places={q.rows.length} data-figures={q.stats.length} data-held={held ? '' : undefined} data-done={done || undefined} data-solved={right ? '' : undefined}>
      <div className="st-row st-board">
        {rows.map(({ word, unit }, k) => <div key={q.stats[k]!.id} className="st-label" style={{ '--k': k + 1 } as CSSProperties} aria-hidden="true"><b>{word}</b>{unit && <span>{unit}</span>}</div>)}
        {q.rows.map((r, i) => (
          <div key={r.rowId} className="st-who" ref={(el) => { if (el) whose.current.set(r.rowId, el); }} data-next={next === r.rowId || undefined} data-over={over === r.rowId || undefined} onClick={() => { if (!off && !assign[r.rowId]) setChosen(r.rowId); }}>
            {figures.map((f, k) => <div key={q.stats[k]!.id} className="st-figure"><b className="num">{f[i]!}</b><i style={at(share[k]![i]!)} /></div>)}
            <button type="button" ref={(el) => { if (el) slots.current.set(r.rowId, el); }} className="st-slot" disabled={off || !!assign[r.rowId]} aria-pressed={next === r.rowId} aria-label={`${told[i]}: ${name((right ?? assign)[r.rowId] ?? '') || 'empty'}`}>?</button>
          </div>
        ))}
      </div>
      <div className="st-row st-tray">
        {q.options.map((o, i) => {
          const row = rowOf(o.id), column = q.rows.findIndex((r) => r.rowId === row), t = byId.get(o.id), verdict = right && mine && (mine[row!] === o.id ? 'good' : 'miss');
          return (
            <div key={o.id} className="st-home"><button type="button" ref={(el) => { if (el) cards.current.set(o.id, el); }} className="st-place" data-placed={row ? '' : undefined} data-held={held?.id === o.id ? held.by : undefined} data-verdict={verdict || undefined}
              style={{ '--i': i } as CSSProperties} aria-pressed={right ? undefined : !!row} aria-label={row ? `${o.label}: ${told[column]}` : o.label} aria-disabled={locked && !right}
              onPointerDown={(e) => down(e, o.id)} onPointerMove={move} onPointerUp={(e) => drop(e, true)} onPointerCancel={(e) => drop(e, false)} onContextMenu={(e) => e.preventDefault()}
              onClick={() => { if (dragged.current) dragged.current = false; else press(o.id); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && done && !off) { e.preventDefault(); send(); } }}>
              <span className="st-face">
                {flags && t?.flag ? <img src={assetUrl(t.flag)} alt="" draggable={false} /> : <Shape geo={outlines} id={o.id} />}
                <b lang="en">{o.label}</b>
              </span>
              {verdict && <VerdictBadge of={verdict} />}
            </button></div>
          );
        })}
      </div>
      <p className="sr-only" role="status">{news}</p>
    </div>
  );
  // The cards themselves are the solution, so for one player the headline says how good it was. Several players each have their own line for that; there it names the places.
  const alone = mine && view.players.length === 1, hits = right && mine ? q.rows.filter((r) => mine[r.rowId] === right[r.rowId]).length : 0;
  const all = right ? q.rows.map((r) => name(right[r.rowId]!)).join(', ') : '';
  const solution = right && (alone ? <><span className="num">{hits} of {q.rows.length}</span><span className="sr-only"> {all}</span></> : <span className={all.length > 30 ? 'st-long' : ''}>{all}</span>);
  return <Card wide ask="Which is which?" solution={solution} told={alone ? () => null : undefined} thing={thing} answer={done ? { ready: true, send } : undefined} />;
}

/** The outline of a place, for regions without a flag each. */
function Shape({ geo, id }: { geo: GeoJSON.FeatureCollection | null; id: string }) {
  const [box, path] = useMemo(() => {
    const g = geo?.features.find((f) => f.id === id)?.geometry;
    if (!g) return ['0 0 1 1', ''];
    const { geometry, points } = mainShape(g), mid = points[0]![0], turn = (x: number) => x - 360 * Math.round((x - mid) / 360);
    const ys = points.map((p) => p[1]), squeeze = Math.cos(((Math.min(...ys) + Math.max(...ys)) / 2) * (Math.PI / 180)), xs = points.map((p) => turn(p[0]) * squeeze);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), k = 100 / Math.max(w, h);
    const d = geometry.coordinates.map((polygon) => polygon.map((ring) => `M${ring.map(([x, y]) => `${((turn(x!) * squeeze - Math.min(...xs)) * k).toFixed(1)} ${((Math.max(...ys) - y!) * k).toFixed(1)}`).join('L')}Z`).join('')).join('');
    return [`0 0 ${(w * k).toFixed(1)} ${(h * k).toFixed(1)}`, d];
  }, [geo, id]);
  return <svg className="st-shape" viewBox={box} aria-hidden="true"><path d={path} fillRule="evenodd" /></svg>;
}
