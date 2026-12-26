import { useRef, useState } from 'react';
import { distanceKm, greatCircle } from '@shared/geo';
import type { LngLat } from '@shared/types';
import { sizeDeg } from '../map/hit.ts';
import { around, bboxPoints, closeUp } from '../map/view.ts';
import type { Mark, Scene } from '../map/globe.ts';
import { assetUrl, Card, Choices, lookAt, Tap, TextAnswer, useDraft, useKey, usePlay, useRegionScene, useScene, type Q } from './kit.tsx';

/** Pin placing shared by city-locate and streetview. */
export function usePin(q: Q<'city-locate'> | Q<'streetview'>, extra: Partial<Scene> = {}) {
  const { reveal, locked, submit, view, meId, assets, globe } = usePlay();
  const [pin, setPin] = useState<LngLat | null>(null);
  const me = view.players.find((p) => p.id === meId);
  const base = useRegionScene(reveal ? 'r' : 'q', q);
  const truth = reveal?.solution.type === 'point' ? reveal.solution : null;
  const guesses = reveal ? view.players.flatMap((p) => { const r = reveal.results[p.id]; return r?.answer.type === 'point' ? [{ p, r, at: r.answer.at }] : []; }) : [];
  const marks: Mark[] = truth
    ? [{ id: 'truth', kind: 'target', at: truth.at, color: '--good', power: Math.max(0, ...guesses.map((g) => g.r.score)), label: truth.label ?? (q.game === 'city-locate' ? q.cityName : 'It was here') },
      ...guesses.map(({ p, at }): Mark => ({ id: `pin-${p.id}`, kind: 'pin', at, color: p.color, label: guesses.length > 1 ? p.name : '', km: distanceKm(at, truth.at) }))]
    : pin ? [{ id: `pin-${meId}`, kind: 'pin', at: pin, color: me?.color, drag: !locked }] : [];
  useScene({
    ...base, ...extra,
    camera: truth ? lookAt(q, 'r', [truth.at, ...guesses.map((g) => g.at)], closeUp(assets.region, 7)) : base.camera,
    marks,
    lines: truth ? guesses.map(({ p, r, at }) => ({ id: p.id, color: p.color, grow: true, points: r.line ?? greatCircle(at, truth.at, 96) })) : [],
  }, locked ? undefined : (c) => setPin(c.at), (_, at) => { if (!locked) setPin(at); });
  useDraft(pin && { type: 'point', at: pin });
  const confirm = () => { if (pin && !locked) submit({ type: 'point', at: pin }); };
  useKey(locked ? null : (e) => e.key === 'Enter' && (!!globe?.enter(!pin) || (!!pin && (confirm(), true))));
  return { pin, confirm, truth };
}
export const Confirm = ({ ready, onClick }: { ready: boolean; onClick(): void }) => (
  <button type="button" className="btn primary gg-confirm" disabled={!ready} onClick={onClick}>{ready ? <>Confirm <kbd>Enter</kbd></> : 'Place your pin'}</button>
);

export function CityLocate({ q }: { q: Q<'city-locate'> }) {
  const { locked } = usePlay();
  const { pin, confirm } = usePin(q);
  return (
    <Card title={<>Where is {q.cityName}?</>} note={q.territoryName}>
      {!locked && <Confirm ready={!!pin} onClick={confirm} />}
    </Card>
  );
}

// ───────────────────────── Territories ─────────────────────────

const WRONG = '--bad', RIGHT = '--good';
/** Asked places smaller than this on screen invite a double click to zoom, so a single one waits to see whether it was that. */
const PLAIN_PX = 40;

/** Clicking a place: territory-click, and flag-name when answered on the map. */
function useTerritoryClick(q: Q<'territory-click'> | Q<'flag-name'>, active: boolean, borders: boolean, target?: string) {
  const { reveal, locked, submit, view, globe, assets: { byId, region } } = usePlay();
  const [hint, setHint] = useState('');
  const zooms = useRef(0);
  const [clicked, setClicked] = useState<string | null>(null);
  const base = useRegionScene(reveal ? 'r' : 'q', q);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  const wrong = reveal ? view.players.flatMap((p) => { const a = reveal.results[p.id]?.answer; return a?.type === 'territory' && a.id !== right?.id && byId.has(a.id) ? [{ p, t: byId.get(a.id)! }] : []; }) : [];
  const focus = right && byId.get(right.id);
  const wrongIds = [...new Set(wrong.map((w) => w.t.id))];
  useScene({
    ...base,
    base: active && !borders && !reveal ? 'uniform' : 'borders',
    members: active && !borders && !reveal ? undefined : base.members,
    hover: active && borders && !locked,
    fills: right ? [...wrongIds.map((id) => ({ id, color: WRONG })), { id: right.id, color: RIGHT }] : clicked && borders ? [{ id: clicked, color: '--map-highlight' }] : [],
    glow: right ? [right.id] : [],
    marks: right && focus ? [
      { id: 'right', kind: 'label', at: focus.center, label: right.name, color: RIGHT, size: sizeDeg(focus) },
      ...wrongIds.map((id): Mark => ({ id: `w-${id}`, kind: 'label', at: byId.get(id)!.center, color: WRONG, size: sizeDeg(byId.get(id)!), label: view.players.length > 1 ? `${byId.get(id)!.name} (${wrong.filter((w) => w.t.id === id).map((w) => w.p.name).join(', ')})` : byId.get(id)!.name })),
    ] : [],
    camera: focus ? lookAt(q, 'r', [...bboxPoints(focus.bbox), ...wrong.map((w) => w.t.center)], around(focus, region, 9)) : base.camera,
  }, !active || locked ? undefined : (c) => {
    const hit = c.hit(target);
    if (!hit) return setHint('Water');
    // Too small to see or too close to call: another try from nearer by is fairer than a guess. Tight spots twice at most.
    if (hit.zoomBy && (hit.far || zooms.current < 2)) { if (!hit.far) zooms.current++; c.closer(hit.zoomBy); return setHint(`Closer. ${Tap()} again.`); }
    const id = hit.id;
    if (!id) return setHint('Water');
    setHint('');
    if (target && c.sizePx(target) > PLAIN_PX) { if (submit({ type: 'territory', id })) setClicked(id); return; }
    setClicked(id);
    c.single(() => { if (!submit({ type: 'territory', id })) setClicked(null); }, () => setClicked(null));
  });
  useKey(!active || locked ? null : (e) => e.key === 'Enter' && !!globe?.enter());
  return locked ? '' : hint;
}

