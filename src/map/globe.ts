import { AttributionControl, Map as GLMap, Marker, type DataDrivenPropertyValueSpecification, type ExpressionSpecification, type FilterSpecification, type GeoJSONSource, type StyleSpecification } from './engine.ts';
import type { LngLat, Region, Territory } from '@shared/types';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { Detail, DETAIL_ANCHORS, type Box } from './detail.ts';
import { lineParts, zoneQuads, type ZoneSpec } from './bands.ts';
import { hitItem, hitTerritory, withRings, seamLines, sizeDeg, TINY_PX, type Hit, type HitItem } from './hit.ts';
import { fmtKm } from './format.ts';
import { mainShape } from './outline.ts';
import { cameraDistance, degPerPx, fitView, globeView, ortho, regionView, radiusPx, silhouette, type View } from './view.ts';

/** A theme token such as '--good', or a literal player colour. */
export type Paint = string;
export interface Mark { id: string; at: LngLat; kind: 'pin' | 'city' | 'target' | 'label'; label?: string; color?: Paint; drag?: boolean; /** Degrees across, so a name does not cover the tiny place it belongs to. */ size?: number; /** Shown after the label, counting up while the line with the same id grows. */ km?: number; /** 0..1, how good the best guess was: a target answers more strongly the closer it was. */ power?: number }
export type Camera = { key: string } & ({ region: Region } | { /** The whole globe seen from here, `zoom` steps nearer than it would fit. */ globe: LngLat; zoom: number } | { /** Fill the view with this territory's shape. */ shape: string } | { points: LngLat[]; minHalf?: number; /** No point matters more than the others. */ even?: boolean });

