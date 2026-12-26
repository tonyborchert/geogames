import { useState } from 'react';
import { distanceKm, greatCircle } from '@shared/geo';
import type { LngLat } from '@shared/types';
import { sizeDeg } from '../map/hit.ts';
import { bboxPoints } from '../map/view.ts';
import type { Mark, Scene } from '../map/globe.ts';
import { assetUrl, Card, Choices, fmtKm, lookAt, TextAnswer, useKey, usePlay, useRegionScene, useScene, type Q } from './kit.tsx';

/** Pin placing shared by city-locate and streetview. */
export function usePin(q: Q<'city-locate'> | Q<'streetview'>, extra: Partial<Scene> = {}) {
  const { reveal, locked, submit, view, meId, assets } = usePlay();
  const [pin, setPin] = useState<LngLat | null>(null);
  const me = view.players.find((p) => p.id === meId);
  const base = useRegionScene(reveal ? 'r' : 'q', q);
  const truth = reveal?.solution.type === 'point' ? reveal.solution : null;
  const guesses = reveal ? view.players.flatMap((p) => { const r = reveal.results[p.id]; return r?.answer.type === 'point' ? [{ p, r, at: r.answer.at }] : []; }) : [];
  const marks: Mark[] = truth
    ? [{ id: 'truth', kind: 'target', at: truth.at, color: '--good', label: truth.label ?? (q.game === 'city-locate' ? q.cityName : 'It was here') },
      ...guesses.map(({ p, at }): Mark => ({ id: `pin-${p.id}`, kind: 'pin', at, color: p.color, label: `${p.name}, ${fmtKm(distanceKm(at, truth.at))}` }))]
    : pin ? [{ id: `pin-${meId}`, kind: 'pin', at: pin, color: me?.color, drag: !locked }] : [];
  useScene({
    ...base, ...extra,
    camera: truth ? lookAt(q, 'r', [truth.at, ...guesses.map((g) => g.at)], assets.region.kind === 'country' ? 2.5 : 7) : base.camera,
    marks,
    lines: truth ? guesses.map(({ p, r, at }) => ({ id: p.id, color: p.color, points: r.line ?? greatCircle(at, truth.at, 96) })) : [],
  }, locked ? undefined : (c) => setPin(c.at), (_, at) => { if (!locked) setPin(at); });
  const confirm = () => { if (pin && !locked) submit({ type: 'point', at: pin }); };
  useKey(locked || !pin ? null : (e) => e.key === 'Enter' && (confirm(), true));
  return { pin, confirm, truth };
}
export const Confirm = ({ ready, onClick }: { ready: boolean; onClick(): void }) => (
  <button type="button" className="btn primary gg-confirm" disabled={!ready} onClick={onClick}>{ready ? <>Confirm <kbd>Enter</kbd></> : 'Click the globe to place your pin'}</button>
);

export function CityLocate({ q }: { q: Q<'city-locate'> }) {
  const { locked } = usePlay();
  const { pin, confirm } = usePin(q);
  return (
    <Card title={<>Where is {q.cityName}?</>} note={q.isCapital ? `Capital of ${q.territoryName}` : q.territoryName}>
      {!locked && <Confirm ready={!!pin} onClick={confirm} />}
    </Card>
  );
}

// ───────────────────────── Territories ─────────────────────────

const WRONG = '--bad', RIGHT = '--good';

/** Clicking a place: territory-click, and flag-name when answered on the map. */
function useTerritoryClick(q: Q<'territory-click'> | Q<'flag-name'>, active: boolean, borders: boolean, target?: string) {
  const { reveal, locked, submit, view, assets: { pool, byId } } = usePlay();
  const [miss, setMiss] = useState(false);
  const [clicked, setClicked] = useState<string | null>(null);
  const base = useRegionScene(reveal ? 'r' : 'q', q);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  const wrong = reveal ? view.players.flatMap((p) => { const a = reveal.results[p.id]?.answer; return a?.type === 'territory' && a.id !== right?.id && byId.has(a.id) ? [{ p, t: byId.get(a.id)! }] : []; }) : [];
  const focus = right && byId.get(right.id);
  const dots = active && borders ? pool.map((t) => t.id) : [];
  const wrongIds = [...new Set(wrong.map((w) => w.t.id))];
  useScene({
    ...base,
    base: active && !borders && !reveal ? 'uniform' : 'borders',
    members: active && !borders && !reveal ? undefined : base.members,
    hover: active && borders && !locked,
    dots: reveal ? [] : dots,
    fills: right ? [...wrongIds.map((id) => ({ id, color: WRONG })), { id: right.id, color: RIGHT }] : clicked && borders ? [{ id: clicked, color: '--map-highlight' }] : [],
    marks: right && focus ? [
      { id: 'right', kind: 'label', at: focus.center, label: right.name, color: RIGHT, size: sizeDeg(focus) },
      ...wrongIds.map((id): Mark => ({ id: `w-${id}`, kind: 'label', at: byId.get(id)!.center, color: WRONG, size: sizeDeg(byId.get(id)!), label: view.players.length > 1 ? `${byId.get(id)!.name} (${wrong.filter((w) => w.t.id === id).map((w) => w.p.name).join(', ')})` : byId.get(id)!.name })),
    ] : [],
    camera: focus ? lookAt(q, 'r', [...bboxPoints(focus.bbox), ...wrong.map((w) => w.t.center)], base.country ? 2.5 : 9) : base.camera,
  }, !active || locked ? undefined : (c) => {
    const id = c.hit(dots, target);
    setMiss(!id);
    if (id) { setClicked(id); submit({ type: 'territory', id }); }
  });
  return miss && !locked;
}

