import { memo, useId, type ReactNode } from 'react';
import type { MinigameId } from '@shared/types.ts';
import { BRAZIL, CAPITAL, CLICK, FAN, HOP, ITALY, NAME, PIN, SMALL, TRIP } from './scenePaths.ts';

/** Tenths, as in scenePaths.ts. */
const T = ({ children }: { children: ReactNode }) => <g transform="scale(.1)">{children}</g>;
const Map = ({ land, borders }: { land: string; borders?: string }) => <><path className="sc-land" d={land} />{borders && <path className="sc-border" d={borders} />}</>;
const Dot = ({ at: [x, y], r = 42, className = 'sc-city' }: { at: readonly [number, number]; r?: number; className?: string }) => <circle className={className} cx={x} cy={y} r={r} />;
const Ask = ({ x, y }: { x: number; y: number }) => <g className="sc-ask"><rect x={x - 11} y={y - 10} width="22" height="20" rx="6" /><text x={x} y={y + 5.5}>?</text></g>;
const PIN_PATH = 'M0 0C-9-12-13-17-13-24a13 13 0 0 1 26 0C13-17 9-12 0 0z';

function Fan() {
  const id = useId();
  return <>
    <circle className="sc-sea" cx="80" cy="50" r="74" />
    <T><path className="sc-land" d={FAN.land} /></T>
    <clipPath id={id}><path transform="scale(.1)" d={FAN.wedge} /></clipPath>
    <g className="sc-fan">
      <g clipPath={`url(#${id})`}><path className="sc-wedge" transform="scale(.1)" d={FAN.wedge} /><path className="sc-core" transform="scale(.1)" d={FAN.core} /></g>
      <T><path className="sc-edge" d={FAN.wedge} /><path className="sc-line" d={FAN.line} /></T>
    </g>
    <T><Dot at={FAN.city} r={48} className="sc-origin" /></T>
  </>;
}
function Flag({ src = 'flags/ZAF.svg' }: { src?: string }) {
  const id = useId();
  return <>
    <clipPath id={id}><path d="M38 24C60 10 84 32 126 17V71C84 86 60 64 38 78z" /></clipPath>
    <g className="sc-flag">
      <image href={`${import.meta.env.BASE_URL}data/${src}`} x="37" y="14" width="90" height="67" preserveAspectRatio="none" clipPath={`url(#${id})`} />
      <path className="sc-fold" d="M54 17C62 16 70 18 80 21V75C70 72 62 70 54 71zM104 24C112 22 119 20 126 17V71C119 74 112 76 104 78z" />
    </g>
    <path className="sc-pole" d="M36 10V100" />
  </>;
}

/** What a minigame looks like, in a few shapes. Everything is coloured by the tokens of the globe, in app.css. */
const SCENES: Record<MinigameId, (p: { src?: string }) => ReactNode> = {
  streetview: () => <>
    <path className="sc-hill" d="M0 58C20 40 40 42 58 52S98 34 122 46 150 44 160 48V62H0z" />
    <path className="sc-ground" d="M0 56H160V100H0z" />
    <path className="sc-road" d="M74 56H86L128 100H26z" />
    <path className="sc-lane" d="M79.400 60H80.600L81.200 67H78.800zM78.500 72H81.500L82.500 82H77.500zM77 88H83L84.500 100H75.500z" />
    <path className="sc-house" d="M16 58V40L27 31 38 40V58zM108 57V43H128V57z" />
    <g className="sc-inset"><circle className="sc-sea" cx="133" cy="76" r="17" /><g transform="translate(111 62.300) scale(.0274)"><path className="sc-land" d={NAME.land} /></g><circle className="sc-rim" cx="133" cy="76" r="17" /><path className="sc-pin" transform="translate(133 77) scale(.5)" d={PIN_PATH} /></g>
  </>,
  'flag-name': Flag,
  'territory-name': () => <><circle className="sc-sea" cx="80" cy="50" r="62" /><T><Map {...NAME} /><path className="sc-hit sc-light" d={NAME.hit} /></T><Ask x={45} y={34} /></>,
  'outline-name': () => <T><path className="sc-shape" d={ITALY} /></T>,
  'capital-name': () => <><T><Map {...CAPITAL} /><path className="sc-hit" d={CAPITAL.hit} /><Dot at={CAPITAL.city} r={50} /></T><Ask x={CAPITAL.city[0] / 10 - 20} y={CAPITAL.city[1] / 10 - 15} /></>,
  'city-locate': () => <><T><Map {...PIN} /></T><g transform={`translate(${PIN.city[0] / 10} ${PIN.city[1] / 10})`}><ellipse className="sc-shade" rx="11" ry="3" /><g className="sc-drop"><path className="sc-pin" transform="scale(1.500)" d={PIN_PATH} /><circle className="sc-hole" cy="-36" r="7" /></g></g></>,
  'line-city': Fan,
  'territory-click': () => <><circle className="sc-sea" cx="80" cy="50" r="98" /><T><Map {...CLICK} /><path className="sc-hit sc-light" d={CLICK.hit} /></T>
    <path className="sc-hand" transform="translate(84 42) scale(1.900)" d="M8.200 13.500V4.500a1.700 1.700 0 0 1 3.400 0V10a1.700 1.700 0 0 1 3.200 0.400 1.700 1.700 0 0 1 3.100 0.600 1.600 1.600 0 0 1 3.100 0.800V16a6.500 6.500 0 0 1-6.500 6.500h-1.500a7 7 0 0 1-5.600-2.800L4 15.300a1.700 1.700 0 0 1 2.600-2.200z" /></>,
  'country-path': () => <T><path className="sc-from" d={HOP.from} /><path className="sc-good sc-light" d={HOP.over} /><path className="sc-to" d={HOP.to} /><path className="sc-border" d={HOP.borders} /></T>,
  'city-path': () => <T><path className="sc-from" d={TRIP.from} /><path className="sc-good" d={TRIP.over} /><path className="sc-to" d={TRIP.to} /><path className="sc-border" d={TRIP.borders} /><path className="sc-route" d={TRIP.line} /><Dot at={TRIP.a} className="sc-a" r={52} /><Dot at={TRIP.b} className="sc-b" r={52} /></T>,
  'stat-guess': () => <><T><path className="sc-hit" d={BRAZIL} /></T><rect className="sc-field" x="82" y="33" width="42" height="34" rx="7" /><text className="sc-word sc-ask" x="103" y="57.500">?</text><g className="sc-figure"><text x="137" y="56">m</text></g></>,
  'stat-match': () => <>{['1.4 bn', '27 m', '118 m'].map((n, i) => { const x = 7 + i * 50; return (
    <g key={n}><rect className="sc-card" x={x} y="10" width="46" height="80" rx="6" /><g className="sc-figure"><text x={x + 23} y="28">{n}</text></g>
      <rect className={i === 1 ? 'sc-slot' : 'sc-filled'} x={x + 4} y="38" width="38" height="48" rx="4" /></g>); })}
    <text className="sc-word sc-ask" x="80" y="69.500">?</text><T><path className="sc-hit" d={SMALL[0]} /><path className="sc-hit" d={SMALL[1]} /></T></>,
};
export const Scene = memo(({ game, flag }: { game: MinigameId; /** Instead of the usual one, below public/data. */ flag?: string }) => {
  const Inner = SCENES[game];
  return <svg className={`scene sc-${game}`} viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><Inner src={flag} /></svg>;
});
