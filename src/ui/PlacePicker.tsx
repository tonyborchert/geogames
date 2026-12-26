import { useState, type ReactNode } from 'react';
import { REGIONS } from './catalog.ts';
import { Icon } from './icons.tsx';

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const GROUPS = [...new Set(REGIONS.map((r) => r.group))];

/** All places with a search. `single`: a tap chooses one; otherwise each is a checkbox. */
export function PlacePicker({ chosen, onPick, single, note }: { chosen: string[]; onPick(id: string): void; single?: boolean; note?(id: string): ReactNode }) {
  const [q, setQ] = useState('');
  const hits = REGIONS.filter((r) => plain(`${r.name} ${r.units} ${r.group}`).includes(plain(q.trim())));
  const inCountries = REGIONS.filter((r) => r.kind === 'country' && chosen.includes(r.id)).length;
  const [countries, setCountries] = useState(inCountries > 0);
  return (
    <>
      <div className="search">
        <Icon name="search" size={18} />
        <input className="field" type="search" aria-label="Search places" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && q.trim() && hits[0]) { e.preventDefault(); onPick(hits[0].id); setQ(''); } }} />
      </div>
      <p className={q.trim() && !hits.length ? 'hint' : 'sr-only'} role="status">{!q.trim() ? '' : hits.length ? `Enter: ${hits[0]!.name}` : 'No match'}</p>
      <div className="groups">
        {GROUPS.map((g) => {
          const items = hits.filter((r) => r.group === g);
          if (!items.length) return null;
          const folds = items[0]!.kind === 'country' && !q.trim();
          return (
            <fieldset key={g} className="group">
              <legend className="sr-only">{g}</legend>
              {folds && <button type="button" className="btn small fold" aria-expanded={countries} onClick={() => setCountries(!countries)}>{g}{inCountries > 0 && <span className="num">{inCountries}</span>}<Icon name="down" size={16} /></button>}
              {(!folds || countries) && <div className="chips">
                {items.map((r) => {
                  const face = <span><Icon name="check" size={16} />{r.name}{note?.(r.id)}</span>;
                  return single
                    ? <button key={r.id} type="button" className="chip" aria-pressed={chosen.includes(r.id)} onClick={() => onPick(r.id)}>{face}</button>
                    : <label key={r.id} className="chip"><input type="checkbox" checked={chosen.includes(r.id)} onChange={() => onPick(r.id)} />{face}</label>;
                })}
              </div>}
            </fieldset>
          );
        })}
      </div>
    </>
  );
}
