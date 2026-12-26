import { useEffect, useRef } from 'react';
import { animate, reducedMotion } from './feel.ts';

export interface EnergyBarProps {
  value: number; max: number; drainPerSec: number;
  /** performance.now() at which `value` was true. */
  since: number;
  boost: { level: number; factor: number; progress: number };
  /** The latest win or loss; a new id sets off its animation. */
  last?: { questionId: string; correct: boolean; delta: number };
  /** Energy has just fallen into the last quarter. */
  onLow?(): void;
}

const LOW = 0.25, STIFF = 240, DAMP = 15, HOLD_MS = 260;

/**
 * The survival bar. One frame loop owns the motion: a spring pulls the fill to its true value, so wins that follow each
 * other quickly add up instead of starting over. It writes only transform and opacity, and React renders nothing per frame.
 */
export function EnergyBar(props: EnergyBarProps) {
  const { max, boost, last } = props;
  const track = useRef<HTMLDivElement>(null), fill = useRef<HTMLSpanElement>(null), lost = useRef<HTMLSpanElement>(null), low = useRef<HTMLSpanElement>(null);
  const glows = useRef<(HTMLSpanElement | null)[]>([]), glow = useRef(0), badge = useRef<HTMLElement>(null);
  const now = useRef(props);
  now.current = props;
  const m = useRef({ shown: props.value / max, speed: 0, lost: 0, hold: 0, beat: 0, level: '', told: 0 });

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
      // Moved, not squeezed: patterns and round ends keep their shape.
      fill.current!.style.transform = `translateX(${(x - 1) * 100}%)`;
      lost.current!.style.transform = `translateX(${(Math.min(1, s.lost) - 1) * 100}%)`;
      lost.current!.style.opacity = s.lost > x ? '1' : '0';
      const level = target > 0.5 ? 'high' : target > LOW ? 'mid' : 'low';
      if (level !== s.level) { if (level === 'low' && s.level) p.onLow?.(); s.level = level; track.current!.dataset.level = level; }
      // The last quarter beats, faster as it empties.
      if (level === 'low') s.beat += dt * Math.PI * (1.4 + 3.2 * (1 - target / LOW));
      low.current!.style.opacity = level !== 'low' ? '0' : reducedMotion() ? '1' : String(0.3 + 0.7 * Math.abs(Math.sin(s.beat)));
      if (t - s.told > 500) { s.told = t; track.current!.setAttribute('aria-valuenow', String(Math.round(target * p.max))); }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const seen = useRef(last?.questionId);
  useEffect(() => {
    if (!last || last.questionId === seen.current) return;
    seen.current = last.questionId;
    const el = track.current!, s = m.current, up = last.correct; // on a full bar a right answer changes nothing, but still counts
    el.dataset.jump = up ? 'up' : 'down';
    s.told = 0; // tell the new value at once
    if (up) {
      // Three of them take turns, so that the next win does not cut off the glow of this one.
      const g = glows.current[glow.current++ % 3];
      animate(g, [{ transform: 'translateX(-100%)', opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'translateX(420%)', opacity: 0 }], { duration: 620, easing: 'cubic-bezier(.3,.1,.4,1)' });
      animate(el, [{ transform: 'none' }, { transform: 'scaleY(1.14)', offset: 0.3 }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
    } else if (!reducedMotion()) {
      s.lost = Math.max(s.lost, s.shown);
      s.hold = performance.now() + HOLD_MS;
      s.shown = Math.max(0, s.shown + last.delta / now.current.max); s.speed = 0;
      animate(el, [0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 240 });
    }
    const t = setTimeout(() => { delete el.dataset.jump; }, 380);
    return () => clearTimeout(t);
  }, [last]);

  const charged = useRef(boost.level);
  useEffect(() => {
    if (boost.level > charged.current) {
      animate(badge.current, [{ transform: 'scale(.4)' }, { transform: 'scale(1.5)', offset: 0.45 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
      animate(track.current, [{ filter: 'brightness(1)' }, { filter: 'brightness(1.5)', offset: 0.25 }, { filter: 'brightness(1)' }], { duration: 460 });
    }
    charged.current = boost.level;
  }, [boost.level]);

  return (
    <div className="energy-box">
      <div ref={track} className="energy" role="meter" aria-label="Energy" aria-valuemin={0} aria-valuemax={max} data-boost={boost.level}>
        <span ref={lost} className="energy-lost" />
        <span ref={fill} className="energy-fill"><span ref={low} className="energy-low" /></span>
        {[0, 1, 2].map((i) => <span key={i} ref={(el) => { glows.current[i] = el; }} className="energy-glow" />)}
        <span className="energy-charge" aria-hidden="true">
          {[0, 1, 2].map((i) => <i key={i}><b style={{ transform: `scaleX(${boost.level > i ? 1 : boost.level === i ? boost.progress : 0})` }} /></i>)}
        </span>
      </div>
      <b ref={badge} className={`energy-factor num${boost.factor > 1 ? '' : ' muted'}`}><span className="sr-only">Boost </span>×{boost.factor}</b>
    </div>
  );
}
