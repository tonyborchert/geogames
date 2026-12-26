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
  class FakeMap {
    handlers: Record<string, ((e?: unknown) => void)[]> = {}; paint: Record<string, unknown> = {}; removed = false; markers = 0;
    touchZoomRotate = { disableRotation() {} }; keyboard = { disableRotation() {} };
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
    getCenter() { return { lng: 0, lat: 0 }; }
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
const clickMap = (lng: number, lat: number) => act(() => live()[0]!.fire('click', { lngLat: { lng, lat }, point: { x: 0, y: 0 }, originalEvent: { pointerType: 'mouse', detail: 1 } }));

beforeEach(() => {
  submit.mockClear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(cleanup); // the idle map carries over to the next test, as it does between questions

describe('MinigameStage state', () => {
  const box = () => screen.getByRole<HTMLInputElement>('textbox');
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
    expect(screen.getByText(/open water/)).toBeTruthy();
    clickMap(16, 5);
    expect(submit).toHaveBeenCalledWith({ type: 'territory', id: 'BBB' });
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
    const energy = { value: 2, max: 100, drainPerSec: 2, lastDelta: 0 }; // one second left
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
