import type { LngLat } from './types.ts';
import { EARTH_RADIUS_KM, fromVec, greatCirclePath, toVec } from './geo.ts';

/**
 * public/data/land.json: the land that ways may use, cut into convex pieces (scripts/build-land.ts).
 * `points`: longitude and latitude in thousandths of a degree, each as the step from the point before.
 * `pieces`: per country one after the other the number of corners and then the corners (counterclockwise) as steps between point numbers;
 * the next piece counts from the first corner of this one.
 */
export interface LandFile { points: number[]; pieces: Record<string, number[]> }

export interface RouteEnd { at: LngLat; country: string }
export interface Route {
  /** Countries crossed between both ends, in order, without them. */
  ids: string[];
  lengthKm: number;
  /** Ready to draw: great circles from bend to bend, a point about every 100 km. Longitudes may pass ±180. */
  line: LngLat[];
}

/** A city this far off the land of its country still counts as on it: the outlines are simplified. */
const OFF_LAND_KM = 5;
/** Countries that would save less than this are left out of a way, so that nobody has to name one for its last hill. */
const WORTH_KM = 1;
/** Only looked into for countries crossed on a shorter stretch than this. */
const SHORT_KM = 100;

/** A point on the unit sphere. `corner`: its number when it is a corner of the land, else -1. */
interface Point { x: number; y: number; z: number; corner: number }

interface Land {
  corners: Point[];
  /** Per country the range of its pieces. */
  countries: string[];
  countryOf: Uint16Array;
  /** Piece p has the sides first[p] .. first[p + 1] - 1; side s runs from corner at[s] to the next one of its piece. */
  first: Int32Array;
  at: Int32Array;
  pieceOf: Int32Array;
  /** The same side seen from the piece across, or -1 at the water. */
  across: Int32Array;
  /** Angle of the piece at the start of a side. */
  angle: Float32Array;
  /** Connected land within one country, per piece, and which of them touch. */
  partOf: Int32Array;
  parts: { country: number; next: Set<number> }[];
}

const det = (a: Point, b: Point, c: Point) => a.x * (b.y * c.z - b.z * c.y) + a.y * (b.z * c.x - b.x * c.z) + a.z * (b.x * c.y - b.y * c.x);
const chord = (a: Point, b: Point) => { const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z; return Math.sqrt(x * x + y * y + z * z); };
/** Distance as an angle. */
const arc = (a: Point, b: Point) => 2 * Math.asin(Math.min(1, chord(a, b) / 2));
const point = (at: LngLat, corner = -1): Point => { const [x, y, z] = toVec(at); return { x, y, z, corner }; };
/** The point u·a + v·b, back on the sphere. */
function blend(a: Point, u: number, b: Point, v: number): Point {
  const x = a.x * u + b.x * v, y = a.y * u + b.y * v, z = a.z * u + b.z * v, l = Math.sqrt(x * x + y * y + z * z);
  return { x: x / l, y: y / l, z: z / l, corner: -1 };
}

const lands = new WeakMap<LandFile, Land>();

function landOf(file: LandFile): Land {
  let land = lands.get(file);
  if (!land) { land = read(file); lands.set(file, land); }
  return land;
}

