import { read, write } from './store.ts';

export type DesignId = 'meridian' | 'orbit' | 'signpost' | 'autobahn' | 'trailhead' | 'expedition' | 'survey' | 'nautical';
export type Mode = 'light' | 'dark' | 'system';

export const DESIGNS: { id: DesignId; name: string; blurb: string }[] = [
  { id: 'meridian', name: 'Meridian', blurb: 'Modern and calm' },
  { id: 'orbit', name: 'Orbit', blurb: 'Playful and loud' },
  { id: 'signpost', name: 'Signpost', blurb: 'Road signs' },
  { id: 'autobahn', name: 'Autobahn', blurb: 'Motorway' },
  { id: 'trailhead', name: 'Trailhead', blurb: 'Park boards' },
  { id: 'expedition', name: 'Expedition', blurb: 'Printed atlas' },
  { id: 'survey', name: 'Survey', blurb: 'Contour map' },
  { id: 'nautical', name: 'Nautical', blurb: 'Sea chart' },
];
export const DESIGN_GROUPS: { name: string; ids: DesignId[] }[] = [
  { name: 'Modern', ids: ['meridian', 'orbit'] }, { name: 'Signs', ids: ['signpost', 'autobahn', 'trailhead'] }, { name: 'Atlas', ids: ['expedition', 'survey', 'nautical'] },
];

const FONTS: Record<DesignId, () => Promise<unknown>[]> = {
  meridian: () => [import('@fontsource-variable/geist/index.css'), import('@fontsource-variable/geist-mono/index.css')],
  signpost: () => [import('@fontsource-variable/overpass/index.css'), import('@fontsource-variable/overpass-mono/index.css')],
  autobahn: () => [import('@fontsource/barlow-condensed/600.css'), import('@fontsource/barlow/400.css'), import('@fontsource/barlow/600.css'), import('@fontsource/barlow/700.css')],
  trailhead: () => [import('@fontsource-variable/national-park/index.css')],
  survey: () => [import('@fontsource-variable/archivo/index.css')],
  nautical: () => [import('@fontsource-variable/source-serif-4/index.css'), import('@fontsource-variable/public-sans/index.css')],
  expedition: () => [import('@fontsource-variable/newsreader/index.css'), import('@fontsource-variable/instrument-sans/index.css')],
  orbit: () => [import('@fontsource-variable/bricolage-grotesque/index.css'), import('@fontsource-variable/onest/index.css')],
};
/** Only the active design's fonts are fetched; the picker asks for the rest when its previews are shown. */
export const loadFonts = (id: DesignId) => void Promise.all(FONTS[id]()).catch(() => { /* system fonts stay */ });

const dark = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const listeners = new Set<() => void>();
let design = read<DesignId>('design', 'meridian', (v) => DESIGNS.some((d) => d.id === v));
let mode = read<Mode>('mode', 'system', (v) => v === 'light' || v === 'dark' || v === 'system');

export const getDesign = () => design;
export const getMode = () => mode;
export const resolvedMode = (): 'light' | 'dark' => (mode === 'system' ? (dark?.matches ? 'dark' : 'light') : mode);

export function applyDesign(): void {
  const root = document.documentElement;
  if (root.dataset.design !== design) root.dataset.design = design;
  if (root.dataset.mode !== resolvedMode()) root.dataset.mode = resolvedMode();
  const theme = document.querySelector('meta[name=theme-color]');
  theme?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
  loadFonts(design);
  listeners.forEach((f) => f());
}
export function setDesign(id: DesignId): void { design = id; write('design', id); applyDesign(); }
export function setMode(m: Mode): void { mode = m; write('mode', m); applyDesign(); }
export function subscribeDesign(f: () => void): () => void { listeners.add(f); return () => listeners.delete(f); }

dark?.addEventListener('change', () => { if (mode === 'system') applyDesign(); });
applyDesign();
