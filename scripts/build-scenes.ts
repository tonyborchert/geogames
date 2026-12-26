/**
 * Writes src/ui/scenePaths.ts: the few real map shapes behind the pictures of the minigames (src/ui/scenes.tsx).
 * Each picture is a view of the globe, 160 x 100; numbers in the paths are tenths. Run: npx tsx scripts/build-scenes.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { feature, merge, mesh } from 'topojson-client';

type XY = [number, number];
const W = 160, H = 100, RAD = Math.PI / 180;
const topo = JSON.parse(readFileSync(new URL('../public/data/geo/world.topo.json', import.meta.url), 'utf8'));
const object = topo.objects[Object.keys(topo.objects)[0]!];
const countries = new Map<string, XY[][][]>((feature(topo, object) as unknown as FeatureCollection<Polygon | MultiPolygon>).features
  .map((f: Feature<Polygon | MultiPolygon>) => [String(f.id), (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as XY[][][]]));
const bordersOf = (ids?: string[]) => mesh(topo, object, (a, b) => a !== b && (!ids || (ids.includes(String(a.id)) && ids.includes(String(b.id))))).coordinates as XY[][];
const borders = bordersOf();
/** All land in one piece; the borders are drawn on top. */
const LAND = 'land';
countries.set(LAND, (merge(topo, object.geometries) as MultiPolygon).coordinates as XY[][][]);

/** Orthographic, looking at the first point; what lies behind the horizon is pushed onto it. */
const view = ([lon0, lat0]: XY, r: number, cx = W / 2, cy = H / 2) => ([lon, lat]: XY): [number, number, boolean] => {
  const l = (lon - lon0) * RAD, p = lat * RAD, p0 = lat0 * RAD;
  let x = Math.cos(p) * Math.sin(l), y = Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l);
  const front = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l) >= 0;
  if (!front) { const k = Math.hypot(x, y) || 1; x /= k; y /= k; }
  return [cx + r * x, cy - r * y, front];
};
type View = ReturnType<typeof view>;

function simplify(pts: XY[], tol: number): XY[] {
  if (pts.length < 3) return pts;
  const a = pts[0]!, b = pts.at(-1)!, dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  let far = 0, at = 0;
  pts.forEach((p, i) => { const d = len ? Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / len : Math.hypot(p[0] - a[0], p[1] - a[1]); if (d > far) { far = d; at = i; } });
  return far <= tol ? [a, b] : [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}
/** Cuts a ring at the edges of the picture, a little outside so that no edge shows. */
function clip(ring: XY[], m = 4): XY[] {
  let out = ring;
  for (const inside of [(p: XY) => p[0] + m, (p: XY) => W + m - p[0], (p: XY) => p[1] + m, (p: XY) => H + m - p[1]]) {
    const src = out; out = [];
    src.forEach((p, i) => {
      const q = src[(i + src.length - 1) % src.length]!, dp = inside(p), dq = inside(q);
      if (dp >= 0 !== dq >= 0) { const t = dq / (dq - dp); out.push([q[0] + t * (p[0] - q[0]), q[1] + t * (p[1] - q[1])]); }
      if (dp >= 0) out.push(p);
    });
  }
  return out;
}
const area = (r: XY[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
function path(lines: XY[][], close: boolean): string {
  let d = '';
  for (const l of lines) {
    let [X, Y] = l[0]!.map((n) => Math.round(n * 10)) as XY;
    d += `M${X}${Y < 0 ? '' : ' '}${Y}l`;
    let first = true;
    for (const p of l.slice(1)) {
      const dx = Math.round(p[0] * 10) - X, dy = Math.round(p[1] * 10) - Y;
      if (!dx && !dy) continue;
      d += `${first || dx < 0 ? '' : ' '}${dx}${dy < 0 ? '' : ' '}${dy}`; X += dx; Y += dy; first = false;
    }
    if (first) d += '0 0';
    if (close) d += 'z';
  }
  return d;
}
const TOL = 0.45;
function shapes(v: View, ids: Iterable<string>, min = 1.2): string {
  const rings: XY[][] = [];
  for (const id of ids) for (const poly of countries.get(id) ?? []) {
    const ring = poly[0]!.map(v);
    if (!ring.some((p) => p[2])) continue;
    const flat = clip(ring.map(([x, y]): XY => [x, y]));
    if (flat.length < 4) continue;
    // Halves apart, or a closed ring would shrink to its starting point.
    const mid = flat.length >> 1, slim = [...simplify(flat.slice(0, mid + 1), TOL).slice(0, -1), ...simplify(flat.slice(mid), TOL)];
    if (slim.length > 2 && area(slim) >= min) rings.push(slim);
  }
  return path(rings, true);
}
function lines(v: View, src: XY[][]): string {
  const out: XY[][] = [];
  for (const l of src) {
    let run: XY[] = [];
    const flush = () => { if (run.length > 1 && run.some((p) => Math.hypot(p[0] - run[0]![0], p[1] - run[0]![1]) > 2)) out.push(simplify(run, TOL)); run = []; };
    for (const p of l) { const [x, y, front] = v(p); if (front && x > -4 && x < W + 4 && y > -4 && y < H + 4) run.push([x, y]); else flush(); }
    flush();
  }
  return path(out, false);
}
const land = (v: View) => shapes(v, [LAND], 5);
const spot = (v: View, p: XY) => v(p).slice(0, 2).map((n) => Math.round(Number(n) * 10)) as XY;
/** A country alone, fitted into a box: x, y, width, height. */
function alone(id: string, [x, y, w, h]: [number, number, number, number], centre: XY, min = 1): string {
  const unit = view(centre, 1, 0, 0), pts = countries.get(id)!.filter((p) => p[0]!.length > 3).flatMap((p) => p[0]!.map(unit));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const r = Math.min(w / (x1 - x0), h / (y1 - y0));
  return shapes(view(centre, r, x + w / 2 - (r * (x0 + x1)) / 2, y + h / 2 - (r * (y0 + y1)) / 2), [id], min);
}
/** Where one is after `deg` degrees on the great circle from a point in direction `az`. */
function along([lon, lat]: XY, az: number, deg: number): XY {
  const p = lat * RAD, a = az * RAD, d = deg * RAD, q = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(a));
  return [lon + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q)) / RAD, q / RAD];
}
function between(a: XY, b: XY, n = 24): XY[] {
  const v = ([lon, lat]: XY) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)], p = v(a), q = v(b);
  return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, [x, y, z] = p.map((c, k) => c * (1 - t) + q[k]! * t) as [number, number, number]; return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]; });
}

