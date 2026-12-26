import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameData } from '@shared/data';
import type { Answer, Question, SessionView } from '@shared/types';
import { borrowGlobe, type Globe, type Insets } from '../map/globe.ts';
import { PlayContext, useAsync, type Assets, type Play } from './kit.tsx';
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
}

/** Sent this long before time is up: covers the network and the engine's 200 ms steps. */
const DRAFT_MARGIN_MS = 600;
const arrived = new WeakMap<SessionView, number>();

function Game({ q }: { q: Question }) {
  switch (q.game) {
    case 'streetview': return <Streetview q={q} />;
    case 'flag-name': return <FlagName q={q} />;
    case 'territory-name': return <TerritoryName q={q} />;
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

/** Card beside the globe on wide screens, above it on narrow ones; the shell's HUD has the top 64 px. */
function measure(stage: HTMLElement): Insets {
  if (stage.dataset.layout === 'corner') return { top: 0, right: 0, bottom: 0, left: 0 };
  const box = stage.getBoundingClientRect(), card = stage.querySelector('.gg-card')?.getBoundingClientRect();
  const narrow = box.width <= 760;
  if (!card) return { top: 64, right: 0, bottom: 0, left: 0 };
  if (!narrow) return { top: 64, right: 24, bottom: 24, left: Math.min(card.right - box.left, box.width * 0.6) };
  // A tall card leaves little room: then let the globe run under it instead of shrinking to a dot.
  return { top: Math.min(card.bottom - box.top, box.height * 0.66), right: 0, bottom: 72, left: 0 };
}

export function MinigameStage({ view, meId, data, onSubmit, viewTime, paused }: StageProps) {
  const stage = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const [globe, setGlobe] = useState<Globe | null>(null);
  const [noGl, setNoGl] = useState(false);
  const [layout, setLayout] = useState<Play['layout']>('full');
  const q = view.question, reveal = view.phase === 'reveal' || view.phase === 'finished' ? view.reveal ?? null : null;

  useEffect(() => {
    let loan: ReturnType<typeof borrowGlobe>;
    try { loan = borrowGlobe(box.current!); } catch (e) { console.error(e); setNoGl(true); return; }
    const own = stage.current!;
    loan.globe.insets = () => measure(own);
    loan.globe.obstacles = () => [...own.querySelectorAll('.gg-card')].map((el) => el.getBoundingClientRect());
    setGlobe(loan.globe);
    return () => { setGlobe(null); loan.release(); };
  }, []);

  const loaded = useAsync(async () => {
    const [world, geo] = await Promise.all([data.world(), data.geo('world')]);
    const region = world.regions.find((r) => r.id === q?.regionId);
    if (!region) return null;
    const own = region.country ? await Promise.all([data.sub(region.country), data.geo(region.country)]) : null;
    return { world, geo, region, own };
  }, [data, q?.regionId]);
  const base = loaded.value?.region.id === q?.regionId ? loaded.value : null;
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
  const latest = useRef({ locked, onSubmit });
  latest.current = { locked, onSubmit };
  const submit = useCallback((a: Answer) => {
    if (latest.current.locked) return;
    latest.current.locked = true;
    setSent(turn);
    latest.current.onSubmit(a);
  }, [turn]);

  // Nothing the player entered is lost to the clock.
  const draft = useRef<Answer | null>(null);
  if (!arrived.has(view)) arrived.set(view, performance.now());
  const since = viewTime ?? arrived.get(view)!;
  const { msLeft, energy } = view;
  const left = Math.min(msLeft ?? Infinity, energy && energy.drainPerSec > 0 ? (energy.value / energy.drainPerSec) * 1000 : Infinity);
  const running = view.phase === 'question' && !!q && !locked && !paused && left < Infinity;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { if (performance.now() - since >= left - DRAFT_MARGIN_MS && draft.current) submit(draft.current); }, 100);
    return () => clearInterval(timer);
  }, [running, since, left, submit]);

  // Pass and play hands the same stage from player to player.
  const seats = useRef(new Set<string>());
  seats.current.add(meId);

  return (
    <div ref={stage} className="gg-stage" data-layout={layout} data-game={q?.game} data-phase={view.phase}>
      <div className="gg-frame"><div ref={box} className="gg-host" /></div>
      {noGl && <p className="panel gg-error">The globe needs WebGL, which this browser has turned off or does not support.</p>}
      {loaded.failed && <p className="panel gg-error">The map data did not load. <button type="button" className="btn primary" onClick={loaded.retry}>Try again</button></p>}
      {q && assets && (globe || noGl) && view.phase !== 'loading' && (
        <PlayContext.Provider value={{ view, meId, reveal, locked, draft, shared: seats.current.size > 1, submit, assets, globe, layout, setLayout }}>
          <Game key={turn} q={q} />
        </PlayContext.Provider>
      )}
    </div>
  );
}
