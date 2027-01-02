import { useEffect, useLayoutEffect, useRef } from 'react';
import { animate, reducedMotion } from './feel.ts';
import { Icon } from './icons.tsx';
import { burst, middleOf } from './sparks.ts';

export interface EnergyBarProps {
  value: number; max: number; drainPerSec: number;
  /** performance.now() at which `value` and the boost were true. */
  since: number;
  boost: { factor: number; coolPerSec: number };
  /** The latest win or loss, `bonus` the part of it that quickness brought; a new id sets off its animation. */
  last?: { questionId: string; delta: number; bonus?: number };
  /** Won in the middle of a question; a new `n` sets off its animation. */
  step?: { n: number; delta: number };
  /** How long the solution shows; what was won or lost runs for most of that time, so that the bar never stands still. */
  revealMs?: number;
  /** Colour of the plus. */
  tone?: 'gold' | 'good' | 'fair' | 'bad';
  /** One heartbeat while the energy runs out; `n` 0..1 says how near the end is. */
  onBeat?(n: number): void;
  /** Energy is pouring in; `n` counts up from 0. */
  onTick?(n: number): void;
}

/** Below LOW everything tightens, below LAST even more. */
const LOW = 0.3, LAST = 0.12, STIFF = 240, DAMP = 22;
/** Share of the reveal in which the plus runs in, and how long it takes for a step in the middle of a question. */
const POUR = 0.72, STEP_MS = 620, TICKS = 8;
/** First the plain win, then what quickness adds. */
const BASE_END = 0.58, BONUS_FROM = 0.7;
const clamp = (x: number) => Math.min(1, Math.max(0, x)), ease = (x: number) => 1 - (1 - clamp(x)) ** 2;
/** 0 (none) to 4 (nearly all there is): how hot the boost looks. */
export const heatOf = (factor: number): number => (factor < 1.005 ? 0 : Math.min(4, 1 + Math.floor((factor - 1) * 3.3)));
export const boostText = (factor: number): string => `×${factor.toFixed(2)}`;

interface Flow { delta: number; bonus: number; from: number; ms: number; ticks: number; step: boolean; merged: boolean }

/**
 * The survival bar: one fill, the plus or minus riding on its tip, and the boost at its end. One frame loop owns the motion: what was
 * won pours in over the time of the solution, and a spring pulls the fill along, so changes that follow each other quickly add up.
 * It writes only transform, opacity and numbers, and React renders nothing per frame.
 */