function read({ points, pieces }: LandFile): Land {
  const corners: Point[] = [];
  for (let i = 0, x = 0, y = 0; i < points.length; i += 2) { x += points[i]!; y += points[i + 1]!; corners.push(point([x / 1000, y / 1000], corners.length)); }
  const countries = Object.keys(pieces), at: number[] = [], first = [0], countryOf: number[] = [], pieceOf: number[] = [];
  countries.forEach((id, c) => {
    const nums = pieces[id]!;
    for (let i = 0, from = 0; i < nums.length;) {
      let v = from;
      const n = nums[i++]!, start = at.length;
      for (let k = 0; k < n; k++) { v += nums[i++]!; at.push(v); pieceOf.push(countryOf.length); }
      from = at[start]!;
      first.push(at.length); countryOf.push(c);
    }
  });
  const N = corners.length, across = new Int32Array(at.length).fill(-1), angle = new Float32Array(at.length);
  const waiting = new Map<number, number>();
  for (let p = 0; p + 1 < first.length; p++) for (let s = first[p]!; s < first[p + 1]!; s++) {
    const a = at[s]!, b = at[s + 1 < first[p + 1]! ? s + 1 : first[p]!]!, z = at[s > first[p]! ? s - 1 : first[p + 1]! - 1]!;
    const twin = waiting.get(b * N + a);
    if (twin === undefined) waiting.set(a * N + b, s);
    else { across[s] = twin; across[twin] = s; }
    const A = corners[a]!, B = corners[b]!, Z = corners[z]!, ab = chord(A, B), az = chord(A, Z);
    angle[s] = Math.atan2(det(A, B, Z), (B.x - A.x) * (Z.x - A.x) + (B.y - A.y) * (Z.y - A.y) + (B.z - A.z) * (Z.z - A.z) + 0 * ab * az);
  }
  const partOf = new Int32Array(countryOf.length).fill(-1), parts: Land['parts'] = [];
  for (let p = 0; p < partOf.length; p++) {
    if (partOf[p]! >= 0) continue;
    const queue = [p], part = parts.push({ country: countryOf[p]!, next: new Set() }) - 1;
    partOf[p] = part;
    for (const q of queue) for (let s = first[q]!; s < first[q + 1]!; s++) {
      const r = across[s]! < 0 ? -1 : pieceOf[across[s]!]!;
      if (r < 0) continue;
      if (countryOf[r] === countryOf[p]) { if (partOf[r]! < 0) { partOf[r] = part; queue.push(r); } }
      else if (partOf[r]! >= 0) { parts[part]!.next.add(partOf[r]!); parts[partOf[r]!]!.next.add(part); }
    }
  }
  return { corners, countries, countryOf: Uint16Array.from(countryOf), first: Int32Array.from(first), at: Int32Array.from(at), pieceOf: Int32Array.from(pieceOf), across, angle, partOf, parts };
}

/**
 * Which countries may be used, and the corners a shortest way can bend at: those where the land around takes up more than half a turn.
 * `before` and `after`: the corners next to it along the edge of the land (the land is on the left), -1 when several edges meet there.
 */
interface Open { countries: Uint8Array; bends: Uint8Array; before: Int32Array; after: Int32Array }
const everything = new WeakMap<Land, Open>();

function openOnly(land: Land, countries: Uint8Array): Open {
  const { first, at, across, angle, countryOf, pieceOf, corners } = land;
  const sum = new Float32Array(corners.length), bends = new Uint8Array(corners.length);
  const before = new Int32Array(corners.length).fill(-2), after = new Int32Array(corners.length).fill(-2);
  for (let p = 0; p < countryOf.length; p++) {
    if (!countries[countryOf[p]!]) continue;
    for (let s = first[p]!, end = first[p + 1]!; s < end; s++) {
      sum[at[s]!]! += angle[s]!;
      const t = across[s]!;
      if (t >= 0 && countries[countryOf[pieceOf[t]!]!]) continue;
      const a = at[s]!, b = at[s + 1 < end ? s + 1 : first[p]!]!;
      after[a] = after[a] === -2 ? b : -1;
      before[b] = before[b] === -2 ? a : -1;
    }
  }
  for (let i = 0; i < bends.length; i++) if (after[i] !== -2 && sum[i]! > Math.PI - 1e-4) bends[i] = 1;
  return { countries, bends, before, after };
}
function openAll(land: Land): Open {
  let open = everything.get(land);
  if (!open) { open = openOnly(land, new Uint8Array(land.countries.length).fill(1)); everything.set(land, open); }
  return open;
}

/** Where an end lies on the land of its country: the piece and the point, which is the nearest one when the city is just off it. */
interface Place { piece: number; at: Point; offKm: number }

