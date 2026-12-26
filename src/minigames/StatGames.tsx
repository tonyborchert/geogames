import { useEffect, useRef, useState } from 'react';
import { formatStat } from '@shared/games/stats';
import type { StatDef } from '@shared/types';
import { sizeDeg } from '../map/hit.ts';
import { bboxPoints, closeUp } from '../map/view.ts';
import { Card, claim, focusSoon, lookAt, Sign, usePlay, useRegionScene, useDraft, useScene, useTypeAnywhere, type Q } from './kit.tsx';
import { parseNumber, withUnit } from './number.ts';

const ASK: Record<string, string> = { people: 'How many people?', '%': 'Answer in percent.', US$: 'Answer in US dollars.', t: 'Answer in tonnes.' };

export function StatGuess({ q }: { q: Q<'stat-guess'> }) {
  const { reveal, locked, submit, assets: { byId, region } } = usePlay();
  const base = useRegionScene('q', q), t = byId.get(q.territoryId);
  const [text, setText] = useState(''), [swapped, setSwapped] = useState(false);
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
    <Card title={`${q.stat.label} of ${q.territoryName}`} note={<>{truth === null && `${ASK[q.stat.unit] ?? `Answer in ${q.stat.unit}.`} `}{q.stat.source}{q.year ? `, ${q.year}` : ''}</>}>
      {truth !== null ? <p className="gg-figure num">{show(truth)}</p> : <>
        <div className="gg-row">
          <input ref={ref} className="field num" inputMode={/people$|US\$|km²/.test(q.stat.unit) ? 'text' : 'decimal'} value={text} readOnly={locked} autoComplete="off" spellCheck={false} maxLength={40} enterKeyHint="send"
            aria-label={`Your guess in ${q.stat.unit}`} aria-describedby="gg-read" placeholder={/people$|US\$/.test(q.stat.unit) ? 'e.g. 1.5 million' : 'Your guess'}
            onChange={(e) => { setText(e.target.value); setSwapped(false); }} onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { claim(e); if (!e.repeat) send(); } }} />
          {!locked && <button type="button" className="btn primary" disabled={value === null} onClick={send}>Answer</button>}
        </div>
        <p id="gg-read" className="gg-read" role="status">
          {!text.trim() ? ' ' : value === null ? <span className="bad">Not a number yet. Try 1.5 million, 3k or 250,000.</span> : <>Read as <b className="num">{exact(value)}</b></>}
          {other !== null && !locked && <button type="button" className="gg-link" onClick={() => { setSwapped(!swapped); ref.current?.focus(); }}>I meant {exact(other)}</button>}
        </p>
      </>}
    </Card>
  );
}

export function StatMatch({ q }: { q: Q<'stat-match'> }) {
  const { reveal, locked, submit, meId, view, assets: { byId, region } } = usePlay();
  const base = useRegionScene('q', q);
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [look, setLook] = useState<string | null>(null);
  const right = reveal?.solution.type === 'match' ? reveal.solution.assign : null;
  const answer = reveal?.results[meId]?.answer;
  const mine = reveal ? (answer?.type === 'match' ? answer.assign : {}) : assign;
  const spots = q.options.flatMap((o) => byId.get(o.id) ?? []);
  useScene({
    ...base,
    fills: spots.map((t) => ({ id: t.id, color: '--map-highlight' })),
    marks: spots.map((t) => ({ id: t.id, kind: 'label', at: t.center, label: t.name, size: sizeDeg(t) })),
    camera: look && byId.has(look) ? lookAt(q, look, bboxPoints(byId.get(look)!.bbox), closeUp(region, 14)) : reveal && spots.length ? { ...lookAt(q, 'r', spots.map((t) => t.center), closeUp(region, 9)), even: true } : base.camera,
  });
  const name = (id?: string) => q.options.find((o) => o.id === id)?.label ?? '';
  // Each place belongs to one row, so choosing one that is already used swaps the two rows.
  const set = (row: string, id: string) => setAssign((old) => {
    const next = { ...old }, before = Object.keys(old).find((r) => r !== row && old[r] === id);
    if (before) { if (old[row]) next[before] = old[row]; else delete next[before]; }
    if (id) next[row] = id; else delete next[row];
    return next;
  });
  useDraft(Object.keys(assign).length ? { type: 'match', assign } : null); // half a table still earns its share
  const done = q.rows.every((r) => assign[r.rowId]);
  const unit = (s: StatDef) => (s.unit === '%' || s.unit === 'US$' ? '' : s.unit);
  const cell = (s: StatDef, v: number | null) => (v === null ? 'no data' : formatStat(v, { unit: unit(s) ? '' : s.unit, decimals: s.decimals }));
  return (
    <Card wide title="Which row is which?" note={reveal ? null : `Pick a ${view.config.regions.length ? 'place' : 'name'} for each row.`}>
      <table className="gg-table">
        <thead><tr>{q.stats.map((s) => <th key={s.id} scope="col">{s.label}{unit(s) && <small>{unit(s)}</small>}</th>)}<th scope="col">Place</th></tr></thead>
        <tbody>
          {q.rows.map((r, i) => {
            const ok = right && right[r.rowId] === mine[r.rowId];
            return (
              <tr key={r.rowId} className={right ? (ok ? 'right' : 'wrong') : ''}>
                {q.stats.map((s, k) => <td key={s.id} className="num" data-label={unit(s) && unit(s) !== 'people' ? `${s.label}, ${unit(s)}` : s.label}>{cell(s, r.values[k] ?? null)}</td>)}
                <td className="gg-assign">
                  {right ? <span><Sign ok={!!ok} /><button type="button" className="gg-link" title="Show on the globe" onClick={() => setLook(right[r.rowId]!)}>{name(right[r.rowId])}</button>{!ok && mine[r.rowId] && <s>{name(mine[r.rowId])}</s>}</span> : (
                    <select className="field" value={assign[r.rowId] ?? ''} disabled={locked} aria-label={`Place for row ${i + 1}`} onChange={(e) => set(r.rowId, e.target.value)}>
                      <option value="">Choose…</option>
                      {q.options.map((o) => { const used = Object.entries(assign).some(([row, id]) => id === o.id && row !== r.rowId); return <option key={o.id} value={o.id}>{o.label}{used ? ' (used)' : ''}</option>; })}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!locked && <button type="button" className="btn primary gg-confirm" disabled={!done} onClick={() => submit({ type: 'match', assign })}>Check my matches</button>}
    </Card>
  );
}
