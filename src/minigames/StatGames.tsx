import { useEffect, useRef, useState } from 'react';
import { formatStat } from '@shared/games/stats';
import type { StatDef } from '@shared/types';
import { sizeDeg } from '../map/hit.ts';
import { bboxPoints, closeUp } from '../map/view.ts';
import { Card, claim, focusSoon, lookAt, Sign, usePlay, useRegionScene, useDraft, useScene, useKey, useTypeAnywhere, type Q } from './kit.tsx';
import { parseNumber, withUnit } from './number.ts';

const UNIT: Record<string, string> = { '%': 'percent', US$: 'US dollars', t: 'tonnes' };

export function StatGuess({ q }: { q: Q<'stat-guess'> }) {
  const { reveal, locked, submit, typed, assets: { byId, region } } = usePlay();
  const base = useRegionScene('q', q), t = byId.get(q.territoryId);
  const [text, setText] = useState(/^[\d.,]*$/.test(typed) ? typed : ''), [swapped, setSwapped] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useTypeAnywhere(ref, locked);
  useEffect(() => focusSoon(ref.current), []);
  useScene({
    ...base,
    fills: t ? [{ id: t.id, color: '--map-highlight' }] : [],
    marks: t ? [{ id: 'name', kind: 'label', at: t.center, label: t.name, size: sizeDeg(t) }] : [],
    camera: t ? lookAt(q, 'q', bboxPoints(t.bbox), closeUp(region, 16)) : base.camera,
  });
  const parsed = parseNumber(text, q.stat);
  const value = parsed && (swapped && parsed.alternative !== undefined ? parsed.alternative : parsed.value);
  const other = parsed?.alternative !== undefined ? (swapped ? parsed.value : parsed.alternative) : null;
  const show = (v: number) => formatStat(v, q.stat);
  const full = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 6 });
  const exact = (v: number) => (Math.abs(v) >= 1e6 ? `${show(v)} (${full(v)})` : withUnit(full(v), q.stat.unit));
  useDraft(value === null ? null : { type: 'number', value });
  const send = () => { if (value !== null && value !== undefined && !locked) submit({ type: 'number', value }); };
  const truth = reveal?.solution.type === 'number' ? reveal.solution.value : null;
  return (
    <Card title={`${q.stat.label} of ${q.territoryName}`} note={truth === null ? `In ${UNIT[q.stat.unit] ?? q.stat.unit}` : <>{q.stat.source}{q.year ? `, ${q.year}` : ''}</>}>
      {truth !== null ? <p className="gg-figure num">{show(truth)}</p> : <>
        <div className="gg-row">
          <input ref={ref} className="field num" inputMode={/people$|US\$|km²/.test(q.stat.unit) ? 'text' : 'decimal'} value={text} readOnly={locked} autoComplete="off" spellCheck={false} maxLength={40} enterKeyHint="send"
            aria-label={`Your guess in ${q.stat.unit}`} aria-describedby="gg-read" placeholder={/people$|US\$/.test(q.stat.unit) ? 'e.g. 1.5 million' : 'Your guess'}
            onChange={(e) => { setText(e.target.value); setSwapped(false); }} onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { claim(e); if (!e.repeat) send(); } }} />
          {!locked && <button type="button" className="btn primary" disabled={value === null} onClick={send}>Answer</button>}
        </div>
        <p id="gg-read" className="gg-read" role="status">
          {!text.trim() ? ' ' : value === null ? <span className="bad">Try 1.5 million or 3k</span> : <>= <b className="num">{exact(value)}</b></>}
          {other !== null && !locked && <button type="button" className="gg-link" onClick={() => { setSwapped(!swapped); ref.current?.focus(); }}>or {exact(other)}</button>}
        </p>
      </>}
    </Card>
  );
}

