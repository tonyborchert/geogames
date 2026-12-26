import { useEffect, useState, type ReactNode } from 'react';
import { searchPlaces } from '@shared/places.ts';
import type { Territory } from '@shared/types.ts';
import { focusHere, Segmented } from './bits.tsx';
import { REGIONS } from './catalog.ts';
import { data } from './data.ts';
import { Icon } from './icons.tsx';

const place = (id: string) => REGIONS.find((r) => r.id === id)!;

/** All places with a search. `single`: a tap chooses one; otherwise each is a checkbox. */
export function PlacePicker({ chosen, onPick, single, note, onClear }: { chosen: string[]; onPick(id: string): void; single?: boolean; note?(id: string): ReactNode; onClear?(): void }) {
  const [q, setQ] = useState('');
  const [world, setWorld] = useState<Territory[]>();
  useEffect(() => { data.world().then((w) => setWorld(w.countries)).catch(() => { /* offline: only the names of the places */ }); }, []);
  const asked = q.trim(), hits = asked ? searchPlaces(asked, REGIONS, world) : [];
  const chip = (r: (typeof REGIONS)[number], via?: string) => {
    const face = <span>{r.name}{via && ` · ${via}`}{note?.(r.id)}</span>;
    return single
      ? <button key={r.id} type="button" className="chip" aria-pressed={chosen.includes(r.id)} onClick={() => onPick(r.id)}>{face}</button>
      : <button key={r.id} type="button" className="chip" role="checkbox" aria-checked={chosen.includes(r.id)} onClick={() => onPick(r.id)}>{face}</button>;
  };
  const inCountries = REGIONS.filter((r) => r.kind === 'country' && chosen.includes(r.id)).length;
  const [countries, setCountries] = useState(inCountries > 0 && inCountries === chosen.length);
  const shown = asked ? hits : REGIONS.filter((r) => (r.kind === 'country') === countries).map((r) => ({ id: r.id, via: undefined }));
  return (
    <>
      <div className="search">
        <Icon name="search" size={18} />
        <input className="field" type="search" data-focus={focusHere()} aria-label="Search places" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { e.preventDefault(); onPick(hits[0].id); setQ(''); } }} />
      </div>
      <p className={asked && !hits.length ? 'stop' : 'sr-only'} role="status">{!asked ? '' : hits[0] ? `Enter: ${place(hits[0].id).name}` : 'No match'}</p>
      <div className="row">
      <Segmented label="Kind of place" hideLabel value={countries ? 'in' : 'areas'} onChange={(v) => { setCountries(v === 'in'); setQ(''); }}
        options={[{ value: 'areas', label: 'Regions' }, { value: 'in', label: `Countries${inCountries ? ` ${inCountries}` : ''}` }]} />
      {onClear && chosen.length > 0 && <button type="button" className="btn quiet square push" aria-label="Clear" title="Clear" onClick={onClear}><Icon name="close" size={18} /></button>}
      </div>
      <div className="places-grid">{shown.map((h) => chip(place(h.id), h.via))}</div>
    </>
  );
}
