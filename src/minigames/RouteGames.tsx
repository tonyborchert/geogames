import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { destination, distanceKm, greatCircle, sectorScore } from '@shared/geo';
import { countryOf, partNeighbors, partsOf } from '@shared/landmass';
import { shortestRoute, type Route } from '@shared/land';
import { connection, fewestSteps, stepsFrom } from '@shared/path';
import type { City, LngLat, Territory } from '@shared/types';
import { closeUp } from '../map/view.ts';
import { partOf } from '../map/bands.ts';
import { fanEdge } from '../map/fan.ts';
import { VERDICT_PAINT, type Mark } from '../map/globe.ts';
import { verdictOf } from '../ui/Verdict.tsx';
import { Card, cityHint, Combo, fmtKm, lookAt, nameOf, placed, refuse, Swatch, useAsync, useDraft, usePlay, useRegionScene, useScene, type Q } from './kit.tsx';
import { play } from '../ui/feel.ts';

export function LineCity({ q }: { q: Q<'line-city'> }) {
  const { reveal, locked, submit, view, assets: { data, byId } } = usePlay();
  const cities = useAsync(() => data.cities(), [data]);
  const [typing, setTyping] = useState<City | null>(null);
  const base = useRegionScene('q', q), many = view.players.length > 1;
  const example = reveal?.solution.type === 'line' ? reveal.solution.example : undefined;
  const picks = reveal ? view.players.flatMap((p) => {
    const r = reveal.results[p.id], id = r?.answer.type === 'city' && r.answer.id, city = cities.value?.find((c) => c.id === id), at = r?.at ?? city?.at;
    return id && r && at ? [{ p, r, at, name: city?.name }] : [];
  }) : [];
  const degrees = (at: LngLat) => { const { angle } = sectorScore(q, at); return `${angle < 1 ? '<1' : Math.round(angle)}°`; };
  const tooNear = (c: City) => distanceKm(c.at, q.origin) < q.minKmFromOrigin;
  const [ring, setRing] = useState(false);
  useScene({
    ...base, base: 'calm', members: undefined, fan: q,
    lines: [
      ...(ring && !reveal ? [{ id: 'near', points: ringRound(q.origin, q.minKmFromOrigin), color: '--bad', fine: 2.4 }] : []),
      ...(example ? [{ id: 'best', points: greatCircle(q.origin, example.at, 64), color: '--good', grow: true }] : []),
      ...picks.map(({ p, r, at }) => ({ id: p.id, points: greatCircle(q.origin, at, 64), color: many ? p.color : VERDICT_PAINT[verdictOf(r)], grow: true })),
    ],
    marks: [
      // Both with their angle, so that one sees at once how much better it could have been.
      { id: 'origin', kind: 'origin', at: q.origin, label: q.originName },
      ...(example ? [{ id: 'example', kind: 'target', at: example.at, label: `${example.name}, ${degrees(example.at)}`, color: '--good' } satisfies Mark] : []),
      ...picks.map(({ p, r, at, name }): Mark => ({ id: `pin-${p.id}`, kind: 'pin', at, color: many ? p.color : VERDICT_PAINT[verdictOf(r)], label: example && distanceKm(at, example.at) < 5 ? '' : `${name ?? p.name}, ${degrees(at)}`, verdict: verdictOf(r) })),
    ],
    camera: lookAt(q, 'q', fanEdge(q), 12),
  });
  const found = example && cities.value?.find((c) => c.name === example.name && distanceKm(c.at, example.at) < 5), home = found && byId.get(found.country)?.name;
  useDraft(typing && !tooNear(typing) ? { type: 'city', id: typing.id } : null); // when time runs out, take what is half typed
  const send = (c: City | null) => { const near = !!c && tooNear(c); setRing(near); return !!c && !near && submit({ type: 'city', id: c.id }); };
  // Of two places with one name the better known one, and among equals the one that lies better.
  const weight = (c: City) => c.pop * (c.capitalOf.includes(c.country) ? 4 : 1), score = (c: City) => sectorScore(q, c.at).score;
  const prefer = (a: City, b: City) => { const [x, y] = [weight(a), weight(b)]; return Math.max(x, y) > 2 * Math.min(x, y) ? y - x : score(b) - score(a) || y - x; };
  return <Card ask={<>City on this line?<span className="sr-only"> From {q.originName}</span></>} solution={example && placed(example.name, home)} answer={{ ready: !!typing, typed: true, send: () => { if (!send(typing)) refuse(); } }}
    note={cities.failed && <>Cities did not load <button type="button" className="btn" onClick={cities.retry}>Try again</button></>}
    input={<Combo items={cities.value ?? []} label="Name a city" hint={cityHint(byId)} prefer={prefer} onPick={send} onActive={setTyping} disabled={locked} />} />;
}

