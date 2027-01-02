import { landmassOf } from '@shared/landmass';
import { AttributionControl, Map as GLMap, Marker, type DataDrivenPropertyValueSpecification, type ExpressionSpecification, type FilterSpecification, type GeoJSONSource, type StyleSpecification } from './engine.ts';
import { destination, type Sector } from '@shared/geo';
import type { LngLat, Region, Territory, Verdict } from '@shared/types';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { Detail, DETAIL_ANCHORS, type Box } from './detail.ts';
import { lineParts, partOf } from './bands.ts';
import { FanLayer } from './fan.ts';
import { contains, hitItem, hitTerritory, withRings, seamLines, sizeDeg, type Hit, type HitItem } from './hit.ts';
import { fmtKm } from './format.ts';
import { islandAt, mainShape, partOfShape, spread } from './outline.ts';
import { bboxPoints, cameraDistance, degPerPx, fitView, globeView, ortho, placeView, regionView, radiusPx, silhouette, type View } from './view.ts';

/** A theme token such as '--good', a literal player colour, or `mix(--a,--b,0.4)`. */
export type Paint = string;
/** How an answer went, on the globe as in the card: gold, green, neutral, and red only for a miss. */
export const VERDICT_PAINT: Record<Verdict, Paint> = { perfect: '--gold', good: '--good', fair: '--path-none', miss: '--bad' };
const POWER: Record<Verdict, number> = { perfect: 1, good: 0.65, fair: 0.3, miss: 0 };
const MIX = /^mix\((--[\w-]+),(--[\w-]+),([\d.]+)\)$/;
/** The same for a style sheet, which then follows a change of design by itself. */
export const cssPaint = (p: Paint) => { const m = MIX.exec(p); return m ? `color-mix(in srgb, var(${m[2]}) ${Number(m[3]) * 100}%, var(${m[1]}))` : p.startsWith('--') ? `var(${p})` : p; };
export interface Mark { id: string; at: LngLat; kind: 'pin' | 'city' | 'target' | 'origin' | 'label'; label?: string; color?: Paint; drag?: boolean; /** The place a name belongs to, so that it does not cover it. */ box?: [number, number, number, number]; /** The land it names, a country or a separate part of it: the name moves to where that land can be seen, or goes. */ of?: string; /** Not shown while that other mark can be seen. */ instead?: string; /** Shown after the label, counting up while the line with the same id grows. */ km?: number; /** Appears when the lines start. */ after?: boolean; /** How the best guess went: a target answers more strongly the closer it was. */ verdict?: Verdict }
export type Camera = { key: string } & ({ region: Region } | { /** The whole globe seen from here. */ globe: LngLat } | { /** Fill the view with this territory's shape. */ shape: string }
  | { /** This territory near enough to see its shape, however small. */ place: string; /** The city that has to be in the picture. */ at?: LngLat; /** Shown along with it if there is room. */ more?: LngLat[]; minHalf: number; share: number; /** There is little time to look. */ quick?: boolean }
  | { points: LngLat[]; /** Land that has to be in view; `far`: only if that does not make everything else much smaller. Of a giant only the side towards the points counts. */ lands?: { id: string; far?: boolean }[]; minHalf?: number; /** How much of the free space they fill. */ share?: number; /** No point matters more than the others. */ even?: boolean });

