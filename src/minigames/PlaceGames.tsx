import { useRef, useState } from 'react';
import { distanceKm, greatCircle } from '@shared/geo';
import { matchBest, matchesName, sameName } from '@shared/text';
import type { LngLat, Territory } from '@shared/types';
import { around, bboxPoints, closeUp } from '../map/view.ts';
import { VERDICT_PAINT, type Mark, type Scene } from '../map/globe.ts';
import { verdictOf } from '../ui/Verdict.tsx';
import { assetUrl, bestOf, Card, Choices, lookAt, nameOf, names, placed, showPlace, Tap, the, useAsync, useDraft, useKey, usePlay, useRegionScene, useScene, useText, type CardProps, type Q } from './kit.tsx';

/** Pin placing shared by city-locate and streetview. */
export function usePin(q: Q<'city-locate'> | Q<'streetview'>): { pin: LngLat | null; answer: NonNullable<CardProps['answer']>; solution?: string } {
  const { reveal, locked, submit, view, meId, globe } = usePlay();
  const [pin, setPin] = useState<LngLat | null>(null);
  const me = view.players.find((p) => p.id === meId), many = view.players.length > 1;
  const base = useRegionScene(reveal ? 'r' : 'q', q);
  const truth = reveal?.solution.type === 'point' ? reveal.solution : null;
  const guesses = reveal ? view.players.flatMap((p) => { const r = reveal.results[p.id]; return r?.answer.type === 'point' ? [{ p, r, at: r.answer.at }] : []; }) : [];
  const marks: Mark[] = truth
    ? [{ id: 'truth', kind: 'target', at: truth.at, color: '--good', verdict: bestOf(guesses.map((g) => g.r)) ?? undefined, label: truth.label ?? (q.game === 'city-locate' ? q.cityName : '') },
      ...guesses.map(({ p, r, at }): Mark => ({ id: `pin-${p.id}`, kind: 'pin', at, color: many ? p.color : VERDICT_PAINT[verdictOf(r)], label: many ? p.name : '', km: distanceKm(at, truth.at) }))]
    : pin ? [{ id: `pin-${meId}`, kind: 'pin', at: pin, color: me?.color, drag: !locked }] : [];
  useScene({
    ...base, marks, pointer: 'pin', pin: me?.color,
    camera: truth ? lookAt(q, 'r', [truth.at, ...guesses.map((g) => g.at)], 3) : base.camera,
    lines: truth ? guesses.map(({ p, r, at }) => ({ id: p.id, color: many ? p.color : VERDICT_PAINT[verdictOf(r)], grow: true, points: r.line ?? greatCircle(at, truth.at, 96) })) : [],
  }, locked ? undefined : (c) => setPin(c.at), (_, at) => { if (!locked) setPin(at); });
  useDraft(pin && { type: 'point', at: pin });
  const send = () => { if (pin && !locked) submit({ type: 'point', at: pin }); };
  useKey(locked ? null : (e) => e.key === 'Enter' && (!!globe?.enter(!pin) || (!!pin && (send(), true))));
  return { pin, answer: { ready: !!pin, send }, solution: truth?.label };
}

export function CityLocate({ q }: { q: Q<'city-locate'> }) {
  const { answer } = usePin(q);
  return <Card ask={`Where is ${q.cityName}?`} solution={placed(q.cityName, q.territoryName)} answer={answer} />;
}

// ───────────────────────── Territories ─────────────────────────

const WRONG = '--bad', RIGHT = '--good';
/** Asked places smaller than this on screen invite a double click to zoom, so a single one waits to see whether it was that. */
const PLAIN_PX = 40;