/** Nearer than this no city counts. */
const ringRound = (at: LngLat, km: number) => Array.from({ length: 73 }, (_, i) => destination(at, i * 5, km));

const SIDE = { from: '--path-start', to: '--path-end', none: '--path-none' } as const;
const Ends = ({ from, to }: { from: string; to: string }) => <><span className="gg-end"><Swatch color={SIDE.from} /><span>{from}</span></span> <span className="gg-to">to</span> <span className="gg-end"><Swatch color={SIDE.to} /><span>{to}</span></span></>;

interface TripProps {
  q: Q<'country-path'> | Q<'city-path'>;
  from: string; to: string;
  cities?: { from: { name: string; at: LngLat }; to: { name: string; at: LngLat } };
  /** Where the way itself counts: the shortest one through the named places, null while there is none. */
  wayOf?(ids: string[]): Route | null;
  note?: ReactNode;
}

/**
 * Border hop and Short trip: an empty globe with nothing but the two ends on it. Every place named in between shows up, takes the
 * colour of the end it hangs together with, and the one that joins both ends is the answer.
 */
function Trip({ q, from, to, cities, wayOf, note }: TripProps) {
  const { reveal, locked, submit, progress, view, meId, globe, assets: { all, byId, region } } = usePlay();
  const [ids, setIds] = useState<string[]>([]);
  const [again, setAgain] = useState('');
  // Parts of a country that lie apart (Kaliningrad) are linked only by what touches them, so links and colours go by part.
  const next = (id: string) => byId.get(id)?.neighbors ?? [], touching = (part: string) => partNeighbors(part, next), nameIt = (id: string) => byId.get(id)?.name ?? id;
  const joined = (list: string[]) => connection(list, from, to, next);
  const link = joined(ids), way = useMemo(() => (link.connected && wayOf ? wayOf(ids) : null), [ids, link.connected, wayOf]);
  const done = link.connected && ids.length > 0 && (!wayOf || !!way);
  useEffect(() => { if (done && !locked) submit({ type: 'path', ids }); }, [done, ids, locked]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every step closer counts, and in survival it pays at once.
  const told = useRef('');
  useEffect(() => { if (!done && !locked && ids.join() !== told.current) { told.current = ids.join(); progress({ type: 'path', ids }); } }, [done, ids, locked]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = done && !reveal && view.players.some((p) => p.id !== meId && p.connected && !p.answered);
  useEffect(() => { if (waiting) play('right'); }, [waiting]);

  const add = (t: Territory) => {
    if (t.id === from || t.id === to || ids.includes(t.id)) { setAgain(`${t.name} is already there`); return globe?.nudge(t.id); }
    setAgain('');
    setIds([...ids, t.id]);
  };
  const remove = (id: string | undefined) => { if (id && ids.includes(id) && !locked) setIds(ids.filter((x) => x !== id)); };

  const solution = reveal?.solution.type === 'path' ? reveal.solution : null;
  const best = solution?.ids.filter((id) => id !== from && id !== to) ?? null;
  const result = reveal?.results[meId], mine = result?.answer.type === 'path' ? result.answer.ids : ids, whole = joined(mine);
  const chain = useMemo(() => {
    const inside = new Set([...mine, from, to]);
    return whole.connected && (reveal ? result && verdictOf(result) !== 'miss' : done) ? fewestSteps(from, to, (id) => next(id).filter((n) => inside.has(n))) ?? undefined : undefined;
  }, [mine.join(), whole.connected, !!reveal, done]); // eslint-disable-line react-hooks/exhaustive-deps
  // On the way out from the newest place, so that its colour spreads from there.
  const near = stepsFrom(ids.slice(-1).flatMap(partsOf), (part) => touching(part).filter((n) => ids.includes(countryOf(n))));
  const shown = best ? [...best, ...mine.filter((id) => !best.includes(id))] : ids, right = useMemo(() => joined(best ?? []), [best?.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const partsIn = (list: string[]) => list.flatMap(partsOf), linked = (part: string) => (best ? (best.includes(countryOf(part)) ? right : whole) : link).colorOf(part) !== 'none';
  const parts = best ? partsIn(shown) : partsIn(shown).sort((a, b) => (near.get(a) ?? 99) - (near.get(b) ?? 99)), endParts = [from, ...partsOf(from).slice(1), to, ...partsOf(to).slice(1)];
  const tint = (part: string) => (part === from ? SIDE.from : part === to ? SIDE.to : !best ? SIDE[link.colorOf(part)] : right.colorOf(part) === 'none' ? SIDE.none : countryOf(part) === from ? SIDE.from : countryOf(part) === to ? SIDE.to : best.includes(countryOf(part)) ? '--good' : SIDE.none);

  // The shortest way is the strongest line. The others run thinner on top of it, never beside it, or they would run through the sea.
  const line = solution?.line, same = (l?: LngLat[]) => !!l && !!line && Math.abs(lengthOf(l) / lengthOf(line) - 1) < 0.002;
  const own = result && verdictOf(result) !== 'miss' ? verdictOf(result) : undefined, gold = own === 'perfect' && (!line || same(result?.line));
  const others = reveal ? view.players.flatMap((p) => { const l = reveal.results[p.id]?.line; return l && !same(l) ? [{ p, l }] : []; }) : way ? [{ p: view.players.find((p) => p.id === meId)!, l: way.line }] : [];
  const middle = line && partOf(line, 0.5).at(-1);

  const ends = [byId.get(from), byId.get(to)].filter((t) => !!t);
  // In view: whatever is linked and every main part. The rest only if it lies near, or Alaska would make a way through Mexico tiny.
  const lands = [...endParts, ...parts].map((id) => ({ id, far: !linked(id) && (id.includes('/') || !!best) }));
  const base = useRegionScene('q', q);
  useScene({
    ...base, base: 'blank', members: undefined, flow: true, chain, shine: gold ? '--gold' : undefined,
    pointer: 'pick', picks: locked ? [] : ids,
    fills: [...(best ? [] : endParts), ...parts, ...(best ? endParts : [])].map((id) => ({ id, color: tint(id) })),
    lines: [
      ...(line ? [{ id: 'best', points: line, color: gold ? '--gold' : '--map-label-bg', under: 6.5, grow: true }] : []),
      ...others.map(({ p, l }, i) => ({ id: p.id, points: l, color: p.color, grow: true, offset: others.length > 1 ? (i - (others.length - 1) / 2) * 2.5 : 0 })),
    ],
    marks: [
      ...(cities ? [{ id: 'from', kind: 'city', at: cities.from.at, label: cities.from.name, color: SIDE.from, verdict: own } satisfies Mark, { id: 'to', kind: 'city', at: cities.to.at, label: cities.to.name, color: SIDE.to, verdict: own } satisfies Mark] : []),
      ...(middle ? [{ id: 'length', kind: 'label', at: middle, label: fmtKm(solution!.lengthKm ?? lengthOf(line!)), color: gold ? '--gold' : '--good', after: true } satisfies Mark] : []),
      ...[...(cities ? [] : [from, to]), ...shown].flatMap((id) => {
        const t = byId.get(id), name = t && { ...nameOf(t, tint(id)), verdict: id === from || id === to ? own : undefined };
        return name ? [name, ...partsOf(id).slice(1).filter(linked).map((part) => ({ ...name, id: `n-${part}`, color: tint(part), of: part, instead: name.id }))] : [];
      }),
    ],
    camera: ends.length ? { ...lookAt(q, reveal ? 'r' : 'q', [
      ...(cities ? [cities.from.at, cities.to.at] : ends.filter((t) => t.areaKm2 < 1.2e7).map((t) => t.center)), ...(line ?? []), ...others.flatMap((o) => o.l),
    ], closeUp(region, 2.5)), lands, share: 0.9 } : base.camera,
  }, locked ? undefined : (c) => remove(c.hit()?.id ?? undefined));

  return <Card ask={<Ends from={cities?.from.name ?? nameIt(from)} to={cities?.to.name ?? nameIt(to)} />} solution={best?.map(nameIt).join(', ')} note={note || (link.connected && !done && 'No way by land')}
    input={<>
      <Combo items={all} label={`Name a ${region.unit}`} onPick={add} onEmptyBackspace={() => remove(ids.at(-1))} disabled={locked} />
      <p className="sr-only" role="status">{again || ids.map(nameIt).join(', ')}</p>
    </>} />;
}
const lengthOf = (line: LngLat[]) => line.reduce((km, p, i) => km + (i ? distanceKm(line[i - 1]!, p) : 0), 0);

export const CountryPath = ({ q }: { q: Q<'country-path'> }) => <Trip q={q} from={q.from} to={q.to} />;

export function CityPath({ q }: { q: Q<'city-path'> }) {
  const { assets: { data } } = usePlay();
  const land = useAsync(() => data.land(), [data]);
  const wayOf = useCallback((ids: string[]) => (land.value ? shortestRoute(q.from, q.to, land.value, ids) : null), [land.value, q]);
  return <Trip q={q} from={q.from.country} to={q.to.country} cities={q} wayOf={wayOf}
    note={land.failed && <>Map did not load <button type="button" className="btn" onClick={land.retry}>Try again</button></>} />;
}