/** Everything on the globe, as plain data. `apply` compares it piece by piece, so passing an equal scene again costs nothing. */
export interface Scene {
  /**
   * borders: outlined shapes. uniform: land without any inner line. blank: only `fills` exist.
   * shape: only the main part of each fill, without grid, and the globe cannot be moved, since any of that tells where it is.
   */
  base: 'borders' | 'uniform' | 'blank' | 'shape';
  camera: Camera;
  /** Alpha-3 when its subdivisions are the playing field. */
  country?: string;
  /** Territories in play; the rest of the land is toned down. */
  members?: string[];
  fills?: { id: string; color: Paint }[];
  lines?: { id: string; points: LngLat[]; color: Paint; /** Drawn this wide beneath the other lines, so that they stay visible where they run along it. */ under?: number; /** Pixels to the right, so that lines on the same way run side by side. */ offset?: number; /** Shoots out from its first point when it appears. */ grow?: boolean }[];
  /** Light up once when they first appear here, one after the other. */
  glow?: string[];
  zones?: ZoneSpec | null;
  marks?: Mark[];
  hover?: boolean;
}
export type Insets = { top: number; right: number; bottom: number; left: number };
export interface ClickInfo {
  at: LngLat;
  hit(target?: string): Hit | null;
  /** On-screen size of a territory at this zoom. */
  sizePx(id: string): number;
  closer(by: number): void;
  /** Runs `then` unless this turns out to be the first half of a double click, which zooms and calls `never`. */
  single(then: () => void, never: () => void): void;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
export const ZONE_OPACITY = [0.62, 0.42, 0.26, 0.14];
/** Below this size a territory also comes as a whole fine shape, good enough to fill the screen. */
const SMALL_KM2 = 3000;
const dataUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`;
const small = new Map<string, Promise<GeoJSON.Feature[]>>();
const loadSmall = (file: string) => fetch(dataUrl(`geo/${file}.topo.json`)).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText)))).then((t: Topology) => feature(t, t.objects.territories as GeometryCollection).features).catch(() => { small.delete(file); return []; });
const smallShapes = (file: 'small' | 'small-sub') => { if (!small.has(file)) small.set(file, loadSmall(file)); return small.get(file)!; };
const MAX_ZOOM = 12, BARE_ZOOM = 14, GRID_OPACITY = 0.22;
const DOUBLE_MS = 280;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const graticule: GeoJSON.Feature = {
  type: 'Feature', properties: {},
  geometry: {
    type: 'MultiLineString',
    coordinates: [
      ...Array.from({ length: 24 }, (_, i) => Array.from({ length: 33 }, (_, k) => [i * 15 - 180, k * 5 - 80])),
      ...Array.from({ length: 11 }, (_, i) => Array.from({ length: 73 }, (_, k) => [k * 5 - 180, i * 15 - 75])),
    ],
  },
};

let probe: CanvasRenderingContext2D | null | undefined;
/** The theme may use any CSS colour syntax; MapLibre gets plain rgba. */
function toRgba(css: string): string {
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!probe) return css;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return `rgba(${r},${g},${b},${a! / 255})`;
}

const src = (data: GeoJSON.FeatureCollection = EMPTY, extra = {}) => ({ type: 'geojson' as const, data, maxzoom: MAX_ZOOM, tolerance: 0.2, ...extra });
// Shapes are cut at 180°. The cut would look like a border, so it is painted over in the land's own colour.
const SEAM: FilterSpecification = ['==', ['geometry-type'], 'LineString'], SHAPE: FilterSpecification = ['!=', ['geometry-type'], 'LineString'];
const SEAM_WIDTH: DataDrivenPropertyValueSpecification<number> = ['interpolate', ['linear'], ['zoom'], 0, 1.6, 3, 2, 7, 3];
const land = (s: string): StyleSpecification['layers'] => [
  { id: `${s}-fill`, type: 'fill', source: s, filter: SHAPE, paint: { 'fill-antialias': false } },
  // In uniform mode this line has the land's own colour and hides the hairline gaps between neighbouring shapes.
  { id: `${s}-line`, type: 'line', source: s, filter: SHAPE, layout: { 'line-join': 'round' }, paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 3, 1, 7, 1.8] } },
  { id: `${s}-seam`, type: 'line', source: s, filter: SEAM, paint: { 'line-width': SEAM_WIDTH } },
];
const SHELF_OPACITY = [0.45, 1];
const style = (): StyleSpecification => ({
  version: 8,
  projection: { type: 'globe' },
  sources: {
    grid: src({ type: 'FeatureCollection', features: [graticule] }),
    world: src(EMPTY, { promoteId: 'id' }), sub: src(EMPTY, { promoteId: 'id' }),
    zones: src(), fills: src(), tiny: src(), lines: src(EMPTY, { tolerance: 0 }),
  },
  layers: [
    { id: 'sea', type: 'background' },
    { id: 'grid', type: 'line', source: 'grid', paint: { 'line-width': 0.7, 'line-opacity': GRID_OPACITY } },
    // Shallow water along the coasts, in the designs that have a colour for it.
    ...[22, 9].map((width, i): StyleSpecification['layers'][number] => ({ id: `shelf-${i}`, type: 'line', source: 'world', filter: SHAPE, layout: { 'line-join': 'round', visibility: 'none' }, paint: { 'line-width': width, 'line-opacity': SHELF_OPACITY[i]! } })),
    ...land('world'), ...land('sub'),
    { id: 'fills', type: 'fill', source: 'fills', filter: SHAPE, paint: { 'fill-color': ['get', 'color'], 'fill-antialias': false } },
    { id: 'fills-line', type: 'line', source: 'fills', filter: SHAPE, layout: { 'line-join': 'round' }, paint: { 'line-width': 1.4 } },
    { id: 'fills-seam', type: 'line', source: 'fills', filter: SEAM, paint: { 'line-width': SEAM_WIDTH, 'line-color': ['get', 'color'] } },
    ...DETAIL_ANCHORS,
    { id: 'zones', type: 'fill', source: 'zones', paint: { 'fill-antialias': false, 'fill-opacity': ['match', ['get', 'band'], 0, ZONE_OPACITY[0]!, 1, ZONE_OPACITY[1]!, 2, ZONE_OPACITY[2]!, ZONE_OPACITY[3]!] } },
    { id: 'glow', type: 'line', source: 'fills', filter: ['==', ['get', 'id'], ''], layout: { 'line-join': 'round' }, paint: { 'line-width': 0, 'line-opacity': 0, 'line-blur': 2, 'line-color': ['get', 'color'] } },
    ...[true, false].flatMap((under): StyleSpecification['layers'] => {
      const rest = { type: 'line' as const, source: 'lines', filter: ['==', ['get', 'under'], under] as FilterSpecification, layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const } };
      return [
        { ...rest, id: `line-casing${under ? '-under' : ''}`, paint: { 'line-width': ['+', ['get', 'width'], 1.8], 'line-offset': ['get', 'offset'], 'line-opacity': 0.8 } },
        { ...rest, id: `line${under ? '-under' : ''}`, paint: { 'line-width': ['get', 'width'], 'line-offset': ['get', 'offset'], 'line-color': ['get', 'color'] } },
      ];
    }),
    { id: 'tiny', type: 'circle', source: 'tiny', paint: { 'circle-radius': 13, 'circle-opacity': 0.25, 'circle-color': ['get', 'color'], 'circle-stroke-width': 3.5, 'circle-stroke-color': ['get', 'color'] } },
  ],
});

export class Globe {
  readonly map: GLMap;
  /** false: came too early to count. */
  onClick: ((c: ClickInfo) => boolean) | null = null;
  onDrag: ((id: string, at: LngLat) => void) | null = null;
  /** Space covered by cards, measured when the camera moves. */
  insets: (subject: boolean) => Insets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });

  readonly detail: Detail;
  /** What lies over the globe on screen, so names keep clear of it. */
  obstacles: () => DOMRect[] = () => [];

  /** No long flights: the next question is already running. */
  fast = false;

  private scene: Scene | null = null;
  private bare = false;
  private lastClick = { t: -Infinity, x: 0, y: 0 };
  private waiting: { timer: number; never(): void } | null = null;
  private seams = new Map<string, GeoJSON.Feature[]>();
  private applied = new Map<string, string>();
  private ready = false;
  private moved = false;
  private first = true;
  private geo = { world: EMPTY, sub: EMPTY };
  private territories = new Map<string, Territory>();
  private features = new Map<string, GeoJSON.Feature>();
  private hits = { world: [] as HitItem[], sub: [] as HitItem[] };
  private marks = new Map<string, { marker: Marker; el: HTMLElement; text: HTMLElement; label: string; km?: number; json: string; size: number }>();
  private hovered: { source: string; id: string } | null = null;
  private halo: HTMLElement;
  private shade: HTMLElement;
  private observers: { disconnect(): void }[] = [];
  private colors = new Map<string, string>();
  private refitTimer = 0;

  constructor(private root: HTMLElement) {
    const add = (cls: string) => root.appendChild(Object.assign(document.createElement('div'), { className: cls }));
    this.halo = add('gg-halo');
    const box = add('gg-canvas');
    this.shade = add('gg-shade'); // moved under the pins below
    const first = style();
    for (const l of first.layers) if (l.type === 'background') l.paint = { 'background-color': this.color('--map-sea') };
    this.map = new GLMap({
      container: box, style: first, center: [10, 20], zoom: 1, minZoom: -1.5, maxZoom: MAX_ZOOM, attributionControl: false,
      dragRotate: false, touchPitch: false, pitchWithRotate: false, doubleClickZoom: false, boxZoom: false, fadeDuration: 0,
    });
    this.detail = new Detail(this.map, dataUrl, () => this.root.dispatchEvent(new Event('detail')));
    this.map.getCanvas().after(this.shade);
    this.cross.el = add('gg-cross');
    this.cross.el.hidden = true;
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    this.map.scrollZoom.setWheelZoomRate(1 / 220);
    this.map.scrollZoom.setZoomRate(1 / 65);
    this.map.addControl(new AttributionControl({ compact: false, customAttribution: 'Natural Earth, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>, geoBoundaries' }), 'bottom-left');
    this.map.on('load', () => { this.ready = true; this.look(); this.sizeFilter(); this.repaint(); this.sync(); });
    this.map.on('render', () => { this.drawHalo(); if (this.cross.on) this.drawCross(); this.checkDrawn(); });
    this.map.on('zoom', () => this.sizeFilter());
    this.map.on('move', () => this.look());
    this.map.on('movestart', (e) => { root.dataset.moving = ''; if ((e as { originalEvent?: Event }).originalEvent) this.moved = true; });
    this.map.on('moveend', () => { delete root.dataset.moving; this.placeLabels(); if (!this.bare && this.map.getMaxZoom() > MAX_ZOOM && this.map.getZoom() <= MAX_ZOOM) this.map.setMaxZoom(MAX_ZOOM); });
    this.map.on('click', (e) => {
      const at: LngLat = [((e.lngLat.lng + 540) % 360 + 360) % 360 - 180, e.lngLat.lat];
      if (this.offGlobe(e.point)) return;
      const touch = (e.originalEvent as PointerEvent).pointerType ? (e.originalEvent as PointerEvent).pointerType !== 'mouse' : matchMedia('(pointer: coarse)').matches;
      if (e.originalEvent.detail) this.map.getCanvas().blur(); // no keyboard focus ring after a pointer click
      if (this.bare) return;
      const { lastClick: last } = this, t = performance.now();
      this.lastClick = { t, x: e.point.x, y: e.point.y };
      if (t - last.t < DOUBLE_MS && Math.hypot(e.point.x - last.x, e.point.y - last.y) < 30) {
        this.lastClick.t = -Infinity;
        this.cancelWait();
        return this.zoomBy(1.6, at);
      }
      this.onClick?.(this.info(at, touch));
    });
    this.map.on('mousemove', (e) => { this.useCross(false); this.hover(e.point); });
    root.addEventListener('pointerdown', () => this.useCross(false));
    this.map.on('mouseout', () => this.hover(null));
    const theme = new MutationObserver(() => this.repaint());
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-design', 'data-mode'] });
    const size = new ResizeObserver(() => this.refit());
    size.observe(root);
    this.observers.push(theme, size);
    (root as HTMLElement & { geoGlobe?: Globe }).geoGlobe = this; // lets browser tests click real places
  }

  private info(at: LngLat, touch: boolean, now = false): ClickInfo {
    return {
      at,
      hit: (target) => this.pick(at, touch, target),
      sizePx: (id) => { const x = this.territories.get(id); return x ? sizeDeg(x) / this.scale() : Infinity; },
      closer: (by) => { this.moved = this.cross.fresh = true; this.look(at, by); this.map.easeTo({ center: at, zoom: Math.min(MAX_ZOOM, this.map.getZoom() + by), duration: 450 }); },
      single: (then, never) => { this.cancelWait(); if (now) return then(); this.waiting = { never, timer: window.setTimeout(() => { this.waiting = null; then(); }, DOUBLE_MS) }; },
    };
  }

  /** The crosshair stands in the middle of the view while the globe is worked from the keyboard. `fresh`: moved since it last picked something. */
  private cross = { on: false, fresh: false, el: null as unknown as HTMLElement };
  private useCross(on: boolean): void { if (this.cross.on !== on) { this.cross.on = this.cross.fresh = on; this.drawCross(); } }
  private drawCross(): void {
    const { on, el } = this.cross, show = on && !!this.onClick && !this.bare;
    el.hidden = !show;
    if (!show) return;
    const p = this.map.project(this.map.getCenter());
    el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    this.hover(p);
  }
  /** An arrow key while the globe has no focus: gives it focus, so that MapLibre takes the following ones. */
  arrow(key: string): boolean {
    const step = ({ ArrowLeft: [-100, 0], ArrowRight: [100, 0], ArrowUp: [0, -100], ArrowDown: [0, 100] } as Record<string, [number, number]>)[key];
    if (!step || this.bare || !this.ready) return false;
    this.useCross(true);
    this.cross.fresh = this.moved = true;
    const canvas = this.map.getCanvas();
    if (document.activeElement === canvas) return false;
    canvas.focus({ preventScroll: true });
    this.map.panBy(step, { duration: reduced() ? 0 : 200 });
    return true;
  }
  /** Enter picks what is under the crosshair, or first brings the crosshair up when `show` is set. */
  enter(show = true): boolean {
    if (!this.onClick || this.bare || !this.ready) return false;
    if (!this.cross.on) { if (show) this.useCross(true); return show; }
    if (!this.cross.fresh) return false;
    this.cross.fresh = false;
    const { lng, lat } = this.map.getCenter().wrap();
    if (!this.onClick(this.info([lng, lat], false, true))) this.cross.fresh = true;
    return true;
  }

  /** Runs once the countries of the current scene are on the screen. */
  whenDrawn(then: () => void): void { this.onDrawn = then; if (this.ready) this.map.triggerRepaint(); }
  private onDrawn: (() => void) | null = null;
  private checkDrawn(): void {
    const s = this.scene, m = this.map;
    if (!this.onDrawn || !s || !this.ready || !this.geo.world.features.length || (s.country && !this.geo.sub.features.length)) return;
    if (!['world', 'fills', ...(s.country ? ['sub'] : [])].every((id) => m.isSourceLoaded(id))) return;
    const then = this.onDrawn;
    this.onDrawn = null;
    then();
  }

  cancelWait(): void {
    if (!this.waiting) return;
    clearTimeout(this.waiting.timer);
    this.waiting.never();
    this.waiting = null;
  }

  /** For buttons, keys and double clicks; `around` stays where it is on the screen. */
  zoomBy(by: number, around?: LngLat): void {
    if (this.bare || !this.ready) return;
    this.moved = true;
    const m = this.map, from = { zoom: m.getZoom(), center: m.getCenter() }, zoom = Math.max(-1.5, Math.min(MAX_ZOOM, from.zoom + by));
    let center = from.center;
    if (around) {
      // On a globe easeTo cannot hold a point, so the final centre is found by trying the zoom out unseen.
      const keep = m.project(around), mid = m.project(from.center);
      m.jumpTo({ zoom });
      for (let i = 0; i < 3; i++) {
        const now = m.project(around);
        center = m.unproject([mid.x + now.x - keep.x, mid.y + now.y - keep.y]);
        m.jumpTo({ center });
      }
      m.jumpTo(from);
    }
    this.look(around, by);
    m.easeTo({ zoom, center, duration: reduced() ? 0 : 260 });
  }

  /** Tells the finer map what is, or will soon be, in view. */
  private look(at?: LngLat, by = 0): void {
    const c = this.map.getCenter(), [x, y] = at ?? [c.lng, c.lat], zoom = Math.min(MAX_ZOOM, this.map.getZoom() + by), deg = degPerPx(zoom, y);
    const h = (this.root.clientHeight / 2) * deg, w = ((this.root.clientWidth / 2) * deg) / Math.max(0.05, Math.cos(Math.min(89, Math.abs(y) + h) * Math.PI / 180));
    const box: Box = [x - w, y - h, x + w, y + h];
    this.detail.look(zoom, box);
    if (zoom > 5) void this.refine();
  }

  /** Swaps the coarse outlines of small places, some of them mere triangles, for fine ones. */
  private refined = new Set<'world' | 'sub'>();
  private async refine(which: 'world' | 'sub' = 'world'): Promise<void> {
    if (this.refined.has(which)) return;
    this.refined.add(which);
    const found = await smallShapes(which === 'sub' ? 'small-sub' : 'small'), at = new Map(this.hits[which].map((h, i) => [h.id, i]));
    for (const f of found) {
      const id = String(f.id), t = this.territories.get(id), i = at.get(id);
      if (!t || i === undefined) continue;
      this.features.set(id, { type: 'Feature', properties: { id }, geometry: f.geometry });
      this.hits[which][i] = hitItem(t, f.geometry);
    }
    this.applied.delete('fills');
    if (this.bare) this.applied.delete('camera');
    this.sync();
  }

  /** Where a place is on the screen now, or null when it is out of sight. */
  screenAt(at: LngLat): { x: number; y: number } | null {
    if (!this.ready) return null;
    const { lng, lat } = this.map.getCenter();
    const r = radiusPx(this.map.getZoom(), lat);
    if (ortho(at, [lng, lat])[2] < r / (r + cameraDistance(this.root.clientHeight))) return null; // beyond the horizon
    const { x, y } = this.map.project(at);
    return x < 0 || y < 0 || x > this.root.clientWidth || y > this.root.clientHeight ? null : { x, y };
  }

  /** Between two players or games: forget pins and view, keep the map. */
  reset(): void {
    this.cancelWait();
    clearTimeout(this.refitTimer);
    this.onClick = this.onDrag = this.onDrawn = null;
    this.useCross(false);
    this.scene = null;
    this.hover(null);
    this.drawMarks([]);
    this.applied.delete('camera');
  }

  destroy(): void {
    clearTimeout(this.refitTimer);
    cancelAnimationFrame(this.grown.frame);
    this.lit.timers.forEach(clearTimeout);
    this.observers.forEach((o) => o.disconnect());
    this.marks.forEach((m) => m.marker.remove());
    this.map.remove();
    this.root.replaceChildren();
    delete (this.root as HTMLElement & { geoGlobe?: Globe }).geoGlobe;
  }

  /** Shapes are kept until replaced; `sub` belongs to the country in play. */
  setGeo(which: 'world' | 'sub', geo: GeoJSON.FeatureCollection, territories: Territory[]): void {
    if (this.geo[which] === geo) return;
    const byId = new Map(territories.map((t) => [t.id, t]));
    this.geo[which] = geo;
    this.hits[which] = [];
    const features = geo.features.flatMap((f) => {
      const id = String(f.id), t = byId.get(id), out = { type: 'Feature' as const, properties: { id }, geometry: f.geometry };
      const cuts = seamLines(f.geometry).map((coordinates) => ({ type: 'Feature' as const, properties: { id }, geometry: { type: 'LineString' as const, coordinates } }));
      this.seams.set(id, cuts);
      this.features.set(id, out);
      if (t) { this.territories.set(id, t); if (f.geometry) this.hits[which].push(hitItem(t, f.geometry)); }
      return [out, ...cuts];
    });
    this.whenReady(() => this.source(which).setData({ type: 'FeatureCollection', features }));
    this.refined.delete(which);
    this.applied.delete('fills');
    if (this.scene && 'shape' in this.scene.camera) this.applied.delete('camera'); // it was waiting for this
    this.sync();
  }

  apply(scene: Scene): void {
    if (scene.camera.key !== this.scene?.camera.key) this.cross.fresh = this.cross.on;
    this.scene = scene;
    this.sync();
    if (this.ready) this.drawCross();
  }

  /** Call when a card changed size: re-aims unless the player has moved the globe since. */
  refit(): void {
    clearTimeout(this.refitTimer);
    this.refitTimer = window.setTimeout(() => { if (!this.moved && this.ready && this.scene) this.aim(this.scene.camera, this.bare ? 0 : this.fast ? 200 : 350); }, 60);
  }

  private queue: (() => void)[] = [];
  private whenReady(f: () => void) { if (this.ready) f(); else this.queue.push(f); }
  private source(id: string) { return this.map.getSource(id) as GeoJSONSource; }
  private changed(key: string, value: unknown): boolean {
    const json = JSON.stringify(value) ?? '';
    if (this.applied.get(key) === json) return false;
    this.applied.set(key, json);
    return true;
  }
  private color(p: Paint): string {
    let c = this.colors.get(p);
    if (!c) this.colors.set(p, c = toRgba(p.startsWith('--') ? getComputedStyle(this.root).getPropertyValue(p).trim() || 'gray' : p));
    return c;
  }

  private sync(): void {
    if (!this.ready) return;
    this.queue.splice(0).forEach((f) => f());
    const s = this.scene;
    if (!s) { if (this.first) this.map.jumpTo(globeView([10, 20], this.root.clientWidth, this.root.clientHeight)); return; }
    this.setBare(s.base === 'shape');
    if (this.changed('base', [s.base, s.country, s.members, s.hover])) { this.hover(null); this.paintLand(); }
    if (this.changed('fills', s.fills ?? [])) this.drawFills();
    if (this.changed('lines', s.lines ?? [])) this.startLines();
    if (this.changed('glow', s.glow ?? [])) this.startGlow(s.glow ?? []);
    if (this.changed('zones', s.zones)) this.source('zones').setData({ type: 'FeatureCollection', features: s.zones ? zoneQuads(s.zones) : [] });
    this.drawMarks(s.marks ?? []);
    // A new key always flies there; other changes only re-aim a globe the player has not turned.
    if (this.changed('camera', s.camera.key)) { this.moved = false; this.aim(s.camera, this.first || this.bare ? 0 : this.fast ? 380 : 1300); this.first = false; this.changed('view', s.camera); }
    else if (this.changed('view', s.camera) && !this.moved) this.aim(s.camera, this.fast ? 300 : 700);
  }

  /** Everything but the fills disappears at once and comes back slowly. Layers stay loaded, so the way back has no gaps. */
  private setBare(on: boolean): void {
    if (this.bare === on) return;
    this.bare = on;
    this.applied.delete('fills');
    const m = this.map, show = (layer: string, p: 'line-opacity' | 'fill-opacity', v: number) => {
      m.setPaintProperty(layer, `${p}-transition` as 'line-opacity', { duration: on || this.fast ? 0 : 1100, delay: 0 } as never);
      m.setPaintProperty(layer, p, on ? 0 : v);
    };
    show('grid', 'line-opacity', GRID_OPACITY);
    SHELF_OPACITY.forEach((v, i) => show(`shelf-${i}`, 'line-opacity', v));
    for (const l of ['world', 'sub']) { show(`${l}-fill`, 'fill-opacity', 1); show(`${l}-line`, 'line-opacity', 1); show(`${l}-seam`, 'line-opacity', 1); }
    for (const h of [m.dragPan, m.scrollZoom, m.touchZoomRotate, m.keyboard]) if (on) h.disable(); else h.enable();
    this.root.toggleAttribute('data-bare', on);
    if (on) m.setMaxZoom(BARE_ZOOM);
  }

  /** `until`: the zoom at which the real shape becomes large enough to see and hit. */
  private centre(id: string, props: object): GeoJSON.Feature[] {
    const t = this.territories.get(id);
    if (!t) return [];
    const until = Math.log2((TINY_PX * 360) / (512 * sizeDeg(t)) * Math.max(0.2, Math.cos(t.center[1] * Math.PI / 180)));
    return [{ type: 'Feature', properties: { ...props, id, until }, geometry: { type: 'Point', coordinates: t.center } }];
  }

  private drawFills(): void {
    const fills = this.scene?.fills ?? [], first = this.territories.get(fills[0]?.id ?? '');
    if (this.bare && first && first.areaKm2 < SMALL_KM2) void this.refine(this.scene?.country ? 'sub' : 'world');
    this.paintDetail();
    this.source('fills').setData({
      type: 'FeatureCollection',
      features: fills.flatMap(({ id, color }) => { const f = this.features.get(id); if (f && this.bare) return [{ ...f, geometry: mainShape(f.geometry).geometry, properties: { id, color: this.color(color) } }]; return f ? [f, ...(this.seams.get(id) ?? [])].map((x) => ({ ...x, properties: { id, color: this.color(color) } })) : []; }),
    });
    this.source('tiny').setData({ type: 'FeatureCollection', features: this.bare ? [] : fills.flatMap(({ id, color }) => this.centre(id, { color: this.color(color) })) });
  }

  /** Lines marked `grow` are drawn a little longer each frame, with their distance counting along. */
  private startLines(): void {
    const g = this.grown, lines = this.scene?.lines ?? [], fresh = lines.filter((l) => l.grow && !g.ids.has(l.id));
    g.ids = new Set(lines.map((l) => l.id));
    cancelAnimationFrame(g.frame);
    if (!fresh.length || reduced()) { g.since = 0; this.drawLines(); return; }
    g.since = performance.now();
    const ids = new Set(fresh.map((l) => l.id)), ms = this.fast ? 400 : 850;
    const step = () => {
      const t = Math.min(1, (performance.now() - g.since) / ms), part = 1 - (1 - t) ** 3;
      this.drawLines(ids, part);
      for (const id of ids) { const m = this.marks.get(`pin-${id}`); if (m) this.writeLabel(m, part); }
      if (t < 1) g.frame = requestAnimationFrame(step);
    };
    step();
  }

  private startGlow(ids: string[]): void {
    const fresh = ids.filter((id) => !this.lit.ids.has(id)), m = this.map;
    this.lit.ids = new Set(ids);
    this.lit.timers.splice(0).forEach(clearTimeout);
    if (!fresh.length || reduced()) return;
    const set = (ms: number, width: number, opacity: number) => {
      for (const [p, v] of [['line-width', width], ['line-opacity', opacity]] as const) { m.setPaintProperty('glow', `${p}-transition` as 'line-width', { duration: ms, delay: 0 } as never); m.setPaintProperty('glow', p, v); }
    };
    const gap = 150;
    fresh.forEach((id, i) => this.lit.timers.push(window.setTimeout(() => {
      m.setFilter('glow', ['==', ['get', 'id'], id]);
      set(0, 3, 1);
      this.lit.timers.push(window.setTimeout(() => set(i === fresh.length - 1 ? 900 : gap, 22, 0), 40));
    }, i * gap)));
  }

  private writeLabel(m: { text: HTMLElement; label: string; km?: number }, part = 1): void {
    m.text.textContent = [m.label, m.km === undefined ? '' : fmtKm(m.km * part)].filter(Boolean).join(', ');
  }

  private drawLines(ids?: Set<string>, part = 1): void {
    this.source('lines').setData({
      type: 'FeatureCollection',
      features: (this.scene?.lines ?? []).map((l) => ({
        type: 'Feature', properties: { color: this.color(l.color), under: !!l.under, width: l.under ?? 2.8, offset: l.offset ?? 0 },
        geometry: { type: 'MultiLineString', coordinates: lineParts(ids?.has(l.id) ? l.points.slice(0, Math.max(2, Math.ceil(l.points.length * part))) : l.points) },
      })),
    });
  }

  private paintLand(): void {
    const s = this.scene, c = (p: Paint) => this.color(p), m = this.map;
    if (!s) return;
    this.paintDetail();
    const shelf = getComputedStyle(this.root).getPropertyValue('--map-shelf').trim();
    for (const i of [0, 1]) {
      m.setLayoutProperty(`shelf-${i}`, 'visibility', shelf && s.base !== 'blank' ? 'visible' : 'none');
      if (shelf) m.setPaintProperty(`shelf-${i}`, 'line-color', c('--map-shelf'));
    }
    for (const layer of ['world', 'sub']) {
      const field = (s.country ? 'sub' : 'world') === layer;
      const show = s.base !== 'blank' && (layer === 'world' || field);
      for (const part of ['fill', 'line', 'seam']) m.setLayoutProperty(`${layer}-${part}`, 'visibility', show ? 'visible' : 'none');
      if (!show) continue;
      const bright = field && s.country ? null : s.country ? [s.country] : s.base === 'uniform' ? null : s.members ?? null;
      const base: DataDrivenPropertyValueSpecification<string> = bright ? ['case', ['in', ['get', 'id'], ['literal', bright]], c('--map-land'), c('--map-land-alt')] : c('--map-land');
      const fill: DataDrivenPropertyValueSpecification<string> = field && s.hover && s.base === 'borders'
        ? ['case', ['boolean', ['feature-state', 'hover'], false], this.mix('--map-land', '--map-highlight', 0.35), base] : base;
      m.setPaintProperty(`${layer}-fill`, 'fill-color', fill);
      m.setPaintProperty(`${layer}-seam`, 'line-color', fill);
      m.setPaintProperty(`${layer}-line`, 'line-color', s.base === 'uniform' ? base : c('--map-border'));
    }
  }
  /** The same colours on the finer map, where the fills are part of the land instead of lying on top. */
  private paintDetail(): void {
    const s = this.scene, c = (p: Paint) => this.color(p);
    if (!s || !this.ready) return;
    this.detail.use(s.country);
    if (s.base === 'shape') return this.detail.setPaint(null);
    const id: ExpressionSpecification = ['get', 'id'], among = (list: string[]): ExpressionSpecification => ['in', id, ['literal', list]];
    const own = s.country ? this.hits.sub.map((h) => h.id) : s.base === 'uniform' ? null : s.members ?? null;
    const plain: string | ExpressionSpecification = own ? ['case', among(own), c('--map-land'), c('--map-land-alt')] : c('--map-land');
    const base: string | ExpressionSpecification = s.base === 'blank' ? c('--map-sea')
      : s.hover && s.base === 'borders' ? ['case', ['all', ['boolean', ['feature-state', 'hover'], false], own && s.country ? among(own) : true], this.mix('--map-land', '--map-highlight', 0.35), plain] : plain;
    const fills = new Map((s.fills ?? []).map((f) => [f.id, c(f.color)]));
    const ofFill: ExpressionSpecification = ['any', ...['a', 'b'].map((k): ExpressionSpecification => ['in', ['get', k], ['literal', [...fills.keys()]]])];
    this.detail.setPaint({
      sea: c('--map-sea'),
      land: fills.size ? ['match', id, ...[...fills].flat(), base] as unknown as ExpressionSpecification : base,
      lines: s.base === 'uniform' ? (fills.size ? ['case', ofFill, c('--map-border'), c('--map-land')] : c('--map-land')) : c('--map-border'),
      only: s.base === 'blank' ? ofFill : null,
      shelf: s.base !== 'blank' && getComputedStyle(this.root).getPropertyValue('--map-shelf').trim() ? c('--map-shelf') : null,
    });
  }

  private mix(a: Paint, b: Paint, k: number): string {
    const nums = (p: Paint) => (this.color(p).match(/[\d.]+/g) ?? []).map(Number), x = nums(a), y = nums(b);
    return `rgba(${[0, 1, 2].map((i) => Math.round((x[i] ?? 0) * (1 - k) + (y[i] ?? 0) * k)).join(',')},1)`;
  }

  /** Theme changed: new colours on the same map, camera and pins. */
  private repaint(): void {
    if (!this.ready) return;
    this.colors.clear();
    const m = this.map, c = (p: Paint) => this.color(p);
    m.setPaintProperty('sea', 'background-color', c('--map-sea'));
    m.setPaintProperty('grid', 'line-color', c('--map-border'));
    m.setPaintProperty('zones', 'fill-color', c('--map-highlight'));
    m.setPaintProperty('fills-line', 'line-color', c('--map-border'));
    for (const l of ['line-casing', 'line-casing-under']) m.setPaintProperty(l, 'line-color', c('--map-label')); // contrasts with the land in every design
    this.paintLand();
    this.drawFills();
    this.drawLines();
  }

  private scale() { return degPerPx(this.map.getZoom(), this.map.getCenter().lat); }
  private pick(at: LngLat, touch: boolean, target?: string): Hit | null {
    let items = this.hits[this.scene?.country ? 'sub' : 'world'];
    const fine = this.detail.shapesAt(at, 40 * this.scale());
    if (fine) items = items.map((i) => { const rings = fine.get(i.id); return rings ? withRings(i, rings) : { ...i, rings: [], boxes: [] }; });
    return hitTerritory(at, items, { degPerPx: this.scale(), touch, borders: this.scene?.base === 'borders', target });
  }

  /** Lights up exactly what a click would count as. */
  private hover(p: { x: number; y: number } | null): void {
    const s = this.scene;
    this.map.getCanvas().style.cursor = this.onClick ? 'crosshair' : '';
    let id: string | null = null;
    if (p && s?.hover && s.base === 'borders' && this.ready && !this.offGlobe(p)) {
      const { lng, lat } = this.map.unproject([p.x, p.y]).wrap();
      id = this.pick([lng, lat], false)?.id ?? null;
    }
    const source = s?.country ? 'sub' : 'world';
    if (id === this.hovered?.id && source === this.hovered?.source) return;
    const light = (h: { source: string; id: string }, hover: boolean) => { this.map.setFeatureState(h, { hover }); this.detail.hover(h.id, hover); };
    if (this.hovered) light(this.hovered, false);
    this.hovered = id ? { source, id } : null;
    if (this.hovered) light(this.hovered, true);
  }

  /** Zoom in a layer filter only counts in whole steps, so the cut-off is set from here, a quarter step at a time. */
  private sizeFilter(): void {
    const z = Math.floor(this.map.getZoom() * 4) / 4;
    if (!this.ready || z === this.filterZoom) return;
    this.filterZoom = z;
    this.map.setFilter('tiny', ['>', ['get', 'until'], z]);
  }
  private filterZoom = NaN;
  private grown = { since: 0, frame: 0, ids: new Set<string>() };
  private lit = { ids: new Set<string>(), timers: [] as number[] };

  private offGlobe(p: { x: number; y: number }): boolean {
    const c = this.map.project(this.map.getCenter());
    return Math.hypot(p.x - c.x, p.y - c.y) > this.discRadius();
  }
  private discRadius(): number {
    const { lat } = this.map.getCenter();
    return silhouette(radiusPx(this.map.getZoom(), lat), cameraDistance(this.root.clientHeight));
  }

  private drawHalo(): void {
    const r = this.discRadius(), c = this.map.project(this.map.getCenter());
    const far = r > 1.2 * Math.hypot(this.root.clientWidth, this.root.clientHeight);
    for (const el of [this.halo, this.shade]) {
      el.style.visibility = far ? 'hidden' : '';
      if (!far) { el.style.setProperty('--d', `${2 * r}px`); el.style.transform = `translate(${c.x}px, ${c.y}px) translate(-50%, -50%)`; }
    }
  }

  private aim(cam: Camera, duration: number): void {
    const W = this.root.clientWidth, H = this.root.clientHeight;
    if (!W || !H) return;
    const i = this.insets('points' in cam || 'shape' in cam), w = Math.max(120, W - i.left - i.right), h = Math.max(120, H - i.top - i.bottom);
    const shape = 'shape' in cam ? this.features.get(cam.shape) : null;
    if (shape === undefined) return; // comes with setGeo
    const v: View = shape ? fitView(mainShape(shape.geometry).points, w, h, H, 0.0005, 0.78)
      : 'points' in cam ? fitView(cam.points, w, h, H, cam.minHalf, undefined, cam.even) : 'globe' in cam ? nearer(globeView(cam.globe, w, h, H), cam.zoom) : 'region' in cam ? regionView(cam.region, w, h, H) : globeView([0, 0], w, h, H);
    const to = { ...v, padding: i, bearing: 0, pitch: 0 };
    if (!duration || reduced()) this.map.jumpTo(to); else this.map.flyTo({ ...to, duration, curve: 1.2 });
  }

  private drawMarks(marks: Mark[]): void {
    const keep = new Set(marks.map((m) => m.id));
    for (const [id, m] of this.marks) if (!keep.has(id)) { m.marker.remove(); this.marks.delete(id); }
    let dirty = false;
    for (const m of marks) {
      const json = JSON.stringify(m);
      let cur = this.marks.get(m.id);
      if (cur?.json === json) continue;
      dirty = true;
      if (!cur) {
        const el = document.createElement('div'), text = document.createElement('span');
        el.append(document.createElement('i'), text);
        const marker = new Marker({ element: el, anchor: 'center', opacityWhenCovered: '0' }).setLngLat(m.at).addTo(this.map);
        marker.on('drag', () => { const p = marker.getLngLat().wrap(); this.onDrag?.(m.id, [p.lng, p.lat]); });
        this.marks.set(m.id, cur = { marker, el, text, label: '', json, size: 0 });
        if (m.kind === 'pin') this.drop(el); else pop(text);
      }
      cur.json = json;
      cur.size = m.size ?? 90;
      cur.el.classList.add('gg-mark');
      cur.el.dataset.kind = m.kind;
      cur.el.style.setProperty('--mark', m.color ? (m.color.startsWith('--') ? `var(${m.color})` : m.color) : 'var(--map-highlight)');
      cur.el.style.setProperty('--power', String(m.power ?? 0));
      cur.el.toggleAttribute('data-perfect', (m.power ?? 0) >= 0.95);
      cur.label = m.label ?? '';
      cur.km = m.km;
      this.writeLabel(cur);
      cur.marker.setDraggable(!!m.drag);
      const at = cur.marker.getLngLat();
      if (at.lng !== m.at[0] || at.lat !== m.at[1]) { cur.marker.setLngLat(m.at); if (m.kind === 'pin') this.drop(cur.el); }
    }
    if (dirty) requestAnimationFrame(() => this.placeLabels());
  }

  private drop(mark: HTMLElement): void {
    if (reduced()) return;
    mark.firstElementChild!.animate?.([
      { translate: '0 -54px', opacity: 0, easing: 'cubic-bezier(.5, 0, .9, .6)' }, { translate: '0 0', opacity: 1, offset: 0.5, easing: 'ease-out' },
      { translate: '0 -9px', offset: 0.7, easing: 'ease-in' }, { translate: '0 0', offset: 0.88 }, { translate: '0 0' },
    ], { duration: 460 });
  }

  /** Puts each label on the first side where it covers no other label or pin; the last resort is hiding plain names. */
  private placeLabels(): void {
    const scale = degPerPx(this.map.getZoom(), this.map.getCenter().lat);
    const all = [...this.marks.values()], shape = (m: { el: HTMLElement }) => m.el.firstElementChild!.getBoundingClientRect();
    const frame = this.root.getBoundingClientRect(), blocked = this.obstacles();
    const taken = all.filter((m) => m.el.dataset.kind !== 'label').map((m) => ({ of: m, rect: shape(m) }));
    const over = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const m of all) {
      if (!m.text.textContent || m.el.style.opacity === '0') continue;
      const plain = m.el.dataset.kind === 'label', px = m.size / scale, small = plain && px < 26;
      m.el.style.setProperty('--off', plain ? `${Math.min(px, 70) / 2 - 11}px` : '0px');
      const sides = small ? ['below', 'above', 'right', 'left'] : plain ? ['center', 'below', 'above', 'right', 'left'] : ['below', 'above', 'right', 'left'];
      const place = (side: string) => {
        m.el.dataset.side = side;
        m.el.style.setProperty('--dx', '0px');
        const r = m.text.getBoundingClientRect();
        if (side === 'left' || side === 'right') return r;
        // Slide along the edge, but never away from the place itself.
        const slide = Math.max(-r.width / 2, Math.min(r.width / 2, Math.max(frame.left + 4 - r.left, 0) - Math.max(r.right - frame.right + 4, 0)));
        if (!slide) return r;
        m.el.style.setProperty('--dx', `${slide}px`);
        return m.text.getBoundingClientRect();
      };
      const seen = (r: DOMRect) => r.left >= frame.left && r.right <= frame.right && r.top >= frame.top && r.bottom <= frame.bottom && !blocked.some((b) => over(r, b));
      const free = (visible: boolean) => sides.find((s) => { const r = place(s); return (!visible || seen(r)) && !taken.some((t) => t.of !== m && over(r, t.rect)); });
      const side = free(true) ?? (plain ? undefined : sides.find((s) => seen(place(s))) ?? free(false));
      const rect = place(side ?? (plain ? sides[0]! : 'below'));
      if (side || !plain) taken.push({ of: m, rect }); else m.el.dataset.side = 'hidden';
    }
  }
}

const nearer = (v: View, by: number): View => ({ ...v, zoom: v.zoom + by });
const pop = (e: HTMLElement) => { if (!reduced()) e.animate?.([{ scale: 0.5, opacity: 0 }, { scale: 1.1, opacity: 1, offset: 0.6 }, { scale: 1 }], { duration: 320, easing: 'ease-out' }); };

// One map for the whole game, whatever mounts and unmounts around it. It is dropped shortly after the last stage is gone.
let idle: { globe: Globe; el: HTMLElement; timer: number } | null = null;

export function borrowGlobe(host: HTMLElement): { globe: Globe; release(): void } {
  let el: HTMLElement, globe: Globe;
  if (idle) {
    clearTimeout(idle.timer);
    ({ el, globe } = idle);
    idle = null;
    host.appendChild(el);
  } else {
    el = host.appendChild(Object.assign(document.createElement('div'), { className: 'gg-globe' }));
    try { globe = new Globe(el); } catch (e) { el.remove(); throw e; }
  }
  return {
    globe,
    release() {
      globe.reset();
      el.remove();
      if (idle) return globe.destroy();
      idle = { globe, el, timer: window.setTimeout(() => { idle = null; globe.destroy(); }, 4000) };
    },
  };
}