export function StatMatch({ q }: { q: Q<'stat-match'> }) {
  const { reveal, locked, submit, meId, view, assets: { byId, region } } = usePlay();
  const base = useRegionScene('q', q);
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [active, setActive] = useState<string | null>(q.rows[0]?.rowId ?? null);
  const [look, setLook] = useState<string | null>(null);
  const right = reveal?.solution.type === 'match' ? reveal.solution.assign : null;
  const alone = view.players.length < 2; // with several players nobody's mistakes belong in the common table
  const answer = reveal?.results[meId]?.answer, mine = answer?.type === 'match' ? answer.assign : {};
  const spots = q.options.flatMap((o) => byId.get(o.id) ?? []);
  useScene({
    ...base,
    fills: spots.map((t) => ({ id: t.id, color: '--map-highlight' })),
    marks: spots.map((t) => ({ id: t.id, kind: 'label', at: t.center, label: t.name, size: sizeDeg(t) })),
    camera: look && byId.has(look) ? lookAt(q, look, bboxPoints(byId.get(look)!.bbox), closeUp(region, 14)) : spots.length ? { ...lookAt(q, 'q', spots.map((t) => t.center), closeUp(region, 9)), even: true } : base.camera,
  });
  const name = (id?: string) => q.options.find((o) => o.id === id)?.label ?? '';
  // Each place belongs to one row, so choosing one that is already used swaps the two rows. The next empty row takes over by itself.
  const choose = (id: string) => {
    if (locked || !active) return;
    const next = { ...assign }, before = Object.keys(assign).find((r) => assign[r] === id);
    if (before && before !== active) { if (assign[active]) next[before] = assign[active]; else delete next[before]; }
    next[active] = id;
    const from = q.rows.findIndex((r) => r.rowId === active), order = [...q.rows.slice(from + 1), ...q.rows.slice(0, from)];
    setAssign(next);
    setActive(order.find((r) => !next[r.rowId])?.rowId ?? active);
  };
  useDraft(Object.keys(assign).length ? { type: 'match', assign } : null); // half a table still earns its share
  const done = q.rows.every((r) => assign[r.rowId]);
  const send = () => { if (done && !locked) submit({ type: 'match', assign }); };
  useKey(locked ? null : (e) => { const o = q.options[Number(e.key) - 1]; if (o) choose(o.id); else if (e.key === 'Enter' && done) send(); else return false; return true; });
  const rows = useRef<HTMLTableSectionElement>(null);
  useEffect(() => { rows.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const unit = (s: StatDef) => (s.unit === '%' || s.unit === 'US$' ? '' : s.unit);
  const cell = (s: StatDef, v: number | null) => (v === null ? 'no data' : formatStat(v, { unit: unit(s) ? '' : s.unit, decimals: s.decimals }));
  return (
    <Card wide title="Which is which?">
      <table className="gg-table">
        <thead><tr>{q.stats.map((s) => <th key={s.id} scope="col">{s.label}{unit(s) && <small>{unit(s)}</small>}</th>)}<th scope="col">Place</th></tr></thead>
        <tbody ref={rows}>
          {q.rows.map((r, i) => {
            const ok = right && right[r.rowId] === mine[r.rowId], chosen = assign[r.rowId], on = !right && !locked && active === r.rowId;
            return (
              <tr key={r.rowId} style={{ '--i': i } as React.CSSProperties} className={right && alone ? (ok ? 'right' : 'wrong') : on ? 'active' : ''} onClick={right || locked ? undefined : () => setActive(r.rowId)}>
                {q.stats.map((s, k) => <td key={s.id} className="num" data-label={unit(s) && unit(s) !== 'people' ? `${s.label}, ${unit(s)}` : s.label}>{cell(s, r.values[k] ?? null)}</td>)}
                <td className="gg-assign">
                  {right ? <span className={alone ? 'judged' : ''}>{alone && <Sign ok={!!ok} />}<button type="button" className="gg-link" title="Show on the globe" onClick={() => setLook(right[r.rowId]!)}>{name(right[r.rowId])}</button>{alone && !ok && mine[r.rowId] && <s>{name(mine[r.rowId])}</s>}</span> : (
                    <button type="button" className={`gg-slot${chosen ? ' filled' : ''}`} disabled={locked} aria-pressed={on} aria-label={`Row ${i + 1}: ${chosen ? name(chosen) : 'empty'}`}>{chosen ? <span key={chosen}>{name(chosen)}</span> : '?'}</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!locked && <div className="gg-pick">
        <div className="gg-options">{q.options.map((o, i) => <button key={o.id} type="button" className={`btn gg-choice${Object.values(assign).includes(o.id) ? ' used' : ''}`} onClick={() => choose(o.id)}><kbd>{i + 1}</kbd><span>{o.label}</span></button>)}</div>
        <button type="button" className="btn primary gg-confirm" disabled={!done} onClick={send}>Check <kbd>Enter</kbd></button>
      </div>}
    </Card>
  );
}
