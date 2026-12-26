import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate } from '../ui/feel.ts';
import { MiniGlobe } from '../ui/MiniGlobe.tsx';

/** Where the globe was on Home when the game started. */
let from: DOMRect | null = null;
export const launchFrom = (el: Element | null) => { from = el?.getBoundingClientRect() ?? null; };

/** While a game loads, the globe from Home moves to the middle; the real one then fades in under it. Never in the way of a press. */
export function Launch({ done = false }: { done?: boolean }) {
  const globe = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(done);
  useLayoutEffect(() => {
    const el = globe.current, a = from;
    from = null;
    if (!el || !a?.width) return;
    const b = el.getBoundingClientRect();
    animate(el, [{ transform: `translate(${a.x + a.width / 2 - b.x - b.width / 2}px, ${a.y + a.height / 2 - b.y - b.height / 2}px) scale(${a.width / b.width})` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.3,.9,.3,1)' });
  }, []);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setGone(true), 420); return () => clearTimeout(t); }, [done]);
  if (gone) return null;
  return <div className={`launch${done ? ' done' : ''}`} role="status" aria-label={done ? undefined : 'Loading'}><div ref={globe} className="launch-globe"><MiniGlobe /></div></div>;
}
