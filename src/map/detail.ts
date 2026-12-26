import { landmassOf } from '@shared/landmass';
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, Map as GLMap } from 'maplibre-gl';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import type { LngLat } from '@shared/types';

export type Box = [number, number, number, number];
interface Entry { file: string; bbox: Box }
interface Index { levels: { minZoom: number; cells: Entry[] }[] }
interface Cell extends Entry { level: number; state: 'loading' | 'tiling' | 'ready' | 'failed'; on: boolean; used: number; shapes: Map<string, LngLat[][]>; /** The outlines of each territory, by number. */ edges: Map<string, string[]> }
/** `lines` colours the outlines, `only` limits them to some territories, `shelf` is the shallow water along the coast. */
export interface DetailPaint { sea: string; land: string | ExpressionSpecification; lines: string | ExpressionSpecification; only: ExpressionSpecification | null; shelf: string | null }

const SLOW_MS = 25, TOGETHER = 4, KEEP = 40, PAD = 0.2;
/** Order on the map: all seas, then coastal water, then land, then lines, whatever cell they come from. */
const PARTS = ['sea', 'shelf', 'land', 'line'] as const;
export const DETAIL_ANCHORS = PARTS.map((p): LayerSpecification => ({ id: `fine-${p}`, type: 'background', layout: { visibility: 'none' } }));
const kind = (k: string): ExpressionSpecification => ['==', ['get', 'kind'], k];

export function overlaps(b: Box, view: Box): boolean {
  return b[3] >= view[1] && b[1] <= view[3] && [-360, 0, 360].some((k) => b[2] + k >= view[0] && b[0] + k <= view[2]);
}

/**
 * Finer outlines, loaded in cells once the player is close enough. They lie over the coarse map, which stays loaded.
 * A finer level replaces a coarser one only when all of its cells in view are ready, so nothing flickers or gapes.
 */
export class Detail {
  /** The level on screen, -1 for none. */
  private shown = -1;
  private index: Index | null = null;
  private indexes = new Map<string, Promise<Index | null>>();
  private dir = '';
  private cells = new Map<string, Cell>();
  private view: { zoom: number; box: Box } | null = null;
  private paint: DetailPaint | null = null;
  private busy = 0;
  private clock = 0;

  constructor(private map: GLMap, private url: (path: string) => string, private onChange: () => void) {
    map.on('sourcedata', (e) => {
      const c = this.cells.get(e.sourceId ?? '');
      if (c?.state === 'tiling' && map.isSourceLoaded(c.file)) { c.state = 'ready'; this.arrange(); }
    });
  }

  private async load(path: string): Promise<string> {
    const r = await fetch(this.url(path));
    if (!r.ok) throw new Error(path);
    return r.text();
  }
  /** What the last cell cost. On a slow device the next ones wait until the globe is still, so that no flight stutters. */
  private cost = 0;
  private async calm(): Promise<void> {
    while (this.cost > SLOW_MS && this.map.isMoving()) await new Promise((r) => { this.map.once('moveend', () => setTimeout(r, 30)); });
  }

  /** Which map: the world or the parts of one country. */
  use(country: string | undefined): void {
    const dir = country ? `geo/detail-${country}` : 'geo/detail';
    if (dir === this.dir) return;
    this.dir = dir;
    this.index = null;
    this.shown = -1;
    for (const c of [...this.cells.values()]) this.drop(c);
    if (this.view) this.look(this.view.zoom, this.view.box);
  }

  look(zoom: number, box: Box): void {
    this.view = { zoom, box };
    if (!this.dir || zoom < 4.8) return;
    if (this.index) return this.fetchCells();
    const dir = this.dir;
    // Without finer data the coarse map simply stays.
    if (!this.indexes.has(dir)) this.indexes.set(dir, this.load(`${dir}/index.json`).then((s) => JSON.parse(s) as Index).catch(() => null));
    void this.indexes.get(dir)!.then((i) => { if (i && dir === this.dir) { this.index = i; this.fetchCells(); } });
  }

