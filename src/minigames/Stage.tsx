import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameData } from '@shared/data';
import type { Answer, LngLat, Question, Region, SessionView, SubdivisionData, Territory, WorldData } from '@shared/types';
import { borrowGlobe, type Globe, type Insets } from '../map/globe.ts';
import { assetUrl, PlayContext, Sign, useKey, type Assets, type Play } from './kit.tsx';
import { CapitalName, CityLocate, FlagName, TerritoryClick, TerritoryName } from './PlaceGames.tsx';
import { CityPath, CountryPath, LineCity } from './RouteGames.tsx';
import { StatGuess, StatMatch } from './StatGames.tsx';
import { Streetview } from './Streetview.tsx';
import './stage.css';

export interface StageProps {
  view: SessionView; meId: string; data: GameData;
  onSubmit(a: Answer): void;
  /** performance.now() when the view was made; without it, the moment the view first got here. */
  viewTime?: number;
  /** The clock is standing still (menu open in local play). */
  paused?: boolean;
  /** Once per mount: the first question's map is on the screen, or never will be. */
  onDrawn?(): void;
}

/** Sent this long before time is up: covers the network and the engine's 200 ms steps. */
const DRAFT_MARGIN_MS = 600;
const arrived = new WeakMap<SessionView, number>();
const fetched = new Set<string>();

function Game({ q }: { q: Question }) {
  switch (q.game) {
    case 'streetview': return <Streetview q={q} />;
    case 'flag-name': return <FlagName q={q} />;
    case 'territory-name': case 'outline-name': return <TerritoryName q={q} />;
    case 'capital-name': return <CapitalName q={q} />;
    case 'city-locate': return <CityLocate q={q} />;
    case 'line-city': return <LineCity q={q} />;
    case 'territory-click': return <TerritoryClick q={q} />;
    case 'country-path': return <CountryPath q={q} />;
    case 'city-path': return <CityPath q={q} />;
    case 'stat-guess': return <StatGuess q={q} />;
    case 'stat-match': return <StatMatch q={q} />;
  }
}

const Bars = ({ plus }: { plus?: boolean }) => <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={plus ? 'M12 5v14M5 12h14' : 'M5 12h14'} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>;

/** Card beside the globe on wide screens, above it on narrow ones; the shell's HUD is on top. `subject`: what is asked must also stay clear of the buttons at the bottom. */
function measure(stage: HTMLElement, subject: boolean): Insets {
  if (stage.dataset.layout === 'corner') return { top: 0, right: 0, bottom: 0, left: 0 };
  const hud = parseFloat(getComputedStyle(stage).getPropertyValue('--hud-h')) || 64;
  const box = stage.getBoundingClientRect(), card = stage.querySelector('.gg-card')?.getBoundingClientRect();
  const narrow = box.width <= 760;
  if (!card) return { top: hud, right: 0, bottom: 0, left: 0 };
  if (!narrow) return { top: hud, right: 68, bottom: subject ? 84 : 24, left: Math.min(card.right - box.left, box.width * 0.6) };
  // A tall card leaves little room: then let the globe run under it instead of shrinking to a dot.
  return { top: Math.min(card.bottom - box.top, box.height * 0.66), right: 0, bottom: 80, left: 0 };
}

interface Base { world: WorldData; geo: GeoJSON.FeatureCollection; region: Region; own: [SubdivisionData, GeoJSON.FeatureCollection] | null }
/** Data of the region in play. The others of this game follow quietly, so moving on to them shows no gap. */
function useRegions(data: GameData, id: string | undefined, all: string[]) {
  const [ready, setReady] = useState<Record<string, Base>>({});
  const [failed, setFailed] = useState(false);
  const [attempt, again] = useState(0);
  const have = useRef(ready);
  have.current = ready;
  const list = all.join();
  useEffect(() => {
    if (!id) return;
    let on = true;
    setFailed(false);
    void (async () => {
      for (const next of new Set([id, ...list.split(',')])) {
        if (!on) return;
        if (have.current[next]) continue;
        try {
          const [world, geo] = await Promise.all([data.world(), data.geo('world')]);
          const region = world.regions.find((r) => r.id === next);
          if (!region) continue;
          const own = region.country ? await Promise.all([data.sub(region.country), data.geo(region.country)]) : null;
          if (on) setReady((r) => ({ ...r, [next]: { world, geo, region, own } }));
        } catch { if (on && next === id) { setFailed(true); return; } }
      }
    })();
    return () => { on = false; };
  }, [data, id, list, attempt]);
  return { base: (id && ready[id]) || null, failed, retry: () => again((n) => n + 1) };
}

