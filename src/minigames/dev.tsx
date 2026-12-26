/**
 * Development only: http://localhost:5204/src/minigames/dev.html?game=line-city&region=world&players=3&seed=2
 * Plays the real engine and data. More parameters: answer=type|choice|map, borders=0, tier, difficulty, design, mode, play=survival, pano=1 (made-up scenes) or pano=google (real ones, needs a key).
 */
import '../ui/design.ts';
import '../ui/theme.css';
import '../ui/app.css';
import '../ui/designs.css';
import { StrictMode, useEffect, useMemo, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_CONFIG } from '@shared/config';
import { GameData } from '@shared/data';
import { GameSession } from '@shared/session';
import { MINIGAME_IDS, type Answer, type AnswerMode, type MinigameId, type SessionView, type Tier } from '@shared/types';
import { googlePanoResolver, MinigameStage } from '../map/index.ts';
import { PLAYER_COLORS } from '../net/players.ts';
import { DESIGNS, getDesign, resolvedMode, setDesign, setMode, type DesignId } from '../ui/design.ts';

const params = new URLSearchParams(location.search);
const get = (k: string, d: string) => params.get(k) ?? d;
if (params.has('design')) setDesign(get('design', '') as DesignId);
if (params.has('mode')) setMode(get('mode', '') as 'light' | 'dark');
const data = new GameData(async (p) => { const r = await fetch(`${import.meta.env.BASE_URL}data/${p}`); if (!r.ok) throw new Error(`${r.status} ${p}`); return r.json(); });
const go = (k: string, v: string) => { params.set(k, v); location.search = params.toString(); };

function Harness() {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const count = Number(get('players', '1'));
  const session = useMemo(() => {
    const players = Array.from({ length: count }, (_, i) => ({ id: `p${i + 1}`, name: ['Mia', 'Ana', 'Ben', 'Mira'][i] ?? `Player ${i + 1}`, color: PLAYER_COLORS[i]! }));
    return new GameSession({
      ...DEFAULT_CONFIG, mode: get('play', 'versus') as 'versus' | 'survival', rounds: 50, timeLimit: null, regions: [get('region', 'world')], minigames: [get('game', 'city-locate') as MinigameId], perRegion: {},
      tier: Number(get('tier', '1')) as Tier, difficulty: Number(get('difficulty', '1')) as Tier,
      options: { ...DEFAULT_CONFIG.options, answerMode: get('answer', 'type') as AnswerMode, borders: get('borders', '1') === '1' },
    }, players, { data, resolvePano: get('pano', '') === 'google' ? googlePanoResolver() : params.has('pano') ? async (at) => ({ pano: 'fake', at }) : undefined, now: () => performance.now(), seed: Number(get('seed', '1')) });
  }, [count]);
  useEffect(() => {
    session.onChange = redraw;
    void session.start();
    const t = setInterval(() => { session.tick(); redraw(); }, 200); // redraws often on purpose, as online play does
    return () => { clearInterval(t); session.onChange = null; };
  }, [session]);
  const [own, show] = useState<Partial<SessionView>>({}); // from the console: dev.show({ question: … }), then dev.show({ question: …, phase: 'reveal', reveal: … })
  const view = { ...session.view(), ...own }, q = view.question;
  const submit = (id: string) => (a: Answer) => session.submit(id, a);
  Object.assign(window, { dev: { session, submit, data, show, setDesign, setMode } });
  const select = (k: string, all: readonly string[], value: string, set = (v: string) => go(k, v)) => (
    <select className="field" style={{ width: 'auto', minHeight: 32, padding: 4 }} aria-label={k} value={value} onChange={(e) => { set(e.target.value); redraw(); }}>{all.map((o) => <option key={o}>{o}</option>)}</select>
  );
  return <>
    <MinigameStage view={view} meId="p1" data={data} onSubmit={submit('p1')} />
    <div style={{ position: 'absolute', zIndex: 9, top: 8, left: 8, right: 8, height: 48, display: 'flex', gap: 6, overflow: 'auto', alignItems: 'center' }}>
      {select('game', MINIGAME_IDS, get('game', 'city-locate'))}
      {select('design', DESIGNS.map((d) => d.id), getDesign(), (v) => setDesign(v as DesignId))}
      {select('mode', ['light', 'dark'], resolvedMode(), (v) => setMode(v as 'light' | 'dark'))}
      <span>{view.phase} {view.error}</span>
    </div>
    <div className="hud-go" style={{ zIndex: 9 }}>
      <button className="btn" onClick={() => view.players.forEach((p) => session.submit(p.id, { type: 'skip' }))}>Skip</button>
      <button className="btn primary" disabled={!q || view.phase !== 'reveal'} onClick={() => view.players.forEach((p) => session.next(p.id))}>Next</button>
    </div>
  </>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>);
