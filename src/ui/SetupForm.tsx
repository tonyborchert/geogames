import { useId, useState } from 'react';
import { CONFIG_LIMITS, gamesFor } from '@shared/config.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type GameConfig } from '@shared/types.ts';
import { Segmented, Switch } from './bits.tsx';
import { MODES, REGIONS, regionInfo } from './catalog.ts';
import { Icon } from './icons.tsx';
import { DIFFICULTIES, TIERS, blocker, describe, fits, leftOut, list, relevant, setPerRegion, smallPools, toggleGame, toggleRegion, whyNot } from './setup.ts';

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const GROUPS = [...new Set(REGIONS.map((r) => r.group))];

function Regions({ c, matrix, onChange }: { c: GameConfig; matrix: boolean; onChange(c: GameConfig): void }) {
  const [q, setQ] = useState('');
  const hits = REGIONS.filter((r) => plain(`${r.name} ${r.units} ${r.group}`).includes(plain(q.trim())));
  return (
    <section className="step" aria-labelledby="st-where">
      <div className="step-head">
        <h2 id="st-where">Where</h2>
        <span className="count num">{c.regions.length} chosen</span>
        {c.regions.length > 0 && <button className="btn quiet small" onClick={() => onChange({ ...c, regions: [], perRegion: {} })}>Clear</button>}
      </div>
      <div className="search">
        <Icon name="search" size={18} />
        <input className="field" type="search" aria-label="Search regions" placeholder="Search regions, for example Caribbean or Japan" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && q.trim() && hits[0]) { e.preventDefault(); onChange(toggleRegion(c, hits[0].id, matrix)); setQ(''); } }} />
      </div>
      {q.trim() !== '' && <p className="hint" role="status">{hits.length ? `Enter toggles ${hits[0]!.name}.` : 'No region with that name.'}</p>}
      <div className="groups">
        {GROUPS.map((g) => {
          const items = hits.filter((r) => r.group === g);
          return items.length > 0 && (
            <fieldset key={g} className="group">
              <legend>{g}</legend>
              <div className="chips">
                {items.map((r) => (
                  <label key={r.id} className="chip">
                    <input type="checkbox" checked={c.regions.includes(r.id)} onChange={() => onChange(toggleRegion(c, r.id, matrix))} />
                    <span><Icon name="check" size={16} />{r.name}{r.kind === 'country' && <small>{r.units}</small>}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
    </section>
  );
}

/** "Flags (no flags for its Bundesländer)", one entry per reason. */
function notHere(region: string, tier: GameConfig['tier']): string {
  const by = new Map<string, string[]>();
  for (const g of MINIGAME_IDS) { const why = whyNot(g, region, tier); if (why) by.set(why, [...(by.get(why) ?? []), MINIGAMES[g].name]); }
  return [...by].map(([why, names]) => `${list(names)} (${why})`).join('; ');
}

function Games({ c, matrix, onChange }: { c: GameConfig; matrix: boolean; onChange(c: GameConfig): void }) {
  const possible = (g: (typeof MINIGAME_IDS)[number]) => !c.regions.length || c.regions.some((r) => fits(g, r, c.tier));
  return (
    <section className="step" aria-labelledby="st-games">
      <div className="step-head">
        <h2 id="st-games">Minigames</h2>
        {!matrix && <>
          <span className="count num">{c.minigames.filter(possible).length} chosen</span>
          <button className="btn quiet small" onClick={() => onChange({ ...c, minigames: [...MINIGAME_IDS] })}>All</button>
          <button className="btn quiet small" onClick={() => onChange({ ...c, minigames: [] })}>None</button>
        </>}
      </div>
      {!matrix ? (
        <div className="tiles">
          {MINIGAME_IDS.map((id) => {
            const ok = possible(id);
            const missing = c.regions.filter((r) => !fits(id, r, c.tier));
            const why = missing[0] && whyNot(id, missing[0], c.tier);
            return (
              <label key={id} className="tile">
                <input type="checkbox" checked={ok && c.minigames.includes(id)} disabled={!ok} aria-label={MINIGAMES[id].name} aria-describedby={`g-${id}`} onChange={() => onChange(toggleGame(c, id))} />
                <span className="tile-in">
                  <Icon name={id} size={28} /><strong>{MINIGAMES[id].name}</strong>
                  <small id={`g-${id}`}>{ok ? MINIGAMES[id].blurb : `Not possible here: ${why}.`}{ok && missing.length > 0 && <em>Not in {list(missing.map((r) => regionInfo(r).name), 3)}.</em>}</small>
                  <span className="tick"><Icon name="check" size={16} /></span>
                </span>
              </label>
            );
          })}
        </div>
      ) : (
        <div className="matrix">
          <div className="matrix-head" aria-hidden="true"><span />{MINIGAME_IDS.map((g) => <span key={g}><span>{MINIGAMES[g].name}</span></span>)}</div>
          {c.regions.map((r) => (
            <fieldset key={r} className="matrix-row">
              <legend>{regionInfo(r).name}</legend>
              {MINIGAME_IDS.map((g) => (
                <label key={g} title={`${MINIGAMES[g].name}: ${whyNot(g, r, c.tier) ?? regionInfo(r).name}`}>
                  <input type="checkbox" aria-label={`${MINIGAMES[g].name} in ${regionInfo(r).name}`} disabled={!fits(g, r, c.tier)} checked={fits(g, r, c.tier) && gamesFor(c, r).includes(g)} onChange={() => onChange(toggleGame(c, g, r))} />
                  <span><Icon name={g} size={20} /><em>{MINIGAMES[g].name}</em></span>
                </label>
              ))}
              {notHere(r, c.tier) && <p className="hint">Not here: {notHere(r, c.tier)}.</p>}
            </fieldset>
          ))}
          {!c.regions.length && <p className="hint">Choose regions above to fill this table.</p>}
        </div>
      )}
      <Switch label="Different games per region" hint="Opens a table of regions and minigames." checked={matrix} onChange={(on) => onChange(setPerRegion(c, on))} />
    </section>
  );
}

function People({ mode, names, onNames }: { mode: GameConfig['mode']; names: string[]; onNames(n: string[]): void }) {
  return (
    <section className="step" aria-labelledby="st-people">
      <div className="step-head"><h2 id="st-people">People on this device</h2></div>
      <p className="hint">{names.length < 2 ? 'Add people to share this screen.'
        : mode === 'versus' ? 'You take turns: everyone answers the same question before the solution shows.' : 'You play as one team: talk it over and give one answer together.'}</p>
      <ol className="people">
        {names.map((n, i) => (
          <li key={i}>
            <input className="field" maxLength={24} aria-label={`Name of person ${i + 1}`} placeholder={i ? `Player ${i + 1}` : 'Your name'} value={n} onChange={(e) => onNames(names.map((x, j) => (j === i ? e.target.value : x)))} />
            {names.length > 1 && <button className="btn quiet square" aria-label={`Remove ${n || `player ${i + 1}`}`} onClick={() => onNames(names.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button>}
          </li>
        ))}
      </ol>
      {names.length < 8 && <button className="btn" onClick={() => onNames([...names, ''])}><Icon name="plus" size={18} />Add a person</button>}
    </section>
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

/** Everything about a game except starting it. Used by the setup screen and by the host of a room. */
export function SetupForm({ config: c, onChange, names, onNames }: { config: GameConfig; onChange(c: GameConfig): void; names?: string[]; onNames?(n: string[]): void }) {
  // Remembered here because an empty region list leaves no trace of the switch in the config.
  const [matrixOn, setMatrixOn] = useState(false);
  const matrix = Object.keys(c.perRegion).length > 0 || (matrixOn && !c.regions.length);
  const r = relevant(c);
  const opt = (o: Partial<GameConfig['options']>) => onChange({ ...c, options: { ...c.options, ...o } });
  const times = typeof c.timeLimit === 'number' && !TIMES.includes(c.timeLimit) ? [...TIMES, c.timeLimit].sort((a, b) => a - b) : TIMES;
  return (
    <div className="setup-form">
      <section className="step" aria-labelledby="st-mode">
        <div className="step-head"><h2 id="st-mode">Mode</h2></div>
        <div className="tiles modes" role="radiogroup" aria-labelledby="st-mode">
          {MODES.map((m) => (
            <label key={m.id} className="tile">
              <input type="radio" name="mode" checked={c.mode === m.id} aria-label={m.name} aria-describedby={`m-${m.id}`} onChange={() => onChange({ ...c, mode: m.id })} />
              <span className="tile-in"><Icon name={m.id} size={28} /><strong>{m.name}</strong><small id={`m-${m.id}`}>{m.blurb}</small><span className="tick"><Icon name="check" size={16} /></span></span>
            </label>
          ))}
        </div>
      </section>
      <Regions c={c} matrix={matrix} onChange={onChange} />
      <Games c={c} matrix={matrix} onChange={(n) => { setMatrixOn(matrix ? !(Object.keys(n.perRegion).length === 0) : Object.keys(n.perRegion).length > 0); onChange(n); }} />
      <section className="step" aria-labelledby="st-how">
        <div className="step-head"><h2 id="st-how">How it plays</h2></div>
        <div className="options">
          {r.tier && <Segmented label="Which countries" value={c.tier} options={[...TIERS]} onChange={(tier) => onChange({ ...c, tier })}
            hint={['The ones most people have heard of.', 'Every sovereign country, small ones too.', 'Also dependent territories such as Greenland or Aruba.'][c.tier - 1]} />}
          <Segmented label={c.mode === 'survival' ? 'Starting difficulty' : 'Difficulty'} value={c.difficulty} options={[...DIFFICULTIES]} onChange={(difficulty) => onChange({ ...c, difficulty })} />
          {r.answer && <Segmented label="Answer names by" value={c.options.answerMode === 'map' && !r.mapAnswer ? 'type' : c.options.answerMode}
            options={[{ value: 'type', label: 'Typing' }, { value: 'choice', label: 'Four choices' }, ...(r.mapAnswer ? [{ value: 'map' as const, label: 'Clicking the globe' }] : [])]}
            hint={c.options.answerMode === 'map' && r.mapAnswer ? 'Only flags can be answered on the globe. Other names are typed.' : undefined} onChange={(answerMode) => opt({ answerMode })} />}
          {r.borders && <Segmented label="Borders in Find it" value={c.options.borders ? 'on' : 'off'} options={[{ value: 'on', label: 'Shown' }, { value: 'off', label: 'Hidden' }]} onChange={(v) => opt({ borders: v === 'on' })} />}
          {r.cities && <Segmented label="Cities to pin" value={c.options.cities} options={[{ value: 'capitals', label: 'Capitals' }, { value: 'big', label: 'Big cities too' }]} onChange={(cities) => opt({ cities })} />}
          {r.rounds && <Rounds value={c.rounds} onChange={(rounds) => onChange({ ...c, rounds })} />}
          {r.timed && <Segmented<string> label="Time per question" value={String(c.timeLimit)} options={[{ value: 'auto', label: 'Fits the game' }, ...times.map((s) => ({ value: String(s), label: `${s} s` })), { value: 'null', label: 'No limit' }]}
            onChange={(v) => onChange({ ...c, timeLimit: v === 'auto' ? 'auto' : v === 'null' ? null : Number(v) })} />}
        </div>
      </section>
      {names && onNames && <People mode={c.mode} names={names} onNames={onNames} />}
    </div>
  );
}

/** With `onChange` it also offers a way out when only a handful of well-known countries are left. */
export function Summary({ config, onChange }: { config: GameConfig; onChange?(c: GameConfig): void }) {
  const stop = blocker(config), out = stop ? [] : leftOut(config), few = smallPools(config);
  return (
    <div className="summary" aria-live="polite">
      {few.length > 0 && (
        <p className="few"><span>Few well-known countries: {list(few.map((f) => `${f.name} has ${f.count}`), 4)}.</span>{onChange && <button className="btn small" onClick={() => onChange({ ...config, tier: 2 })}>Use all countries</button>}</p>
      )}
      {stop ? <p className="stop">{stop}</p> : describe(config).map((s, i) => <p key={i} className={i ? '' : 'lead'}>{s}</p>)}
      {out.length > 0 && <><p className="left-out">Left out: {out.join('; ')}.</p><p className="left-out-short">Some games are left out in some regions. See Minigames.</p></>}
    </div>
  );
}
