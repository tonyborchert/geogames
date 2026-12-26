import { useEffect, useState, type ReactNode } from 'react';
import { searchPlaces } from '@shared/places.ts';
import type { Territory } from '@shared/types.ts';
import { focusHere } from './bits.tsx';
import { REGIONS } from './catalog.ts';
import { data } from './data.ts';
import { Icon } from './icons.tsx';

const place = (id: string) => REGIONS.find((r) => r.id === id)!;
const GROUPS = [...new Set(REGIONS.map((r) => r.group))];

/** All places with a search. `single`: a tap chooses one; otherwise each is a checkbox. */
export function PlacePicker({ chosen, onPick, single, note }: { chosen: string[]; onPick(id: string): void; single?: boolean; note?(id: string): ReactNode }) {
  const [q, setQ] = useState('');
  const [world, setWorld] = useState<Territory[]>();
  useEffect(() => { data.world().then((w) => setWorld(w.countries)).catch(() => { /* offline: only the names of the places */ }); }, []);
  const asked = q.trim(), hits = asked ? searchPlaces(asked, REGIONS, world) : [];
  const chip = (r: (typeof REGIONS)[number], via?: string) => {
    const face = <span><Icon name="check" size={16} />{r.name}{via && ` · ${via}`}{note?.(r.id)}</span>;
    return single
      ? <button key={r.id} type="button" className="chip" aria-pressed={chosen.includes(r.id)} onClick={() => onPick(r.id)}>{face}</button>
      : <label key={r.id} className="chip"><input type="checkbox" checked={chosen.includes(r.id)} onChange={() => onPick(r.id)} />{face}</label>;
  };
  const inCountries = REGIONS.filter((r) => r.kind === 'country' && chosen.includes(r.id)).length;
  const [countries, setCountries] = useState(inCountries > 0);
  return (
    <>
      <div className="search">
        <Icon name="search" size={18} />
        <input className="field" type="search" data-focus={focusHere()} aria-label="Search places" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { e.preventDefault(); onPick(hits[0].id); setQ(''); } }} />
      </div>
      <p className={asked && !hits.length ? 'hint' : 'sr-only'} role="status">{!asked ? '' : hits[0] ? `Enter: ${place(hits[0].id).name}` : 'No match'}</p>
      <div className="groups">
        {hits.length > 0 && <div className="chips">{hits.map((h) => chip(place(h.id), h.via))}</div>}
        {!asked && GROUPS.map((g) => {
          const items = REGIONS.filter((r) => r.group === g), folds = items[0]!.kind === 'country';
          return (
            <fieldset key={g} className="group">
              <legend className="sr-only">{g}</legend>
              {folds && <button type="button" className="btn small fold" aria-expanded={countries} onClick={() => setCountries(!countries)}>{g}{inCountries > 0 && <span className="num">{inCountries}</span>}<Icon name="down" size={16} /></button>}
              {(!folds || countries) && <div className="chips">{items.map((r) => chip(r))}</div>}
            </fieldset>
          );
        })}
      </div>
    </>
  );
}
