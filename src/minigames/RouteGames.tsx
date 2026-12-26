import { useEffect, useMemo, useState } from 'react';
import { destination, distanceKm, greatCircle } from '@shared/geo';
import { connection, shortestRoute } from '@shared/path';
import type { City, LngLat, Territory } from '@shared/types';
import { sizeDeg } from '../map/hit.ts';
import { bboxPoints, closeUp } from '../map/view.ts';
import { ZONE_OPACITY, type Mark } from '../map/globe.ts';
import { Card, cityHint, Combo, fmtKm, lookAt, Swatch, useAsync, useDraft, useKey, usePlay, useRegionScene, useScene, type Q } from './kit.tsx';

export function LineCity({ q }: { q: Q<'line-city'> }) {
  const { reveal, locked, submit, view, assets: { data, byId } } = usePlay();
  const cities = useAsync(() => data.cities(), [data]);
  const [pick, setPick] = useState<City | null>(null), [typing, setTyping] = useState<City | null>(null);
  const line = useMemo(() => {
    const at = (km: number) => destination(q.origin, q.bearing, km);
    return greatCircle(q.origin, at(q.lengthKm / 2), 48).concat(greatCircle(at(q.lengthKm / 2), at(q.lengthKm), 48).slice(1));
  }, [q]);
  const base = useRegionScene('q', q);
  const example = reveal?.solution.type === 'line' ? reveal.solution.example : undefined;
  const results = reveal ? view.players.flatMap((p) => { const r = reveal.results[p.id]; return r?.answer.type === 'city' ? [{ p, r, city: cities.value?.find((c) => r.answer.type === 'city' && c.id === r.answer.id) }] : []; }) : [];
  const picks = results.flatMap(({ p, r, city }) => { const at = r.at ?? city?.at; return at ? [{ p, r, at, name: city?.name }] : []; });
  useScene({
    ...base, members: undefined,
    zones: { origin: q.origin, bearing: q.bearing, lengthKm: q.lengthKm, bands: q.bands },
    lines: [{ id: 'line', points: line, color: '--map-highlight' }, ...picks.flatMap(({ p, r }) => (r.line ? [{ id: p.id, points: r.line, color: p.color, dashed: true }] : []))],
    marks: [
      { id: 'origin', kind: 'city', at: q.origin, label: q.originName, color: '--map-label-bg' },
      ...(example ? [{ id: 'example', kind: 'target', at: example.at, label: `${example.name}, ${fmtKm(example.offLineKm)} off`, color: '--good' } satisfies Mark] : []),
      ...picks.map(({ p, at, name }): Mark => ({ id: `pin-${p.id}`, kind: 'pin', at, color: p.color, label: name ?? p.name })),
    ],
    camera: reveal && picks.length ? lookAt(q, 'r', [...line, ...picks.map((x) => x.at)], 12) : lookAt(q, 'q', line, 12),
  });
  const tooNear = pick && distanceKm(pick.at, q.origin) < q.minKmFromOrigin;
  const last = typing ?? pick; // when time runs out, take what is half typed
  useDraft(last && distanceKm(last.at, q.origin) >= q.minKmFromOrigin ? { type: 'city', id: last.id } : null);
  const send = () => { if (pick && !tooNear && !locked) submit({ type: 'city', id: pick.id }); };
  useKey(locked || !pick ? null : (e) => e.key === 'Enter' && (send(), true));
  return (
    <Card title={<>Name a city on the line from {q.originName}</>} note={`The closer to the line, the better. At least ${fmtKm(q.minKmFromOrigin)} from ${q.originName}.`}>
      {!reveal && (cities.failed ? <p className="gg-note">City list did not load. <button type="button" className="btn" onClick={cities.retry}>Try again</button></p> : <>
        {!locked && <Combo items={cities.value ?? []} label={cities.value ? 'Type a city' : 'Loading cities…'} hint={cityHint(byId)} onPick={setPick} onActive={setTyping} onEmptyEnter={send} />}
        {pick && <div className="gg-picked"><span><b>{pick.name}</b>, {byId.get(pick.country)?.name ?? pick.country}</span>
          {!locked && <button type="button" className="btn primary" disabled={!!tooNear} onClick={send}>Confirm <kbd>Enter</kbd></button>}</div>}
        {tooNear && <p className="gg-note bad">Too close to {q.originName}. Pick one farther away.</p>}
      </>)}
      <ul className="gg-bands" aria-label="Points by distance from the line">
        {q.bands.map((b, i) => <li key={b.km}><i style={{ opacity: ZONE_OPACITY[i] }} /><span>{b.km.toLocaleString('en-US')} km</span><b>{Math.round(b.score * 100)}%</b></li>)}
      </ul>
    </Card>
  );
}

// ───────────────────────── Paths ─────────────────────────

const SIDE = { from: '--path-start', to: '--path-end', none: '--path-none' } as const;
const SIDE_TEXT = { from: 'linked to the start', to: 'linked to the end', none: 'not linked yet' } as const;

