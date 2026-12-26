// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameData } from '@shared/data';
import type { LngLat, Question, SessionView, Territory } from '@shared/types';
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
    fire(t: string, e?: unknown) { this.handlers[t]?.forEach((f) => f(e)); }
    remove() { this.removed = true; }
    addControl() {} setLayoutProperty() {} setFilter() {} setFeatureState() {} jumpTo() {} flyTo() {}
    easeTo() {}
    setPaintProperty(l: string, p: string, v: unknown) { this.paint[`${l}.${p}`] = v; }
    getSource() { return { setData() {} }; }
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

const land = (id: string, name: string, x: number): Territory => ({ id, kind: 'country', name, aliases: [], tier: 1, regions: ['world'], center: [x, 5], bbox: [x - 5, 0, x + 5, 10], areaKm2: 1e6, neighbors: [], stats: {} });
const countries = [land('AAA', 'Aland', 5), land('BBB', 'Bland', 15), land('CCC', 'Cland', 25)];
countries[0]!.neighbors = ['BBB']; countries[1]!.neighbors = ['AAA', 'CCC']; countries[2]!.neighbors = ['BBB'];
const world = { regions: [{ id: 'world', name: 'World', kind: 'world', unit: 'country', unitPlural: 'countries', center: [0, 0], zoom: 1 }], statDefs: [], countries };
const geo = { type: 'FeatureCollection', features: countries.map((t) => ({ type: 'Feature', id: t.id, properties: {}, geometry: { type: 'Polygon', coordinates: [[[t.bbox[0], 0], [t.bbox[2], 0], [t.bbox[2], 10], [t.bbox[0], 10], [t.bbox[0], 0]]] } })) };
const data = { world: async () => world, geo: async () => geo, cities: async () => [], borders: async () => ({}) } as unknown as GameData;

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
    expect(screen.getByRole('status').textContent).toContain('Waiting for other');
  });
  it('places, moves and confirms a pin, which survives view updates and a design switch', async () => {
    const r = await mount(viewOf(pin('q1')));
    document.documentElement.style.setProperty('--map-sea', 'red');
    clickMap(3, 4); clickMap(7, 8);
    expect(document.querySelectorAll('.gg-mark')).toHaveLength(1);
    r.rerender(stage(viewOf(pin('q1'), { msLeft: 1 })));
    const before = live()[0]!, count = maps.length;
    document.documentElement.style.setProperty('--map-sea', 'blue');
    await act(async () => { document.documentElement.dataset.design = 'orbit'; document.documentElement.dataset.mode = 'dark'; await Promise.resolve(); });
    expect(before.paint['sea.background-color']).toBe('blue');
    expect(maps).toHaveLength(count);
    expect(before.removed).toBe(false);
    expect(document.querySelectorAll('.gg-mark')).toHaveLength(1);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(submit).toHaveBeenCalledWith({ type: 'point', at: [7, 8] });
    clickMap(1, 1);
    expect(submit).toHaveBeenCalledOnce();
  });
  it('submits the clicked territory and explains open water', async () => {
    await mount(viewOf({ id: 'q1', regionId: 'world', game: 'territory-click', name: 'Bland', borders: false }));
    clickMap(-60, 5);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByText('Water')).toBeTruthy();
    clickMap(16, 5);
    expect(submit).toHaveBeenCalledWith({ type: 'territory', id: 'BBB' });
  });
  it('picks with arrow keys and Enter, and moves a pin before confirming it', async () => {
    const key = (k: string) => fireEvent.keyDown(document.body, { key: k });
    const cross = () => !document.querySelector<HTMLElement>('.gg-cross')!.hidden;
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
    key('Enter'); // too soon in survival: must neither count nor use the press up
    await act(() => new Promise((f) => setTimeout(f, 300)));
    key('Enter');
    expect(document.querySelectorAll('.gg-mark')).toHaveLength(1);
    key('ArrowRight'); map.canvas.blur();
    key('Enter');
    expect(submit).toHaveBeenCalledOnce();
    key('Enter');
    expect(submit).toHaveBeenLastCalledWith({ type: 'point', at: [26, 5] });
    act(() => { document.querySelector('.gg-globe')!.dispatchEvent(new Event('pointerdown')); });
    expect(cross()).toBe(false);
    map.center = { lng: 0, lat: 0 };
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
  it('fills Match up row by row, swaps used places, and judges rows only for a single player', async () => {
    const q: Question = { id: 'q1', regionId: 'world', game: 'stat-match', stats: [{ id: 'area', label: 'Area', unit: 'km²', decimals: 0 } as never], rows: ['r1', 'r2', 'r3'].map((rowId, i) => ({ rowId, values: [i + 1] })), options: countries.map((c) => ({ id: c.id, label: c.name })) };
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const r = await mount(viewOf(q));
    for (const n of ['1Aland', '2Bland', '3Cland']) press(n);
    press('Row 1: Aland'); press('2Bland');
    press('Check Enter');
    const assign = { r1: 'BBB', r2: 'AAA', r3: 'CCC' };
    expect(submit).toHaveBeenCalledWith({ type: 'match', assign });
    const right = { r1: 'AAA', r2: 'BBB', r3: 'CCC' }, bad = { answer: { type: 'match' as const, assign }, score: 1 / 3, correct: false, detail: '1 of 3 right' }, good = { ...bad, answer: { type: 'match' as const, assign: right }, score: 1, correct: true, detail: '3 of 3 right' };
    const over = (players: string[]): Partial<SessionView> => ({ phase: 'reveal', players: players.map((p) => player(p, true)), reveal: { solution: { type: 'match', assign: right }, results: { me: bad, ...(players[1] && { other: good }) } } });
    r.rerender(stage(viewOf(q, over(['me', 'other']))));
    expect(document.querySelectorAll('.gg-table :is(s, .gg-sign)')).toHaveLength(0);
    expect([...document.querySelectorAll('.gg-results li > span:not(.gg-points)')].map((e) => e.textContent)).toEqual(['1 of 3 right', '3 of 3 right']);
    r.rerender(stage(viewOf(q, over(['me']))));
    expect(document.querySelectorAll('.gg-table s')).toHaveLength(2);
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
    const energy = { value: 2, max: 100, drainPerSec: 2, lastDelta: 0, boost: { level: 0, factor: 1, progress: 0 } }; // one second left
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
    expect(screen.getByText('You said Osaka')).toBeTruthy();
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
    const energy = { value: 80, max: 100, drainPerSec: 2, lastDelta: 0, boost: { level: 0, factor: 1, progress: 0 } };
    const run = (q: Question, over: Partial<SessionView> = {}) => viewOf(q, { config, energy, msLeft: null, players: [player('me')], ...over });
    const choice = (id: string): Question => ({ id, regionId: 'world', game: 'territory-name', territoryId: 'AAA', answerMode: 'choice', choices: countries.map((t) => ({ id: t.id, label: t.name })) });
    const wait = (ms: number) => act(() => new Promise((f) => setTimeout(f, ms)));
    it('does not let a double press answer the next question, but takes the next real one', async () => {
      const r = await mount(run(choice('s1')));
      fireEvent.keyDown(document.body, { key: '1' });
      expect(submit).toHaveBeenCalledTimes(1);
      r.rerender(stage(run(choice('s2'))));
      fireEvent.keyDown(document.body, { key: '1' });
      expect(submit).toHaveBeenCalledTimes(1);
      expect(document.querySelector('.picked')).toBeNull();
      await wait(300);
      fireEvent.keyDown(document.body, { key: '2' });
      expect(submit).toHaveBeenCalledTimes(2);
    });
    it('focuses the next box at once and keeps letters typed on the way to it', async () => {
      const r = await mount(run(typed('s1')));
      fireEvent.change(box(), { target: { value: 'Aland' } });
      fireEvent.keyDown(box(), { key: 'Enter' });
      fireEvent.keyDown(box(), { key: 'B' }); fireEvent.keyDown(box(), { key: 'l' });
      r.rerender(stage(run(typed('s2'))));
      expect(box().value).toBe('Bl');
      expect(document.activeElement).toBe(box());
      fireEvent.keyDown(box(), { key: 'Enter' }); // too soon to be meant for this one
      expect(submit).toHaveBeenCalledOnce();
    });
    it('waits longer after a teammate moved everyone on', async () => {
      const r = await mount(run(typed('s1')));
      r.rerender(stage(run(typed('s2'))));
      fireEvent.change(box(), { target: { value: 'and' } });
      await wait(400);
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(submit).not.toHaveBeenCalled();
      await wait(450);
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(submit).toHaveBeenCalledOnce();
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
      [{ id: 'r1', regionId: 'world', game: 'streetview', at, pano: 'p' }, { solution: { type: 'point', at, label: 'Aland' }, results: {} }, 'It was here'],
      [{ id: 'r2', regionId: 'world', game: 'stat-match', stats: [stat], rows: [{ rowId: 'a', values: [1] }], options: [{ id: 'AAA', label: 'Aland' }] }, { solution: { type: 'match', assign: { a: 'AAA' } }, results: {} }, 'Which is which?'],
      [{ id: 'r3', regionId: 'world', game: 'outline-name', territoryId: 'BBB', answerMode: 'type' }, { solution: { type: 'territory', id: 'BBB', name: 'Bland' }, results: {} }, 'Bland'],
      [{ id: 'r4', regionId: 'world', game: 'flag-name', flag: 'flags/AAA.svg', answerMode: 'map' }, { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: {} }, 'Aland'],
      [{ id: 'r5', regionId: 'world', game: 'country-path', from: 'AAA', to: 'CCC', optimal: 1 }, { solution: { type: 'path', ids: ['AAA', 'BBB', 'CCC'] }, results: {} }, 'Cland'],
      [{ id: 'r6', regionId: 'world', game: 'line-city', originName: 'O', origin: at, bearing: 90, lengthKm: 5000, minKmFromOrigin: 300, bands: [{ km: 50, score: 1 }] }, { solution: { type: 'line' }, results: {} }, 'Which city is on this line?'],
      [{ id: 'r7', regionId: 'world', game: 'stat-guess', territoryId: 'AAA', territoryName: 'Aland', stat }, { solution: { type: 'number', value: 5 }, results: {} }, 'Area of Aland'],
      [{ id: 'r8', regionId: 'world', game: 'territory-click', name: 'Bland', borders: false }, { solution: { type: 'territory', id: 'BBB', name: 'Bland' }, results: {} }, 'Find Bland'],
      [{ id: 'r9', regionId: 'world', game: 'capital-name', at, territoryName: 'Aland', answerMode: 'type' }, { solution: { type: 'city', id: 'c', name: 'Port', at }, results: {} }, 'Port'],
      [{ id: 'r10', regionId: 'world', game: 'city-path', from: { name: 'P', at, country: 'AAA' }, to: { name: 'Q', at: [25, 5], country: 'CCC' } }, { solution: { type: 'path', ids: ['BBB'], lengthKm: 9 }, results: {} }, 'Shortest'],
      [pin('r11'), { solution: { type: 'point', at }, results: {} }, 'Where is X?'],
      [{ ...typed('r12') }, { solution: { type: 'territory', id: 'AAA', name: 'Aland' }, results: {} }, 'Aland'],
    ];
    const view = (i: number) => viewOf(solved[i]![0], { config: { ...DEFAULT_CONFIG, mode: 'survival', regions: ['world'] }, phase: 'reveal', msLeft: null, reveal: solved[i]![1] });
    const r = await mount(view(0));
    for (const i of [0, 5, 2, 1, 11, 9, 3, 2, 7, 4, 0, 8, 10, 6]) {
      r.rerender(stage(view(i)));
      await settle();
      expect(document.querySelector('.gg-stage')!.getAttribute('data-layout')).toBe('full');
      expect(document.querySelector('.gg-card')!.textContent + [...document.querySelectorAll('.gg-mark')].map((m) => m.textContent).join()).toContain(solved[i]![2]);
      expect(document.querySelector('input, .gg-confirm')).toBeNull();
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
  it('keeps one map across remounts, hides the last player’s pin, and removes the map after leaving', async () => {
    const r = await mount(viewOf(pin('q1')));
    clickMap(3, 4);
    expect(live()).toHaveLength(1);
    const map = live()[0];
    r.rerender(stage(viewOf(pin('q1')), 'other', 'second'));
    await settle();
    expect(live()).toEqual([map]);
    expect(document.querySelectorAll('.gg-mark')).toHaveLength(0);
    expect(document.querySelectorAll('.gg-globe')).toHaveLength(1);
    vi.useFakeTimers();
    r.unmount();
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
    expect(live()).toHaveLength(0);
  });
});