function placeOf(land: Land, { at, country }: RouteEnd): Place | null {
  const c = land.countries.indexOf(country), p = point(at), { first, at: ids, corners, countryOf } = land;
  if (c < 0) return null;
  let best: Place | null = null;
  for (let i = 0; i < countryOf.length; i++) {
    if (countryOf[i] !== c) continue;
    let inside = true;
    for (let s = first[i]!, end = first[i + 1]!; s < end; s++) {
      const a = corners[ids[s]!]!, b = corners[ids[s + 1 < end ? s + 1 : first[i]!]!]!;
      if (det(a, b, p) >= 0) continue;
      inside = false;
      // Nearest point of this side.
      const nx = a.y * b.z - a.z * b.y, ny = a.z * b.x - a.x * b.z, nz = a.x * b.y - a.y * b.x;
      const off = (p.x * nx + p.y * ny + p.z * nz) / (nx * nx + ny * ny + nz * nz);
      let q = blend({ x: p.x, y: p.y, z: p.z, corner: -1 }, 1, { x: nx, y: ny, z: nz, corner: -1 }, -off);
      const ab = arc(a, b);
      if (arc(a, q) > ab || arc(b, q) > ab) q = arc(a, p) < arc(b, p) ? a : b;
      const offKm = arc(p, q) * EARTH_RADIUS_KM;
      if (offKm < (best?.offKm ?? OFF_LAND_KM)) best = { piece: i, at: { ...q, corner: -1 }, offKm };
    }
    if (inside) return { piece: i, at: p, offKm: 0 };
  }
  return best;
}

/** Part of a side through which land beyond is seen from `root`; `left` and `right` as seen when looking across. */
interface Step {
  root: Point; left: Point; right: Point;
  /** Length of the way to `root`, and the least length of any whole way through here. */
  done: number; least: number;
  /** The side crossed, as the piece behind it numbers it; -1 when `root` sees the goal. */
  side: number;
  back: Step | null;
}

/** Least length from `root` through the gap between `left` and `right` to `goal`, on whichever side of it the goal is. */
function through(root: Point, left: Point, right: Point, goal: Point): number {
  const nx = left.y * right.z - left.z * right.y, ny = left.z * right.x - left.x * right.z, nz = left.x * right.y - left.y * right.x;
  const nn = nx * nx + ny * ny + nz * nz, off = goal.x * nx + goal.y * ny + goal.z * nz;
  let g = goal;
  if (off < 0 && nn > 1e-24) { const k = (2 * off) / nn; g = { x: goal.x - k * nx, y: goal.y - k * ny, z: goal.z - k * nz, corner: -1 }; }
  if (nn > 1e-24 && det(root, right, g) >= 0 && det(root, left, g) <= 0) return arc(root, g);
  return Math.min(arc(root, left) + arc(left, g), arc(root, right) + arc(right, g));
}

/** Directions closer than this (6 mm at any distance) count as the same. */
const SAME = 1e-9;

/** `pieces` with the length walked when leaving each. */
interface Way { length: number; bends: Point[]; pieces: number[]; until: number[] }

/**
 * Exact shortest way over the open pieces: the Polyanya search (Cui, Harabor, Grastien 2017) on the sphere. Straight lines are great circles,
 * so "left of" is the sign of a triple product, and the piece of land a point sees through a gap is found as in the plane.
 */
