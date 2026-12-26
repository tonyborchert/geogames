import { useState } from 'react';
import { quickDuel } from '@shared/config.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type MinigameId, type Tier } from '@shared/types.ts';
import { useApp } from '../ui/app.ts';
import { Page, Segmented } from '../ui/bits.tsx';
import { regionInfo, REGIONS } from '../ui/catalog.ts';
import { Icon } from '../ui/icons.tsx';
import { fits, playerName, smallPools, TIERS, whyNot } from '../ui/setup.ts';
import { read, write } from '../ui/store.ts';

export function Duel() {
  const { setup, setSetup, server, play, join } = useApp();
  const [game, setGame] = useState<MinigameId>(() => read<MinigameId>('duelGame', 'flag-name', (v) => MINIGAME_IDS.includes(v as MinigameId)));
  const [region, setRegion] = useState(() => read<string>('duelRegion', 'world', (v) => REGIONS.some((r) => r.id === v)));
  const [tier, setTier] = useState<Tier>(() => read<Tier>('duelTier', 1, (v) => v === 1 || v === 2 || v === 3));
  const [error, setError] = useState('');
  const [a = '', b = ''] = setup.names;
  const place = fits(game, region, tier) ? region : 'world';
  const config = { ...quickDuel(game, place), tier };
  const few = smallPools(config)[0];
  const impossible = REGIONS.filter((r) => !fits(game, r.id, tier));
  const name = (i: number, v: string) => { const n = [a, b, ...setup.names.slice(2)]; n[i] = v; setSetup({ ...setup, names: n }); };
  const remember = () => { write('duelGame', game); write('duelRegion', place); write('duelTier', tier); };
  return (
    <Page title="Quick duel">
      <div className="with-side">
        <main>
          <section className="step" aria-labelledby="d-game">
            <div className="step-head"><h2 id="d-game">Minigame</h2></div>
            <div className="tiles" role="radiogroup" aria-labelledby="d-game">
              {MINIGAME_IDS.map((id) => (
                <label key={id} className="tile">
                  <input type="radio" name="duel" checked={game === id} aria-label={MINIGAMES[id].name} aria-describedby={`d-${id}`} onChange={() => setGame(id)} />
                  <span className="tile-in"><Icon name={id} size={28} /><strong>{MINIGAMES[id].name}</strong><small id={`d-${id}`}>{MINIGAMES[id].blurb}</small><span className="tick"><Icon name="check" size={16} /></span></span>
                </label>
              ))}
            </div>
          </section>
        </main>
        <aside className="side panel duel-side" aria-label="Duel">
          <label className="label" htmlFor="d-region">Region</label>
          <select id="d-region" className="field" value={place} onChange={(e) => setRegion(e.target.value)}>
            {[...new Set(REGIONS.map((r) => r.group))].map((g) => {
              const items = REGIONS.filter((r) => r.group === g && fits(game, r.id, tier));
              return items.length > 0 && <optgroup key={g} label={g}>{items.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>;
            })}
          </select>
          {place !== region && <p className="hint" role="status">{regionInfo(region).name} does not work with {MINIGAMES[game].name}: {whyNot(game, region, tier)}. Set to World.</p>}
          {impossible.length > 0 && <details className="hint"><summary>{impossible.length} regions are not offered</summary>{impossible.map((r) => `${r.name}: ${whyNot(game, r.id, tier)}`).join('; ')}.</details>}
          {regionInfo(place).kind !== 'country' && <div className="duel-tier"><Segmented<Tier> label="Which countries" value={tier} options={[...TIERS]} onChange={setTier} /></div>}
          {few && <p className="few"><span>{few.name} has only {few.count} well-known countries.</span><button className="btn small" onClick={() => setTier(2)}>Use all countries</button></p>}
          <div className="duel-names">
            <div><label className="label" htmlFor="d-a">First player</label><input id="d-a" className="field" maxLength={24} placeholder="Player 1" value={a} onChange={(e) => name(0, e.target.value)} /></div>
            <div><label className="label" htmlFor="d-b">Second player</label><input id="d-b" className="field" maxLength={24} placeholder="Player 2" value={b} onChange={(e) => name(1, e.target.value)} /></div>
          </div>
          <p className="hint">10 rounds, same questions for both. You take turns on this device.</p>
          <div className="side-go">
            {server && <button className="btn" onClick={() => { remember(); join({ name: playerName() || a || 'Player 1' }, config).catch((e: Error) => setError(e.message)); }}>Play online</button>}
            <button className="btn primary big" onClick={() => { remember(); play(config, [a || 'Player 1', b || 'Player 2']); }}>Start</button>
          </div>
          {server?.foreign && <p className="hint">Online play uses the server <span className="num">{new URL(server.url).host}</span> {server.source === 'link' ? 'from the link you opened' : 'from an earlier visit'}.</p>}
          {error && <p className="stop" role="alert">{error}</p>}
        </aside>
      </div>
    </Page>
  );
}
