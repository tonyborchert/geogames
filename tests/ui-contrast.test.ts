import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

const TEXT: [string, string][] = [
  ...['bg', 'surface', 'surface-2'].flatMap((s): [string, string][] => [['text', s], ['muted', s]]),
  ['accent-text', 'accent'], ['accent-text', 'accent-hover'], ['good-text', 'good'], ['bad-text', 'bad'], ['warn-text', 'warn'], ['map-label', 'map-label-bg'],
];
const PARTS: [string, string][] = [
  ...['bg', 'surface'].flatMap((s): [string, string][] => [['line', s], ['accent', s], ['focus', s], ['good', s], ['bad', s]]),
  ['focus', 'surface-2'], ['path-start', 'map-sea'], ['path-end', 'map-sea'], ['map-highlight', 'map-land'], ['map-highlight', 'map-land-alt'], ['map-shape', 'map-sea'],
];
const TOKENS = `bg surface surface-2 line text muted accent accent-hover accent-text focus good bad warn good-text bad-text warn-text
  path-start path-end path-none map-space map-atmosphere map-sea map-land map-land-alt map-border map-highlight map-label map-label-bg`.split(/\s+/);

/** Seen side by side on the globe, so nobody may take one for the other: OKLab distance times 100. */
const APART: [string, string][] = [['good', 'path-start'], ['good', 'path-end'], ['good', 'path-none'], ['good', 'map-highlight'], ['good', 'bad'], ['path-start', 'path-end'], ['path-start', 'path-none'], ['path-end', 'path-none'], ['path-start', 'map-land'], ['path-end', 'map-land']];
const oklab = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
};
const apart = (a: string, b: string) => { const x = oklab(a), y = oklab(b); return 100 * Math.hypot(...x.map((v, i) => v - y[i]!)); };

test('no dashed or dotted line anywhere', () => {
  const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(css|tsx?)$/.test(f));
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((f) => /dash-?array|\b(border|outline)[\w-]*:[^;}]*\b(dashed|dotted)\b|setLineDash/i.test(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')))).toEqual([]);
});

test('gold can be written on', () => {
  const [gold, text] = ['gold', 'gold-text'].map((n) => new RegExp(`--${n}: (#[0-9a-f]{6})`).exec(css)![1]!);
  expect(ratio(gold!, text!)).toBeGreaterThan(7);
});

test('no chequered frame round the globe or the page', () => {
  const rules = ['designs.css', 'app.css'].flatMap((f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8').split('}'));
  expect(rules.filter((r) => (/\.(home|page|hero-globe|g-rim)\b/.test(r) && /repeating-/.test(r)))).toEqual([]);
});

for (const design of ['meridian', 'orbit', 'signpost', 'autobahn', 'trailhead', 'expedition', 'survey', 'nautical']) for (const mode of ['light', 'dark']) {
  test(`${design} ${mode} is complete and readable`, () => {
    const block = css.split(`[data-design='${design}'][data-mode='${mode}'] {`)[1]!.split('}')[0]!;
    const t = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
    t['map-shape'] ??= t['map-highlight']!;
    for (const name of TOKENS) expect(t[name], name).toBeTruthy();
    const weak = (pairs: [string, string][], min: number) => pairs.map(([a, b]) => [a, b, +ratio(t[a]!, t[b]!).toFixed(2)] as const).filter((x) => x[2] < min);
    expect(weak(TEXT, 4.5)).toEqual([]);
    expect(weak(PARTS, 3)).toEqual([]);
    expect(APART.map(([a, b]) => [a, b, +apart(t[a]!, t[b]!).toFixed(1)] as const).filter((x) => x[2] < 11)).toEqual([]);
  });
}