/** The places named or picked by mistake, red beside the right one: with the names of those who took them, if there are several players. */
function useWrong(right: string | undefined): { ids: string[]; marks: Mark[]; at: LngLat[] } {
  const { reveal, view, assets: { all, byId } } = usePlay();
  if (!reveal || !right) return { ids: [], marks: [], at: [] };
  const who = new Map<string, string[]>();
  for (const p of view.players) {
    const a = reveal.results[p.id]?.answer, t = a?.type === 'territory' ? byId.get(a.id) : a?.type === 'text' ? all.find((x) => names(x).some((n) => sameName(n, a.text))) : undefined;
    if (t && t.id !== right && !reveal.results[p.id]!.correct) who.set(t.id, [...(who.get(t.id) ?? []), p.name]);
  }
  const wrong = [...who].map(([id, by]) => ({ t: byId.get(id)!, by }));
  return { ids: wrong.map((w) => w.t.id), at: wrong.map((w) => w.t.center), marks: wrong.map(({ t, by }) => nameOf(t, WRONG, `w-${t.id}`, view.players.length > 1 ? `${t.name} (${by.join(', ')})` : t.name)) };
}

/** Clicking a place: territory-click, and flag-name when answered on the map. */
function useTerritoryClick(q: Q<'territory-click'> | Q<'flag-name'>, active: boolean, borders: boolean, target?: string) {
  const { reveal, locked, submit, globe, assets: { byId } } = usePlay();
  const [hint, setHint] = useState('');
  const zooms = useRef(0);
  const [clicked, setClicked] = useState<string | null>(null);
  const base = useRegionScene(reveal ? 'r' : 'q', q);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  const focus = right && byId.get(right.id), wrong = useWrong(right?.id);
  useScene({
    ...base,
    base: active && !borders && !reveal ? 'uniform' : 'borders',
    members: active && !borders && !reveal ? undefined : base.members,
    pointer: borders ? 'pick' : 'blind',
    fills: right ? [...wrong.ids.map((id) => ({ id, color: WRONG })), { id: right.id, color: RIGHT }] : clicked && borders ? [{ id: clicked, color: '--map-highlight' }] : [],
    glow: right ? [right.id] : [],
    marks: focus ? [nameOf(focus, RIGHT), ...wrong.marks] : [],
    camera: focus ? showPlace(q, 'r', focus, 0.5, wrong.at) : base.camera,
  }, !active || locked ? undefined : (c) => {
    const hit = c.hit(target);
    if (!hit) return setHint('');
    // Too small to see or too close to call: another try from nearer by is fairer than a guess. Tight spots twice at most.
    if (hit.zoomBy && (hit.far || zooms.current < 2)) { if (!hit.far) zooms.current++; c.closer(hit.zoomBy); return setHint(`${Tap()} again`); }
    const id = hit.id;
    if (!id) return setHint('');
    setHint('');
    if (target && c.sizePx(target) > PLAIN_PX) { if (submit({ type: 'territory', id })) setClicked(id); return; }
    setClicked(id);
    c.single(() => { if (!submit({ type: 'territory', id })) setClicked(null); }, () => setClicked(null));
  });
  useKey(!active || locked ? null : (e) => e.key === 'Enter' && !!globe?.enter());
  return { hint: locked ? '' : hint, right };
}

export function TerritoryClick({ q }: { q: Q<'territory-click'> }) {
  const { assets } = usePlay();
  const { hint } = useTerritoryClick(q, true, q.borders, assets.pool.find((t) => t.name === q.name)?.id);
  return <Card ask={`Find ${the(q.name)}`} solution={q.name} note={hint} />;
}

export function FlagName({ q }: { q: Q<'flag-name'> }) {
  const { submit, assets: { pool, region } } = usePlay();
  const onMap = q.answerMode === 'map';
  const { hint, right } = useTerritoryClick(q, onMap, true, onMap ? pool.find((t) => t.flag === q.flag)?.id : undefined);
  return <Named ask={onMap ? `Find this ${region.unit}` : 'Whose flag?'} solution={right?.name} label={`Type the ${region.unit}`} choices={onMap ? null : q.answerMode === 'choice' ? q.choices : undefined}
    onPick={(id) => submit({ type: 'territory', id })} note={hint}
    thing={<div className="gg-flag"><img src={assetUrl(q.flag)} alt={right ? `Flag of ${right.name}` : 'The flag to identify'} draggable={false} decoding="sync" fetchPriority="high" /></div>} />;
}

