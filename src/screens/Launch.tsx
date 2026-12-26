import { useEffect, useState } from 'react';
import { MiniGlobe } from '../ui/MiniGlobe.tsx';

/** Covers a game until its first question is drawn; the globe shows only when that takes a while. Never in the way of a press. */
export function Launch({ done }: { done: boolean }) {
  const [gone, setGone] = useState(done);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setGone(true), 300); return () => clearTimeout(t); }, [done]);
  return gone ? null : <div className={`launch calm${done ? ' done' : ''}`} role="status" aria-label={done ? undefined : 'Loading'}><MiniGlobe detail /></div>;
}
