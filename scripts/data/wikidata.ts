import { createHash } from 'node:crypto';
import { download, readJson } from './util';

export type Binding = Record<string, string>;
export async function sparql(name: string, query: string): Promise<Binding[]> {
  const file = `wd/${name}-${createHash('sha1').update(query).digest('hex').slice(0, 10)}.json`;
  const p = await download(file, 'https://query.wikidata.org/sparql', {
    method: 'POST', body: new URLSearchParams({ query }).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' },
  });
  return readJson(p).results.bindings.map((b: any) => Object.fromEntries(Object.entries<any>(b).map(([k, v]) => [k, v.value.replace('http://www.wikidata.org/entity/', '')])));
}

export interface Item {
  labels: Record<string, string>;
  population?: { value: number; year?: number };
  /** Every stated area: with or without waters, current and older. */
  areas: number[];
  /** Commons file name */
  flag?: string;
  capitals: string[];
}
export interface CapitalItem { geonames?: string; labels: Record<string, string>; at?: [number, number]; pop?: number }

interface Statement { v: string; rank: string; time?: string; part?: string }
const best = (list: Statement[]) => {
  const pref = list.filter((s) => s.rank === 'PreferredRank');
  return pref.length ? pref : list;
};
const newest = (list: Statement[]) => list.sort((a, b) => (b.time ?? '').localeCompare(a.time ?? '') || Number(b.v) - Number(a.v))[0];

/** "applies to part: resident population" is still the whole population. */
const RESIDENTS = 'Q10279808';
const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export async function loadItems(name: string, qids: string[], langs: string[]): Promise<{ items: Map<string, Item>; capitals: Map<string, CapitalItem> }> {
  const items = new Map<string, Item>(qids.map((q) => [q, { labels: {}, capitals: [], areas: [] }]));
  const capitals = new Map<string, CapitalItem>();
  const lang = [...new Set(['en', 'de', ...langs, 'mul'])].map((l) => `"${l}"`).join(',');
  for (const part of chunk(qids, 60)) {
    const values = `VALUES ?i { ${part.map((q) => `wd:${q}`).join(' ')} }`;
    const branch = (k: string, prop: string, value = `?s ps:${prop} ?v.`) => `{ ${values} ?i p:${prop} ?s. ${value} BIND("${k}" AS ?k) }`;
    const [facts, labels] = await Promise.all([
      sparql(`${name}-facts`, `SELECT ?i ?k ?v ?rank ?time ?part WHERE { hint:Query hint:optimizer "None".
        ${[branch('pop', 'P1082'), branch('area', 'P2046', '?s psn:P2046/wikibase:quantityAmount ?v.'), branch('flag', 'P41'), branch('capital', 'P36')].join(' UNION ')}
        ?s wikibase:rank ?r. FILTER(?r != wikibase:DeprecatedRank) BIND(STRAFTER(STR(?r), "#") AS ?rank)
        FILTER NOT EXISTS { ?s pq:P582 ?end }
        OPTIONAL { ?s pq:P585 ?t1 } OPTIONAL { ?s pq:P580 ?t2 } BIND(COALESCE(?t1, ?t2) AS ?time) OPTIONAL { ?s pq:P518|pq:P1552|pq:P21 ?part } }`),
      sparql(`${name}-labels`, `SELECT ?i ?l (LANG(?l) AS ?lang) WHERE { ${values} ?i rdfs:label ?l. FILTER(LANG(?l) IN (${lang})) }`),
    ]);
    for (const l of labels) items.get(l.i!)!.labels[l.lang!] = l.l!;
    for (const q of part) {
      const of = (k: string): Statement[] => facts.filter((f) => f.i === q && f.k === k).map((f) => ({ v: f.v!, rank: f.rank!, time: f.time, part: f.part }));
      const it = items.get(q)!;
      const pops = of('pop').filter((s) => !s.part || s.part === RESIDENTS);
      let p = newest(best(pops));
      const fresh = newest([...pops]);
      if (p && fresh && Number(fresh.time?.slice(0, 4) ?? 0) - Number(p.time?.slice(0, 4) ?? 0) > 5) p = fresh;
      if (p) it.population = { value: Number(p.v), ...(p.time ? { year: Number(p.time.slice(0, 4)) } : {}) };
      it.areas = of('area').map((s) => Number(s.v) / 1e6);
      const f = newest(best(of('flag')));
      if (f) it.flag = decodeURIComponent(f.v.split('/').pop()!);
      it.capitals = best(of('capital')).map((s) => s.v);
    }
  }
  const caps = [...new Set([...items.values()].flatMap((i) => i.capitals))];
  for (const part of chunk(caps, 80)) {
    const rows = await sparql(`${name}-capitals`, `SELECT ?i ?g ?c ?p ?l (LANG(?l) AS ?lang) WHERE { VALUES ?i { ${part.map((q) => `wd:${q}`).join(' ')} }
      OPTIONAL { ?i wdt:P1566 ?g } OPTIONAL { ?i wdt:P625 ?c } OPTIONAL { ?i wdt:P1082 ?p } ?i rdfs:label ?l. FILTER(LANG(?l) IN (${lang})) }`);
    for (const r of rows) {
      const c = capitals.get(r.i!) ?? capitals.set(r.i!, { labels: {} }).get(r.i!)!;
      c.labels[r.lang!] = r.l!;
      if (r.g) c.geonames = r.g;
      const m = r.c?.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
      if (m) c.at = [Number(m[1]), Number(m[2])];
      if (r.p) c.pop = Number(r.p);
    }
  }
  return { items, capitals };
}
