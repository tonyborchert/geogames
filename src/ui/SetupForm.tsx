import { useId, useState } from 'react';
import { CONFIG_LIMITS, gamesFor } from '@shared/config.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type GameConfig, type MinigameId } from '@shared/types.ts';
import { Dialog, Segmented, Switch, useWide } from './bits.tsx';
import { MODES, modeName, regionInfo } from './catalog.ts';
import { GameTile, OffTile, Picked } from './GameTile.tsx';
import { Icon } from './icons.tsx';
import { PlacePicker } from './PlacePicker.tsx';
import { ProfileChips } from './ProfileChips.tsx';
import { blocker, DIFFICULTIES, fits, list, minPeople, playMode, relevant, setPerRegion, smallPools, TIERS, toggleGame, toggleRegion, usedGames, whyNot } from './setup.ts';

function Games({ c, matrix, onChange }: { c: GameConfig; matrix: boolean; onChange(c: GameConfig): void }) {
  // Without a place everything can be chosen, except what does not work anywhere.
  const where = (g: MinigameId) => (c.regions.length || g !== 'streetview' ? c.regions : ['world']);
  if (matrix) return (
    <section aria-label="Minigames" className="matrix">
      {c.regions.map((r) => (
        <fieldset key={r}>
          <legend>{regionInfo(r).name}</legend>
          <div className="tiles">
            {MINIGAME_IDS.map((g) => {
              const why = whyNot(g, r, c.tier);
              return why ? <OffTile key={g} game={g} why={why} /> : (
                <label key={g} className="tile" title={MINIGAMES[g].blurb}>
                  <input type="checkbox" aria-label={`${MINIGAMES[g].name} in ${regionInfo(r).name}`} checked={gamesFor(c, r).includes(g)} onChange={() => onChange(toggleGame(c, g, r))} />
                  <GameTile game={g} badge={<Picked />} />
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </section>
  );
  return (
    <section aria-label="Minigames" className="tiles">
      {MINIGAME_IDS.map((id) => {
        const places = where(id), missing = places.filter((r) => !fits(id, r, c.tier));
        if (places.length && missing.length === places.length) return <OffTile key={id} game={id} why={whyNot(id, missing[0]!, c.tier)!} />;
        const about = `${MINIGAMES[id].blurb}${missing.length ? ` Not in ${list(missing.map((r) => regionInfo(r).name))}.` : ''}`;
        return (
          <label key={id} className="tile" title={about}>
            <input type="checkbox" checked={c.minigames.includes(id)} aria-label={MINIGAMES[id].name} aria-description={about} onChange={() => onChange(toggleGame(c, id))} />
            <GameTile game={id} badge={<Picked />} />
          </label>
        );
      })}
    </section>
  );
}

/** On a narrow screen only the chosen places; the full list opens on request. */
function Places({ c, onPick, onClear }: { c: GameConfig; onPick(id: string): void; onClear(): void }) {
  const wide = useWide();
  const [adding, setAdding] = useState(false);
  return (
    <section className="places" aria-label="Places">
      {wide ? <PlacePicker chosen={c.regions} onPick={onPick} onClear={onClear} /> : (
        <div className="chips">
          {c.regions.map((r) => <button key={r} type="button" className="chip" aria-pressed="true" aria-label={`Remove ${regionInfo(r).name}`} onClick={() => onPick(r)}><span>{regionInfo(r).name}<Icon name="close" size={16} /></span></button>)}
          <button type="button" className="chip" aria-haspopup="dialog" onClick={() => setAdding(true)}><span><Icon name="plus" size={16} />Add</span></button>
        </div>
      )}
      {adding && <Dialog title="Places" wide onClose={() => setAdding(false)}>
        <PlacePicker chosen={c.regions} onPick={onPick} onClear={onClear} />
        <div className="dialog-go"><button className="btn primary big" onClick={() => setAdding(false)}>Done</button></div>
      </Dialog>}
    </section>
  );
}

function People({ names, min, onNames }: { names: string[]; min: number; onNames(n: string[]): void }) {
  return (
    <fieldset>
      <legend className="label">Players</legend>
      <ol className="people">
        {names.map((n, i) => (
          <li key={i}>
            <input className="field" maxLength={24} aria-label={`Player ${i + 1}`} placeholder={names.length > 1 ? `Player ${i + 1}` : 'You'} value={n} onChange={(e) => onNames(names.map((x, j) => (j === i ? e.target.value : x)))} />
            {names.length > min && <button className="btn quiet square" aria-label={`Remove ${n || `player ${i + 1}`}`} onClick={() => onNames(names.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button>}
          </li>
        ))}
      </ol>
      {names.length < 8 && <button className="btn" onClick={() => onNames([...names, ''])}><Icon name="plus" size={16} />Add player</button>}
    </fieldset>
  );
}

function Rounds({ value, onChange }: { value: number; onChange(n: number): void }) {
  const id = useId();
  const [min, max] = CONFIG_LIMITS.rounds;
  const [draft, setDraft] = useState<string | null>(null);
  const set = (n: number) => { setDraft(null); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, Math.round(n)))); };
  return (
    <div className="stepper">
      <label className="label" htmlFor={id}>Rounds</label>
      <div className="row">
        <button className="btn square" aria-label="Fewer rounds" disabled={value <= min} onClick={() => set(value - (value > 10 ? 5 : 1))}><Icon name="minus" size={18} /></button>
        <input id={id} className="field num" inputMode="numeric" value={draft ?? value} onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onBlur={() => draft !== null && set(draft === '' ? value : +draft)} onKeyDown={(e) => { if (e.key === 'Enter' && draft) set(+draft); }} />
        <button className="btn square" aria-label="More rounds" disabled={value >= max} onClick={() => set(value + (value >= 10 ? 5 : 1))}><Icon name="plus" size={18} /></button>
      </div>
    </div>
  );
}

const TIMES = [10, 20, 30, 60, 120];

/** Everything about a game except starting it. The host of a room also picks the mode here. */
export function SetupForm({ config: c, onChange, names, onNames, modes, shared }: {
  config: GameConfig; onChange(c: GameConfig): void; names?: string[]; onNames?(n: string[]): void; modes?: boolean; shared?: string;
}) {
  // Remembered here because an empty region list leaves no trace of the switch in the config.
  const [matrixOn, setMatrixOn] = useState(false);
  const [more, setMore] = useState(false);
  const matrix = Object.keys(c.perRegion).length > 0 || (matrixOn && !c.regions.length);
  const r = relevant(c);
  const opt = (o: Partial<GameConfig['options']>) => onChange({ ...c, options: { ...c.options, ...o } });
  const games = (n: GameConfig, on: boolean) => { setMatrixOn(on); onChange(n); };
  const times = typeof c.timeLimit === 'number' && !TIMES.includes(c.timeLimit) ? [...TIMES, c.timeLimit].sort((a, b) => a - b) : TIMES;
  return (
    <div className="setup-form">
      {modes && <div className="mode-pick"><Segmented label="Mode" hideLabel value={c.mode} options={MODES.map((m) => ({ value: m.id, label: m.name, icon: m.id }))} onChange={(mode) => onChange({ ...c, mode })} /></div>}
      <ProfileChips config={c} onChange={onChange} shared={shared} />
      <div className="hardness"><Segmented label="Difficulty" hideLabel value={c.difficulty} options={[...DIFFICULTIES]} onChange={(difficulty) => onChange({ ...c, difficulty })} /></div>
      <div className={`columns${matrix ? ' matrix-on' : ''}`}>
        <Games c={c} matrix={matrix} onChange={onChange} />
        <Places c={c} onPick={(id) => onChange(toggleRegion(c, id, matrix))} onClear={() => games({ ...c, regions: [], perRegion: {} }, matrix)} />
        <div className="row under">
          <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setMore(true)}><Icon name="sliders" size={18} />Options</button>
          {!matrix && (c.minigames.length
            ? <button type="button" className="btn quiet square" aria-label="Clear minigames" title="Clear" onClick={() => onChange({ ...c, minigames: [] })}><Icon name="close" size={18} /></button>
            : <button type="button" className="btn quiet" onClick={() => onChange({ ...c, minigames: [...MINIGAME_IDS] })}>All</button>)}
        </div>
      </div>
      {more && <Dialog title="Options" wide onClose={() => setMore(false)}>
          <div className="options">
            {r.tier && <Segmented label="Countries" value={c.tier} options={[...TIERS]} onChange={(tier) => onChange({ ...c, tier })} />}
            {r.answer && <Segmented label="Answers" value={c.options.answerMode === 'map' && !r.mapAnswer ? 'type' : c.options.answerMode}
              options={[{ value: 'type', label: 'Type' }, { value: 'choice', label: '4 choices' }, ...(r.mapAnswer ? [{ value: 'map' as const, label: 'Globe (flags)' }] : [])]} onChange={(answerMode) => opt({ answerMode })} />}
            {r.borders && <Segmented label="Borders" value={c.options.borders ? 'on' : 'off'} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} onChange={(v) => opt({ borders: v === 'on' })} />}
            {r.cities && <Segmented label="Cities" value={c.options.cities} options={[{ value: 'big', label: 'All' }, { value: 'capitals', label: 'Capitals' }]} onChange={(cities) => opt({ cities })} />}
            {r.rounds && <Rounds value={c.rounds} onChange={(rounds) => onChange({ ...c, rounds })} />}
            {r.timed && <Segmented<string> label="Time" value={String(c.timeLimit)} options={[{ value: 'auto', label: 'Auto' }, ...times.map((s) => ({ value: String(s), label: `${s} s` })), { value: 'null', label: 'No limit' }]}
              onChange={(v) => onChange({ ...c, timeLimit: v === 'auto' ? 'auto' : v === 'null' ? null : Number(v) })} />}
            {names && onNames && <People min={minPeople(playMode(c.mode))} names={names} onNames={onNames} />}
            <Switch label="Games per place" checked={matrix} onChange={(on) => games(setPerRegion(c, on), on)} />
          </div>
          <div className="dialog-go"><button className="btn primary big" onClick={() => setMore(false)}>Done</button></div>
      </Dialog>}
    </div>
  );
}

/** What stands in the way of a good game, next to Start. */
export function Marks({ config, onChange }: { config: GameConfig; onChange(c: GameConfig): void }) {
  const stop = blocker(config), few = smallPools(config);
  return (
    <div className="marks" role="status">
      {few.length > 0 && <p className="few"><span>{few.length > 1 ? 'Few countries' : <>Only <span className="num">{few[0]!.count}</span></>}</span><button className="btn" onClick={() => onChange({ ...config, tier: 2 })}>Use all</button></p>}
      {stop && <p className="stop">{stop}</p>}
    </div>
  );
}

/** What a guest is about to play. */
export function Facts({ config: c }: { config: GameConfig }) {
  const r = relevant(c), time = c.timeLimit === 'auto' ? null : c.timeLimit === null ? 'No limit' : `${c.timeLimit} s`;
  const tags = [modeName(c.mode), ...c.regions.map((id) => regionInfo(id).name), r.tier && TIERS[c.tier - 1]!.label, DIFFICULTIES[c.difficulty - 1]!.label, r.rounds && `${c.rounds} rounds`, r.timed && time];
  return (
    <div className="stack" aria-label="Game" role="group">
      <ul className="chips">{tags.filter(Boolean).map((t) => <li key={String(t)} className="chip"><span>{t}</span></li>)}</ul>
      <ul className="tiles">{usedGames(c).map((g) => <li key={g} className="tile"><GameTile game={g} /></li>)}</ul>
    </div>
  );
}