function usePathEntry(from: string, to: string) {
  const { assets: { byId } } = usePlay();
  const [ids, setIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const link = useMemo(() => connection(ids, from, to, (id) => byId.get(id)?.neighbors ?? []), [ids, from, to, byId]);
  const add = (t: Territory) => {
    if (t.id === from || t.id === to || ids.includes(t.id)) return setMessage(`${t.name} is already on the globe.`);
    setMessage('');
    setIds([...ids, t.id]);
  };
  return { ids, link, message, add, remove: (id: string) => { setMessage(''); setIds(ids.filter((x) => x !== id)); }, undo: () => { setMessage(''); setIds(ids.slice(0, -1)); } };
}
/** Whether a named place hangs together with one of the ends. */
function useLinked(ids: string[], from: string, to: string): (id: string) => boolean {
  const { assets: { byId } } = usePlay();
  const link = connection(ids, from, to, (id) => byId.get(id)?.neighbors ?? []);
  return (id) => link.colorOf(id) !== 'none';
}
type Entry = ReturnType<typeof usePathEntry>;

function PathControls({ entry, onEnter, children }: { entry: Entry; onEnter?(): void; children?: React.ReactNode }) {
  const { assets: { all, byId, region }, locked, submit } = usePlay();
  const { ids, link, message, add, remove, undo } = entry;
  return <>
    {!locked && <Combo items={all} label={`Type a ${region.unit}`} onPick={add} onEmptyEnter={onEnter} onEmptyBackspace={undo} />}
    {message && <p className="gg-note" role="status">{message}</p>}
    {ids.length > 0 && (
      <ul className="gg-chips" aria-label="Named so far">
        {ids.map((id) => { const side = link.colorOf(id), name = byId.get(id)?.name ?? id; return (
          <li key={id} className={side}><Swatch color={SIDE[side]} /><span>{name}<span className="sr-only">, {SIDE_TEXT[side]}</span></span>
            {!locked && <button type="button" aria-label={`Remove ${name}`} onClick={() => remove(id)}>×</button>}</li>
        ); })}
      </ul>
    )}
    {children}
    {!locked && <div className="gg-row end">
      <button type="button" className="btn quiet" disabled={!ids.length} onClick={undo}>Undo</button>
      <button type="button" className="btn quiet" onClick={() => submit({ type: 'skip' })}>Give up</button>
    </div>}
  </>;
}
const Ends = ({ from, to }: { from: string; to: string }) => <><span className="gg-end"><Swatch color={SIDE.from} /><span>{from}</span></span> <span className="gg-to">to</span> <span className="gg-end"><Swatch color={SIDE.to} /><span>{to}</span></span></>;
const nameMarks = (ids: string[], byId: Map<string, Territory>, color: (id: string) => string): Mark[] => ids.flatMap((id) => { const t = byId.get(id); return t ? [{ id: `n-${id}`, kind: 'label' as const, at: t.center, label: t.name, color: color(id), size: sizeDeg(t) }] : []; });
/** The middle of a giant says nothing about where the route runs: Russia may be only Kaliningrad. */
const centres = (ids: string[], byId: Map<string, Territory>): LngLat[] => ids.flatMap((id) => { const t = byId.get(id); return t && t.areaKm2 < 2e6 ? [t.center] : []; });
const list = (ids: string[], byId: Map<string, Territory>) => (ids.length ? ids.map((id) => byId.get(id)?.name ?? id).join(', ') : 'nothing in between');

export function CountryPath({ q }: { q: Q<'country-path'> }) {
  const { reveal, locked, submit, meId, assets: { byId, region } } = usePlay();
  const entry = usePathEntry(q.from, q.to);
  const { ids, link } = entry;
  const a = byId.get(q.from), b = byId.get(q.to);
  const base = useRegionScene('q', q);
  useEffect(() => { if (link.connected && ids.length && !locked) submit({ type: 'path', ids }); }, [link.connected, ids, locked]); // eslint-disable-line react-hooks/exhaustive-deps
  const best = reveal?.solution.type === 'path' ? reveal.solution.ids.filter((id) => id !== q.from && id !== q.to) : null;
  const answer = reveal?.results[meId]?.answer, mine = answer?.type === 'path' ? answer.ids : ids;
  const extra = best ? mine.filter((id) => !best.includes(id)) : [];
  const shown = best ? [...extra, ...best] : ids;
  const tint = (id: string) => (id === q.from ? SIDE.from : id === q.to ? SIDE.to : !best ? SIDE[link.colorOf(id)] : best.includes(id) ? '--good' : SIDE.none);
  const linked = useLinked(mine, q.from, q.to);
  const framed = shown.filter((id) => best?.includes(id) || linked(id)); // a stray guess far away must not zoom the globe out
  const ends = [a, b].filter((t) => !!t);
  useScene({
    ...base, base: 'blank', members: undefined,
    fills: [...shown, q.from, q.to].map((id) => ({ id, color: tint(id) })),
    marks: nameMarks([q.from, q.to, ...shown], byId, tint),
    camera: ends.length ? lookAt(q, reveal ? 'r' : 'q', [...ends.flatMap((t) => [t.center, ...bboxPoints(t.bbox)]), ...centres(framed, byId)], closeUp(region, 14)) : base.camera,
  });
  return (
    <Card title={<Ends from={a?.name ?? q.from} to={b?.name ?? q.to} />}
      note={best ? <>Best route: {list(best, byId)}</> : `Name ${region.unitPlural} that join them over land. It can be done with ${q.optimal}.`}
      answerText={(x) => (x.type === 'path' ? list(x.ids, byId) : null)}>
      {!reveal && <PathControls entry={entry} />}
    </Card>
  );
}

export function CityPath({ q }: { q: Q<'city-path'> }) {
  const { reveal, locked, submit, view, meId, assets: { data, byId, region } } = usePlay();
  const entry = usePathEntry(q.from.country, q.to.country);
  const { ids, link } = entry;
  const borders = useAsync(() => data.borders(), [data]);
  const same = q.from.country === q.to.country;
  const route = useMemo(() => (borders.value && (link.connected || same) ? shortestRoute(q.from, q.to, borders.value, ids) : null), [borders.value, ids, link.connected, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const best = reveal?.solution.type === 'path' ? reveal.solution : null;
  const base = useRegionScene('q', q);
  useDraft(route ? { type: 'path', ids } : null);
  const send = () => { if (route && !locked) submit({ type: 'path', ids }); };
  const results = reveal ? view.players.flatMap((p) => { const r = reveal.results[p.id]; return r?.line ? [{ p, line: r.line }] : []; }) : [];
  const bestIds = best?.ids.filter((id) => id !== q.from.country && id !== q.to.country) ?? [];
  const answer = reveal?.results[meId]?.answer, mine = answer?.type === 'path' ? answer.ids : ids;
  const shown = best ? [...new Set([...mine, ...bestIds])] : ids;
  const tint = (id: string) => (id === q.from.country ? SIDE.from : id === q.to.country ? SIDE.to : !best ? SIDE[link.colorOf(id)] : bestIds.includes(id) ? '--good' : SIDE.none);
  const linked = useLinked(mine, q.from.country, q.to.country);
  const framed = shown.filter((id) => bestIds.includes(id) || linked(id));
  const straight = useMemo((): LngLat[] => greatCircle(q.from.at, q.to.at, 24), [q]);
  useKey(locked || !route ? null : (e) => e.key === 'Enter' && (send(), true));
  useScene({
    ...base, members: undefined,
    fills: [...shown, q.from.country, q.to.country].map((id) => ({ id, color: tint(id) })),
    lines: best
      ? [...(best.line ? [{ id: 'best', points: best.line, color: '--map-label-bg' }] : []), ...results.map(({ p, line }) => ({ id: p.id, points: line, color: p.color, dashed: true }))]
      : route ? [{ id: 'mine', points: route.line, color: '--map-label-bg' }] : [],
    marks: [
      { id: 'from', kind: 'city', at: q.from.at, label: q.from.name, color: SIDE.from }, { id: 'to', kind: 'city', at: q.to.at, label: q.to.name, color: SIDE.to },
      ...nameMarks(shown, byId, tint),
    ],
    camera: lookAt(q, reveal ? 'r' : 'q', [...straight, ...centres(framed, byId), ...(best?.line ?? route?.line ?? []), ...results.flatMap((r) => r.line)], closeUp(region, 8)),
  });
  return (
    <Card title={<Ends from={q.from.name} to={q.to.name} />}
      note={best ? <>Shortest: {best.lengthKm !== undefined && `${fmtKm(best.lengthKm)} `}through {list(bestIds, byId)}</> : 'Name the countries of the shortest route. Naming more can shorten it.'}
      answerText={(x) => (x.type === 'path' ? list(x.ids, byId) : null)}>
      {!reveal && (borders.failed ? <p className="gg-note">Borders did not load. <button type="button" className="btn" onClick={borders.retry}>Try again</button></p> :
        <PathControls entry={entry} onEnter={send}>
          <div className="gg-picked"><span>{route ? <>Your route: <b className="num">{fmtKm(route.lengthKm)}</b></> : link.connected ? 'These touch, but only at a cut-off part of a country. Name another way round.' : 'Not connected yet'}</span>
            {!locked && <button type="button" className="btn primary" disabled={!route} onClick={send}>Submit route <kbd>Enter</kbd></button>}</div>
        </PathControls>)}
      {best && (
        <ul className="gg-key"><li><i className="solid" />Shortest route</li>{results.map(({ p }) => <li key={p.id}><i style={{ '--mark': p.color } as React.CSSProperties} />{p.id === meId && view.players.length < 2 ? 'Your route' : p.name}</li>)}</ul>
      )}
    </Card>
  );
}
