// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnswerResult, Question, Reveal, SessionView, StatDef } from '@shared/types';
import { DEFAULT_CONFIG } from '@shared/config';
import { PlayContext, type Play } from '../src/minigames/kit.tsx';
import { StatGuess, StatMatch } from '../src/minigames/StatGames.tsx';

const stat = (id: string, unit: string): StatDef => ({ id, label: id, unit, decimals: 0, source: 'x' }) as StatDef;
const land = (id: string, name: string) => ({ id, kind: 'country', name, aliases: [], tier: 1, regions: ['world'], center: [5, 5], bbox: [0, 0, 10, 10], areaKm2: 1e6, neighbors: [], flag: `${id}.svg`, stats: {} });
const lands = [land('AAA', 'Aland'), land('BBB', 'Bland'), land('CCC', 'Cland')], region = { id: 'world', name: 'World', kind: 'world', unit: 'country', unitPlural: 'countries', center: [0, 0], zoom: 1 };
const player = (id: string) => ({ id, name: id, color: '#ffc629', connected: true, score: 0, correct: 0, answered: false, ready: false, wins: 0 });
const match = {
  id: 'm', regionId: 'world', game: 'stat-match', stats: [stat('population', 'people'), stat('area', 'km²'), stat('gdpPerCapita', 'US$')],
  rows: [{ rowId: 'r1', values: [84e6, 357588, 61110] }, { rowId: 'r2', values: [390000, 103000, 87000] }, { rowId: 'r3', values: [1.45e9, 3.28e6, 2700] }],
  options: lands.map((l) => ({ id: l.id, label: l.name })),
} as unknown as Question;
const guess = { id: 'g', regionId: 'world', game: 'stat-guess', territoryId: 'AAA', territoryName: 'Aland', stat: stat('population', 'people'), scale: 1e6 } as unknown as Question;

const submit = vi.fn(() => true), draft = { current: null as unknown };
function play(q: Question, reveal: Reveal | null = null, over: Partial<Play> = {}, players = [player('me')]) {
  const view = { config: { ...DEFAULT_CONFIG, mode: 'survival', regions: ['world'] }, phase: reveal ? 'reveal' : 'question', round: 1, totalRounds: 9, question: q, msLeft: null, players, streak: 0, bestStreak: 0, reveal } as unknown as SessionView;
  const value = { view, meId: 'me', reveal, locked: !!reveal, draft, shared: false, submit, assets: { data: {}, region, pool: lands, all: lands, byId: new Map(lands.map((l) => [l.id, l])) }, globe: null, layout: 'full', setLayout() {}, ...over } as unknown as Play;
  return <PlayContext.Provider value={value}>{q.game === 'stat-match' ? <StatMatch q={q} /> : <StatGuess q={q as never} />}</PlayContext.Provider>;
}
const result = (over: object) => ({ score: 1, correct: true, detail: '', ...over }) as unknown as AnswerResult;
beforeEach(() => { submit.mockClear(); draft.current = null; });
afterEach(cleanup);

const card = (name: string) => [...document.querySelectorAll<HTMLElement>('.st-place')].find((c) => c.textContent!.includes(name))!;
const who = (i: number) => document.querySelectorAll<HTMLElement>('.st-who')[i]!;
const next = () => [...document.querySelectorAll('.st-who')].findIndex((e) => e.hasAttribute('data-next'));
/** What the spots say of themselves, as a screen reader hears it. */
const lying = () => [...document.querySelectorAll('.st-slot')].map((s) => s.getAttribute('aria-label')!.split(': ')[1]);
const key = (k: string, on: Element = document.body) => fireEvent.keyDown(on, { key: k });