function search(land: Land, open: Open, start: Place, goal: Place): Way | null {
  const { first, at, across, pieceOf, countryOf, corners } = land;
  if (start.piece === goal.piece) return { length: arc(start.at, goal.at), bends: [], pieces: [start.piece], until: [arc(start.at, goal.at)] };
  const reached = new Float64Array(corners.length).fill(Infinity);
  const heap = new Heap<Step>();
  let steps = 0;

  /** Looks from `root` through part of side `s` into the piece behind it. */
  const look = (root: Point, done: number, s: number, right: Point, left: Point, back: Step | null) => {
    const side = across[s]!;
    if (side < 0 || !open.countries[countryOf[pieceOf[side]!]!]) return;
    const least = Math.max(back?.least ?? 0, done + through(root, left, right, goal.at));
    heap.push({ root, left, right, done, least, side, back }, least);
  };
  /** Way to a bend at `p` to the right (1) or left (-1), or -1 when it cannot be on a shortest way: nothing to go round on that side, or a shorter way is known. */
  const bend = (root: Point, done: number, p: Point, turn: 1 | -1) => {
    if (p.corner < 0 || !open.bends[p.corner]) return -1;
    const a = open.before[p.corner]!, b = open.after[p.corner]!, tol = SAME * chord(root, p);
    if (a >= 0 && b >= 0 && (turn * det(root, p, corners[a]!) > tol || turn * det(root, p, corners[b]!) > tol)) return -1;
    const length = done + arc(root, p);
    if (length > reached[p.corner]! + 1e-12) return -1;
    if (length < reached[p.corner]!) reached[p.corner] = length;
    return length;
  };

  for (let s = first[start.piece]!, end = first[start.piece + 1]!; s < end; s++) look(start.at, 0, s, corners[at[s]!]!, corners[at[s + 1 < end ? s + 1 : first[start.piece]!]!]!, null);

  for (let step = heap.pop(); step; step = heap.pop()) {
    steps++;
    const { root, left, right, done } = step;
    if (step.side < 0) return finish(step);
    if (root.corner >= 0 && done > reached[root.corner]! + 1e-12) continue;
    const piece = pieceOf[step.side]!, lo = first[piece]!, hi = first[piece + 1]!;
    // At the end of the gap itself everything on that side is in view.
    const farR = chord(root, right), farL = chord(root, left), tolR = SAME * farR, tolL = SAME * farL, atR = farR < SAME, atL = farL < SAME;
    if (piece === goal.piece) {
      const pastR = !atR && det(root, right, goal.at) < -tolR, pastL = !atL && det(root, left, goal.at) > tolL;
      const via = pastR ? right : pastL ? left : null, length = via ? bend(root, done, via, pastR ? 1 : -1) : done;
      if (length >= 0) { const r = via ?? root, all = length + arc(r, goal.at); heap.push({ root: r, left, right, done: length, least: all, side: -1, back: step }, all); }
      continue;
    }
    let viaR = NaN, viaL = NaN; // ways to a bend at either end of the gap, worked out when needed
    // From the right end of the crossed side round to its left end.
    let s = step.side + 1 < hi ? step.side + 1 : lo, p = corners[at[s]!]!;
    let pr = atR ? 1 : det(root, right, p), pl = atL ? -1 : det(root, left, p);
    for (; s !== step.side; ) {
      const t = s + 1 < hi ? s + 1 : lo, q = corners[at[t]!]!;
      const qr = atR ? 1 : det(root, right, q), ql = atL ? -1 : det(root, left, q);
      if (across[s]! >= 0) {
        // Both ends decide: the bend itself can be a corner of this piece and is in line with everything.
        if (!atR && pr <= tolR && qr <= tolR) {
          if (Number.isNaN(viaR)) viaR = bend(root, done, right, 1);
          if (viaR >= 0) look(right, viaR, s, p, q, step);
        } else if (!atL && pl >= -tolL && ql >= -tolL) {
          if (Number.isNaN(viaL)) viaL = bend(root, done, left, -1);
          if (viaL >= 0) look(left, viaL, s, p, q, step);
        } else {
          let from = p, to = q;
          if (!atR && pr < -tolR) {
            from = blend(p, qr, q, -pr);
            if (Number.isNaN(viaR)) viaR = bend(root, done, right, 1);
            if (viaR >= 0) look(right, viaR, s, p, from, step);
          }
          if (!atL && ql > tolL) {
            to = blend(p, ql, q, -pl);
            if (Number.isNaN(viaL)) viaL = bend(root, done, left, -1);
            if (viaL >= 0) look(left, viaL, s, to, q, step);
          }
          look(root, done, s, from, to, step);
        }
      }
      s = t; p = q; pr = qr; pl = ql;
    }
  }
  return null;

  function finish(last: Step): Way {
    const bends: Point[] = [], pieces = [goal.piece], until = [last.least];
    let target = goal.at, root = last.root;
    for (let x = last.back; x; x = x.back) {
      if (x.root !== root) { bends.unshift(root); target = root; root = x.root; }
      // Where the line from bend to bend crosses this side.
      const s = across[x.side]!, p = first[pieceOf[s]!]!, a = corners[at[s]!]!, b = corners[at[s + 1 < first[pieceOf[s]! + 1]! ? s + 1 : p]!]!;
      const da = det(root, target, a), db = det(root, target, b);
      const spot = da * db < 0 ? blend(a, Math.abs(db), b, Math.abs(da)) : Math.abs(da) < Math.abs(db) ? a : b;
      until.unshift(Math.min(until[0]!, x.done + Math.min(arc(root, spot), arc(root, target))));
      pieces.unshift(pieceOf[s]!);
    }
    if (root !== start.at) bends.unshift(root);
    stats.steps = steps; stats.log?.push(steps);
    return { length: last.least, bends, pieces, until };
  }
}
export const stats: { steps: number; log?: number[] } = { steps: 0 };