/** Everything on the globe, as plain data. `apply` compares it piece by piece, so passing an equal scene again costs nothing. */
export interface Scene {
  /**
   * borders: outlined shapes. calm: one grey land in a pale sea, a backdrop for what is drawn on it. uniform: land without any inner line. blank: only `fills` exist.
   * shape: only the main part of each fill, without grid, and the globe cannot be moved, since any of that tells where it is.
   */
  base: 'borders' | 'uniform' | 'calm' | 'blank' | 'shape';
  camera: Camera;
  /** Alpha-3 when its subdivisions are the playing field. */
  country?: string;
  /** Territories in play; the rest of the land is toned down. */
  members?: string[];
  fills?: { id: string; color: Paint }[];
  /**
   * New places pop up and new colours run in, one after the other in the order of `fills`, instead of all at once.
   * Separate parts of a country are places of their own here: "RUS" is Russia without Kaliningrad, "RUS/1".
   */
  flow?: boolean;
  /** A finished way: light runs along these places from both ends and meets in the middle. What else is new waits for that. */
  chain?: string[];
  /** Colour of that light, plain bright without it. */
  shine?: Paint;
  lines?: { id: string; points: LngLat[]; color: Paint; /** Drawn this wide beneath the other lines, so that they stay visible where they run along it. */ under?: number; /** A plain line of this width, without the dark rim. */ fine?: number; /** Pixels to the right, so that lines on the same way run side by side. */ offset?: number; /** Shoots out from its first point when it appears. */ grow?: boolean }[];
  /** Light up once when they first appear here, one after the other. */
  glow?: string[];
  /** The sector of a direction question. */
  fan?: Sector;
  marks?: Mark[];
  /**
   * What a pointer does here. pick: the place under it lights up, and presses. blind: a place is picked too, but nothing may show
   * where one ends and the next begins. pin: a pin of colour `pin` hangs from the pointer.
   */
  pointer?: 'pick' | 'blind' | 'pin';
  /** Only these can be picked, and nothing tells that there are others. */
  picks?: string[];
  pin?: Paint;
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
/** Below this size a territory also comes as a whole fine shape, good enough to fill the screen. */
const SMALL_KM2 = 3000, GLOW_KM2 = 15000;
const dataUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`;
const small = new Map<string, Promise<GeoJSON.Feature[]>>();
const loadSmall = (file: string) => fetch(dataUrl(`geo/${file}.topo.json`)).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText)))).then((t: Topology) => feature(t, t.objects.territories as GeometryCollection).features).catch(() => { small.delete(file); return []; });
const smallShapes = (file: 'small' | 'small-sub') => { if (!small.has(file)) small.set(file, loadSmall(file)); return small.get(file)!; };
/** Land of this size (5,000 km²) helps to tell where one is. */
const KNOWN_DEG = 0.63;
const MAX_ZOOM = 12, BARE_ZOOM = 14, GRID_OPACITY = 0.22;
const DOUBLE_MS = 280;
/** How far the globe runs on after a drag. A quick swipe turns it by about half, on a phone and on a large screen; from close up it runs less far. */
const throwOf = (discPx: number, sidePx: number) => {
  const k = discPx > 0.7 * sidePx ? 0 : Math.max(0, Math.min(1, discPx / 183 - 1));
  return { linearity: 0.5 + 0.25 * k, deceleration: 1800 - 600 * k, maxSpeed: 3000, easing: (t: number) => 1 - (1 - t) ** 3 };
};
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
const TOUCHED: ExpressionSpecification = ['any', ['boolean', ['feature-state', 'hover'], false], ['boolean', ['feature-state', 'press'], false]];
const land = (s: string): StyleSpecification['layers'] => [
  { id: `${s}-fill`, type: 'fill', source: s, filter: SHAPE, paint: { 'fill-antialias': false } },
  // In uniform mode this line has the land's own colour and hides the hairline gaps between neighbouring shapes.
  { id: `${s}-line`, type: 'line', source: s, filter: SHAPE, layout: { 'line-join': 'round' }, paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 0, ['case', TOUCHED, 1.6, 0.6], 3, ['case', TOUCHED, 2.4, 1], 7, ['case', TOUCHED, 3.4, 1.8]] } },
  { id: `${s}-seam`, type: 'line', source: s, filter: SEAM, paint: { 'line-width': SEAM_WIDTH } },
];
const state = (key: string): ExpressionSpecification => ['number', ['feature-state', key], 0];
/** Places on their way to a new colour (`k`, 0 to 1), and the light that runs along a finished way (`f`). Drawn over the land, moved by feature state alone. */
const FLOW: StyleSpecification['layers'] = [
  // A place swells a little and settles again.
  { id: 'flow-swell', type: 'line', source: 'flow', filter: SHAPE, layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['+', ['*', 44, state('k'), ['-', 1, state('k')]], ['*', 8, state('f')]] } },
  { id: 'flow-fill', type: 'fill', source: 'flow', filter: SHAPE, paint: { 'fill-color': ['get', 'color'], 'fill-antialias': false, 'fill-opacity': state('k') } },
  { id: 'flow-shine', type: 'fill', source: 'flow', filter: SHAPE, paint: { 'fill-antialias': false, 'fill-opacity': ['*', 0.75, state('f')] } },
];
const SHELF_OPACITY = [0.45, 1];
/** The layers that belong to a question, with their opacity. */
const DRAWN = [['fills', 'fill-opacity', 1], ['fills-line', 'line-opacity', 1], ['fills-seam', 'line-opacity', 1], ['flow-swell', 'line-opacity', 1], ['line-casing', 'line-opacity', 0.8], ['line-casing-under', 'line-opacity', 0.8], ['line', 'line-opacity', 1], ['line-under', 'line-opacity', 1]] as const;
const style = (): StyleSpecification => ({
  version: 8,
  projection: { type: 'globe' },
  sources: {
    grid: src({ type: 'FeatureCollection', features: [graticule] }),
    world: src(EMPTY, { promoteId: 'id' }), sub: src(EMPTY, { promoteId: 'id' }),
    fills: src(EMPTY, { tolerance: 0.1 }), flow: src(EMPTY, { tolerance: 0.1, promoteId: 'id' }), lines: src(EMPTY, { tolerance: 0 }),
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
    ...DETAIL_ANCHORS.slice(0, -1),
    ...FLOW,
    ...DETAIL_ANCHORS.slice(-1),
    { id: 'glow', type: 'line', source: 'fills', filter: ['==', ['get', 'id'], ''], layout: { 'line-join': 'round' }, paint: { 'line-width': 0, 'line-opacity': 0, 'line-blur': 1, 'line-color': ['get', 'color'] } },
    ...[true, false].flatMap((under): StyleSpecification['layers'] => {
      const rest = { type: 'line' as const, source: 'lines', filter: ['==', ['get', 'under'], under] as FilterSpecification, layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const } };
      return [
        { ...rest, filter: ['all', rest.filter, ['get', 'rim']] as FilterSpecification, id: `line-casing${under ? '-under' : ''}`, paint: { 'line-width': ['+', ['get', 'width'], 1.8], 'line-offset': ['get', 'offset'], 'line-opacity': 0.8 } },
        { ...rest, id: `line${under ? '-under' : ''}`, paint: { 'line-width': ['get', 'width'], 'line-offset': ['get', 'offset'], 'line-color': ['get', 'color'] } },
      ];
    }),
  ],
});

export class Globe {
  readonly map: GLMap;
  onClick: ((c: ClickInfo) => void) | null = null;
  onDrag: ((id: string, at: LngLat) => void) | null = null;
  /** The player turned or zoomed the globe. */
  onTurn: (() => void) | null = null;
  /** Space covered by cards, measured when the camera moves. */
  insets: (subject: boolean) => Insets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });

  readonly detail: Detail;
  /** What lies over the globe on screen, so names keep clear of it. */
  obstacles: () => DOMRect[] = () => [];

  private scene: Scene | null = null;
  private bare = false;
  private lastClick = { t: -Infinity, x: 0, y: 0 };
  private waiting: { timer: number; never(): void } | null = null;
  private seams = new Map<string, GeoJSON.Feature[]>();
  private parts = new Map<string, GeoJSON.Feature[]>();
  private applied = new Map<string, string>();
  private ready = false;
  private moved = false;
  private first = true;
  private geo = { world: EMPTY, sub: EMPTY };
  private territories = new Map<string, Territory>();
  private features = new Map<string, GeoJSON.Feature>();
  private hits = { world: [] as HitItem[], sub: [] as HitItem[] };
  private marks = new Map<string, { marker: Marker; el: HTMLElement; text: HTMLElement; label: string; km?: number; mark: Mark; /** Its land is out of view. */ gone?: boolean; json: string; box?: Mark['box'] }>();
  private touched = { source: '', id: '', press: false };
  private halo: HTMLElement;
  private shade: HTMLElement;
  /** Light round the globe in the colour of the answer. */
  private aura: HTMLElement;
  private observers: { disconnect(): void }[] = [];
  private colors = new Map<string, string>();
  private refitTimer = 0;

  constructor(private root: HTMLElement) {
    const add = (cls: string) => root.appendChild(Object.assign(document.createElement('div'), { className: cls }));
    this.halo = add('gg-halo');
    this.halo.append(this.aura = Object.assign(document.createElement('div'), { className: 'gg-aura' }));
    const box = add('gg-canvas');
    this.shade = add('gg-shade'); // moved under the pins below
    const first = style();
    for (const l of first.layers) if (l.type === 'background') l.paint = { 'background-color': this.color('--map-sea') };
    this.map = new GLMap({
      container: box, style: first, center: [10, 20], zoom: 1, minZoom: -1.5, maxZoom: MAX_ZOOM, attributionControl: false,
      dragRotate: false, touchPitch: false, clickTolerance: 5, pitchWithRotate: false, doubleClickZoom: false, boxZoom: false, fadeDuration: 0,
    });
    this.detail = new Detail(this.map, dataUrl, () => this.root.dispatchEvent(new Event('detail')));
    this.map.getCanvas().after(this.shade);
    this.ring = add('gg-ring');
    this.ghost = add('gg-mark gg-ghost');
    this.ghost.dataset.kind = 'pin';
    this.ghost.append(document.createElement('i'));
    this.ring.hidden = this.ghost.hidden = true;
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    this.map.scrollZoom.setWheelZoomRate(1 / 220);
    this.map.scrollZoom.setZoomRate(1 / 65);
    this.map.addControl(new AttributionControl({ compact: false, customAttribution: 'Natural Earth, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>, geoBoundaries' }), 'bottom-left');
    this.map.on('load', () => { this.ready = true; this.map.addLayer(this.fan, 'glow'); this.look(); this.repaint(); this.sync(); });
    this.map.on('render', () => { this.drawHalo(); if (this.cross.on) this.point(); this.checkDrawn(); });
    this.map.on('move', () => this.look());
    this.map.on('movestart', (e) => { root.dataset.moving = ''; if ((e as { originalEvent?: Event }).originalEvent) this.turned(); });
    // MapLibre does not name the wheel as the cause of a movement. A swipe on a trackpad runs on for a second: what is left of it
    // when the globe sets off for the next thing would stop it halfway.
    root.addEventListener('wheel', (e) => {
      const now = performance.now(), fresh = now - this.wheel.t > 150;
      this.wheel.t = now;
      if (fresh) this.wheel.old = false;
      if (this.wheel.old) { e.preventDefault(); e.stopPropagation(); } else if (!this.bare && e.deltaY) { if (fresh) this.turned(); else this.moved = true; }
    }, { capture: true, passive: false });
    this.map.on('moveend', () => { delete root.dataset.moving; if (!this.bare) this.setThrow(); this.placeLabels(); if (!this.bare && this.map.getMaxZoom() > MAX_ZOOM && this.map.getZoom() <= MAX_ZOOM) this.map.setMaxZoom(MAX_ZOOM); });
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
      if (this.scene?.pointer === 'pin') { this.pointer.dropped = { x: e.point.x, y: e.point.y }; this.point(); }
    });
    this.watchPointer();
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

  /** While the globe is worked from the keyboard its middle does what the pointer does otherwise. `fresh`: moved since it last picked something. */
  private cross = { on: false, fresh: false };
  private useCross(on: boolean): void { if (this.cross.on !== on) { this.cross.on = this.cross.fresh = on; this.point(); } }

  private fan = new FanLayer();
  private ring!: HTMLElement;
  private ghost!: HTMLElement;
  private pointer = { x: 0, y: 0, over: false, touch: false, down: false, drag: false, /** Where a pin was just dropped: the next one waits until the pointer leaves it. */ dropped: null as { x: number; y: number } | null, frame: 0 };
  private watchPointer(): void {
    const p = this.pointer, root = this.root, on = root.addEventListener.bind(root);
    const see = (e: PointerEvent) => {
      const r = root.getBoundingClientRect();
      p.x = e.clientX - r.left; p.y = e.clientY - r.top;
      p.touch = e.pointerType === 'touch';
      p.over = e.target === this.map.getCanvas() || (e.target as Element).classList.contains('maplibregl-canvas-container');
    };
    const soon = () => { p.frame ||= requestAnimationFrame(() => { p.frame = 0; this.point(); }); };
    on('pointermove', (e) => { if (e.pointerType === 'touch') return; this.useCross(false); see(e); if (!p.drag) soon(); });
    on('pointerleave', (e) => { if (e.pointerType !== 'touch') { p.over = false; soon(); } });
    on('pointerdown', (e) => { this.useCross(false); see(e); p.down = e.isPrimary && e.button === 0; if (!e.isPrimary) p.over = false; this.point(); });
    const up = (e: PointerEvent) => { if (!p.down && !p.touch) return; p.down = false; if (e.pointerType === 'touch') p.over = false; soon(); };
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
    this.observers.push({ disconnect() { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); cancelAnimationFrame(p.frame); } });
    this.map.on('dragstart', () => { p.drag = true; this.point(); });
    this.map.on('dragend', () => { p.drag = false; if (p.touch) p.over = false; soon(); });
    this.map.on('moveend', soon);
  }

  /** Lights up what a click would count as, hangs the pin from the pointer and picks the cursor. */
  private point(): void {
    const p = this.pointer, s = this.scene, keys = this.cross.on, mode = this.onClick && !this.bare ? s?.pointer : undefined;
    const at = !this.ready || p.drag ? null : keys ? this.map.project(this.map.getCenter()) : p.over ? p : null;
    const spot = at && mode && !this.offGlobe(at) ? at : null;
    let id: string | null = null;
    if (spot && mode === 'pick') {
      const { lng, lat } = this.map.unproject([spot.x, spot.y]).wrap();
      id = this.pick([lng, lat], p.touch && !keys)?.id ?? null;
      if (id && s!.picks && !s!.picks.includes(id)) id = null;
    }
    this.touch(p.touch && !p.down && !keys ? null : id, p.down);
    if (p.dropped && Math.hypot(p.x - p.dropped.x, p.y - p.dropped.y) > 10) p.dropped = null;
    const hang = spot && mode === 'pin' && (keys || (!p.touch && !p.dropped));
    this.ghost.hidden = !hang;
    if (hang) { this.ghost.style.transform = `translate(${spot.x}px, ${spot.y}px)`; this.ghost.style.setProperty('--mark', cssPaint(s?.pin ?? '--map-highlight')); }
    this.ring.hidden = !(keys && spot);
    if (keys && spot) this.ring.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
    const cursor = p.drag ? 'grabbing' : !spot || keys ? '' : mode === 'pin' ? (p.dropped ? 'default' : 'none') : mode === 'blind' || id ? 'pointer' : '';
    if (this.root.style.cursor !== cursor) this.root.style.cursor = cursor;
  }
  private touch(id: string | null, press: boolean): void {
    const source = this.scene?.country ? 'sub' : 'world', t = this.touched;
    press &&= !!id;
    if ((id ?? '') === t.id && press === t.press && (!id || source === t.source)) return;
    const light = (to: { source: string; id: string }, hover: boolean, pressed: boolean) => { this.map.setFeatureState(to, { hover, press: pressed }); this.detail.touch(to.id, hover, pressed); };
    for (const m of [t.id, id]) this.marks.get(`n-${m}`)?.el.toggleAttribute('data-hot', !!m && m === id && !!this.scene?.picks);
    if (t.id && (t.id !== id || t.source !== source)) light({ source: t.source, id: t.id }, false, false);
    this.touched = { source, id: id ?? '', press };
    if (id) light({ source, id }, true, press);
  }

  /** An arrow key while the globe has no focus: gives it focus, so that MapLibre takes the following ones. */
  arrow(key: string): boolean {
    const step = ({ ArrowLeft: [-100, 0], ArrowRight: [100, 0], ArrowUp: [0, -100], ArrowDown: [0, 100] } as Record<string, [number, number]>)[key];
    if (!step || this.bare || !this.ready) return false;
    this.useCross(true);
    this.cross.fresh = true;
    this.turned();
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
    this.onClick(this.info([lng, lat], false, true));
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

  /** The player has turned or zoomed the globe. */
  private turned(): void { this.moved = true; this.onTurn?.(); }
  private wheel = { t: -Infinity, old: false };

  /** For buttons, keys and double clicks; `around` stays where it is on the screen. */
  zoomBy(by: number, around?: LngLat): void {
    if (this.bare || !this.ready) return;
    this.turned();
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
    this.parts.clear();
    this.applied.delete('fills');
    if (this.bare) this.applied.delete('camera');
    this.sync();
    if (this.scene && 'place' in this.scene.camera) this.refit();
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

  /** Takes the last question off the globe and leaves the view as it is. */
  clear(): void {
    const s = this.scene;
    if (s) this.apply({ base: s.base === 'uniform' ? 'uniform' : 'borders', country: s.country, members: s.members, camera: s.camera });
  }

  /** Between two players or games: forget pins and view, keep the map. */
  reset(): void {
    this.cancelWait();
    clearTimeout(this.refitTimer);
    this.onClick = this.onDrag = this.onDrawn = null;
    this.useCross(false);
    this.scene = null;
    this.touch(null, false);
    this.drawMarks([]);
    this.applied.delete('camera');
  }

  destroy(): void {
    clearTimeout(this.refitTimer);
    cancelAnimationFrame(this.grown.frame);
    cancelAnimationFrame(this.tide.frame);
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
    this.parts.clear();
    this.applied.delete('fills');
    if (this.scene && ('shape' in this.scene.camera || 'place' in this.scene.camera || 'lands' in this.scene.camera)) this.applied.delete('camera'); // it was waiting for this
    this.sync();
  }

  apply(scene: Scene): void {
    if (scene.camera.key !== this.scene?.camera.key) this.cross.fresh = this.cross.on;
    this.scene = scene;
    this.sync();
    this.point();
  }

  /** Call when a card changed size: re-aims unless the player has moved the globe since. */
  refit(): void {
    clearTimeout(this.refitTimer);
    this.refitTimer = window.setTimeout(() => {
      if (this.gliding) return this.refit();
      if (!this.moved && this.ready && this.scene) this.aim(this.scene.camera, this.bare ? 0 : 200, true);
    }, 60);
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
    const m = MIX.exec(p);
    if (m) return this.mix(m[1]!, m[2]!, Number(m[3]));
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
    if (this.changed('base', [s.base, s.country, s.members, s.pointer])) { this.touch(null, false); this.paintLand(); }
    if (this.changed('question', s.camera.key.split(':')[0]) && !this.first) this.veil();
    if (this.changed('chain', s.chain ?? null)) this.startChain(s.chain ?? []);
    if (this.changed('shine', s.shine)) this.map.setPaintProperty('flow-shine', 'fill-color', this.shine());
    if (this.changed('fills', [s.fills ?? [], !!s.flow])) this.startFills();
    if (this.changed('lines', s.lines ?? [])) this.startLines();
    if (this.changed('glow', s.glow ?? [])) this.startGlow(s.glow ?? []);
    if (this.changed('fan', s.fan)) { this.fan.set(s.fan ?? null); this.map.triggerRepaint(); }
    this.drawMarks(s.marks ?? []);
    // A new key always flies there; other changes only re-aim a globe the player has not turned.
    if (this.changed('camera', s.camera.key)) { this.moved = false; this.wheel.old = true; this.aim(s.camera, this.first || this.bare ? 0 : 380); this.first = false; this.changed('view', s.camera); }
    else if (this.changed('view', s.camera) && (!this.moved || !this.inView(s.camera))) this.aim(s.camera, 300);
  }

  /** What was drawn for the last question stays on the screen until the new tiles are cut. For that moment it is made invisible. */
  private veil(): void {
    const m = this.map, show = (on: boolean) => { for (const [layer, p, v] of DRAWN) { m.setPaintProperty(layer, `${p}-transition` as 'line-width', { duration: 0, delay: 0 } as never); m.setPaintProperty(layer, p as 'line-opacity', on ? v : 0); } };
    const wait = () => { if (!['fills', 'flow', 'lines'].every((s) => m.isSourceLoaded(s))) return; m.off('render', wait); show(true); };
    m.off('render', this.lifting);
    this.lifting = wait;
    show(false);
    m.on('render', wait);
    m.triggerRepaint();
  }
  private lifting = () => {};

  /** Everything but the fills disappears at once and comes back slowly. Layers stay loaded, so the way back has no gaps. */
  private setBare(on: boolean): void {
    if (this.bare === on) return;
    this.bare = on;
    this.applied.delete('fills');
    const m = this.map, show = (layer: string, p: 'line-opacity' | 'fill-opacity', v: number) => {
      m.setPaintProperty(layer, `${p}-transition` as 'line-opacity', { duration: on ? 0 : 250, delay: 0 } as never);
      m.setPaintProperty(layer, p, on ? 0 : v);
    };
    show('grid', 'line-opacity', GRID_OPACITY);
    SHELF_OPACITY.forEach((v, i) => show(`shelf-${i}`, 'line-opacity', v));
    for (const l of ['world', 'sub']) { show(`${l}-fill`, 'fill-opacity', 1); show(`${l}-line`, 'line-opacity', 1); show(`${l}-seam`, 'line-opacity', 1); }
    for (const h of [m.scrollZoom, m.touchZoomRotate, m.keyboard]) if (on) h.disable(); else h.enable();
    if (on) m.dragPan.disable(); else this.setThrow();
    this.root.toggleAttribute('data-bare', on);
    if (on) m.setMaxZoom(BARE_ZOOM);
  }

  /** `shown`: the colours the land has now. `until`: when the last running change begins, which is when lines may start. */
  private tide = { shown: [] as { id: string; color: Paint }[], items: [] as { id: string; color: Paint; at: number }[], beats: [] as { id: string; at: number; ms: number }[], until: 0, frame: 0, seen: '' };
  private shine(): string { return this.color(this.scene?.shine ?? this.shades()[1]); }
  /** The darker and the lighter of the two label colours; designs swap their roles. */
  private shades(): [Paint, Paint] {
    const sum = (p: Paint) => this.rgb(p).reduce((a, b) => a + b, 0), pair: [Paint, Paint] = ['--map-label', '--map-label-bg'];
    return sum(pair[0]) > sum(pair[1]) ? [pair[1], pair[0]] : pair;
  }
  private startFills(): void {
    const s = this.scene!, t = this.tide, fills = s.fills ?? [], now = performance.now(), was = new Map([...t.shown, ...t.items].map((f) => [f.id, f.color]));
    if (!s.flow || reduced()) { t.shown = fills; t.items = []; t.until = 0; if (!s.flow) t.beats = []; this.runTide(); return this.drawFills(); }
    // Whatever was still on its way has arrived; only the places that changed start anew.
    const fresh = fills.filter((f) => was.get(f.id) !== f.color), from = Math.max(now, t.until), gap = Math.min(70, 300 / Math.max(1, fresh.length));
    t.shown = fills.flatMap((f) => { const color = was.get(f.id); return color ? [{ id: f.id, color }] : []; });
    t.items = fresh.map((f, i) => ({ ...f, at: from + i * gap }));
    if (fresh.length) t.until = from + (fresh.length - 1) * gap;
    this.drawFills();
    this.runTide();
  }
  private startChain(ids: string[]): void {
    const t = this.tide, now = performance.now(), run = 240, half = Math.max(1, Math.ceil(ids.length / 2) - 1);
    t.beats = [];
    if (!ids.length || reduced()) return void (t.until = 0);
    const met = now + run;
    ids.forEach((id, i) => t.beats.push({ id, at: now + (run * Math.min(i, ids.length - 1 - i)) / half * 0.8, ms: 180 }, { id, at: met, ms: 380 }));
    // The last place named still comes in at once, together with the light; startFills runs right after this with the old `until`.
    t.until = 0;
    queueMicrotask(() => { t.until = Math.max(t.until, met); });
    this.runTide();
  }
  /** Shows again where a place already is. */
  nudge(id: string): void {
    if (reduced()) return;
    this.tide.beats = [...this.tide.beats.filter((b) => b.id !== id), { id, at: performance.now(), ms: 420 }];
    this.runTide();
    const el = this.marks.get(`n-${id}`)?.text;
    el?.animate?.([{ scale: 1 }, { scale: 1.3, offset: 0.35 }, { scale: 0.95, offset: 0.7 }, { scale: 1 }], { duration: 420, easing: 'ease-out' });
  }
  /** Answers to a solution: right, the land flashes up and waves run out from the place, the wider the better; wrong, everything gives a jolt. */
  react(verdict: Verdict, at: LngLat | null, ids: string[]): void {
    if (reduced() || this.bare) return;
    const good = verdict === 'good' || verdict === 'perfect', paint = cssPaint(VERDICT_PAINT[verdict]);
    this.root.style.setProperty('--aura', paint);
    this.aura.animate?.([{ opacity: 0 }, { opacity: good ? 0.95 : 0.6, offset: 0.2 }, { opacity: 0 }], { duration: good ? 1100 : 600, easing: 'ease-out' });
    if (verdict === 'miss') this.root.animate?.([0, -9, 8, -6, 4, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 340, easing: 'ease-out' });
    if (!good) return;
    this.root.animate?.([{ transform: 'none' }, { transform: `scale(${verdict === 'perfect' ? 1.03 : 1.018})`, offset: 0.25, easing: 'ease-out' }, { transform: 'none' }], { duration: 480, easing: 'ease-out' });
    const now = performance.now();
    if (ids.length && !this.scene?.flow) { this.tide.beats = ids.flatMap((id, i) => [0, 330].map((d) => ({ id, at: now + i * 90 + d, ms: 480 }))); this.runTide(); }
    if (!at) return;
    const el = document.createElement('div');
    el.className = 'gg-wave';
    el.style.setProperty('--ring', paint);
    el.style.setProperty('--power', String(POWER[verdict]));
    el.append(...Array.from({ length: verdict === 'perfect' ? 3 : 2 }, (_, i) => { const ring = document.createElement('i'); ring.style.animationDelay = `${0.12 + i * 0.16}s`; return ring; }));
    const wave = new Marker({ element: el, anchor: 'center', opacityWhenCovered: '0' }).setLngLat(at).addTo(this.map);
    setTimeout(() => wave.remove(), 1500);
  }
  private runTide(): void {
    const t = this.tide, m = this.map, colours = new Map([...t.shown, ...t.items].map((f) => [f.id, f.color]));
    const ids = [...new Set([...t.items, ...t.beats].map((x) => x.id))], seen = ids.map((id) => `${id}${colours.get(id)}`).join();
    if (seen !== t.seen) {
      t.seen = seen;
      this.source('flow').setData({ type: 'FeatureCollection', features: ids.flatMap((id) => { const f = this.shapeOf(id)[0]; return f ? [{ ...f, properties: { id, color: this.color(colours.get(id) ?? '--map-land') } }] : []; }) });
    }
    cancelAnimationFrame(t.frame);
    if (!ids.length) return;
    const ends = Math.max(...t.items.map((i) => i.at), 0) + 220;
    const step = () => {
      const now = performance.now(), k = new Map(t.items.map((i) => [i.id, 1 - (1 - Math.min(1, Math.max(0, (now - i.at) / 220))) ** 2])), f = new Map<string, number>();
      for (const b of t.beats) { const x = (now - b.at) / b.ms; if (x > 0 && x < 1) f.set(b.id, Math.max(f.get(b.id) ?? 0, Math.sin(Math.PI * Math.sqrt(x)))); }
      for (const id of ids) m.setFeatureState({ source: 'flow', id }, { k: k.get(id) ?? 0, f: f.get(id) ?? 0 });
      if (t.items.length && now >= ends) {
        // The new colours become the land's own. The moving copy stays on top, the same in looks, until the next change.
        t.shown = this.scene?.fills ?? [];
        t.items = t.items.map((i) => ({ ...i, at: -Infinity }));
        if (!done) { done = true; this.drawFills(); }
      }
      if (now < ends || t.beats.some((b) => now < b.at + b.ms)) t.frame = requestAnimationFrame(step);
    };
    let done = false;
    step();
  }

  /** The shape of a place and its seams. Where parts count for themselves, a country is what is left of it without them. */
  private shapeOf(id: string): GeoJSON.Feature[] {
    const home = id.split('/')[0]!, whole = this.features.get(home);
    if (!whole) return [];
    if (!this.scene?.flow) return [whole, ...(this.seams.get(id) ?? [])];
    let own = this.parts.get(id);
    if (!own) {
      const geometry = partOfShape(whole.geometry, (at) => landmassOf(home, at) === id);
      this.parts.set(id, own = geometry.coordinates.length ? [{ type: 'Feature', properties: { id }, geometry }, ...seamLines(geometry).map((coordinates) => ({ type: 'Feature' as const, properties: { id }, geometry: { type: 'LineString' as const, coordinates } }))] : []);
    }
    return own;
  }

  private drawFills(): void {
    const fills = this.tide.shown, first = this.territories.get(fills[0]?.id ?? '');
    if (first && first.areaKm2 < SMALL_KM2) void this.refine(this.scene?.country ? 'sub' : 'world');
    this.paintDetail();
    this.source('fills').setData({
      type: 'FeatureCollection',
      features: fills.flatMap(({ id, color }) => { const all = this.shapeOf(id), f = all[0]; return (f && this.bare ? [{ ...f, geometry: mainShape(f.geometry).geometry }] : all).map((x) => ({ ...x, properties: { id, color: this.color(color) } })); }),
    });
  }

  /** Lines marked `grow` run out from their first point at an even speed, their distance counting along. They wait for the places to come in. */
  private startLines(): void {
    const g = this.grown, lines = this.scene?.lines ?? [], start = Math.max(performance.now(), this.tide.until), ms = 400;
    g.born = new Map(lines.map((l) => [l.id, g.born.get(l.id) ?? (l.grow && !reduced() ? start : -Infinity)]));
    cancelAnimationFrame(g.frame);
    const step = () => {
      const now = performance.now(), parts = new Map([...g.born].map(([id, at]) => { const t = Math.min(1, Math.max(0, (now - at) / ms)); return [id, 1 - (1 - t) ** 3]; }));
      this.drawLines(parts);
      for (const [id, part] of parts) { const m = this.marks.get(`pin-${id}`); if (m) this.writeLabel(m, part); }
      if ([...parts.values()].some((p) => p < 1)) g.frame = requestAnimationFrame(step);
    };
    step();
  }

  private startGlow(ids: string[]): void {
    // Round something small it would be a blot.
    const fresh = ids.filter((id) => !this.lit.ids.has(id) && (this.territories.get(id)?.areaKm2 ?? 0) > GLOW_KM2), m = this.map;
    this.lit.ids = new Set(ids);
    this.lit.timers.splice(0).forEach(clearTimeout);
    const set = (ms: number, width: number, opacity: number) => {
      for (const [p, v] of [['line-width', width], ['line-opacity', opacity]] as const) { m.setPaintProperty('glow', `${p}-transition` as 'line-width', { duration: ms, delay: 0 } as never); m.setPaintProperty('glow', p, v); }
    };
    set(0, 0, 0);
    if (!fresh.length || reduced()) return;
    const gap = 150;
    fresh.forEach((id, i) => this.lit.timers.push(window.setTimeout(() => {
      m.setFilter('glow', ['==', ['get', 'id'], id]);
      set(0, 3, 1);
      // Wider than this it frays along a ragged coast.
      this.lit.timers.push(window.setTimeout(() => set(i === fresh.length - 1 ? 550 : gap, 7, 0), 40));
    }, i * gap)));
  }

  private writeLabel(m: { text: HTMLElement; label: string; km?: number }, part = 1): void {
    m.text.textContent = [m.label, m.km === undefined ? '' : fmtKm(m.km * part)].filter(Boolean).join(', ');
  }

  private drawLines(parts?: Map<string, number>): void {
    this.source('lines').setData({
      type: 'FeatureCollection',
      features: (this.scene?.lines ?? []).map((l) => ({
        type: 'Feature', properties: { color: this.color(l.color), under: !!l.under, width: l.under ?? l.fine ?? 2.8, rim: !l.fine, offset: l.offset ?? 0 },
        geometry: { type: 'MultiLineString', coordinates: lineParts(partOf(l.points, parts?.get(l.id) ?? 1)) },
      })),
    });
  }

  private paintLand(): void {
    const s = this.scene, m = this.map, calm = s?.base === 'calm', c = (p: Paint) => this.tone(p);
    if (!s) return;
    m.setPaintProperty('sea', 'background-color', c('--map-sea'));
    this.paintDetail();
    const shelf = getComputedStyle(this.root).getPropertyValue('--map-shelf').trim();
    for (const i of [0, 1]) {
      m.setLayoutProperty(`shelf-${i}`, 'visibility', shelf && !calm && s.base !== 'blank' ? 'visible' : 'none');
      if (shelf) m.setPaintProperty(`shelf-${i}`, 'line-color', c('--map-shelf'));
    }
    for (const layer of ['world', 'sub']) {
      const field = (s.country ? 'sub' : 'world') === layer;
      const show = s.base !== 'blank' && (layer === 'world' || field);
      for (const part of ['fill', 'line', 'seam']) m.setLayoutProperty(`${layer}-${part}`, 'visibility', show ? 'visible' : 'none');
      if (!show) continue;
      const bright = field && s.country ? null : s.country ? [s.country] : s.base !== 'borders' ? null : s.members ?? null;
      const base: DataDrivenPropertyValueSpecification<string> = bright ? ['case', ['in', ['get', 'id'], ['literal', bright]], c('--map-land'), c('--map-land-alt')] : c('--map-land');
      const fill: DataDrivenPropertyValueSpecification<string> = field && s.pointer === 'pick' ? this.touchable(base) : base;
      m.setPaintProperty(`${layer}-fill`, 'fill-color', fill);
      m.setPaintProperty(`${layer}-seam`, 'line-color', fill);
      m.setPaintProperty(`${layer}-line`, 'line-color', s.base === 'uniform' || calm ? base : c('--map-border'));
    }
  }
  /** The same colours on the finer map, where the fills are part of the land instead of lying on top. */
  private paintDetail(): void {
    const s = this.scene, c = (p: Paint) => this.tone(p), plainLand = s?.base === 'uniform' || s?.base === 'calm';
    if (!s || !this.ready) return;
    this.detail.use(s.country);
    if (s.base === 'shape') return this.detail.setPaint(null);
    const id: ExpressionSpecification = ['get', s.flow ? 'part' : 'id'], among = (list: string[]): ExpressionSpecification => ['in', id, ['literal', list]];
    const own = s.country ? this.hits.sub.map((h) => h.id) : plainLand ? null : s.members ?? null;
    const plain: string | ExpressionSpecification = own ? ['case', among(own), c('--map-land'), c('--map-land-alt')] : c('--map-land');
    const base: string | ExpressionSpecification = s.base === 'blank' ? c('--map-sea')
      : s.pointer === 'pick' ? this.touchable(plain) : plain;
    const fills = new Map(this.tide.shown.map((f) => [f.id, c(f.color)]));
    const ofFill: ExpressionSpecification = ['any', ...['a', 'b'].map((k): ExpressionSpecification => ['in', ['get', k], ['literal', [...new Set([...fills.keys()].map((k) => k.split('/')[0]!))]]])];
    this.detail.setPaint({
      sea: c('--map-sea'),
      land: fills.size ? ['match', id, ...[...fills].flat(), base] as unknown as ExpressionSpecification : base,
      lines: plainLand ? (fills.size ? ['case', ofFill, c('--map-border'), c('--map-land')] : c('--map-land')) : c('--map-border'),
      only: s.base === 'blank' ? ofFill : null,
      shelf: s.base !== 'blank' && s.base !== 'calm' && getComputedStyle(this.root).getPropertyValue('--map-shelf').trim() ? c('--map-shelf') : null,
    });
  }

  private touchable(plain: string | ExpressionSpecification): ExpressionSpecification {
    return ['case', ['boolean', ['feature-state', 'press'], false], this.mix('--map-land', '--map-highlight', 0.55), ['boolean', ['feature-state', 'hover'], false], this.mix('--map-land', '--map-highlight', 0.22), plain];
  }
  /** In a calm scene sea and land step back to one pale and one grey tone of the design. */
  private tone(p: Paint): string {
    if (this.scene?.base !== 'calm' || !p.startsWith('--map-')) return this.color(p);
    const pale = 'mix(--map-sea,--surface,0.55)';
    return p === '--map-sea' ? this.color(pale) : p === '--map-land' || p === '--map-land-alt' ? this.mix(pale, '--text', 0.2) : this.color(p);
  }
  private rgb(p: Paint): number[] { return (this.color(p).match(/[\d.]+/g) ?? []).slice(0, 3).map(Number); }
  private mix(a: Paint, b: Paint, k: number): string {
    const x = this.rgb(a), y = this.rgb(b);
    return `rgba(${[0, 1, 2].map((i) => Math.round((x[i] ?? 0) * (1 - k) + (y[i] ?? 0) * k)).join(',')},1)`;
  }

  /** Theme changed: new colours on the same map, camera and pins. */
  private repaint(): void {
    if (!this.ready) return;
    this.colors.clear();
    const m = this.map, c = (p: Paint) => this.color(p);
    m.setPaintProperty('grid', 'line-color', c('--map-border'));
    const share = (p: Paint) => this.rgb(p).map((x) => x / 255) as [number, number, number];
    this.fan.color = share('--map-fan');
    this.fan.line = share('mix(--map-fan,--text,0.25)');
    const [dark, light] = this.shades();
    this.root.style.setProperty('--dark', cssPaint(dark));
    this.root.style.setProperty('--light', cssPaint(light));
    m.setPaintProperty('fills-line', 'line-color', c('--map-border'));
    for (const l of ['line-casing', 'line-casing-under']) m.setPaintProperty(l, 'line-color', c('--map-label')); // contrasts with the land in every design
    this.paintLand();
    m.setPaintProperty('flow-shine', 'fill-color', this.shine());
    this.tide.seen = '';
    this.runTide();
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

  /** When each line on the globe began to grow. */
  private grown = { frame: 0, born: new Map<string, number>() };
  private lit = { ids: new Set<string>(), timers: [] as number[] };

  private offGlobe(p: { x: number; y: number }): boolean {
    const c = this.map.project(this.map.getCenter());
    return Math.hypot(p.x - c.x, p.y - c.y) > this.discRadius();
  }
  private setThrow(): void { this.map.dragPan.enable(throwOf(this.discRadius(), Math.min(this.root.clientWidth, this.root.clientHeight))); }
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

  /** Whether all of it can be seen as the globe stands. */
  private inView(cam: Camera): boolean {
    if (!('points' in cam)) return true;
    const points = [...cam.points, ...(cam.lands ?? []).filter((l) => !l.far).flatMap((l) => this.landPoints(l.id, cam.points))];
    const i = this.insets(true), c = this.map.getCenter(), W = this.root.clientWidth, H = this.root.clientHeight;
    return points.every((at) => { const p = this.map.project(at); return ortho(at, [c.lng, c.lat])[2] > 0.25 && p.x > i.left && p.x < W - i.right && p.y > i.top && p.y < H - i.bottom; });
  }

  /** `again`: nothing happens if it is going there already. */
  private aim(cam: Camera, duration: number, again = false): void {
    const W = this.root.clientWidth, H = this.root.clientHeight;
    if (!W || !H) return;
    if (!again) { this.stopGlide(); this.map.stop(); } // a turn of the wheel eases out for 200 ms and would win over the flight
    const i = this.insets('points' in cam || 'shape' in cam || 'place' in cam), w = Math.max(120, W - i.left - i.right), h = Math.max(120, H - i.top - i.bottom);
    const own = 'shape' in cam ? cam.shape : 'place' in cam ? cam.place : null, shape = own === null ? null : this.features.get(own)?.geometry;
    if (shape === undefined) return; // comes with setGeo
    if ('points' in cam && cam.lands?.some((l) => !this.features.has(l.id.split('/')[0]!)) && !this.geo[this.scene?.country ? 'sub' : 'world'].features.length) return;
    const to = (v: View) => ({ ...v, padding: i, bearing: 0, pitch: 0 });
    // A card that shakes or wraps by a line is no reason to set off again.
    const same = (v: View) => {
      const was = this.goal, sides = Object.values(i), to = JSON.stringify([v.center.map((x) => x.toFixed(3)), v.zoom.toFixed(2)]);
      if (again && was.to === to && sides.every((x, k) => Math.abs(x - was.sides[k]!) < 24)) return true;
      this.goal = { to, sides };
      return false;
    };
    let v: View;
    if (shape && 'place' in cam) {
      const main = mainShape(shape);
      v = placeView(cam.at ? [...main.points, cam.at] : main.points, cam.at ? islandAt(shape, cam.at) : main.largest, w, h, H, cam.minHalf, cam.share, cam.more);
      v.zoom = Math.min(MAX_ZOOM, v.zoom);
      if (same(v)) return;
      const out = cam.more?.length ? null : this.wider(cam.place, v, w, h, H);
      if (out) {
        const slow = duration && !reduced(), first = cam.quick ? 200 : duration, then = cam.quick ? 300 : 300 + 60 * (v.zoom - out.zoom);
        if (slow) this.map.flyTo({ ...to(out), duration: first, curve: 1.2 }); else this.map.jumpTo(to(out));
        this.gliding = window.setTimeout(() => {
          this.stopGlide();
          if (reduced()) this.map.jumpTo(to(v)); else this.map.easeTo({ ...to(v), duration: then });
          this.gliding = window.setTimeout(() => this.stopGlide(), reduced() ? 0 : then);
        }, slow ? first : 350);
        return;
      }
    } else v = shape ? fitView(mainShape(shape).points, w, h, H, 0.0005, 0.78)
      : 'points' in cam ? this.fitLands(cam, w, h, H) : 'globe' in cam ? globeView(cam.globe, w, h, H) : 'region' in cam ? regionView(cam.region, w, h, H) : globeView([0, 0], w, h, H);
    if (!(shape && 'place' in cam) && same(v)) return;
    if (!duration || reduced()) this.map.jumpTo(to(v)); else this.map.flyTo({ ...to(v), duration, curve: 1.2 });
  }
  private fitLands(cam: Extract<Camera, { points: LngLat[] }>, w: number, h: number, H: number): View {
    const fit = (points: LngLat[]) => fitView(points, w, h, H, cam.minHalf, cam.share, cam.even), points = (l: { id: string }) => this.landPoints(l.id, cam.points);
    let all = [...cam.points, ...(cam.lands ?? []).filter((l) => !l.far).flatMap(points)], v = fit(all.length ? all : [[0, 0]]);
    const least = v.zoom - 0.5;
    for (const l of cam.lands ?? []) if (l.far) {
      const more = [...all, ...points(l)], wider = fit(more);
      if (wider.zoom >= least) { all = more; v = wider; }
    }
    return v;
  }
  /** What the view must hold of some land. Of a giant only its side towards the rest: Russia may matter for Smolensk alone. */
  private landPoints(id: string, rest: LngLat[]): LngLat[] {
    const shape = this.shapeOf(id)[0], all = shape ? mainShape(shape.geometry).points : [], some = all.filter((_, i) => i % Math.ceil(all.length / 60) === 0);
    if (spread(all) < 75 || !rest.length) return some;
    const near = (p: LngLat) => Math.max(...rest.map((r) => ortho(p, r)[2]));
    return [some.reduce((a, b) => (near(b) > near(a) ? b : a))];
  }
  /** What a name stands beside if that is not the whole country: a separate part, or of a tiny state the island in view. */
  private partBox(id: string, at: LngLat): Mark['box'] {
    const f = this.shapeOf(id)[0], part = id.includes('/'), t = this.territories.get(id);
    if (!f || (!part && (!t || t.areaKm2 > SMALL_KM2))) return;
    return (part ? mainShape(f.geometry).largest : islandAt(f.geometry, at)).reduce<[number, number, number, number]>(([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)], [180, 90, -180, -90]);
  }
  /** Where to write the name of some land: in its middle, else in the middle of what can be seen of it, or nowhere. */
  private spotFor(id: string, home: LngLat): LngLat | null {
    const frame = this.root.getBoundingClientRect(), blocked = this.obstacles(), { lng, lat } = this.map.getCenter(), country = id.split('/')[0]!;
    const free = (x: number, y: number) => x > 24 && y > 16 && x < frame.width - 24 && y < frame.height - 16 && !blocked.some((b) => x + frame.left > b.left && x + frame.left < b.right && y + frame.top > b.top && y + frame.top < b.bottom);
    const p = this.map.project(home);
    if (ortho(home, [lng, lat])[2] > 0.25 && free(p.x, p.y)) return home;
    const item = [...this.hits.world, ...this.hits.sub].find((h) => h.id === country), found: { x: number; y: number; at: LngLat }[] = [];
    if (!item) return null;
    for (let x = 30; x < frame.width; x += frame.width / 18) for (let y = 30; y < frame.height; y += frame.height / 14) {
      if (!free(x, y) || this.offGlobe({ x, y })) continue;
      const c = this.map.unproject([x, y]).wrap(), at: LngLat = [c.lng, c.lat];
      if (contains(item, at) && landmassOf(country, at) === id) found.push({ x, y, at });
    }
    const mx = found.reduce((n, f) => n + f.x, 0) / found.length, my = found.reduce((n, f) => n + f.y, 0) / found.length;
    return found.sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my))[0]?.at ?? null;
  }
  private goal = { to: '', sides: [] as number[] };
  private gliding = 0;
  private stopGlide(): void { clearTimeout(this.gliding); this.gliding = 0; }

  /**
   * Where the way to a close-up begins: far enough out to see a coast one knows, so that a small place is not just a shape in the sea.
   * Null when the close-up itself shows enough, or when the globe is there already.
   */
  private wider(id: string, v: View, w: number, h: number, H: number): View | null {
    const px = 1 / degPerPx(v.zoom, v.center[1]), x = w / 2 / px, y = h / 2 / px, half = Math.min(x, y), hole = Math.min(0.12, 2 * (this.territories.get(id) ? sizeDeg(this.territories.get(id)!) : 0)), flat = Math.cos(v.center[1] * Math.PI / 180);
    let nearest = Infinity, seen = false;
    for (const hit of [...this.hits.world, ...this.hits.sub]) if (hit.id !== id && hit.sizeDeg > KNOWN_DEG) for (const ring of hit.rings) for (const [lng, lat] of ring) {
      const dx = Math.abs(((lng - v.center[0] + 540) % 360) - 180) * flat, dy = Math.abs(lat - v.center[1]), d = Math.hypot(dx, dy);
      if (d < hole) continue; // the edge of the country around an enclave tells nothing
      if (d < nearest) nearest = d;
      if (dx < x * 0.9 && dy < y * 0.9) seen = true;
    }
    if (seen && half > 1.2) return null;
    const out = Math.min(25, Math.max(4, nearest * 1.2));
    if (half > out * 0.7) return null;
    const zoom = v.zoom - Math.log2(out / half), { lng, lat } = this.map.getCenter();
    const there = !this.first && ortho(v.center, [lng, lat])[2] > Math.cos(out * Math.PI / 180) && this.map.getZoom() > zoom - 0.3;
    return there ? null : { center: v.center, zoom: Math.max(zoom, globeView(v.center, w, h, H).zoom) };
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
        this.marks.set(m.id, cur = { marker, el, text, label: '', mark: m, json });
        if (m.kind === 'pin') this.drop(el); else pop(text, (m.after ? this.tide.until + 200 : this.tide.items.find((i) => m.id === `n-${i.id}`)?.at ?? 0) - performance.now());
      }
      cur.json = json;
      cur.mark = m;
      cur.box = m.box;
      cur.el.classList.add('gg-mark');
      cur.el.dataset.kind = m.kind;
      cur.el.style.setProperty('--mark', cssPaint(m.color ?? '--map-highlight'));
      cur.el.toggleAttribute('data-drag', !!m.drag);
      cur.el.toggleAttribute('data-scored', !!m.verdict);
      cur.el.toggleAttribute('data-perfect', m.verdict === 'perfect');
      if (m.verdict) { cur.el.style.setProperty('--power', String(POWER[m.verdict])); cur.el.style.setProperty('--ring', cssPaint(VERDICT_PAINT[m.verdict])); }
      cur.label = m.label ?? '';
      cur.km = m.km;
      this.writeLabel(cur);
      cur.marker.setDraggable(!!m.drag);
      const at = cur.marker.getLngLat();
      if (!m.of && (at.lng !== m.at[0] || at.lat !== m.at[1])) { cur.marker.setLngLat(m.at); if (m.kind === 'pin') this.drop(cur.el); }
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

  /** How far a place stretches from its middle on the screen. */
  private reach({ box, marker }: { box?: Mark['box']; marker: Marker }) {
    const { lng, lat } = marker.getLngLat(), o = this.map.project([lng, lat]), least = 8;
    const pts = (box ? bboxPoints(box) : []).map((p) => this.map.project(p));
    const far = (f: (p: { x: number; y: number }) => number) => Math.max(least, ...pts.map(f));
    return { left: far((p) => o.x - p.x), right: far((p) => p.x - o.x), above: far((p) => o.y - p.y), below: far((p) => p.y - o.y) };
  }

  /** Puts each label on the first side where it covers no other label or pin; the last resort is hiding plain names. */
  private placeLabels(): void {
    // The figure on the answer line gets its place first.
    const all = [...this.marks.values()].sort((a, b) => Number(!!b.mark.after) - Number(!!a.mark.after)), shape = (m: { el: HTMLElement }) => m.el.firstElementChild!.getBoundingClientRect();
    const frame = this.root.getBoundingClientRect(), blocked = this.obstacles();
    for (const m of all) if (m.mark.of) {
      const { of, instead, at } = m.mark, box = this.partBox(of, at), spot = this.spotFor(of, box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : at);
      m.box = box ?? m.mark.box;
      m.gone = !spot || (!!instead && this.marks.has(instead) && !this.marks.get(instead)!.gone);
      if (spot) m.marker.setLngLat(spot);
      if (m.gone) m.el.dataset.side = 'hidden';
    }
    const taken: { of?: typeof all[number]; rect: DOMRect }[] = all.filter((m) => m.el.dataset.kind !== 'label').map((m) => ({ of: m, rect: shape(m) }));
    // Names keep off the line that is the answer, if there is room.
    const way = this.scene?.lines?.find((l) => l.under)?.points, onWay = way ? Array.from({ length: 41 }, (_, i) => { const p = this.map.project(partOf(way, i / 40).at(-1) ?? way[0]!); return new DOMRect(p.x + frame.left - 5, p.y + frame.top - 5, 10, 10); }) : [];
    // And off the middle of the other places, or North Korea seems to be the name of South Korea.
    const places = all.filter((m) => m.box).map((m) => { const r = this.reach(m), o = this.map.project(m.marker.getLngLat()), k = 0.6; return { of: m, rect: new DOMRect(o.x + frame.left - r.left * k, o.y + frame.top - r.above * k, (r.left + r.right) * k, (r.above + r.below) * k) }; });
    const over = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const m of all) {
      if (!m.text.textContent || m.el.style.opacity === '0' || m.gone) continue;
      const plain = m.el.dataset.kind === 'label', reach = this.reach(m), text = fullRect(m.text);
      // Inside only where plenty of the place stays visible around the name.
      const inside = plain && reach.left + reach.right > text.width * 1.7 && reach.above + reach.below > text.height * 2.8;
      // The name of the city a direction starts from keeps off the direction.
      const f = m.el.dataset.kind === 'origin' && this.scene?.fan, ahead = f && this.map.project(destination(f.origin, f.bearing, 1500)).y < this.map.project(f.origin).y;
      // Beside a place that fills the screen the name would stand on another one.
      const sides = inside ? ['center', 'higher', 'lower', ...(['below', 'above', 'right', 'left'] as const).filter((s) => reach[s] < 140)] : f && !ahead ? ['above', 'left', 'right', 'below'] : ['below', 'above', 'right', 'left'];
      const place = (side: string) => {
        m.el.dataset.side = side;
        const level = side === 'center' ? 0 : side === 'higher' ? -30 : side === 'lower' ? 30 : null;
        if (level !== null) m.el.dataset.side = 'center';
        m.el.style.setProperty('--dy', `${level ?? 0}px`);
        m.el.style.setProperty('--off', plain && level === null ? `${reach[side as keyof typeof reach] - 9}px` : '0px');
        m.el.style.setProperty('--dx', '0px');
        const r = fullRect(m.text);
        if (side === 'left' || side === 'right') return r;
        // Slide along the edge, but never away from the place itself.
        const slide = Math.max(-r.width / 2, Math.min(r.width / 2, Math.max(frame.left + 4 - r.left, 0) - Math.max(r.right - frame.right + 4, 0)));
        if (!slide) return r;
        m.el.style.setProperty('--dx', `${slide}px`);
        return fullRect(m.text);
      };
      const seen = (r: DOMRect) => r.left >= frame.left && r.right <= frame.right && r.top >= frame.top && r.bottom <= frame.bottom && !blocked.some((b) => over(r, b));
      const free = (visible: boolean, clear = false) => sides.find((s) => { const r = place(s); return (!visible || seen(r)) && !taken.some((t) => t.of !== m && over(r, t.rect)) && !(clear && (onWay.some((w) => over(r, w)) || places.some((o) => o.of !== m && over(r, o.rect)))); });
      const side = free(true, true) ?? free(true) ?? (plain && !inside && reach.above + reach.below > 60 && seen(place('center')) ? 'center' : plain ? undefined : sides.find((s) => seen(place(s))) ?? free(false));
      const rect = place(side ?? (plain ? sides[0]! : 'below'));
      if (side || !plain) taken.push({ of: m, rect }); else m.el.dataset.side = 'hidden';
    }
  }
}

/** Where a label will stand, also while it is still popping up. */
const fullRect = (e: HTMLElement) => { const r = e.getBoundingClientRect(), w = e.offsetWidth || r.width, h = e.offsetHeight || r.height; return new DOMRect(r.x + (r.width - w) / 2, r.y + (r.height - h) / 2, w, h); };
const pop = (e: HTMLElement, delay = 0) => { if (!reduced()) e.animate?.([{ scale: 0.5, opacity: 0 }, { scale: 1.1, opacity: 1, offset: 0.6 }, { scale: 1 }], { duration: 320, easing: 'ease-out', delay: Math.max(0, delay), fill: 'backwards' }); };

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