const name = view([22, 6], 62), capital = view([6, 46.5], 285), pin = view([78, 24], 175, 80, 74), click = view([-62, -18], 98), hop = view([8, 47], 290), trip = view([54, 32], 172), fan = view([58, 14], 74);
const cairo: XY = [31.2, 30], istanbul: XY = [29, 41], delhi: XY = [77.2, 28.6], AZ = 82, REACH = 76, HALF = 13;
const ray = (a: number) => Array.from({ length: 20 }, (_, i) => along(cairo, AZ + a, (REACH * i) / 19));
const wedge = (h: number) => path([[...ray(-h), ...Array.from({ length: 9 }, (_, i) => along(cairo, AZ - h + (2 * h * i) / 8, REACH)), ...ray(h).reverse()].map((p): XY => { const [x, y] = fan(p); return [x, y]; })], true);
const out = {
  NAME: { land: land(name), borders: lines(name, borders), hit: shapes(name, ['COD']) },
  CAPITAL: { land: land(capital), borders: lines(capital, borders), hit: shapes(capital, ['FRA']), city: spot(capital, [2.35, 48.86]) },
  PIN: { land: land(pin), borders: lines(pin, borders), city: spot(pin, [77.2, 24]) },
  CLICK: { land: land(click), borders: lines(click, borders), hit: shapes(click, ['BRA']) },
  HOP: { from: shapes(hop, ['ESP']), over: shapes(hop, ['FRA', 'DEU']), to: shapes(hop, ['POL']), borders: lines(hop, bordersOf(['ESP', 'FRA', 'DEU', 'POL'])) },
  TRIP: { from: shapes(trip, ['TUR']), over: shapes(trip, ['IRN', 'PAK']), to: shapes(trip, ['IND']), borders: lines(trip, bordersOf(['TUR', 'IRN', 'PAK', 'IND'])), line: lines(trip, [between(istanbul, delhi)]), a: spot(trip, istanbul), b: spot(trip, delhi) },
  FAN: { land: land(fan), wedge: wedge(HALF), core: wedge(HALF * 0.45), line: lines(fan, [ray(0)]), city: spot(fan, cairo), hit: spot(fan, along(cairo, AZ + 3, 47)) },
  ITALY: alone('ITA', [40, 8, 80, 84], [12.5, 42]),
  BRAZIL: alone('BRA', [84, 22, 64, 66], [-52, -14], 3),
  SMALL: [alone('AUS', [8, 9, 44, 25], [134, -26], 2), alone('IND', [8, 36, 44, 26], [80, 22], 2), alone('EGY', [8, 65, 44, 22], [30, 27], 2)],
};
const file = `/** Real map shapes for the pictures of the minigames, written by scripts/build-scenes.ts. Units: tenths of a 160 x 100 picture. */\n${Object.entries(out).map(([k, v]) => `export const ${k} = ${JSON.stringify(v).replace(/"(\w+)":/g, '$1: ').replace(/"/g, "'")} as const;`).join('\n')}\n`;
writeFileSync(new URL('../src/ui/scenePaths.ts', import.meta.url), file);
console.log(`${(file.length / 1024).toFixed(1)} kB`, Object.entries(out).map(([k, v]) => `${k} ${JSON.stringify(v).length}`).join(', '));