/** Whether one can get from part to part through open countries at all. */
function joined(land: Land, open: Uint8Array, from: number, to: number): boolean {
  const seen = new Set([from]);
  for (const p of seen) { if (p === to) return true; for (const n of land.parts[p]!.next) if (open[land.parts[n]!.country]) seen.add(n); }
  return false;
}

/**
 * The shortest way from city to city that stays on the land of the given countries (both ends' own always count), or null when there is
 * none: a strait lies between, or a country is missing. Without `allowed` any country may be crossed. Exact for the outlines in land.json,
 * which are about 2 km coarse and leave out water narrower than 3 km.
 */
export function shortestRoute(from: RouteEnd, to: RouteEnd, file: LandFile, allowed?: Iterable<string>): Route | null {
  // Always searched in the same direction, so the way back is the way there.
  if (from.at[0] > to.at[0] || (from.at[0] === to.at[0] && from.at[1] > to.at[1])) {
    const back = shortestRoute(to, from, file, allowed);
    return back && { ids: back.ids.reverse(), lengthKm: back.lengthKm, line: unwrap(back.line.reverse()) };
  }
  const land = landOf(file), start = placeOf(land, from), goal = placeOf(land, to);
  if (!start || !goal) return null;
  const number = (id: string) => land.countries.indexOf(id), ends = [number(from.country), number(to.country)];
  const only = (countries: Iterable<number>) => {
    const open = new Uint8Array(land.countries.length);
    for (const c of countries) if (c >= 0) open[c] = 1;
    for (const c of ends) open[c] = 1;
    return openOnly(land, open);
  };
  const open = allowed ? only([...allowed].map(number)) : openAll(land);
  if (!joined(land, open.countries, land.partOf[start.piece]!, land.partOf[goal.piece]!)) return null;
  let way = search(land, open, start, goal);
  if (!way) return null;
  /** Countries between with the length in each. */
  const crossed = (w: Way) => {
    const km = new Map<number, number>();
    w.pieces.forEach((p, i) => { const c = land.countryOf[p]!; if (!ends.includes(c)) km.set(c, (km.get(c) ?? 0) + (w.until[i]! - (w.until[i - 1] ?? 0)) * EARTH_RADIUS_KM); });
    return km;
  };
  // Leave out countries that hardly matter, until each one left does.
  for (let again = true; again;) {
    again = false;
    for (const [c, km] of [...crossed(way)].sort((a, b) => a[1] - b[1])) {
      if (km > SHORT_KM) break;
      const others = only([...crossed(way).keys()].filter(x => x !== c));
      if (!joined(land, others.countries, land.partOf[start.piece]!, land.partOf[goal.piece]!)) continue;
      const without = search(land, others, start, goal);
      if (!without || (without.length - way.length) * EARTH_RADIUS_KM >= WORTH_KM) continue;
      way = without; again = true;
      break;
    }
  }
  const spots = way.bends.map(b => fromVec([b.x, b.y, b.z]));
  const stubs = (p: Place): LngLat[] => (p.offKm ? [fromVec([p.at.x, p.at.y, p.at.z])] : []);
  return {
    ids: [...crossed(way).keys()].map(c => land.countries[c]!),
    lengthKm: way.length * EARTH_RADIUS_KM + start.offKm + goal.offKm,
    line: greatCirclePath([from.at, ...stubs(start), ...spots, ...stubs(goal), to.at]),
  };
}

const unwrap = (line: LngLat[]): LngLat[] => { const turns = 360 * Math.round(line[0]![0] / 360); return turns ? line.map(([x, y]) => [x - turns, y]) : line; };

/** Binary min-heap. */
class Heap<T> {
  private items: T[] = [];
  private keys: number[] = [];

  push(item: T, key: number) {
    let i = this.items.length;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.items[i] = this.items[p]!; this.keys[i] = this.keys[p]!;
      i = p;
    }
    this.items[i] = item; this.keys[i] = key;
  }

  pop(): T | undefined {
    const top = this.items[0], item = this.items.pop(), key = this.keys.pop();
    const n = this.items.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && this.keys[c + 1]! < this.keys[c]!) c++;
        if (this.keys[c]! >= key!) break;
        this.items[i] = this.items[c]!; this.keys[i] = this.keys[c]!;
        i = c;
      }
      this.items[i] = item!; this.keys[i] = key!;
    }
    return top;
  }
}
