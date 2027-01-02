// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { GameData } from '@shared/data';
import type { AnswerResult, City, LngLat, MinigameId, Question, Reveal, SessionView, Territory } from '@shared/types';
import { DEFAULT_CONFIG } from '@shared/config';

// A map without WebGL that records what the real Globe class does to it.
const maps = vi.hoisted(() => [] as { handlers: Record<string, ((e?: unknown) => void)[]>; paint: Record<string, unknown>; removed: boolean; fire(t: string, e?: unknown): void; markers: number }[]);
vi.mock('../src/map/engine.ts', () => {
  const handler = () => ({ on: true, disableRotation() {}, enable() { this.on = true; }, disable() { this.on = false; } });
  class FakeMap {
    handlers: Record<string, ((e?: unknown) => void)[]> = {}; paint: Record<string, unknown> = {}; removed = false; markers = 0;
    touchZoomRotate = handler(); keyboard = handler(); dragPan = handler(); scrollZoom = { ...handler(), setWheelZoomRate() {}, setZoomRate() {} };
    getMaxZoom() { return 12; } setMaxZoom() {}
    canvas = document.createElement('canvas');
    constructor() { maps.push(this); }
    on(t: string, f: () => void) { (this.handlers[t] ??= []).push(f); return this; }
    off(t: string, f: () => void) { this.handlers[t] = (this.handlers[t] ?? []).filter((x) => x !== f); return this; }
    data: Record<string, { features: { properties: Record<string, unknown>; geometry: { coordinates: unknown[] } }[] }> = {};
    fire(t: string, e?: unknown) { this.handlers[t]?.forEach((f) => f(e)); }
    remove() { this.removed = true; }
    addControl() {} addLayer() {} layout: Record<string, unknown> = {}; setLayoutProperty(l: string, p: string, v: unknown) { this.layout[`${l}.${p}`] = v; } setFilter() {} setFeatureState() {} jumpTo() {} flyTo() {}
    easeTo() {}
    setPaintProperty(l: string, p: string, v: unknown) { this.paint[`${l}.${p}`] = v; }
    getSource(id: string) { return { setData: (d: never) => { this.data[id] = d; } }; }
    getCanvas() { return this.canvas; }
    getZoom() { return 2; }
    center = { lng: 0, lat: 0 }; sourcesReady = true;
    getCenter() { const c = { ...this.center }; return { ...c, wrap: () => c }; }
    unproject() { return this.getCenter(); }
    panBy([x, y]: [number, number]) { this.center = { lng: this.center.lng + x / 10, lat: this.center.lat - y / 20 }; }
    isSourceLoaded() { return this.sourcesReady; } triggerRepaint() {}
    project() { return { x: 0, y: 0 }; }
    queryRenderedFeatures() { return []; }
  }
  class Marker {
    at = { lng: 0, lat: 0 }; el: HTMLElement;
    constructor(o: { element: HTMLElement }) { this.el = o.element; }
    setLngLat([lng, lat]: LngLat) { this.at = { lng, lat }; return this; }
    getLngLat() { return this.at; }
    addTo() { document.querySelector('.gg-globe')!.append(this.el); return this; }
    remove() { this.el.remove(); return this; }
    setDraggable() {} on() {}
  }
  return { Map: FakeMap, Marker, AttributionControl: class {}, NavigationControl: class {} };
});
const { MinigameStage } = await import('../src/minigames/Stage.tsx');
const { startAt } = await import('../src/minigames/kit.tsx');

const land = (id: string, name: string, x: number): Territory => ({ id, kind: 'country', name, aliases: [], tier: 1, regions: ['world'], center: [x, 5], bbox: [x - 5, 0, x + 5, 10], areaKm2: 1e6, neighbors: [], stats: {} });
const countries = [land('AAA', 'Aland', 5), land('BBB', 'Bland', 15), land('CCC', 'Cland', 25)];
countries[0]!.neighbors = ['BBB']; countries[1]!.neighbors = ['AAA', 'CCC']; countries[2]!.neighbors = ['BBB'];
const world = { regions: [{ id: 'world', name: 'World', kind: 'world', unit: 'country', unitPlural: 'countries', center: [0, 0], zoom: 1 }], statDefs: [], countries };
const geo = { type: 'FeatureCollection', features: countries.map((t) => ({ type: 'Feature', id: t.id, properties: {}, geometry: { type: 'Polygon', coordinates: [[[t.bbox[0], 0], [t.bbox[2], 0], [t.bbox[2], 10], [t.bbox[0], 10], [t.bbox[0], 0]]] } })) };
const cityList: City[] = [['big', 'Berna', [60, 6], 9e6], ['small', 'Bern', [40, 5.2], 2e5], ['twin', 'Bern', [50, 12], 3e5], ['far', 'Bern', [55, 60], 1e5], ['near', 'Closeby', [4, 4], 1e6], ['um', 'Zürich', [45, 5], 4e5]].map(([id, name, at, pop]) => ({ id, name, aliases: [], at, pop, country: 'AAA', capitalOf: [] }) as never);
const data = { world: async () => world, geo: async () => geo, cities: async () => cityList, land: async () => ({ points: [], pieces: {} }) } as unknown as GameData;