/** A name is asked for: typed, chosen, or (null) found on the globe. */
function Named({ choices, label, onPick, known, ...card }: Pick<CardProps, 'ask' | 'solution' | 'thing' | 'note'> & { known?(text: string): boolean; choices?: { id: string; label: string }[] | null; label: string; onPick(id: string): boolean }) {
  if (choices === null) return <Card {...card} />;
  return choices ? <Card {...card} input={<Choices choices={choices} onPick={onPick} />} /> : <Typed {...card} label={label} known={known} />;
}
function Typed({ label, known, ...card }: Pick<CardProps, 'ask' | 'solution' | 'thing' | 'note'> & { label: string; known?(text: string): boolean }) {
  const { submit, assets: { byId } } = usePlay();
  return <Card {...card} {...useText(label, (text) => submit({ type: 'text', text }), known ?? ((text) => isName(byId.values(), text)))} />;
}
/** Whether a text comes close to the name of any of these. */
const isName = (all: Iterable<{ name: string; aliases: string[] }>, text: string) => { const list = [...all]; return list.some((t) => matchesName(text, names(t))) || !!matchBest(text, list, names); };

/** territory-name shows the place among its neighbours, outline-name nothing but its shape until the reveal. */
export function TerritoryName({ q }: { q: Q<'territory-name'> | Q<'outline-name'> }) {
  const { reveal, submit, assets: { byId, region } } = usePlay();
  const alone = q.game === 'outline-name' && !reveal, t = byId.get(q.territoryId), base = useRegionScene(reveal ? 'r' : 'q', q);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null, wrong = useWrong(right?.id);
  useScene({
    ...base,
    base: alone ? 'shape' : 'borders',
    fills: t ? [...wrong.ids.map((id) => ({ id, color: WRONG })), { id: t.id, color: right ? RIGHT : alone ? '--map-shape' : '--map-highlight' }] : [],
    glow: right && t ? [t.id] : [],
    marks: right && t ? [nameOf(t, RIGHT), ...wrong.marks] : [],
    camera: !t ? base.camera : alone ? { key: base.camera.key, shape: t.id } : reveal ? showPlace(q, 'r', t, 0.5, wrong.at) : showPlace(q, 'q', t, 0.84, undefined, { minHalf: around(t, region, 12) }),
  });
  return <Named ask={`Which ${region.unit}?`} solution={right?.name} label={`Type the ${region.unit}`} choices={q.answerMode === 'choice' ? q.choices : undefined} onPick={(id) => submit({ type: 'territory', id })} />;
}

export function CapitalName({ q }: { q: Q<'capital-name'> }) {
  const { reveal, submit, assets: { data, pool, region } } = usePlay();
  const cities = useAsync(() => data.cities(), [data]).value;
  const base = useRegionScene('q', q), t: Territory | undefined = pool.find((x) => x.name === q.territoryName);
  const right = reveal && (reveal.solution.type === 'city' || reveal.solution.type === 'territory') ? reveal.solution : null;
  useScene({
    ...base,
    fills: t ? [{ id: t.id, color: right ? RIGHT : '--map-highlight' }] : [],
    glow: right && t ? [t.id] : [],
    marks: [{ id: 'capital', kind: right ? 'target' : 'city', at: q.at, label: right?.name, color: right ? RIGHT : '--map-label-bg' }],
    camera: t ? showPlace(q, 'q', t, 0.45, undefined, { at: q.at }) : lookAt(q, 'q', [q.at], closeUp(region, 8)),
  });
  return <Named ask={`Capital of ${the(q.territoryName)}?`} solution={right && placed(right.name, q.territoryName)} label="Type the city" known={(text) => !cities || isName(cities, text)} choices={q.answerMode === 'choice' ? q.choices : undefined} onPick={(id) => submit({ type: 'territory', id })} />;
}
