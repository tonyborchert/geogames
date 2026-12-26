import { useEffect, useRef } from 'react';
import { animate, reducedMotion } from './feel.ts';

export interface EnergyBarProps {
  value: number; max: number; drainPerSec: number;
  /** performance.now() at which `value` was true. */
  since: number;
  boost: { level: number; factor: number };
  /** The latest win or loss; a new id sets off its animation. */
  last?: { questionId: string; delta: number };
  /** One heartbeat while the energy runs out; `n` 0..1 says how near the end is. */
  onBeat?(n: number): void;
}

/** Below LOW everything tightens, below LAST even more. */
const LOW = 0.3, LAST = 0.12, STIFF = 240, DAMP = 22, HOLD_MS = 320;

/**
 * The survival bar: one fill, and a badge while there is a boost. One frame loop
 * owns the motion: a spring pulls the fill to its true value, so changes that follow each other quickly add up. It writes
 * only transform and opacity, and React renders nothing per frame.
 */
export function EnergyBar(props: EnergyBarProps) {
  const { value, max, boost, last } = props;
  const track = useRef<HTMLDivElement>(null), fill = useRef<HTMLSpanElement>(null), lost = useRef<HTMLSpanElement>(null), low = useRef<HTMLSpanElement>(null), glow = useRef<HTMLSpanElement>(null);
  const dark = useRef<HTMLElement | null>(null);
  const now = useRef(props);
  now.current = props;
  const m = useRef({ shown: value / max, speed: 0, lost: 0, hold: 0, beat: 0, peril: 0, level: '', told: 0 });

  useEffect(() => {
    let frame = 0, before = performance.now();
    const step = (t: number) => {
      frame = requestAnimationFrame(step);
      const p = now.current, s = m.current, dt = Math.min(0.05, Math.max(0, (t - before) / 1000));
      before = t;
      const target = Math.min(1, Math.max(0, (p.value - (p.drainPerSec * Math.max(0, performance.now() - p.since)) / 1000) / p.max));
      if (reducedMotion()) { s.shown = target; s.lost = 0; }
      else for (let i = 0; i < 4; i++) {
        s.speed += ((target - s.shown) * STIFF - s.speed * DAMP) * (dt / 4);
        s.shown += s.speed * (dt / 4);
      }
      if (s.lost > s.shown) { if (t > s.hold) s.lost += (s.shown - s.lost) * Math.min(1, dt * 7); if (s.lost - s.shown < 0.002) s.lost = 0; }
      const x = Math.min(1, Math.max(0, s.shown));
      // Moved, not squeezed: round ends keep their shape.
      fill.current!.style.transform = `translateX(${(x - 1) * 100}%)`;
      lost.current!.style.transform = `translateX(${(Math.min(1, s.lost) - 1) * 100}%)`;
      lost.current!.style.opacity = s.lost > x ? '1' : '0';
      const level = target > 0.5 ? 'high' : target > LOW ? 'mid' : target > LAST ? 'low' : 'last';
      if (level !== s.level) { s.level = level; track.current!.dataset.level = level; }
      // Near the end the bar beats like a heart, faster and faster, and the dark closes in. While a solution is shown it
      // rests, and after a good answer it is gone at once: up for air.
      const near = Math.max(0, 1 - target / LOW), running = p.drainPerSec > 0;
      const peril = running || (p.last?.delta ?? 0) <= 0 ? near : 0;
      s.peril += (peril - s.peril) * Math.min(1, dt * (peril < s.peril ? 12 : 3));
      if (near && running) { s.beat += dt * (1 + 1.5 * near); if (s.beat >= 1) { s.beat %= 1; p.onBeat?.(near); } } else s.beat = 0.6;
      const pulse = near && running && !reducedMotion() ? Math.exp(-5 * s.beat) : 0;
      low.current!.style.opacity = String(0.75 * pulse);
      dark.current ??= track.current!.closest('.game')?.querySelector<HTMLElement>('.peril') ?? null;
      if (dark.current) dark.current.style.opacity = s.peril < 0.01 ? '0' : String(Math.min(1, 0.25 + 0.55 * s.peril + 0.2 * pulse * near));
      if (t - s.told > 500) { s.told = t; track.current!.setAttribute('aria-valuenow', String(Math.round(target * p.max))); }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const seen = useRef(last?.questionId);
  useEffect(() => {
    if (!last || last.questionId === seen.current) return;
    seen.current = last.questionId;
    const s = m.current, full = now.current.max;
    s.told = 0; // tell the new value at once
    if (last.delta >= 0) { if (last.delta) animate(glow.current, [{ transform: 'translateX(-100%)', opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'translateX(420%)', opacity: 0 }], { duration: 620, easing: 'cubic-bezier(.3,.1,.4,1)' }); }
    else if (!reducedMotion()) {
      s.lost = Math.max(s.lost, s.shown);
      s.hold = performance.now() + HOLD_MS;
      s.shown = Math.max(0, s.shown + last.delta / full); s.speed = 0;
    }
  }, [last]);

  return (
    <div className="bar-box">
      <div ref={track} className="bar energy" role="meter" aria-label="Energy" aria-valuemin={0} aria-valuemax={max} data-boost={boost.level}>
        <span ref={lost} className="bar-lost" />
        <span ref={fill} className="bar-fill"><span ref={low} className="bar-low" /></span>
        <span ref={glow} className="bar-glow" />
      </div>
      {boost.factor > 1 && <b key={boost.level} className="bar-badge boost num"><span className="sr-only">Boost </span>×{boost.factor}</b>}
    </div>
  );
}
