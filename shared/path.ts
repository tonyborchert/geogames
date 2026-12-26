import type { BorderPoints, LngLat } from './types.ts';
import { countryOf, landmassOf, partNeighbors } from './landmass.ts';
import { greatCirclePath, toVec, vecKm, type Vec3 } from './geo.ts';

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

/** `landA` and `landB`: the landmass on either side, see landmassOf. */
interface BorderNode { a: string; b: string; landA: string; landB: string; at: LngLat; v: Vec3 }
const graphs = new WeakMap<BorderPoints, { nodes: BorderNode[]; byLand: Map<string, number[]>; mainlandOf(land: string): string }>();

function graphOf(borders: BorderPoints) {
  let g = graphs.get(borders);
  if (!g) {
    // Union-find: landmasses with the same root are joined over land somehow.
    const root = new Map<string, string>();
    const mainlandOf = (land: string): string => {
      const up = root.get(land) ?? land;
      if (up === land) return land;
      const top = mainlandOf(up);
      root.set(land, top);
      return top;
    };
    g = { nodes: [], byLand: new Map(), mainlandOf };
    for (const [key, points] of Object.entries(borders)) {
      const [a, b] = key.split('|') as [string, string];
      for (const at of points) {
        const landA = landmassOf(a, at), landB = landmassOf(b, at);
        root.set(mainlandOf(landA), mainlandOf(landB));
        for (const land of [landA, landB]) {
          const list = g.byLand.get(land);
          if (list) list.push(g.nodes.length);
          else g.byLand.set(land, [g.nodes.length]);
        }
        g.nodes.push({ a, b, landA, landB, at, v: toVec(at) });
      }
    }
    graphs.set(borders, g);
  }
  return g;
}

export interface RouteEnd { at: LngLat; country: string }
export interface Route {
  /** Countries crossed between both ends, in order, without them. */
  ids: string[];
  lengthKm: number;
  /** Ready to draw: great circles through the border points. Longitudes may pass ±180. */
  line: LngLat[];
}

/** Added per border so that among equal routes (e.g. through a tripoint) the one with fewer countries wins. */
const CROSSING_KM = 0.01;

/**
 * Shortest route over land that bends only at sampled border points, straight inside each country.
 * A country in several parts (Russia and Kaliningrad) can only be crossed within one of them.
 * `allowed` limits which countries may be crossed (both ends always may); null when there is no route.
 */
export function shortestRoute(from: RouteEnd, to: RouteEnd, borders: BorderPoints, allowed?: Iterable<string>): Route | null {
  const goal = toVec(to.at), start = toVec(from.at);
  const finish = (nodes: BorderNode[], ids: string[]): Route => {
    const points = [from.at, ...nodes.map(n => n.at), to.at];
    const vecs = [start, ...nodes.map(n => n.v), goal];
    let lengthKm = 0;
    for (let i = 1; i < vecs.length; i++) lengthKm += vecKm(vecs[i - 1]!, vecs[i]!);
    return { ids, lengthKm, line: greatCirclePath(points) };
  };
  const startLand = landmassOf(from.country, from.at), goalLand = landmassOf(to.country, to.at);
  if (startLand === goalLand) return finish([], []);

  const { nodes, byLand, mainlandOf } = graphOf(borders);
  // Searching the whole of Eurasia only to find that Papua is an island takes long.
  if (mainlandOf(startLand) !== mainlandOf(goalLand)) return null;
  const open = allowed ? new Set(allowed).add(from.country).add(to.country) : null;
  // A*: node index = border point, GOAL = destination. The straight distance to the goal never overestimates.
  const GOAL = nodes.length;
  const cost = new Float64Array(GOAL + 1).fill(Infinity);
  const prev = new Int32Array(GOAL + 1).fill(-1);
  const via = new Array<string>(GOAL + 1); // country crossed to get here
  const done = new Uint8Array(GOAL + 1);
  const heap = new Heap();
  const relax = (i: number, country: string, g: number, back: number) => {
    if (g >= cost[i]!) return;
    cost[i] = g; prev[i] = back; via[i] = country;
    heap.push(i, i === GOAL ? g : g + vecKm(nodes[i]!.v, goal));
  };
  const expand = (v: Vec3, country: string, land: string, g: number, back: number) => {
    if (land === goalLand) relax(GOAL, country, g + vecKm(v, goal), back);
    for (const i of byLand.get(land) ?? []) {
      if (done[i]) continue;
      const n = nodes[i]!;
      if (open && !open.has(n.a === country ? n.b : n.a)) continue;
      relax(i, country, g + vecKm(v, n.v) + CROSSING_KM, back);
    }
  };
  expand(start, from.country, startLand, 0, -1);
  for (let i = heap.pop(); i >= 0; i = heap.pop()) {
    if (done[i]) continue;
    done[i] = 1;
    if (i === GOAL) {
      const path: BorderNode[] = [], ids: string[] = [];
      for (let k = prev[GOAL]!; k >= 0; k = prev[k]!) {
        path.unshift(nodes[k]!);
        if (prev[k]! >= 0) ids.unshift(via[k]!);
      }
      return finish(path, ids);
    }
    const n = nodes[i]!;
    if (via[i] === n.a) expand(n.v, n.b, n.landB, cost[i]!, i);
    else expand(n.v, n.a, n.landA, cost[i]!, i);
  }
  return null;
}

/** Binary min-heap of integers by priority; pop() gives -1 when empty. */
class Heap {
  private ids: number[] = [];
  private keys: number[] = [];

  push(id: number, key: number) {
    let i = this.ids.length;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.ids[i] = this.ids[p]!; this.keys[i] = this.keys[p]!;
      i = p;
    }
    this.ids[i] = id; this.keys[i] = key;
  }

  pop(): number {
    if (!this.ids.length) return -1;
    const top = this.ids[0]!, id = this.ids.pop()!, key = this.keys.pop()!;
    const n = this.ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && this.keys[c + 1]! < this.keys[c]!) c++;
        if (this.keys[c]! >= key) break;
        this.ids[i] = this.ids[c]!; this.keys[i] = this.keys[c]!;
        i = c;
      }
      this.ids[i] = id; this.keys[i] = key;
    }
    return top;
  }
}