export function TerritoryClick({ q }: { q: Q<'territory-click'> }) {
  const { assets } = usePlay();
  const hint = useTerritoryClick(q, true, q.borders, assets.pool.find((t) => t.name === q.name)?.id);
  return <Card title={<>Find {q.name}</>} note={hint} />;
}

export function FlagName({ q }: { q: Q<'flag-name'> }) {
  const { reveal, submit, assets: { pool, region } } = usePlay();
  const onMap = q.answerMode === 'map';
  const hint = useTerritoryClick(q, onMap, true, onMap ? pool.find((t) => t.flag === q.flag)?.id : undefined);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  return (
    <Card title={right ? right.name : onMap ? `Find this ${region.unit}` : 'Whose flag?'} note={hint}>
      <div className="gg-flag"><img src={assetUrl(q.flag)} alt={right ? `Flag of ${right.name}` : 'The flag to identify'} draggable={false} decoding="sync" fetchPriority="high" /></div>
      {q.answerMode === 'choice' && q.choices ? <Choices choices={q.choices} rightId={right?.id} onPick={(id) => submit({ type: 'territory', id })} />
        : !onMap && !reveal && <TextAnswer label={`Type the ${region.unit}`} onSubmit={(text) => submit({ type: 'text', text })} />}
    </Card>
  );
}

/** territory-name shows the place among its neighbours, outline-name nothing but its shape until the reveal. */
export function TerritoryName({ q }: { q: Q<'territory-name'> | Q<'outline-name'> }) {
  const { reveal, submit, assets: { byId, region } } = usePlay();
  const outline = q.game === 'outline-name', alone = outline && !reveal, phase = outline && reveal ? 'r' : 'q';
  const base = useRegionScene(phase, q), t = byId.get(q.territoryId);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  useScene({
    ...base,
    base: alone ? 'shape' : 'borders',
    fills: t ? [{ id: t.id, color: right ? '--good' : alone ? '--map-shape' : '--map-highlight' }] : [],
    glow: right && t ? [t.id] : [],
    marks: right && t ? [{ id: 'right', kind: 'label', at: t.center, label: right.name, color: '--good', size: sizeDeg(t) }] : [],
    camera: !t ? base.camera : alone ? { key: base.camera.key, shape: t.id } : lookAt(q, phase, bboxPoints(t.bbox), around(t, region, 14)),
  });
  return (
    <Card title={right ? right.name : `Which ${region.unit}?`}>
      {q.answerMode === 'choice' && q.choices ? <Choices choices={q.choices} rightId={right?.id} onPick={(id) => submit({ type: 'territory', id })} />
        : !reveal && <TextAnswer label={`Type the ${region.unit}`} onSubmit={(text) => submit({ type: 'text', text })} />}
    </Card>
  );
}

export function CapitalName({ q }: { q: Q<'capital-name'> }) {
  const { reveal, submit, assets: { pool, region } } = usePlay();
  const base = useRegionScene('q', q), t = pool.find((x) => x.name === q.territoryName);
  const right = reveal && (reveal.solution.type === 'city' || reveal.solution.type === 'territory') ? reveal.solution : null;
  useScene({
    ...base,
    fills: t ? [{ id: t.id, color: '--map-highlight' }] : [],
    marks: [{ id: 'capital', kind: 'city', at: q.at, label: right?.name, color: right ? '--good' : '--map-label-bg' }],
    camera: lookAt(q, 'q', [q.at, ...(t ? bboxPoints(t.bbox) : [])], t ? around(t, region, 12) : closeUp(region, 12)),
  });
  return (
    <Card title={right ? right.name : `Capital of ${q.territoryName}?`} note={right && `Capital of ${q.territoryName}`}>
      {q.answerMode === 'choice' && q.choices ? <Choices choices={q.choices} rightId={right?.id} onPick={(id) => submit({ type: 'territory', id })} />
        : !reveal && <TextAnswer label="Type the city" onSubmit={(text) => submit({ type: 'text', text })} />}
    </Card>
  );
}