describe('Match up', () => {
  it('shows bare figures, what each row is about only once, and no answer button before all are placed', () => {
    render(play(match));
    expect([...who(0).querySelectorAll('.st-figure')].map((f) => f.textContent)).toEqual(['84M', '360K', '$61,000']);
    expect([...document.querySelectorAll('.st-label')].map((l) => l.textContent)).toEqual(['People', 'Areakm²', 'Income']);
    expect(document.querySelector('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/US\$|per person|20\d\d/);
  });
  it('is filled by clicking the places in order, and taken back by clicking again', () => {
    render(play(match));
    expect(next()).toBe(0);
    fireEvent.click(card('Bland'));
    fireEvent.click(card('Aland'));
    expect([lying(), next()]).toEqual([['Bland', 'Aland', 'empty'], 2]);
    fireEvent.click(card('Bland'));
    expect([lying(), next()]).toEqual([['empty', 'Aland', 'empty'], 0]);
    fireEvent.click(card('Cland'));
    fireEvent.click(card('Bland'));
    expect(lying()).toEqual(['Cland', 'Aland', 'Bland']);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(submit).toHaveBeenCalledWith({ type: 'match', assign: { r1: 'CCC', r2: 'AAA', r3: 'BBB' } });
  });
  it('lets a spot be chosen first, by the spot or its figures', () => {
    render(play(match));
    fireEvent.click(document.querySelectorAll('.st-slot')[2]!);
    expect(next()).toBe(2);
    fireEvent.click(card('Aland'));
    expect([lying(), next()]).toEqual([['empty', 'empty', 'Aland'], 0]);
    fireEvent.click(who(1).querySelector('.st-figure')!);
    fireEvent.click(card('Bland'));
    expect(lying()).toEqual(['empty', 'Bland', 'Aland']);
  });
  it('is played with the keys 1 to 3 and Enter, wherever the focus is', () => {
    render(play(match));
    key('2'); key('Enter');
    expect(submit).not.toHaveBeenCalled();
    key('1'); key('1'); key('3'); key('1');
    expect(lying()).toEqual(['Bland', 'Cland', 'Aland']);
    card('Bland').focus();
    key('Enter', card('Bland'));
    expect(submit).toHaveBeenCalledTimes(1);
    key('4');
    expect(lying()).toEqual(['Bland', 'Cland', 'Aland']);
  });
  it('keeps half a solution for the end of the time, and says every move aloud', () => {
    render(play(match));
    expect(draft.current).toBeNull();
    fireEvent.click(card('Cland'));
    expect(draft.current).toEqual({ type: 'match', assign: { r1: 'CCC' } });
    expect(screen.getByRole('status').textContent).toBe('Cland: People 84M, Area 360K km², Income $61,000');
    fireEvent.click(card('Cland'));
    expect(screen.getByRole('status').textContent).toBe('Cland taken back');
  });
  it('is dragged: onto a spot, onto another card, and back', () => {
    const boxes = (sel: string, top: number) => document.querySelectorAll<HTMLElement>(sel).forEach((e, i) => { e.getBoundingClientRect = () => new DOMRect(i * 110, top, 100, sel === '.st-who' ? 200 : 90); });
    vi.stubGlobal('DOMRect', class { constructor(public x: number, public y: number, public width: number, public height: number) {} get left() { return this.x; } get top() { return this.y; } get right() { return this.x + this.width; } get bottom() { return this.y + this.height; } });
    render(play(match));
    boxes('.st-who', 0); boxes('.st-place', 210);
    const drag = (name: string, by: [number, number]) => {
      const i = lands.findIndex((l) => l.name === name), from = [i * 110 + 50, 255] as const;
      const at = (x: number, y: number) => new MouseEvent('x', { clientX: x, clientY: y }), fire = (type: string, x: number, y: number) => { const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at(x, y).clientX, clientY: y, button: 0 }); Object.assign(e, { pointerId: 1, pointerType: 'mouse' }); fireEvent(card(name), e); };
      fire('pointerdown', ...from); fire('pointermove', from[0] + by[0] / 2, from[1] + by[1] / 2); fire('pointermove', from[0] + by[0], from[1] + by[1]); fire('pointerup', from[0] + by[0], from[1] + by[1]);
      fireEvent.click(card(name)); // browsers send one after a drag
    };
    drag('Aland', [220, -100]);
    expect(lying()).toEqual(['empty', 'empty', 'Aland']);
    drag('Bland', [110, -100]);
    expect(lying()).toEqual(['empty', 'empty', 'Bland']);
    drag('Bland', [0, 60]);
    expect(lying()).toEqual(['empty', 'empty', 'empty']);
    drag('Cland', [-200, -600]);
    expect(lying()).toEqual(['empty', 'empty', 'empty']);
    drag('Cland', [2, 1]);
    expect(lying()[0] === 'Cland' || lying()[2] === 'Cland').toBe(true);
    vi.unstubAllGlobals();
  });
  it('ends with every place where it belongs, the right ones marked', () => {
    const solution = { type: 'match', assign: { r1: 'AAA', r2: 'BBB', r3: 'CCC' } };
    const r = render(play(match));
    key('1'); key('3'); key('2');
    r.rerender(play(match, { solution, results: { me: result({ answer: { type: 'match', assign: { r1: 'AAA', r2: 'CCC', r3: 'BBB' } }, score: 1 / 3, correct: false, detail: '1 of 3 right' }) } } as unknown as Reveal));
    expect(lying()).toEqual(['Aland', 'Bland', 'Cland']);
    expect(document.querySelector('.gg-title')!.textContent).toContain('Aland, Bland, Cland');
    expect(['Aland', 'Bland', 'Cland'].map((n) => card(n).dataset.verdict)).toEqual(['good', 'miss', 'miss']);
    expect(document.querySelector('.gg-title')!.textContent).toContain('1 of 3');
    expect(document.querySelector('.gg-results')).toBeNull();
  });
  it('blames nobody when several take turns on one device', () => {
    render(play(match, { solution: { type: 'match', assign: { r1: 'AAA', r2: 'BBB', r3: 'CCC' } }, results: { me: result({ answer: { type: 'match', assign: { r1: 'BBB' } }, score: 0, correct: false, detail: '0 of 3 right' }) } } as unknown as Reveal, { shared: true }, [player('me'), player('you')]));
    expect(card('Aland').dataset.verdict).toBeUndefined();
    expect(document.querySelector('.gg-title')!.textContent).toBe('Aland, Bland, Cland');
  });
});