  private wanted(level: number): Entry[] {
    const { box } = this.view!, w = (box[2] - box[0]) * PAD, h = (box[3] - box[1]) * PAD;
    return this.index!.levels[level]!.cells.filter((c) => overlaps(c.bbox, [box[0] - w, box[1] - h, box[2] + w, box[3] + h]));
  }
  private target(): number { return this.index!.levels.reduce((best, l, i) => (this.view!.zoom >= l.minZoom ? i : best), -1); }

  private fetchCells(): void {
    const level = this.target();
    if (level >= 0) {
      const { box } = this.view!, x = (box[0] + box[2]) / 2, y = (box[1] + box[3]) / 2;
      const far = ({ bbox: b }: Entry) => Math.max(0, b[0] - x, x - b[2]) + Math.max(0, b[1] - y, y - b[3]);
      const todo = this.wanted(level).filter((e) => !this.cells.has(e.file)).sort((a, b) => far(a) - far(b));
      for (const e of todo.slice(0, Math.max(0, TOGETHER - this.busy))) void this.fetchCell(e, level);
    }
    this.arrange();
  }

  private async fetchCell(e: Entry, level: number): Promise<void> {
    const cell: Cell = { ...e, level, state: 'loading', on: false, used: this.clock, shapes: new Map(), edges: new Map() };
    this.cells.set(e.file, cell);
    this.busy++;
    try {
      const text = await this.load(e.file);
      await this.calm();
      if (this.cells.get(e.file) !== cell) return;
      const began = performance.now(), topo = JSON.parse(text) as Topology;
      const [w, s, x, n] = e.bbox;
      const features: GeoJSON.Feature[] = [{ type: 'Feature', properties: { kind: 'sea' }, geometry: { type: 'Polygon', coordinates: [[[w, s], [x, s], [x, n], [w, n], [w, s]]] } }];
      for (const f of feature(topo, topo.objects.territories as GeometryCollection).features) {
        const g = f.geometry, id = String(f.id);
        if (g.type !== 'Polygon' && g.type !== 'MultiPolygon') continue;
        // Separate parts of a country can be painted on their own.
        const parts = new Map<string, LngLat[][][]>();
        for (const p of (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as LngLat[][][]) { const part = landmassOf(id, p[0]![0]!); parts.set(part, [...(parts.get(part) ?? []), p]); }
        for (const [part, coordinates] of parts) features.push({ type: 'Feature', properties: { kind: 'land', id, part }, geometry: { type: 'MultiPolygon', coordinates } });
        cell.shapes.set(id, (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat()) as LngLat[][]);
      }
      feature(topo, topo.objects.lines as GeometryCollection).features.forEach((f, i) => {
        const p = f.properties as { a: string; b?: string }, id = `line${i}`;
        features.push({ type: 'Feature', properties: { b: '', ...p, kind: 'line', id }, geometry: f.geometry });
        for (const side of [p.a, p.b]) if (side) cell.edges.set(side, [...(cell.edges.get(side) ?? []), id]);
      });
      this.add(cell, { type: 'FeatureCollection', features });
      this.cost = performance.now() - began;
    } catch {
      cell.state = 'failed';
    } finally {
      this.busy--;
      if (this.index && this.view) this.fetchCells();
    }
  }

  private add(c: Cell, data: GeoJSON.FeatureCollection): void {
    const m = this.map, source = c.file, minzoom = this.index!.levels[0]!.minZoom, still = { duration: 0, delay: 0 };
    c.state = 'tiling';
    m.addSource(source, { type: 'geojson', data, maxzoom: 14, tolerance: 0, promoteId: 'id' });
    // Invisible but not hidden: hidden layers would not load their tiles. Without `still` a colour would come out of black.
    const fill = (p: string): LayerSpecification => ({ id: `${source}:${p}`, type: 'fill', source, minzoom, filter: kind(p), paint: { 'fill-antialias': false, 'fill-opacity': 0, 'fill-opacity-transition': still, 'fill-color-transition': still } });
    const line = (p: string, width: number | ExpressionSpecification): LayerSpecification => ({ id: `${source}:${p}`, type: 'line', source, minzoom, filter: ['all', kind('line'), ['==', ['get', 'b'], '']], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-width': width, 'line-opacity': 0, 'line-opacity-transition': still, 'line-color-transition': still } });
    m.addLayer(fill('sea'), 'fine-sea');
    m.addLayer(line('shelf', 9), 'fine-shelf');
    m.addLayer(fill('land'), 'fine-land');
    m.addLayer(line('line', ['case', ['boolean', ['feature-state', 'hover'], false], 3.4, 1.8]), 'fine-line');
    this.colour(c);
  }

  private drop(c: Cell): void {
    this.cells.delete(c.file);
    if (!this.map.getSource(c.file)) return;
    for (const p of PARTS) this.map.removeLayer(`${c.file}:${p}`);
    this.map.removeSource(c.file);
  }

  /** Decides which level is on screen. */
  private arrange(): void {
    if (!this.index || !this.view) return;
    const level = this.target();
    const complete = (l: number) => this.wanted(l).every((e) => ['ready', 'failed'].includes(this.cells.get(e.file)?.state ?? ''));
    if (level >= 0 && level !== this.shown && (this.shown < 0 || complete(level))) this.shown = level;
    this.clock++;
    if (level >= 0) for (const e of this.wanted(level)) { const c = this.cells.get(e.file); if (c) c.used = this.clock; }
    let changed = false;
    for (const c of this.cells.values()) {
      const on = c.state === 'ready' && c.level === this.shown && !!this.paint;
      if (on === c.on) continue;
      changed = true;
      c.on = on;
      for (const p of PARTS) this.map.setPaintProperty(`${c.file}:${p}`, p === 'sea' || p === 'land' ? 'fill-opacity' : 'line-opacity', on ? 1 : 0);
    }
    const old = [...this.cells.values()].filter((c) => !c.on && c.state === 'ready' && c.used < this.clock).sort((a, b) => a.used - b.used);
    for (const c of old.slice(0, Math.max(0, this.cells.size - KEEP))) this.drop(c);
    if (changed) this.onChange();
  }

  /** null hides the finer map. */
  setPaint(p: DetailPaint | null): void {
    this.paint = p;
    for (const c of this.cells.values()) this.colour(c);
    this.arrange();
  }
  private colour(c: Cell): void {
    const p = this.paint, m = this.map;
    if (!p || !m.getSource(c.file)) return;
    m.setPaintProperty(`${c.file}:sea`, 'fill-color', p.sea);
    m.setPaintProperty(`${c.file}:land`, 'fill-color', p.land);
    m.setPaintProperty(`${c.file}:line`, 'line-color', p.lines);
    m.setFilter(`${c.file}:line`, (p.only ? ['all', kind('line'), p.only] : kind('line')) as FilterSpecification);
    m.setLayoutProperty(`${c.file}:shelf`, 'visibility', p.shelf ? 'visible' : 'none');
    if (p.shelf) m.setPaintProperty(`${c.file}:shelf`, 'line-color', p.shelf);
  }

  /** The place under the pointer: its colour, and its edge a little stronger. */
  touch(id: string, hover: boolean, press: boolean): void {
    for (const c of this.cells.values()) if (c.on && c.shapes.has(id) && this.map.getSource(c.file)) {
      this.map.setFeatureState({ source: c.file, id }, { hover, press });
      for (const edge of c.edges.get(id) ?? []) this.map.setFeatureState({ source: c.file, id: edge }, { hover });
    }
  }

  /** The outlines on screen around a point, or null where only the coarse map is. */
  shapesAt([x, y]: LngLat, reach: number): Map<string, LngLat[][]> | null {
    if (!this.index || !this.view || this.view.zoom < this.index.levels[0]!.minZoom) return null;
    const on = [...this.cells.values()].filter((c) => c.on), wide = reach / Math.max(0.05, Math.cos(y * Math.PI / 180));
    if (!on.some((c) => overlaps(c.bbox, [x, y, x, y]))) return null;
    const out = new Map<string, LngLat[][]>();
    for (const c of on) if (overlaps(c.bbox, [x - wide, y - reach, x + wide, y + reach])) for (const [id, rings] of c.shapes) out.set(id, [...(out.get(id) ?? []), ...rings]);
    return out;
  }

  /** For tests: what is loaded and on screen. */
  get status() { return { level: this.shown, on: [...this.cells.values()].filter((c) => c.on).length, loading: this.busy, cells: this.cells.size }; }
}