/** Where on the globe an answer points, for the flash that says right or wrong while the next question is already up. */
function spotOf(a: Answer, q: Question, byId: Map<string, Territory>): LngLat | null {
  if (a.type === 'point') return a.at;
  if (a.type === 'territory' && byId.has(a.id) && (q.game === 'territory-click' || q.game === 'flag-name')) return byId.get(a.id)!.center;
  if (q.game === 'capital-name') return q.at;
  if ('territoryId' in q) return byId.get(q.territoryId)?.center ?? null;
  return null;
}

/** In survival a click or Enter this soon after a question appeared still belonged to the one before; longer when a teammate moved everyone on. */
const EARLY_MS = { own: 250, other: 800 };
/** Letters typed this long before a question appeared are its first ones. */
const AHEAD_MS = 600;

export function MinigameStage({ view, meId, data, onSubmit, viewTime, paused, onDrawn }: StageProps) {
  const stage = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const [globe, setGlobe] = useState<Globe | null>(null);
  const [noGl, setNoGl] = useState(false);
  const [layout, setLayout] = useState<Play['layout']>('full');
  const q = view.question, reveal = view.phase === 'reveal' || view.phase === 'finished' ? view.reveal ?? null : null;

  useEffect(() => {
    let loan: ReturnType<typeof borrowGlobe>;
    try { loan = borrowGlobe(box.current!); } catch (e) { console.error(e); setNoGl(true); return; }
    const own = stage.current!;
    loan.globe.insets = (subject) => measure(own, subject);
    loan.globe.obstacles = () => [...own.querySelectorAll('.gg-card, .gg-zoom'), ...document.querySelectorAll('.hud-go')].map((el) => el.getBoundingClientRect());
    setGlobe(loan.globe);
    return () => { setGlobe(null); loan.release(); };
  }, []);

  const survival = view.config.mode === 'survival';
  const { base, failed, retry } = useRegions(data, q?.regionId, view.config.regions);
  const tier = view.config.tier;
  const assets = useMemo<Assets | null>(() => {
    if (!base) return null;
    const { world, region, own } = base;
    const all = own ? own[0].territories : world.countries;
    const pool = own ? all : all.filter((t) => t.tier <= tier && t.regions.includes(region.id));
    return { data, region, pool, all, byId: new Map([...world.countries, ...all].map((t) => [t.id, t])) };
  }, [base, data, tier]);

  useEffect(() => {
    if (!globe || !base) return;
    globe.setGeo('world', base.geo, base.world.countries);
    if (base.own) globe.setGeo('sub', base.own[1], base.own[0].territories);
  }, [globe, base]);

  const drawn = useRef(onDrawn);
  if (onDrawn && drawn.current !== null) drawn.current = onDrawn;
  const asked = !!q && !!assets;
  useEffect(() => {
    const tell = () => { const f = drawn.current; (drawn as { current: unknown }).current = null; f?.(); };
    if (noGl || failed) tell(); else if (globe && asked && drawn.current) globe.whenDrawn(tell);
  }, [globe, asked, noGl, failed]);

  // The card grows with chips and results; keep the subject clear of it.
  useEffect(() => {
    if (!globe) return;
    let height = 0;
    const ro = new ResizeObserver(() => {
      const h = stage.current?.querySelector('.gg-card')?.clientHeight ?? 0;
      if (Math.abs(h - height) > 24) { height = h; globe.refit(); }
    });
    const card = stage.current?.querySelector('.gg-card');
    if (card) ro.observe(card);
    return () => ro.disconnect();
  }, [globe, q?.id, assets]);

  // Unlocks again if the answer got lost on the way (say, a reconnect), so nobody is stuck.
  const [sent, setSent] = useState<string | null>(null);
  const answered = !!view.players.find((p) => p.id === meId)?.answered;
  const turn = `${q?.id}|${meId}`;
  useEffect(() => {
    if (sent !== turn || answered || view.phase !== 'question') return;
    const t = setTimeout(() => setSent(null), 5000);
    return () => clearTimeout(t);
  }, [sent, turn, answered, view.phase]);
  const locked = view.phase !== 'question' || answered || sent === turn;

  // Survival goes from question to question without a break, so what was meant for the last one must not reach the next.
  const ahead = useRef<{ key: string; t: number }[]>([]);
  const shown = useRef({ turn: '', at: -Infinity, own: true, typed: '' });
  if (q && assets && shown.current.turn !== turn) {
    const now = performance.now(), follows = survival && shown.current.turn !== '';
    shown.current = {
      turn, own: sent === shown.current.turn, at: follows ? now : -Infinity,
      typed: follows ? ahead.current.filter((k) => now - k.t < AHEAD_MS).map((k) => k.key).join('') : '',
    };
    ahead.current = [];
  }
  const latest = useRef({ locked, onSubmit, turn });
  latest.current = { locked, onSubmit, turn };
  const spot = useRef<{ id?: string; x: number; y: number } | null>(null);
  const send = useCallback((a: Answer): boolean => {
    if (latest.current.locked || latest.current.turn !== turn) return false;
    latest.current.locked = true;
    const at = q && assets && spotOf(a, q, assets.byId);
    const point = at && globe ? globe.screenAt(at) : null;
    spot.current = point && { id: q?.id, ...point };
    setSent(turn);
    latest.current.onSubmit(a);
    return true;
  }, [turn, q, assets, globe]);
  const early = useCallback(() => performance.now() - shown.current.at < (shown.current.own ? EARLY_MS.own : EARLY_MS.other), []);
  const submit = useCallback((a: Answer) => !early() && send(a), [early, send]);
  useEffect(() => {
    if (!survival) return;
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLInputElement;
      if (!latest.current.locked || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (el.matches?.('input') && !el.readOnly)) return;
      if (e.key === 'Backspace') ahead.current.pop(); else if (e.key.length === 1) ahead.current.push({ key: e.key, t: performance.now() });
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [survival]);

  if (globe) globe.fast = survival;
  useKey(globe ? (e) => {
    const by = e.key === '+' || e.key === '=' ? 1 : e.key === '-' ? -1 : 0;
    if (by) globe.zoomBy(by);
    return !!by || globe.arrow(e.key);
  } : null);

  // The likely next flags, easy ones first, one after the other so they never compete with the question on screen.
  const flags = survival && [...view.config.minigames, ...Object.values(view.config.perRegion).flat()].includes('flag-name');
  useEffect(() => {
    if (!flags || !assets) return;
    let on = true;
    void (async () => {
      for (const t of [...assets.pool].sort((a, b) => a.tier - b.tier)) {
        if (!on) return;
        if (!t.flag || fetched.has(t.flag)) continue;
        fetched.add(t.flag);
        await new Promise<void>((done) => { const img = new Image(); img.onload = img.onerror = () => done(); img.src = assetUrl(t.flag!); });
      }
    })();
    return () => { on = false; };
  }, [flags, assets]);

  // Nothing the player entered is lost to the clock.
  const draft = useRef<Answer | null>(null);
  if (!arrived.has(view)) arrived.set(view, performance.now());
  const since = viewTime ?? arrived.get(view)!;
  const { msLeft, energy } = view;
  const left = Math.min(msLeft ?? Infinity, energy && energy.drainPerSec > 0 ? (energy.value / energy.drainPerSec) * 1000 : Infinity);
  const running = view.phase === 'question' && !!q && !locked && !paused && left < Infinity;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { if (performance.now() - since >= left - DRAFT_MARGIN_MS && draft.current) send(draft.current); }, 100);
    return () => clearInterval(timer);
  }, [running, since, left, send]);

  // Pass and play hands the same stage from player to player.
  const seats = useRef(new Set<string>());
  seats.current.add(meId);

  return (
    <div ref={stage} className="gg-stage" data-layout={layout} data-game={q?.game} data-phase={view.phase}>
      <div className="gg-frame"><div ref={box} className="gg-host" /></div>
      {noGl && <p className="panel gg-error">The globe needs WebGL, which this browser has turned off or does not support.</p>}
      {failed && <p className="panel gg-error">The map data did not load. <button type="button" className="btn primary" onClick={retry}>Try again</button></p>}
      {q && assets && (globe || noGl) && view.phase !== 'loading' && (
        <PlayContext.Provider value={{ view, meId, reveal, locked, draft, shared: seats.current.size > 1, typed: shown.current.typed, submit, early, assets, globe, layout, setLayout }}>
          <Game key={turn} q={q} />
        </PlayContext.Provider>
      )}
      {globe && <div className="gg-zoom">
        <button type="button" className="btn square" aria-label="Zoom in" onClick={() => globe.zoomBy(1)}><Bars plus /></button>
        <button type="button" className="btn square" aria-label="Zoom out" onClick={() => globe.zoomBy(-1)}><Bars /></button>
      </div>}
      {survival && view.last && spot.current?.id === view.last.questionId && <span key={view.last.questionId} className={`gg-pulse ${view.last.correct ? 'ok' : 'no'}`} style={{ left: spot.current.x, top: spot.current.y }}><Sign ok={view.last.correct} /></span>}
    </div>
  );
}
