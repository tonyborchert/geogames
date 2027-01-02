import { countryOf, partNeighbors } from './landmass.ts';

type NeighborsOf = (id: string) => readonly string[];

/** `colorOf` takes a part of a territory such as "RUS/1"; its plain id stands for the main part. */
export interface Connection { colorOf(part: string): 'from' | 'to' | 'none'; connected: boolean }

/**
 * How the named territories hang together, from the main part of `from` to the main part of `to`. A named territory shows all its parts,
 * but each is linked only by itself: "Russia" next to Poland links Kaliningrad. A part takes the colour of the end it is linked to;
 * once both ends are joined, the colour of the nearer end (ties go to `from`).
 */
export function connection(ids: Iterable<string>, from: string, to: string, neighborsOf: NeighborsOf): Connection {
  const named = new Set(ids).add(from).add(to);
  const color = new Map<string, 'from' | 'to'>([[from, 'from'], [to, 'to']]);
  let connected = from === to;
  const queue = [from, to];
  for (let i = 0; i < queue.length; i++) {
    const part = queue[i]!, mine = color.get(part)!;
    for (const n of partNeighbors(part, neighborsOf)) {
      if (!named.has(countryOf(n))) continue;
      const theirs = color.get(n);
      if (!theirs) { color.set(n, mine); queue.push(n); } else if (theirs !== mine) connected = true;
    }
  }
  return { colorOf: part => color.get(part) ?? 'none', connected };
}

/**
 * A way through the fewest territories from main part to main part, as parts in order with both ends, or null.
 * Among equally short ways the one with the least total `cost` of the territories between.
 */
export function fewestSteps(from: string, to: string, neighborsOf: NeighborsOf, cost: (id: string) => number = () => 0): string[] | null {
  let layer = new Map<string, { cost: number; path: string[] }>([[from, { cost: 0, path: [from] }]]);
  const seen = new Set<string>();
  while (layer.size) {
    const end = layer.get(to);
    if (end) return end.path;
    for (const part of layer.keys()) seen.add(part);
    const next: typeof layer = new Map();
    for (const [part, way] of layer) for (const n of partNeighbors(part, neighborsOf)) {
      if (seen.has(n)) continue;
      const total = way.cost + (n === to ? 0 : cost(countryOf(n)));
      if (total < (next.get(n)?.cost ?? Infinity)) next.set(n, { cost: total, path: [...way.path, n] });
    }
    layer = next;
  }
  return null;
}

/** How many more territories have to be named, at least, until these join both ends; Infinity where there is no way. */
export function missingSteps(ids: Iterable<string>, from: string, to: string, neighborsOf: NeighborsOf): number {
  const named = new Set(ids).add(from).add(to), best = new Map([[from, 0]]);
  // Everything that can be reached with n more names, then with n + 1.
  for (let layer = [from], n = 0; layer.length; n++) {
    const next: string[] = [];
    for (const part of layer) {
      if (best.get(part)! < n) continue;
      if (part === to) return n;
      for (const p of partNeighbors(part, neighborsOf)) {
        const cost = n + (named.has(countryOf(p)) ? 0 : 1);
        if (cost >= (best.get(p) ?? Infinity)) continue;
        best.set(p, cost);
        (cost === n ? layer : next).push(p);
      }
    }
    layer = next;
  }
  return Infinity;
}

/** Borders to cross from the main part of a territory to the main part of every other one within `max`. */
export function hopsFrom(from: string, neighborsOf: NeighborsOf, max = Infinity): Map<string, number> {
  const steps = new Map([[from, 0]]);
  for (const [part, n] of steps) if (n < max) for (const next of partNeighbors(part, neighborsOf)) if (!steps.has(next)) steps.set(next, n + 1);
  for (const part of steps.keys()) if (part !== countryOf(part)) steps.delete(part);
  return steps;
}

/** Steps from the nearest of these territories to every reachable one, whatever part they touch with. */
export function stepsFrom(starts: Iterable<string>, neighborsOf: NeighborsOf): Map<string, number> {
  const steps = new Map([...starts].map(id => [id, 0]));
  for (const id of steps.keys()) for (const n of neighborsOf(id)) if (!steps.has(n)) steps.set(n, steps.get(id)! + 1);
  return steps;
}