describe('Figures', () => {
  const field = () => screen.getByRole<HTMLInputElement>('textbox');
  it('stands ready in its scale and sends the whole number with one Enter', () => {
    render(play(guess));
    expect(document.querySelector('.gg-title')!.textContent).toBe('Population of Aland?');
    expect(document.querySelector('.st-entry')!.textContent).toBe('M');
    expect([field().inputMode, document.activeElement]).toEqual(['decimal', field()]);
    fireEvent.change(field(), { target: { value: '84' } });
    expect(draft.current).toEqual({ type: 'number', value: 84e6 });
    key('Enter', field());
    expect(submit).toHaveBeenCalledWith({ type: 'number', value: 84e6 });
  });
  it('says how it understood a number typed out, and refuses what is none', () => {
    render(play(guess));
    fireEvent.change(field(), { target: { value: '84000000' } });
    expect(document.querySelector('.st-entry')!.textContent).toBe('84M');
    fireEvent.change(field(), { target: { value: 'many' } });
    key('Enter', field());
    expect(submit).not.toHaveBeenCalled();
  });
  it('shows the own figure beside the right one on one line', () => {
    const reveal = { solution: { type: 'number', value: 83.6e6 }, results: { me: result({ answer: { type: 'number', value: 60e6 }, score: 0.7, detail: '60M' }) } } as unknown as Reveal;
    const r = render(play(guess, reveal));
    expect(document.querySelector('.gg-title')!.textContent).toContain('84M');
    expect(document.querySelector('.st-guess')!.textContent).toBe('60M');
    const at = () => Number(document.querySelector<HTMLElement>('.st-guess')!.style.getPropertyValue('--p'));
    expect(at()).toBeGreaterThan(0.3); expect(at()).toBeLessThan(0.5);
    r.rerender(play(guess, { ...reveal, results: { me: result({ answer: { type: 'number', value: 9e8 }, score: 0.05, correct: false, detail: '900M' }) } } as unknown as Reveal));
    expect(at()).toBe(1);
  });
  it('gives each of several players a dot, and the names below', () => {
    const at = (value: number) => result({ answer: { type: 'number', value }, score: 0.7, points: 500, detail: '' });
    render(play(guess, { solution: { type: 'number', value: 83.6e6 }, results: { me: at(60e6), you: at(90e6) } } as unknown as Reveal, {}, [player('me'), player('you')]));
    expect(document.querySelectorAll('.st-dot').length).toBe(2);
    expect([...document.querySelectorAll('.gg-results li')].map((l) => l.textContent)).toEqual([expect.stringContaining('60M'), expect.stringContaining('90M')]);
  });
});
