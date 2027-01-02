import { reducedMotion } from './feel.ts';

export interface Spot { x: number; y: number }

/**
 * Small lights that fly from one place on the screen to another, one after the other for `ms`. Both ends are asked anew for each,
 * because the globe turns and the bar fills meanwhile. Returns how to stop it. They take no clicks and clean up after themselves.
 */
export function fly({ from, to, count, ms, paint, into }: { from(): Spot | null; to(): Spot | null; count: number; ms: number; /** A token of theme.css. */ paint: string; into: Element }): () => void {
  if (reducedMotion() || typeof into.animate !== 'function') return () => {};
  const timers = Array.from({ length: count }, (_, i) => window.setTimeout(() => {
    const a = from(), b = to();
    if (!a || !b) return;
    const el = spark(into, paint), bend = ((i % 2 ? 1 : -1) * (30 + ((i * 47) % 70))), mid = { x: (a.x + b.x) / 2 + bend, y: a.y + (b.y - a.y) * 0.4 };
    void run(el, [
      { transform: `translate(${a.x}px, ${a.y}px) scale(0)`, easing: 'ease-out' },
      { transform: `translate(${mid.x}px, ${mid.y}px) scale(1.25)`, offset: 0.45, easing: 'ease-in' },
      { transform: `translate(${b.x}px, ${b.y}px) scale(.5)` },
    ], 520);
  }, (i * ms) / count));
  return () => timers.forEach(clearTimeout);
}

/** Pieces thrown off in all directions: a boost that builds up, or one that breaks. */
export function burst(at: Spot, count: number, paint: string, into: Element, reach = 46): void {
  if (reducedMotion() || typeof into.animate !== 'function') return;
  for (let i = 0; i < count; i++) {
    const turn = (i / count) * 2 * Math.PI + 0.4, far = reach * (0.6 + ((i * 37) % 50) / 60);
    void run(spark(into, paint), [
      { transform: `translate(${at.x}px, ${at.y}px) scale(1)`, opacity: 1, easing: 'cubic-bezier(.1, .7, .4, 1)' },
      { transform: `translate(${at.x + Math.cos(turn) * far}px, ${at.y + Math.sin(turn) * far + 10}px) scale(.2)`, opacity: 0 },
    ], 480 + ((i * 53) % 160));
  }
}

function spark(into: Element, paint: string): HTMLElement {
  const el = document.createElement('i');
  el.className = 'spark';
  el.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--spark', `var(${paint})`);
  return into.appendChild(el);
}
function run(el: HTMLElement, frames: Keyframe[], duration: number): void {
  const a = el.animate(frames, { duration, fill: 'forwards' });
  a.onfinish = a.oncancel = () => el.remove();
}
/** The middle of an element on the screen. */
export const middleOf = (el: Element | null | undefined): Spot | null => { const r = el?.getBoundingClientRect(); return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; };
