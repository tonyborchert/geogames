import { useEffect, useRef } from 'react';
import { reducedMotion } from './feel.ts';

/** A number that counts to its value. Assistive tech and React always have the real one. */
export function CountUp({ value, from, ms = 600, delay = 0 }: { value: number; from?: number; ms?: number; delay?: number }) {
  const el = useRef<HTMLSpanElement>(null), shown = useRef(from ?? value);
  useEffect(() => {
    const start = shown.current, t0 = performance.now() + delay, write = (n: number) => { shown.current = n; if (el.current) el.current.textContent = Math.round(n).toLocaleString('en'); };
    if (start === value || reducedMotion()) { write(value); return; }
    let frame = 0;
    const step = () => {
      const k = Math.min(1, Math.max(0, (performance.now() - t0) / ms));
      write(start + (value - start) * (1 - (1 - k) ** 3));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // Only a new value starts it; how long it takes is settled then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <><span ref={el} aria-hidden="true" /><span className="sr-only">{value.toLocaleString('en')}</span></>;
}
