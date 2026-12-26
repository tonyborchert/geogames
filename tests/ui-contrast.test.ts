import { readFileSync } from 'node:fs';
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

test('no dashed frame round the globe or the page', () => {
  const rules = ['designs.css', 'app.css'].flatMap((f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8').split('}'));
  expect(rules.filter((r) => /stroke-dasharray|\b(dashed|dotted)\b/.test(r) || (/\.(home|page|hero-globe|g-rim)\b/.test(r) && /repeating-/.test(r)))).toEqual([]);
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
  });
}