const player = (id: string, answered = false) => ({ id, name: id, color: '#ffc629', connected: true, score: 0, correct: 0, answered, ready: false, wins: 0 });
const viewOf = (question: Question, over: Partial<SessionView> = {}): SessionView => ({ config: { ...DEFAULT_CONFIG, regions: ['world'] }, phase: 'question', round: 1, totalRounds: 10, question, msLeft: 9000, players: [player('me'), player('other')], streak: 0, bestStreak: 0, ...over });
const typed = (id: string): Question => ({ id, regionId: 'world', game: 'territory-name', territoryId: 'AAA', answerMode: 'type' });
const pin = (id: string): Question => ({ id, regionId: 'world', game: 'city-locate', cityName: 'X', territoryName: 'Aland', isCapital: true });

const submit = vi.fn();
const stage = (v: SessionView, me = 'me', key?: string) => <StrictMode><MinigameStage key={key} view={v} meId={me} data={data} onSubmit={submit} /></StrictMode>;
const settle = () => act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const live = () => maps.filter((m) => !m.removed);
async function mount(v: SessionView) { const r = render(stage(v)); await settle(); act(() => live()[0]!.fire('load')); await settle(); return r; }
let clicks = 0; // apart from each other, or they would be double clicks
const clickMap = (lng: number, lat: number) => act(() => live()[0]!.fire('click', { lngLat: { lng, lat }, point: { x: (clicks++ % 5) * 40, y: 0 }, originalEvent: { pointerType: 'mouse', detail: 1 } }));

