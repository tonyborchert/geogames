/**
 * Decides from the map geometry which places can be told by their bare outline, and how hard that is.
 * What counts is what one sees when the shape fills the card: `corners`, the points left after smoothing away everything
 * below 2 % of the shape's size, and `cover`, how much of its extent the biggest island takes up.
 */
import type { GameData } from '../shared/data.ts';

const DETAIL = 0.02;
/** Smaller than this (km) it is a dot on the map and nobody has ever seen its shape: Vatican City, Nauru, Macau. */
const MIN_KM = 40;
/** Below this the islands are specks in an empty frame: Maldives, Kiribati, Micronesia. */
const MIN_COVER = 0.12;
/** Fewer and it is a plain box or oval: Wyoming and Colorado look the same. */
const MIN_CORNERS = 5;

type Point = [number, number];

/** Points a line keeps when details under `tolerance` are dropped (Douglas-Peucker), not counting its ends. */
function corners(line: Point[], tolerance: number): number {
  if (line.length < 3) return 0;
  const a = line[0]!, b = line.at(-1)!, dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  let far = 0, at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const x = line[i]![0] - a[0], y = line[i]![1] - a[1];
    const d = length < 1e-9 ? Math.hypot(x, y) : Math.abs(dy * x - dx * y) / length;
    if (d > far) [far, at] = [d, i];
  }
  return far > tolerance ? corners(line.slice(0, at + 1), tolerance) + 1 + corners(line.slice(at), tolerance) : 0;
}

export interface OutlineLook { km: number; cover: number; corners: number }
export function look(g: GeoJSON.Geometry): OutlineLook {
  const rings = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).map(p => p[0] as Point[]);
  const biggest = rings.reduce((a, b) => (b.length > a.length ? b : a));
  const lat = biggest.reduce((s, p) => s + p[1], 0) / biggest.length, lng = biggest[0]![0], squeeze = Math.cos((lat * Math.PI) / 180);
  // Flat km around the main part, joined across 180°.
  const islands = rings.map(ring => {
    const flat = ring.map(([x, y]): Point => { const d = x - lng; return [(d - 360 * Math.round(d / 360)) * squeeze * 111.2, y * 111.2]; });
    let area = 0;
    for (let i = 1; i < flat.length; i++) area += ((flat[i]![0] - flat[i - 1]![0]) * (flat[i]![1] + flat[i - 1]![1])) / 2;
    const xs = flat.map(p => p[0]), ys = flat.map(p => p[1]);
    return { flat, area: Math.abs(area), box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const };
  }).sort((a, b) => b.area - a.area);
  // Islands that make up 95 % of the land; the rest is crumbs.
  const total = islands.reduce((s, i) => s + i.area, 0), seen: typeof islands = [];
  for (let sum = 0; sum < 0.95 * total && seen.length < islands.length;) { const next = islands[seen.length]!; seen.push(next); sum += next.area; }
  const size = (boxes: (readonly [number, number, number, number])[]) =>
    Math.hypot(Math.max(...boxes.map(b => b[2])) - Math.min(...boxes.map(b => b[0])), Math.max(...boxes.map(b => b[3])) - Math.min(...boxes.map(b => b[1])));
  const km = size(seen.map(i => i.box));
  return { km, cover: size([seen[0]!.box]) / km, corners: seen.reduce((s, i) => s + corners(i.flat, DETAIL * km), 0) };
}

export const usable = (l: OutlineLook) => l.km >= MIN_KM && l.cover >= MIN_COVER && l.corners >= MIN_CORNERS;

/** Ids by level, easy first. Each map (the world, each country's subdivisions) is ranked by itself, as they are never mixed. */
export async function outlineTable(data: GameData): Promise<string[]> {
  const levels: string[][] = [[], [], []];
  const { regions } = await data.world();
  for (const which of ['world', ...regions.filter(r => r.kind === 'country').map(r => r.country!)]) {
    const shapes = (await data.geo(which)).features.map(f => ({ id: String(f.id), l: look(f.geometry) })).filter(s => usable(s.l));
    // Striking = rich in form, big = seen often.
    const score = ({ l }: (typeof shapes)[number]) => l.corners * Math.sqrt(l.km);
    shapes.sort((a, b) => score(b) - score(a)).forEach((s, i) => levels[Math.floor((3 * i) / shapes.length)]!.push(s.id));
  }
  return levels.map(ids => ids.sort().join(' '));
}