export function TerritoryClick({ q }: { q: Q<'territory-click'> }) {
  const { assets, locked } = usePlay();
  const water = useTerritoryClick(q, true, q.borders, assets.pool.find((t) => t.name === q.name)?.id);
  return (
    <Card title={<>Find {q.name}</>} note={water ? 'That is open water. Click on land.' : locked ? null : q.borders ? 'Click it on the globe.' : 'Click where it is. Borders are hidden.'} />
  );
}

export function FlagName({ q }: { q: Q<'flag-name'> }) {
  const { reveal, submit, locked, assets } = usePlay();
  const onMap = q.answerMode === 'map';
  const water = useTerritoryClick(q, onMap, true);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  return (
    <Card title={right ? right.name : 'Whose flag is this?'} note={water ? 'That is open water. Click on land.' : onMap && !locked ? 'Click the place on the globe.' : null}>
      <div className="gg-flag"><img src={assetUrl(q.flag)} alt={right ? `Flag of ${right.name}` : 'The flag to identify'} draggable={false} /></div>
      {q.answerMode === 'choice' && q.choices ? <Choices choices={q.choices} rightId={right?.id} onPick={(id) => submit({ type: 'territory', id })} />
        : !onMap && !reveal && <TextAnswer label={`Name of the ${assets.region.unit}`} onSubmit={(text) => submit({ type: 'text', text })} />}
    </Card>
  );
}

export function TerritoryName({ q }: { q: Q<'territory-name'> }) {
  const { reveal, submit, assets: { byId, region } } = usePlay();
  const base = useRegionScene('q', q), t = byId.get(q.territoryId);
  const right = reveal?.solution.type === 'territory' ? reveal.solution : null;
  useScene({
    ...base,
    fills: t ? [{ id: t.id, color: right ? '--good' : '--map-highlight' }] : [],
    marks: right && t ? [{ id: 'right', kind: 'label', at: t.center, label: right.name, color: '--good', size: sizeDeg(t) }] : [],
    camera: t ? lookAt(q, 'q', bboxPoints(t.bbox), base.country ? 3 : 14) : base.camera,
  });
  return (
    <Card title={right ? right.name : `Which ${region.unit} is highlighted?`}>
      {q.answerMode === 'choice' && q.choices ? <Choices choices={q.choices} rightId={right?.id} onPick={(id) => submit({ type: 'territory', id })} />
        : !reveal && <TextAnswer label={`Name of the ${region.unit}`} onSubmit={(text) => submit({ type: 'text', text })} />}
    </Card>
  );
}

export function CapitalName({ q }: { q: Q<'capital-name'> }) {
  const { reveal, submit, assets: { pool } } = usePlay();
  const base = useRegionScene('q', q), t = pool.find((x) => x.name === q.territoryName);
  const right = reveal && (reveal.solution.type === 'city' || reveal.solution.type === 'territory') ? reveal.solution : null;
  useScene({
    ...base,
    fills: t ? [{ id: t.id, color: '--map-highlight' }] : [],
    marks: [{ id: 'capital', kind: 'city', at: q.at, label: right?.name, color: right ? '--good' : '--map-label-bg' }],
    camera: lookAt(q, 'q', [q.at, ...(t ? bboxPoints(t.bbox) : [])], base.country ? 3 : 12),
  });
  return (
    <Card title={right ? right.name : `What is the capital of ${q.territoryName}?`} note={right && `Capital of ${q.territoryName}`}>
      {q.answerMode === 'choice' && q.choices ? <Choices choices={q.choices} rightId={right?.id} onPick={(id) => submit({ type: 'territory', id })} />
        : !reveal && <TextAnswer label="Name of the city" onSubmit={(text) => submit({ type: 'text', text })} />}
    </Card>
  );
}
