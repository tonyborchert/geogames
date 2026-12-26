import { useEffect, useRef } from 'react';
import { animate } from './feel.ts';

/** With a colour: pieces of it thrown up for the winner of a duel. Without: a ring of rays for a new record. */
export function Burst({ color }: { color?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    [...box.current!.children].forEach((el, i, all) => {
      const a = (i / all.length) * 2 * Math.PI;
      if (color) {
        const x = Math.cos(a) * (60 + (i * 37) % 90), up = -70 - ((i * 53) % 80);
        animate(el, [{ transform: 'none', opacity: 1 }, { transform: `translate(${x * 0.7}px, ${up}px) rotate(${i * 50}deg)`, opacity: 1, offset: 0.4 }, { transform: `translate(${x}px, 120px) rotate(${i * 140}deg)`, opacity: 0 }],
          { duration: 1100 + (i * 71) % 400, delay: 250, easing: 'cubic-bezier(.2,.6,.6,1)', fill: 'backwards' });
      } else {
        const at = (d: number, s: number) => `rotate(${a}rad) translateX(${d}px) scaleX(${s})`;
        animate(el, [{ transform: at(30, 0.1), opacity: 0 }, { transform: at(70, 1), opacity: 1, offset: 0.4 }, { transform: at(120, 0.1), opacity: 0 }], { duration: 700, delay: 500, easing: 'ease-out', iterations: 2 });
      }
    });
  }, [color]);
  return <span ref={box} className={`burst ${color ? 'pieces' : 'rays'}`} aria-hidden="true">{Array.from({ length: color ? 22 : 14 }, (_, i) => <i key={i} style={color ? { background: color } : undefined} />)}</span>;
}
