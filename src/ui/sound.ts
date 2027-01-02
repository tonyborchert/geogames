/** Short sounds made in the browser, nothing to load. Silent until the first press, as browsers demand, and when muted. */
import { read, write } from './store.ts';

export type Sound = 'press' | 'perfect' | 'right' | 'air' | 'close' | 'wrong' | 'beat' | 'boost' | 'win' | 'record' | 'go' | 'tick' | 'fast' | 'step' | 'break';

let muted = read<boolean>('muted', false, (v) => typeof v === 'boolean');
const listeners = new Set<() => void>();
export const isMuted = () => muted;
export const subscribeMuted = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function setMuted(on: boolean): void { muted = on; write('muted', on); listeners.forEach((f) => f()); if (!on) play('press'); }

let audio: { ctx: AudioContext; out: GainNode } | null = null;
function unlock(): void {
  if (audio) { if (audio.ctx.state === 'suspended') void audio.ctx.resume(); return; }
  if (typeof AudioContext === 'undefined') return;
  const ctx = new AudioContext(), out = ctx.createGain();
  out.gain.value = 0.16;
  out.connect(ctx.destination);
  audio = { ctx, out };
}

/** One soft note: `at` and `len` in seconds, optionally sliding to another pitch. */
function note(freq: number, at: number, len: number, { type = 'sine', gain = 1, to = freq }: { type?: OscillatorType; gain?: number; to?: number } = {}): void {
  const { ctx, out } = audio!, t = ctx.currentTime + at, osc = ctx.createOscillator(), env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t + len);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(env).connect(out);
  osc.start(t); osc.stop(t + len + 0.02);
}
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19]; // pentatonic, so any two of them sound well together
const pitch = (n: number) => 523.25 * 2 ** (SCALE[Math.min(SCALE.length - 1, Math.max(0, n))]! / 12);

/** `n`: for 'right' the number of right answers in a row, for 'boost' the level, for 'tick' and 'step' how far it has come; they raise the pitch; for 'beat' how loud, 0..1. */
export function play(sound: Sound, n = 1): void {
  if (muted || !audio || audio.ctx.state !== 'running') return;
  switch (sound) {
    case 'press': note(320, 0, 0.05, { type: 'triangle', gain: 0.35, to: 210 }); break;
    case 'go': note(262, 0, 0.35, { type: 'triangle', gain: 0.6, to: 784 }); break;
    case 'right': note(pitch(n - 1), 0, 0.16, { type: 'triangle' }); note(pitch(n + 1), 0.07, 0.26, { type: 'triangle', gain: 0.8 }); break;
    case 'perfect': [0, 1, 3].forEach((s, i) => note(pitch(n - 1 + s), i * 0.06, 0.3, { type: 'triangle', gain: 0.9 })); break;
    case 'close': note(440, 0, 0.18, { type: 'triangle', gain: 0.7 }); break;
    case 'wrong': note(196, 0, 0.24, { type: 'triangle', gain: 0.9, to: 110 }); note(147, 0.02, 0.22, { gain: 0.6, to: 98 }); break;
    case 'beat': note(62, 0, 0.13, { gain: 0.7 + 0.5 * n, to: 46 }); note(56, 0.17 - 0.05 * n, 0.15, { gain: 0.45 + 0.35 * n, to: 42 }); break;
    case 'air': note(330, 0.05, 0.5, { gain: 0.35, to: 990 }); note(495, 0.12, 0.5, { gain: 0.2, to: 1320 }); break;
    case 'boost': [0, 1, 2].forEach((i) => note(pitch(n + i * 2), i * 0.05, 0.22, { type: 'triangle', gain: 0.7 })); break;
    case 'tick': note(pitch(n), 0, 0.07, { gain: 0.28 }); break;
    case 'fast': note(880, 0.05, 0.16, { type: 'triangle', gain: 0.45, to: 2640 }); note(2093, 0.2, 0.3, { gain: 0.3 }); break;
    case 'step': note(pitch(n), 0, 0.14, { type: 'triangle', gain: 0.8 }); note(pitch(n + 2), 0.06, 0.2, { type: 'triangle', gain: 0.5 }); break;
    case 'break': note(392, 0.06, 0.3, { type: 'triangle', gain: 0.6, to: 98 }); note(1175, 0.04, 0.1, { gain: 0.25, to: 587 }); break;
    case 'win': [0, 2, 3, 5].forEach((s, i) => note(pitch(s), i * 0.11, i === 3 ? 0.7 : 0.2, { type: 'triangle' })); break;
    case 'record': [0, 2, 4, 5, 7].forEach((s, i) => note(pitch(s), i * 0.07, i === 4 ? 0.9 : 0.18, { type: 'triangle', gain: 0.9 })); break;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    unlock();
    if ((e.target as Element | null)?.closest?.('button:not(:disabled), a, label, summary')) play('press');
  }, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}
