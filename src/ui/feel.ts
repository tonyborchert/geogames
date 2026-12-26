/** Game feel shared by the shell and the globe side: sounds, and whether motion is wanted. Timings are the --t-* and --ease-* tokens in app.css. */
export { isMuted, play, setMuted, subscribeMuted, type Sound } from './sound.ts';

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reducedMotion = (): boolean => !!query?.matches;

/** Runs a short animation unless motion is unwanted. Never wait for it. */
export function animate(el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | undefined {
  return el && !reducedMotion() ? el.animate?.(frames, options) : undefined;
}
