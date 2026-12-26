/** Game feel shared by the shell and the globe side: sounds, and whether motion is wanted. Timings are the --t-* and --ease-* tokens in app.css. */
export { isMuted, play, setMuted, subscribeMuted, type Sound } from './sound.ts';

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reducedMotion = (): boolean => !!query?.matches;

/** Runs a short animation unless motion is unwanted. Never wait for it. */
export function animate(el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | undefined {
  return el && !reducedMotion() ? el.animate?.(frames, options) : undefined;
}

/** A copy of what is written in `from` flies to `to`, e.g. points to the score. */
export function flyTo(from: Element, to: Element, className = 'fly'): void {
  if (reducedMotion() || !from.animate) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(), el = document.createElement('span');
  el.className = className;
  el.textContent = from.textContent;
  el.setAttribute('aria-hidden', 'true');
  el.style.left = `${a.left}px`; el.style.top = `${a.top}px`;
  document.body.append(el);
  const x = b.left + b.width / 2 - a.left - a.width / 2, y = b.top + b.height / 2 - a.top - a.height / 2;
  el.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${x * 0.35}px, ${y * 0.35 + 34}px) scale(1.25)`, opacity: 1, offset: 0.35 }, { transform: `translate(${x}px, ${y}px) scale(.7)`, opacity: 0.2 }],
    { duration: 520, easing: 'cubic-bezier(.4,0,.3,1)' }).finished.catch(() => {}).finally(() => el.remove());
}
