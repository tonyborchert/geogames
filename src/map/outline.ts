import type { LngLat } from '@shared/types';

const RAD = Math.PI / 180;
type Box = [number, number, number, number];
interface Part { polygon: LngLat[][]; area: number; box: Box }

const near = (lng: number, to: number) => lng + 360 * Math.round((to - lng) / 360);
function part(polygon: LngLat[][], around: number): Part {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity], ring = polygon[0]!;
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % ring.length]!, x = near(ax, around);
    area += (near(bx, around) - x) * (Math.sin(ay * RAD) + Math.sin(by * RAD));
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], ay); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], ay);
  }
  return { polygon, area: Math.abs(area), box };
}
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const across = (b: Box) => Math.hypot((b[2] - b[0]) * Math.cos(((b[1] + b[3]) / 2) * RAD), b[3] - b[1]);

/** How far some points lie apart, in degrees. */
export function spread(points: LngLat[]): number {
  const from = points[0]?.[0] ?? 0, box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of points) { const x = near(lng, from); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], lat); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], lat); }
  return points.length ? across(box) : 0;
}
/** Only the pieces of which some point fulfils this; a piece lies wholly on one side. */
export function partOfShape(g: GeoJSON.Geometry, is: (at: LngLat) => boolean): GeoJSON.MultiPolygon {
  const all = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as LngLat[][][];
  return { type: 'MultiPolygon', coordinates: all.filter((p) => is(p[0]![0]!)) };
}
/** The island a city lies on, or the one nearest to it. */
export function islandAt(g: GeoJSON.Geometry, at: LngLat): LngLat[] {
  const rings = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).map((p) => p[0] as LngLat[]), flat = Math.cos(at[1] * RAD);
  const away = (ring: LngLat[]) => Math.min(...ring.map(([x, y]) => Math.hypot((near(x, at[0]) - at[0]) * flat, y - at[1])));
  return rings.map((ring) => ({ ring, d: away(ring) })).sort((a, b) => a.d - b.d)[0]?.ring ?? [];
}

/**
 * The parts of a territory worth looking at when only its shape is shown: the largest one plus every other that earns its place,
 * so France comes without Réunion but Indonesia keeps its islands. `points` are what the camera has to hold, `largest` is the outline of the largest part.
 */
export function mainShape(g: GeoJSON.Geometry): { geometry: GeoJSON.MultiPolygon; points: LngLat[]; largest: LngLat[] } {
  const polygons = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as LngLat[][][];
  const biggest = polygons.map((p) => part(p, p[0]![0]![0])).sort((a, b) => b.area - a.area)[0];
  if (!biggest) return { geometry: { type: 'MultiPolygon', coordinates: [] }, points: [], largest: [] };
  const mid = (biggest.box[0] + biggest.box[2]) / 2;
  const all = polygons.map((p) => part(p, mid)).sort((a, b) => b.area - a.area), whole = all.reduce((n, p) => n + p.area, 0);
  let taken: Part[] = [];
  // Hawaii is more than its largest island: scattered places may spread further until most of the land is in.
  for (const reach of [2, 5, 10]) {
    taken = gather(all, reach);
    if (taken.reduce((n, p) => n + p.area, 0) > 0.8 * whole) break;
  }
  return { geometry: { type: 'MultiPolygon', coordinates: taken.map((p) => p.polygon) }, points: taken.flatMap((p) => p.polygon[0]!), largest: taken[0]!.polygon[0]! };
}

function gather(parts: Part[], reach: number): Part[] {
  const taken = [parts[0]!];
  let { box, area } = parts[0]!, rest = parts.slice(1);
  // Order matters in an archipelago (Papua only fits once Sulawesi is in), hence the repeats.
  for (let grew = true; grew;) {
    grew = false;
    rest = rest.filter((p) => {
      const next = join(box, p.box);
      if (across(next) > across(box) * (1.04 + reach * (p.area / area))) return true;
      taken.push(p); box = next; area += p.area; grew = true;
      return false;
    });
  }
  return taken;
}
