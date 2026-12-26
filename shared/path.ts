import type { BorderPoints, LngLat } from './types.ts';
import { greatCirclePath, toVec, vecKm, type Vec3 } from './geo.ts';

type NeighborsOf = (id: string) => readonly string[];

export interface Connection { colorOf(id: string): 'from' | 'to' | 'none'; connected: boolean }

/**
 * How the named territories hang together. A territory takes the colour of the end it is linked to through named ones;
 * once both ends are joined, the colour of the nearer end (ties go to `from`).
 */
export function connection(ids: Iterable<string>, from: string, to: string, neighborsOf: NeighborsOf): Connection {
  const named = new Set(ids).add(from).add(to);
  const color = new Map<string, 'from' | 'to'>([[from, 'from'], [to, 'to']]);
  let connected = from === to;
  const queue = [from, to];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!, mine = color.get(id)!;
    for (const n of neighborsOf(id)) {
      if (!named.has(n)) continue;
      const theirs = color.get(n);
      if (!theirs) { color.set(n, mine); queue.push(n); } else if (theirs !== mine) connected = true;
    }
  }
  return { colorOf: id => color.get(id) ?? 'none', connected };
}

/** Fewest-steps path including both ends, or null. */
export function fewestSteps(from: string, to: string, neighborsOf: NeighborsOf): string[] | null {
  const prev = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    let id: string | null = queue[i]!;
    if (id === to) {
      const path: string[] = [];
      for (; id !== null; id = prev.get(id) ?? null) path.unshift(id);
      return path;
    }
    for (const n of neighborsOf(id)) if (!prev.has(n)) { prev.set(n, id); queue.push(n); }
  }
  return null;
}

/** Steps from one territory to every reachable one. */
export function stepsFrom(from: string, neighborsOf: NeighborsOf): Map<string, number> {
  const steps = new Map([[from, 0]]);
  for (const id of steps.keys()) for (const n of neighborsOf(id)) if (!steps.has(n)) steps.set(n, steps.get(id)! + 1);
  return steps;
}

interface BorderNode { a: string; b: string; at: LngLat; v: Vec3 }
const graphs = new WeakMap<BorderPoints, { nodes: BorderNode[]; byCountry: Map<string, number[]> }>();

function graphOf(borders: BorderPoints) {
  let g = graphs.get(borders);
  if (!g) {
    g = { nodes: [], byCountry: new Map() };
    for (const [key, points] of Object.entries(borders)) {
      const [a, b] = key.split('|') as [string, string];
      for (const at of points) {
        for (const c of [a, b]) {
          const list = g.byCountry.get(c);
          if (list) list.push(g.nodes.length);
          else g.byCountry.set(c, [g.nodes.length]);
        }
        g.nodes.push({ a, b, at, v: toVec(at) });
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
  if (from.country === to.country) return finish([], []);

  const { nodes, byCountry } = graphOf(borders);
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
  const expand = (v: Vec3, country: string, g: number, back: number) => {
    if (country === to.country) relax(GOAL, country, g + vecKm(v, goal), back);
    for (const i of byCountry.get(country) ?? []) {
      if (done[i]) continue;
      const n = nodes[i]!;
      if (open && !open.has(n.a === country ? n.b : n.a)) continue;
      relax(i, country, g + vecKm(v, n.v) + CROSSING_KM, back);
    }
  };
  expand(start, from.country, 0, -1);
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
    expand(n.v, via[i] === n.a ? n.b : n.a, cost[i]!, i);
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