beforeEach(() => {
  submit.mockClear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup); // the idle map carries over to the next test, as it does between questions

const marks = () => [...document.querySelectorAll<HTMLElement>('.gg-mark:not(.gg-ghost)')];
const drawn = (source: string) => (live()[0] as unknown as { data: Record<string, { features: { properties: Record<string, unknown> }[] }> }).data[source]?.features ?? [];
const box = () => screen.getByRole<HTMLInputElement>('textbox');
describe('MinigameStage state', () => {
  it('keeps typed text through view updates and clears it on the next question', async () => {
    const r = await mount(viewOf(typed('q1')));
    expect(document.activeElement).toBe(box());
    fireEvent.change(box(), { target: { value: 'Ala' } });
    r.rerender(stage(viewOf(typed('q1'), { players: [player('me'), player('other', true)], msLeft: 5000 })));
    expect(box().value).toBe('Ala');
    r.rerender(stage(viewOf(typed('q2'))));
    await settle();
    expect(box().value).toBe('');
  });
  it('submits once with Enter, then locks and says who is missing', async () => {
    await mount(viewOf(typed('q1')));
    fireEvent.change(box(), { target: { value: ' Aland ' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith({ type: 'text', text: 'Aland' });
    expect(box().readOnly).toBe(true);
    expect(screen.getByText('Waiting for other')).toBeTruthy();
  });
  it('places, moves and confirms a pin, which survives view updates and a design switch', async () => {
    const r = await mount(viewOf(pin('q1')));
    document.documentElement.style.setProperty('--map-sea', 'red');
    clickMap(3, 4); clickMap(7, 8);
    expect(marks()).toHaveLength(1);
    r.rerender(stage(viewOf(pin('q1'), { msLeft: 1 })));
    const before = live()[0]!, count = maps.length;
    document.documentElement.style.setProperty('--map-sea', 'blue');
    await act(async () => { document.documentElement.dataset.design = 'orbit'; document.documentElement.dataset.mode = 'dark'; await Promise.resolve(); });
    expect(before.paint['sea.background-color']).toBe('blue');
    expect(maps).toHaveLength(count);
    expect(before.removed).toBe(false);
    expect(marks()).toHaveLength(1);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(submit).toHaveBeenCalledWith({ type: 'point', at: [7, 8] });
    clickMap(1, 1);
    expect(submit).toHaveBeenCalledOnce();
  });
  it('submits the clicked territory and ignores open water', async () => {
    await mount(viewOf({ id: 'q1', regionId: 'world', game: 'territory-click', name: 'Bland', borders: false }));
    clickMap(-60, 5);
    expect(submit).not.toHaveBeenCalled();
    expect(document.querySelector('.gg-note')).toBeNull(); // the globe has said it
    clickMap(16, 5);
    expect(submit).toHaveBeenCalledWith({ type: 'territory', id: 'BBB' });
  });
  it('picks with arrow keys and Enter, and moves a pin before confirming it', async () => {
    const key = (k: string) => fireEvent.keyDown(document.body, { key: k });
    const cross = () => !document.querySelector<HTMLElement>('.gg-ring')!.hidden;
    const r = await mount(viewOf({ id: 'q1', regionId: 'world', game: 'territory-click', name: 'Bland', borders: true }));
    const map = live()[0] as unknown as { center: { lng: number; lat: number }; canvas: HTMLElement };
    map.center = { lng: 6, lat: 0 };
    expect(cross()).toBe(false);
    key('ArrowRight'); map.canvas.blur();
    expect(cross()).toBe(true);
    key('ArrowUp'); map.canvas.blur();
    key('Enter');
    expect(submit).toHaveBeenLastCalledWith({ type: 'territory', id: 'BBB' });
    r.rerender(stage(viewOf(pin('q2'))));
    await settle();
    key('Enter');
    expect(marks()).toHaveLength(1);
    key('ArrowRight'); map.canvas.blur();
    key('Enter');
    expect(submit).toHaveBeenCalledOnce();
    key('Enter');
    expect(submit).toHaveBeenLastCalledWith({ type: 'point', at: [26, 5] });
    act(() => { document.querySelector('.gg-globe')!.dispatchEvent(new Event('pointerdown')); });
    expect(cross()).toBe(false);
    map.center = { lng: 0, lat: 0 };
  });
  it('starts at a side of the world that has nothing to do with the answer', () => {
    const spots = Array.from({ length: 400 }, (_, i) => startAt(`${i % 9}-${(i * 7919).toString(36)}`));
    expect(startAt('3-abc')).toEqual(startAt('3-abc'));
    expect(spots.every(([x, y]) => x >= -115 && x < 150 && y >= -20 && y < 45)).toBe(true); // never the open Pacific
    for (const from of [-115, -50, 15, 80]) expect(spots.filter(([x]) => x >= from && x < from + 65).length).toBeGreaterThan(70);
    expect(new Set(spots.map(String)).size).toBe(400);
  });
  it('tells once when the first map is on the screen', async () => {
    const drawn = vi.fn(), el = (v: SessionView) => <MinigameStage view={v} meId="me" data={data} onSubmit={submit} onDrawn={drawn} />;
    const r = render(el(viewOf(typed('q1'))));
    await settle();
    const map = live()[0]! as unknown as { sourcesReady: boolean; fire(t: string): void };
    map.sourcesReady = false;
    act(() => { map.fire('load'); map.fire('render'); });
    expect(drawn).not.toHaveBeenCalled();
    map.sourcesReady = true;
    act(() => { map.fire('render'); map.fire('render'); });
    r.rerender(el(viewOf(typed('q2'))));
    await settle();
    act(() => map.fire('render'));
    expect(drawn).toHaveBeenCalledOnce();
  });
  it('sends what is entered just before time runs out, once', async () => {
    const r = await mount(viewOf(typed('d1'), { msLeft: 900 }));
    fireEvent.change(box(), { target: { value: 'Bla' } });
    expect(submit).not.toHaveBeenCalled();
    await act(() => new Promise((f) => setTimeout(f, 700)));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith({ type: 'text', text: 'Bla' });
    r.rerender(stage(viewOf(typed('d2'), { msLeft: 700 })));
    await act(() => new Promise((f) => setTimeout(f, 500)));
    expect(submit).toHaveBeenCalledOnce(); // nothing entered, nothing sent
  });
  it('counts survival energy as time, and stands still while paused', async () => {
    const energy = { value: 2, max: 100, drainPerSec: 2, lastDelta: 0, boost: { factor: 1, coolPerSec: 0 } }; // one second left
    const v = viewOf(pin('e1'), { msLeft: 60000, energy });
    const paused = (on: boolean) => <StrictMode><MinigameStage view={v} meId="me" data={data} onSubmit={submit} paused={on} /></StrictMode>;
    const r = render(paused(true));
    await settle(); act(() => live()[0]!.fire('load')); await settle();
    clickMap(3, 4);
    await act(() => new Promise((f) => setTimeout(f, 700)));
    expect(submit).not.toHaveBeenCalled();
    r.rerender(paused(false));
    await act(() => new Promise((f) => setTimeout(f, 200)));
    expect(submit).toHaveBeenCalledExactlyOnceWith({ type: 'point', at: [3, 4] });
  });
  it('sends each player’s own draft in pass and play', async () => {
    const r = await mount(viewOf(typed('h1'), { msLeft: 800 }));
    fireEvent.change(box(), { target: { value: 'one' } });
    await act(() => new Promise((f) => setTimeout(f, 400)));
    expect(submit.mock.calls).toEqual([[{ type: 'text', text: 'one' }]]);
    r.rerender(stage(viewOf(typed('h1'), { msLeft: 800, players: [player('me', true), player('other')] }), 'other'));
    await settle();
    expect(box().value).toBe('');
    fireEvent.change(box(), { target: { value: 'two' } });
    await act(() => new Promise((f) => setTimeout(f, 400)));
    expect(submit.mock.calls).toEqual([[{ type: 'text', text: 'one' }], [{ type: 'text', text: 'two' }]]);
  });
  it('shows points in versus and quotes a wrong answer', async () => {
    const res = (score: number, text: string, correct: boolean) => ({ answer: { type: 'text' as const, text }, score, correct, detail: correct ? 'Aland' : `“${text}”` });
    await mount(viewOf(typed('v1'), { config: { ...DEFAULT_CONFIG, mode: 'versus', regions: ['world'] }, phase: 'reveal', reveal: { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: { me: res(0, 'Osaka', false), other: res(0.8, 'Aland', true) } } }));
    expect(screen.getByText('Osaka').tagName).toBe('S');
    expect(screen.getByText('+800')).toBeTruthy();
  });
  it('shows an outline alone and still, and puts it back among its neighbours on reveal', async () => {
    const q: Question = { id: 'o1', regionId: 'world', game: 'outline-name', territoryId: 'AAA', answerMode: 'type' };
    const r = await mount(viewOf(q)), map = live()[0]! as unknown as { paint: Record<string, unknown>; dragPan: { on: boolean }; scrollZoom: { on: boolean } };
    expect(screen.queryByText(/Aland/)).toBeNull();
    for (const p of ['world-fill.fill-opacity', 'world-line.line-opacity', 'grid.line-opacity']) expect(map.paint[p]).toBe(0);
    expect([map.dragPan.on, map.scrollZoom.on]).toEqual([false, false]);
    r.rerender(stage(viewOf(q, { phase: 'reveal', reveal: { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: {} } })));
    await settle();
    expect(screen.getAllByText('Aland').length).toBeGreaterThan(0);
    expect(map.paint['world-fill.fill-opacity']).toBe(1);
    expect([map.dragPan.on, map.scrollZoom.on]).toEqual([true, true]);
  });
  describe('survival', () => {
    const config = { ...DEFAULT_CONFIG, mode: 'survival' as const, regions: ['world'] };
    const energy = { value: 80, max: 100, drainPerSec: 2, lastDelta: 0, boost: { factor: 1, coolPerSec: 0 } };
    const run = (q: Question, over: Partial<SessionView> = {}) => viewOf(q, { config, energy, msLeft: null, players: [player('me')], ...over });
    const choice = (id: string): Question => ({ id, regionId: 'world', game: 'territory-name', territoryId: 'AAA', answerMode: 'choice', choices: countries.map((t) => ({ id: t.id, label: t.name })) });
    const wait = (ms: number) => act(() => new Promise((f) => setTimeout(f, ms)));
    it('shows the solution between two questions and leaves nothing of it behind', async () => {
      const find = (id: string): Question => ({ id, regionId: 'world', game: 'territory-click', name: 'Bland', borders: true });
      const r = await mount(run(find('s1')));
      clickMap(6, 5);
      expect(submit).toHaveBeenCalledWith({ type: 'territory', id: 'AAA' });
      r.rerender(stage(run(find('s1'), { phase: 'reveal', reveal: { solution: { type: 'territory', id: 'BBB', name: 'Bland' }, results: { me: { answer: { type: 'territory', id: 'AAA' }, score: 0, correct: false, detail: 'That is Aland' } } } })));
      expect(marks().map((m) => m.textContent)).toEqual(['Bland', 'Aland']);
      expect(document.querySelector('.gg-card')!.getAttribute('data-verdict')).toBe('miss');
      r.rerender(stage(run(find('s2'), { phase: 'loading', question: undefined })));
      expect([...marks(), ...document.querySelectorAll('.gg-card')]).toHaveLength(0);
      r.rerender(stage(run(typed('s2'))));
      expect(document.activeElement).toBe(box());
      expect(box().value).toBe('');
    });
    it('sends the draft on energy alone', async () => {
      await mount(run(typed('s1'), { energy: { ...energy, value: 1.6 } }));
      fireEvent.change(box(), { target: { value: 'Bla' } });
      await wait(400);
      expect(submit).toHaveBeenCalledExactlyOnceWith({ type: 'text', text: 'Bla' });
    });
  });
  it('opens any solved question straight in its reveal, in any order', async () => {
    const at: LngLat = [3, 4], stat = { id: 'area', label: 'Area', unit: 'km²', decimals: 0, source: 'X' } as never;
    const solved: [Question, SessionView['reveal'], string][] = [
      [{ id: 'r1', regionId: 'world', game: 'streetview', at, pano: 'p' }, { solution: { type: 'point', at, label: 'Aland' }, results: {} }, 'Aland'],
      [{ id: 'r2', regionId: 'world', game: 'stat-match', stats: [stat], rows: [{ rowId: 'a', values: [1] }], options: [{ id: 'AAA', label: 'Aland' }] }, { solution: { type: 'match', assign: { a: 'AAA' } }, results: {} }, 'Aland'],
      [{ id: 'r3', regionId: 'world', game: 'outline-name', territoryId: 'BBB', answerMode: 'type' }, { solution: { type: 'territory', id: 'BBB', name: 'Bland' }, results: {} }, 'Bland'],
      [{ id: 'r4', regionId: 'world', game: 'flag-name', flag: 'flags/AAA.svg', answerMode: 'map' }, { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: {} }, 'Aland'],
      [{ id: 'r5', regionId: 'world', game: 'country-path', from: 'AAA', to: 'CCC', optimal: 1 }, { solution: { type: 'path', ids: ['AAA', 'BBB', 'CCC'] }, results: {} }, 'Cland'],
      [{ id: 'r6', regionId: 'world', game: 'line-city', originName: 'O', origin: at, bearing: 90, lengthKm: 5000, minKmFromOrigin: 300, halfAngle: 45 }, { solution: { type: 'line', example: { name: 'Port', at: [40, 4], offLineKm: 0 } }, results: {} }, 'Port'],
      [{ id: 'r7', regionId: 'world', game: 'stat-guess', territoryId: 'AAA', territoryName: 'Aland', stat }, { solution: { type: 'number', value: 5 }, results: {} }, '5'],
      [{ id: 'r8', regionId: 'world', game: 'territory-click', name: 'Bland', borders: false }, { solution: { type: 'territory', id: 'BBB', name: 'Bland' }, results: {} }, 'Bland'],
      [{ id: 'r9', regionId: 'world', game: 'capital-name', at, territoryName: 'Aland', answerMode: 'type' }, { solution: { type: 'city', id: 'c', name: 'Port', at }, results: {} }, 'Port'],
      [{ id: 'r10', regionId: 'world', game: 'city-path', from: { name: 'P', at, country: 'AAA' }, to: { name: 'Q', at: [25, 5], country: 'CCC' } }, { solution: { type: 'path', ids: ['BBB'], lengthKm: 9 }, results: {} }, 'Bland'],
      [pin('r11'), { solution: { type: 'point', at }, results: {} }, 'X, Aland'],
      [{ ...typed('r12') }, { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: {} }, 'Aland'],
    ];
    const view = (i: number) => viewOf(solved[i]![0], { config: { ...DEFAULT_CONFIG, mode: 'survival', regions: ['world'] }, phase: 'reveal', msLeft: null, reveal: solved[i]![1] });
    const r = await mount(view(0));
    for (const i of [0, 5, 2, 1, 11, 9, 3, 2, 7, 4, 0, 8, 10, 6]) {
      r.rerender(stage(view(i)));
      await settle();
      expect(document.querySelector('.gg-stage')!.getAttribute('data-layout')).toBe('full');
      expect(document.querySelector('.gg-card')!.textContent + marks().map((m) => m.textContent).join()).toContain(solved[i]![2]);
      expect(document.querySelector('input')).toBeNull();
    }
    expect(submit).not.toHaveBeenCalled();
  });
  it('submits a country path by itself as soon as both ends are joined', async () => {
    await mount(viewOf({ id: 'q1', regionId: 'world', game: 'country-path', from: 'AAA', to: 'CCC', optimal: 1 }));
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'b' } });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(input, { target: { value: 'bl' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(submit).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledWith({ type: 'path', ids: ['BBB'] });
  });
  describe('typing', () => {
    const line = (id: string): Question => ({ id, regionId: 'world', game: 'line-city', originName: 'Origo', origin: [3, 4], bearing: 90, lengthKm: 10007, minKmFromOrigin: 500, halfAngle: 45 });
    const type = (value: string) => { const i = screen.getByRole<HTMLInputElement>('combobox'); fireEvent.change(i, { target: { value } }); return i; };
    const enter = (i: HTMLElement, more = {}) => fireEvent.keyDown(i, { key: 'Enter', ...more });
    const first = () => document.querySelector('[role=option][aria-selected=true]')?.textContent;

    it('takes the marked city with one Enter: the exact name, the better known one, and of equals the one nearer to the line', async () => {
      await mount(viewOf(line('l1')));
      const i = type('bern');
      expect([...document.querySelectorAll('[role=option] span')].map((e) => e.textContent)).toEqual(['Bern', 'Bern', 'Bern', 'Berna']);
      expect(first()).toContain('Bern');
      enter(i);
      expect(submit).toHaveBeenCalledExactlyOnceWith({ type: 'city', id: 'small' }); // 200,000 people right on the line beat 300,000 beside it
    });
    it('takes a suggestion with one tap, and any spelling', async () => {
      await mount(viewOf(line('l2')));
      type('zurich');
      fireEvent.click(screen.getByRole('option'));
      expect(submit).toHaveBeenCalledExactlyOnceWith({ type: 'city', id: 'um' });
    });
    it('sends nothing for a composing, held or empty Enter, an unknown name, or a city too close', async () => {
      await mount(viewOf(line('l3')));
      const i = type('bern');
      enter(i, { isComposing: true }); enter(i, { keyCode: 229 }); enter(i, { repeat: true });
      enter(type('xqzw')); enter(type(''));
      enter(type('closeby'));
      expect(submit).not.toHaveBeenCalled();
      expect(i.value).toBe('closeby');
      expect(drawn('lines').length).toBeGreaterThan(0); // the ring round the start says why
    });
    it('lets the arrow keys choose, and nothing else', async () => {
      await mount(viewOf(line('l4')));
      const i = type('bern');
      fireEvent.pointerMove(screen.getAllByRole('option')[2]!);
      expect(screen.getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true');
      for (let n = 0; n < 3; n++) fireEvent.keyDown(i, { key: 'ArrowDown' });
      enter(i);
      expect(submit).toHaveBeenCalledExactlyOnceWith({ type: 'city', id: 'big' });
    });
    it('does not carry a second Enter into the next question', async () => {
      const r = await mount(viewOf(line('l5')));
      enter(type('bern'));
      r.rerender(stage(viewOf(line('l6'))));
      await settle();
      enter(screen.getByRole('combobox')); enter(screen.getByRole('combobox'), { repeat: true });
      expect(submit).toHaveBeenCalledOnce();
    });
    it('keeps a word that names nothing, in the fields without suggestions too', async () => {
      for (const q of [typed('n1'), { id: 'n2', regionId: 'world', game: 'capital-name', at: [3, 4], territoryName: 'Aland', answerMode: 'type' } as Question]) {
        const r = await mount(viewOf(q));
        await settle();
        fireEvent.change(box(), { target: { value: 'xqzw' } });
        enter(box()); enter(box(), { isComposing: true });
        expect(submit).not.toHaveBeenCalled();
        expect(box().value).toBe('xqzw');
        r.unmount();
      }
    });
  });

  describe('Border hop and Short trip', () => {
    const at: LngLat = [3, 4], to: LngLat = [25, 5], way: LngLat[] = [at, [15, 5], to];
    const games: Question[] = [{ id: 'b', regionId: 'world', game: 'country-path', from: 'AAA', to: 'CCC', optimal: 1 }, { id: 'c', regionId: 'world', game: 'city-path', from: { name: 'P', at, country: 'AAA' }, to: { name: 'Q', at: to, country: 'CCC' } }];
    const ids = () => [...new Set(['fills', 'flow', 'world'].flatMap((s) => (s === 'world' ? [] : drawn(s))).map((f) => f.properties.id))].sort();
    it.each(games)('shows nothing but the ends and what was named: $game', async (q) => {
      await mount(viewOf({ ...q, id: `${q.id}1` }));
      expect(ids()).toEqual(['AAA', 'CCC']);
      expect(drawn('lines')).toHaveLength(0);
      expect(document.body.textContent).not.toMatch(/Bland|\d (country|countries)/);
      expect((live()[0] as unknown as { layout: Record<string, unknown> }).layout['world-fill.visibility']).toBe('none');
    });
    const skip: AnswerResult = { answer: { type: 'skip' }, score: 0, correct: false, verdict: 'miss', detail: 'No answer' };
    const path = (list: string[], score: number, line?: LngLat[]): AnswerResult => ({ answer: { type: 'path', ids: list }, score, correct: score >= 0.5, verdict: score >= 0.9 ? 'perfect' : score > 0.1 ? 'fair' : 'miss', detail: '9 km, best is 9 km', line });
    it.each([['solved', path(['BBB'], 1, way)], ['a longer way', path(['BBB'], 0.4, [at, [15, 9], to])], ['wrong', path([], 0)], ['given up', skip], ['no time left', undefined]] as const)('always draws the shortest way: %s', async (_, mine) => {
      const reveal: Reveal = { solution: { type: 'path', ids: ['BBB'], lengthKm: 2445, line: way }, results: mine ? { me: mine } : {} };
      const r = await mount(viewOf({ ...games[1]!, id: 'c2' }, { players: [player('me')] }));
      r.rerender(stage(viewOf({ ...games[1]!, id: 'c2' }, { phase: 'reveal', players: [player('me', true)], reveal })));
      await act(() => new Promise((f) => setTimeout(f, 1100)));
      const best = drawn('lines').find((l) => l.properties.under) as unknown as { geometry: { coordinates: LngLat[][] } };
      expect(best.geometry.coordinates.flat().at(-1)).toEqual(to);
      expect(ids()).toEqual(['AAA', 'BBB', 'CCC']);
      expect(marks().map((m) => m.textContent)).toEqual(expect.arrayContaining(['Bland', '2,445 km']));
    });
  });

  it('links the separate parts of a country one by one, and counts no way through land that does not touch', async () => {
    const real: [string, string, string[], number][] = [['DEU', 'Germany', ['POL'], 10], ['POL', 'Poland', ['DEU', 'BLR', 'RUS'], 18], ['BLR', 'Belarus', ['POL', 'RUS'], 28], ['RUS', 'Russia', ['POL', 'BLR', 'KAZ'], 45], ['KAZ', 'Kazakhstan', ['RUS'], 65]];
    const square = (x: number, y: number, r: number) => [[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]]];
    const lands = real.map(([id, name, neighbors, x]) => ({ ...land(id, name, x), center: [x, 52] as LngLat, bbox: [x - 3, 49, x + 3, 55] as Territory['bbox'], neighbors }));
    const shapes = { type: 'FeatureCollection', features: real.map(([id, , , x]) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'MultiPolygon', coordinates: [square(x, 52, 3), ...(id === 'RUS' ? [square(21, 54.7, 0.3)] : [])] } })) };
    const own = { ...data, world: async () => ({ ...world, countries: lands }), geo: async () => shapes, cities: async () => [], land: async () => ({ points: [], pieces: {} }) } as unknown as GameData;
    const q: Question = { id: 'parts', regionId: 'world', game: 'country-path', from: 'DEU', to: 'KAZ', optimal: 3 };
    const stageOf = (view: ReturnType<typeof viewOf>) => <MinigameStage view={view} meId="me" data={own} onSubmit={submit} />, r = render(stageOf(viewOf(q)));
    await settle(); act(() => live()[0]!.fire('load')); await settle();
    const name = async (text: string) => { const i = screen.getByRole<HTMLInputElement>('combobox'); fireEvent.change(i, { target: { value: text } }); fireEvent.keyDown(i, { key: 'Enter' }); await act(() => new Promise((f) => setTimeout(f, 700))); };
    const colours = () => Object.fromEntries((live()[0] as unknown as { scene?: unknown }) && (document.querySelector('.gg-globe') as unknown as { geoGlobe: { scene: { fills: { id: string; color: string }[] } } }).geoGlobe.scene.fills.map((f) => [f.id, f.color]));
    await name('Poland'); await name('Russia');
    expect(colours()).toMatchObject({ POL: '--path-start', 'RUS/1': '--path-start', RUS: '--path-end', KAZ: '--path-end' });
    expect(submit).not.toHaveBeenCalled(); // Poland, Russia, Kazakhstan is no way
    expect(drawn('fills').filter((f) => String(f.properties.id).startsWith('RUS')).map((f) => (f as unknown as { geometry: { coordinates: unknown[] } }).geometry.coordinates.length)).toEqual([1, 1]);
    await name('Belarus');
    expect(submit).toHaveBeenCalledExactlyOnceWith({ type: 'path', ids: ['POL', 'RUS', 'BLR'] });
    // With the solution, a part of an end that lies on the way keeps the colour of its country: nobody goes through it.
    const q2: Question = { id: 'parts2', regionId: 'world', game: 'country-path', from: 'DEU', to: 'RUS', optimal: 2 };
    r.rerender(stageOf(viewOf(q2, { phase: 'reveal', players: [player('me', true)], reveal: { solution: { type: 'path', ids: ['POL', 'BLR'] }, results: {} } as unknown as Reveal })));
    await settle();
    expect(colours()).toMatchObject({ DEU: '--path-start', POL: '--good', BLR: '--good', RUS: '--path-end', 'RUS/1': '--path-end' });
  });

  it('tells when the player looks round on the solution, but not for a swipe left over from the question', async () => {
    const q: Question = { id: 'w1', regionId: 'world', game: 'territory-name', territoryId: 'AAA', answerMode: 'type' }, onTurn = vi.fn();
    const at = (phase: 'question' | 'reveal') => <MinigameStage view={viewOf(q, { phase, players: [player('me', phase === 'reveal')], ...(phase === 'reveal' ? { reveal: { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: {} } as unknown as Reveal } : {}) })} meId="me" data={data} onSubmit={submit} onTurn={onTurn} />;
    const r = render(at('question')), wheel = () => fireEvent.wheel(document.querySelector('.gg-globe')!, { deltaY: -20 });
    await settle(); act(() => live()[0]!.fire('load')); await settle();
    wheel(); r.rerender(at('reveal')); await settle();
    expect(wheel()).toBe(false); // swallowed, or it would stop the flight to the solution
    expect(onTurn).not.toHaveBeenCalled();
    await act(() => new Promise((f) => setTimeout(f, 200)));
    expect(wheel()).toBe(true);
    expect(onTurn).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: /Zoom/ })).toBeNull();
  });

  // One system: whatever is played, the same card in the same order, and always the answer.
  describe('all twelve minigames', () => {
    const at: LngLat = [3, 4], stat = { id: 'area', label: 'Area', unit: 'km²', decimals: 0, source: 'X' } as never, base = { regionId: 'world' };
    type Case = { q: Question; solution: Reveal['solution']; right: AnswerResult['answer']; wrong: AnswerResult['answer']; says: string; on: string[] };
    const place: Omit<Case, 'q'> = { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, right: { type: 'text', text: 'Aland' }, wrong: { type: 'text', text: 'Bland' }, says: 'Aland', on: ['Aland'] };
    const cases: Record<MinigameId, Case> = {
      streetview: { q: { ...base, id: '1', game: 'streetview', at, pano: 'p' }, solution: { type: 'point', at, label: 'Aland' }, right: { type: 'point', at: [3, 5] }, wrong: { type: 'point', at: [90, 5] }, says: 'Aland', on: ['Aland'] },
      'flag-name': { ...place, q: { ...base, id: '2', game: 'flag-name', flag: 'flags/AAA.svg', answerMode: 'type' } },
      'territory-name': { ...place, q: { ...base, id: '3', game: 'territory-name', territoryId: 'AAA', answerMode: 'type' } },
      'outline-name': { ...place, q: { ...base, id: '4', game: 'outline-name', territoryId: 'AAA', answerMode: 'type' } },
      'capital-name': { q: { ...base, id: '5', game: 'capital-name', at, territoryName: 'Aland', answerMode: 'type' }, solution: { type: 'city', id: 'c', name: 'Port', at }, right: { type: 'text', text: 'Port' }, wrong: { type: 'text', text: 'Zürich' }, says: 'Port, Aland', on: ['Port'] },
      'city-locate': { q: { ...base, id: '6', game: 'city-locate', cityName: 'Port', territoryName: 'Aland', isCapital: true }, solution: { type: 'point', at }, right: { type: 'point', at: [3, 5] }, wrong: { type: 'point', at: [90, 5] }, says: 'Port, Aland', on: ['Port'] },
      'line-city': { q: { ...base, id: '7', game: 'line-city', originName: 'Origo', origin: at, bearing: 90, lengthKm: 10007, minKmFromOrigin: 500, halfAngle: 45 }, solution: { type: 'line', example: { name: 'Zürich', at: [45, 5], offLineKm: 9 } }, right: { type: 'city', id: 'small' }, wrong: { type: 'city', id: 'far' }, says: 'Zürich, Aland', on: ['Zürich, 3°'] },
      'territory-click': { ...place, q: { ...base, id: '8', game: 'territory-click', name: 'Aland', borders: true }, right: { type: 'territory', id: 'AAA' }, wrong: { type: 'territory', id: 'BBB' } },
      'country-path': { q: { ...base, id: '9', game: 'country-path', from: 'AAA', to: 'CCC', optimal: 1 }, solution: { type: 'path', ids: ['BBB'] }, right: { type: 'path', ids: ['BBB'] }, wrong: { type: 'path', ids: [] }, says: 'Bland', on: ['Bland'] },
      'city-path': { q: { ...base, id: '10', game: 'city-path', from: { name: 'P', at, country: 'AAA' }, to: { name: 'Q', at: [25, 5], country: 'CCC' } }, solution: { type: 'path', ids: ['BBB'], lengthKm: 2445, line: [at, [25, 5]] }, right: { type: 'path', ids: ['BBB'] }, wrong: { type: 'path', ids: [] }, says: 'Bland', on: ['Bland', '2,445 km'] },
      'stat-guess': { q: { ...base, id: '11', game: 'stat-guess', territoryId: 'AAA', territoryName: 'Aland', stat }, solution: { type: 'number', value: 5 }, right: { type: 'number', value: 5 }, wrong: { type: 'number', value: 900 }, says: '5', on: ['Aland'] },
      'stat-match': { q: { ...base, id: '12', game: 'stat-match', stats: [stat], rows: [{ rowId: 'a', values: [1] }, { rowId: 'b', values: [2] }], options: [{ id: 'AAA', label: 'Aland' }, { id: 'BBB', label: 'Bland' }] }, solution: { type: 'match', assign: { a: 'AAA', b: 'BBB' } }, right: { type: 'match', assign: { a: 'AAA', b: 'BBB' } }, wrong: { type: 'match', assign: { a: 'BBB', b: 'AAA' } }, says: 'Aland', on: ['Aland', 'Bland'] },
    };
    const slots = () => [...document.querySelector('.gg-card')!.children].map((e) => e.getAttribute('data-slot'));
    const inOrder = (all: string[]) => expect(slots()).toEqual(all.filter((x) => slots().includes(x)));
    /** What can be read, without what only screen readers get. */
    const visible = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll('.sr-only, kbd').forEach((x) => x.remove()); return c.textContent!.trim(); };

    it.each(Object.entries(cases))('%s: one short task, then the input, with nothing explained', async (_, { q }) => {
      const { setSessionMapsKey } = await import('../src/map/google.ts');
      setSessionMapsKey('test'); // as the game server does; without one Street View says that it is not available
      onTestFinished(() => setSessionMapsKey(null));
      await mount(viewOf(q));
      inOrder(['headline', 'thing', 'input']);
      expect(slots()[0]).toBe('headline');
      expect(visible(document.querySelector('.gg-title')!).replace(/Origo|Aland|Cland|Port/g, '').split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(5);
      expect(document.querySelector('.gg-card')!.querySelectorAll('.gg-note, [placeholder]')).toHaveLength(0);
      const main = [...document.querySelectorAll('.gg-card .btn.primary')];
      expect(main.map((b) => b.textContent)).toEqual(['territory-click', 'country-path', 'city-path', 'stat-match'].includes(q.game) ? [] : ['Answer']);
      if (main[0]) expect(document.querySelector('.gg-input')!.lastElementChild).toBe(main[0]);
    });
    const ends = { right: ['good', 1], close: ['fair', 0.3], wrong: ['miss', 0], skipped: ['miss', 0], 'time over': ['miss', 0] } as const;
    it.each(Object.entries(cases).flatMap(([game, c]) => Object.entries(ends).map(([how, [verdict, score]]) => [game, how, verdict, score, c] as const)))('%s, %s: shows the answer on the card and on the globe', async (_, how, verdict, score, c) => {
      const r = await mount(viewOf(c.q, { players: [player('me')] }));
      const mine: AnswerResult = { answer: how === 'right' ? c.right : how === 'wrong' || how === 'close' ? c.wrong : { type: 'skip' }, score, verdict, correct: score >= 0.5, detail: how === 'time over' ? 'No answer' : how === 'skipped' ? 'Skipped' : '412 km away' };
      r.rerender(stage(viewOf(c.q, { phase: 'reveal', players: [player('me', true)], reveal: { solution: c.solution, results: { me: mine } } })));
      await settle();
      inOrder(['headline', 'thing', 'players']);
      // In Match up the cards below the headline are the solution, all of them.
      if (c.q.game === 'stat-match') for (const name of c.on) expect(visible(document.querySelector('.gg-card')!)).toContain(name);
      else expect(visible(document.querySelector('.gg-title')!)).toContain(c.says);
      // Right needs no sign, it is only said aloud.
      expect([...document.querySelectorAll('.gg-title .badge')].map((b) => b.classList.contains({ good: '', fair: 'fair', miss: 'bad' }[verdict]))).toEqual(verdict === 'good' ? [] : [true]);
      if (verdict === 'good') expect(document.querySelector('.gg-title .sr-only')!.textContent).toBe('Right');
      expect(marks().map((m) => m.textContent)).toEqual(expect.arrayContaining(c.on));
      expect(document.querySelectorAll('.gg-card :is(input, .btn.primary)')).toHaveLength(0);
      expect(visible(document.querySelector('.gg-card')!)).not.toMatch(/No answer|Skipped|Said/);
    });
  });
  it('keeps one map across remounts, hides the last player’s pin, and removes the map after leaving', async () => {
    const r = await mount(viewOf(pin('q1')));
    clickMap(3, 4);
    expect(live()).toHaveLength(1);
    const map = live()[0];
    r.rerender(stage(viewOf(pin('q1')), 'other', 'second'));
    await settle();
    expect(live()).toEqual([map]);
    expect(marks()).toHaveLength(0);
    expect(document.querySelectorAll('.gg-globe')).toHaveLength(1);
    vi.useFakeTimers();
    r.unmount();
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
    expect(live()).toHaveLength(0);
  });
});

it('says "the" where English does', async () => {
  const { the } = await import('../src/minigames/kit.tsx');
  expect(['United States', 'Netherlands', 'Dominican Republic', 'DR Congo', 'Cook Islands'].map(the)).toEqual(['the United States', 'the Netherlands', 'the Dominican Republic', 'the DR Congo', 'the Cook Islands']);
  expect(['Germany', 'Dominica', 'Ireland', 'Iceland', 'Niger'].map(the)).toEqual(['Germany', 'Dominica', 'Ireland', 'Iceland', 'Niger']);
});