export function EnergyBar(props: EnergyBarProps) {
  const { value, max, boost, last, step, tone = 'good' } = props;
  const track = useRef<HTMLDivElement>(null), fill = useRef<HTMLSpanElement>(null), lost = useRef<HTMLSpanElement>(null), low = useRef<HTMLSpanElement>(null);
  const chip = useRef<HTMLElement>(null), sum = useRef<HTMLSpanElement>(null), bolt = useRef<HTMLSpanElement>(null), badge = useRef<HTMLElement>(null), times = useRef<HTMLSpanElement>(null), heat = useRef<HTMLElement>(null);
  const dark = useRef<HTMLElement | null>(null);
  const now = useRef(props);
  now.current = props;
  const m = useRef({ shown: value / max, speed: 0, lost: 0, beat: 0, peril: 0, level: '', told: 0, flow: null as Flow | null, boost: boost.factor, heat: -1, width: 0 });

  useEffect(() => {
    let frame = 0, before = performance.now();
    const game = track.current!.closest<HTMLElement>('.game');
    const size = () => { m.current.width = track.current?.clientWidth ?? 0; };
    size();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    watch?.observe(track.current!);
    const draw = (t: number) => {
      frame = requestAnimationFrame(draw);
      const p = now.current, s = m.current, dt = Math.min(0.05, Math.max(0, (t - before) / 1000)), still = reducedMotion(), passed = Math.max(0, performance.now() - p.since) / 1000;
      before = t;
      const real = clamp((p.value - p.drainPerSec * passed) / p.max);
      // What was won has not arrived yet: it runs in.
      const f = s.flow, k = f ? clamp((performance.now() - f.from) / f.ms) : 1, running = p.drainPerSec > 0;
      let missing = 0;
      if (f) {
        const plain = f.delta - f.bonus, got = f.bonus > 0 ? plain * ease(k / BASE_END) + f.bonus * ease((k - BONUS_FROM) / (1 - BONUS_FROM)) : f.delta * ease(k);
        if (f.delta > 0 && !still) missing = f.delta - got;
        sum.current!.textContent = `${f.delta < 0 ? '−' : '+'}${Math.abs(Math.round(f.delta < 0 || still ? f.delta : got))}`;
        if (f.bonus > 0 && !f.merged && k >= BONUS_FROM) {
          f.merged = true;
          animate(bolt.current, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(70%) scale(.5)', opacity: 0 }], { duration: 160, fill: 'forwards' });
          animate(sum.current, [{ scale: 1 }, { scale: 1.45, offset: 0.4 }, { scale: 1 }], { duration: 300, delay: 90 });
        }
        if (f.delta > 0) { const tick = Math.floor((got / f.delta) * TICKS); if (tick > f.ticks) { f.ticks = tick; p.onTick?.(tick - 1); } }
        // Gone with the solution, or soon after a step.
        if (f.step ? k >= 1 : running) { s.flow = null; chip.current!.hidden = true; }
      }
      const target = clamp(real - missing / p.max);
      if (still) { s.shown = target; s.lost = 0; }
      else for (let i = 0; i < 4; i++) {
        s.speed += ((target - s.shown) * STIFF - s.speed * DAMP) * (dt / 4);
        s.shown += s.speed * (dt / 4);
      }
      // The chunk that was knocked out drains away as long as the solution shows.
      if (s.lost > s.shown) { s.lost -= Math.max(0.0004, (s.lost - s.shown) * Math.min(1, dt * (running ? 9 : 2.6))); if (s.lost - s.shown < 0.002) s.lost = 0; }
      const x = clamp(s.shown);
      // Moved, not squeezed: round ends keep their shape.
      fill.current!.style.transform = `translateX(${(x - 1) * 100}%)`;
      lost.current!.style.transform = `translateX(${(Math.min(1, s.lost) - 1) * 100}%)`;
      lost.current!.style.opacity = s.lost > x ? '1' : '0';
      if (s.flow) {
        const half = 34, right = s.width - (badge.current ? 74 : 0) - half;
        // The flash hangs on its left.
        chip.current!.style.transform = `translate(${Math.max(s.flow.bonus >= 0.5 ? half + 46 : half, Math.min(right, x * s.width))}px, 0)`;
      }
      const level = target > 0.5 ? 'high' : target > LOW ? 'mid' : target > LAST ? 'low' : 'last';
      if (level !== s.level) { s.level = level; track.current!.dataset.level = level; }

      // The boost is never at rest: it cools while one thinks and runs up with the plus.
      const factor = Math.max(1, p.boost.factor - p.boost.coolPerSec * passed), rising = factor > s.boost;
      s.boost = still || running || !rising ? factor : s.boost + (factor - s.boost) * Math.min(1, dt * 4);
      if (times.current) {
        const text = boostText(s.boost);
        if (times.current.textContent !== text) times.current.textContent = text;
        heat.current!.style.transform = `scaleX(${clamp(s.boost - 1)})`;
      }
      const hot = heatOf(s.boost);
      if (hot !== s.heat) { s.heat = hot; track.current!.parentElement!.dataset.heat = String(hot); if (game) game.dataset.heat = String(hot); }

      // Near the end the bar beats like a heart, faster and faster, and the dark closes in. While a solution is shown it
      // rests, and after a good answer it is gone at once: up for air.
      const near = Math.max(0, 1 - target / LOW), peril = running || (p.last?.delta ?? 0) <= 0 ? near : 0;
      s.peril += (peril - s.peril) * Math.min(1, dt * (peril < s.peril ? 12 : 3));
      if (near && running) { s.beat += dt * (1 + 1.5 * near); if (s.beat >= 1) { s.beat %= 1; p.onBeat?.(near); } } else s.beat = 0.6;
      const pulse = near && running && !still ? Math.exp(-5 * s.beat) : 0;
      low.current!.style.opacity = String(0.75 * pulse);
      dark.current ??= game?.querySelector<HTMLElement>('.peril') ?? null;
      if (dark.current) dark.current.style.opacity = s.peril < 0.01 ? '0' : String(Math.min(1, 0.25 + 0.55 * s.peril + 0.2 * pulse * near));
      if (t - s.told > 500) { s.told = t; track.current!.setAttribute('aria-valuenow', String(Math.round(real * p.max))); }
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); watch?.disconnect(); if (game) delete game.dataset.heat; };
  }, []);

  /** Sets a win or a loss going. Before the next frame, or the fill would jump to its new value first. */
  const start = (delta: number, bonus: number, ms: number, inStep: boolean) => {
    const s = m.current, full = now.current.max;
    s.told = 0; // tell the new value at once
    if (Math.abs(delta) < 0.5) return;
    s.flow = { delta, bonus, from: performance.now(), ms, ticks: 0, step: inStep, merged: false };
    chip.current!.hidden = false;
    bolt.current!.hidden = bonus < 0.5;
    bolt.current!.getAnimations?.().forEach((a) => a.cancel());
    if (bonus >= 0.5) animate(bolt.current, [{ transform: 'translateX(60%) scale(.2)', opacity: 0 }, { transform: 'scale(1.3)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: ms * 0.2, fill: 'backwards', easing: 'ease-out' });
    animate(sum.current, [{ scale: 0.3 }, { scale: 1.25, offset: 0.55 }, { scale: 1 }], { duration: 300, easing: 'ease-out' });
    if (delta < 0 && !reducedMotion()) { s.lost = Math.max(s.lost, s.shown); s.shown = Math.max(0, s.shown + delta / full); s.speed = 0; animate(track.current, [0, -5, 4, -3, 0].map((x) => ({ translate: `${x}px 0` })), { duration: 260 }); }
  };
  const seen = useRef(last?.questionId), stepped = useRef(step?.n ?? 0);
  useLayoutEffect(() => {
    if (!last || last.questionId === seen.current) return;
    seen.current = last.questionId;
    start(last.delta, last.bonus ?? 0, Math.max(700, (now.current.revealMs ?? 1600) * POUR), false);
  }, [last]);
  useLayoutEffect(() => {
    if (step && step.n !== stepped.current) start(step.delta, 0, STEP_MS, true);
    stepped.current = step?.n ?? 0;
  }, [step]);

  // A boost that grows throws sparks; one that ends breaks into pieces where it was.
  const was = useRef(boost.factor), spot = useRef(middleOf(null));
  useLayoutEffect(() => {
    const before = was.current, game = track.current!.closest('.game');
    was.current = boost.factor;
    if (boost.factor > before + 0.01) {
      animate(badge.current, [{ scale: 1 }, { scale: 1.35, offset: 0.35 }, { scale: 1 }], { duration: 420, easing: 'ease-out' });
      const at = middleOf(badge.current);
      if (at && game) burst(at, 4 + 2 * heatOf(boost.factor), heatOf(boost.factor) > 2 ? '--gold' : '--accent', game);
    } else if (boost.factor <= 1 && before > 1.02 && spot.current && game) burst(spot.current, 12, '--bad', game, 70);
    spot.current = middleOf(badge.current);
  }, [boost.factor]);

  return (
    <div className="bar-box">
      <div ref={track} className="bar energy" role="meter" aria-label="Energy" aria-valuemin={0} aria-valuemax={max}>
        <span ref={lost} className="bar-lost" />
        <span ref={fill} className="bar-fill"><span className="bar-stream" /><span ref={low} className="bar-low" /></span>
      </div>
      <b ref={chip} className={`bar-gain num ${tone}`} hidden aria-hidden="true"><span><span ref={sum} /><span ref={bolt} className="bar-bolt" hidden><Icon name="survival" size={16} />{Math.round(last?.bonus ?? 0)}</span></span></b>
      {boost.factor > 1.005 && <b ref={badge} className="bar-badge boost num"><i ref={heat} /><span className="sr-only">Boost </span><span ref={times}>{boostText(boost.factor)}</span></b>}
    </div>
  );
}
