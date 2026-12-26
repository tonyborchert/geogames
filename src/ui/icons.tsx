import type { JSX } from 'react';
import type { GameMode, MinigameId } from '@shared/types.ts';

const P: Record<string, JSX.Element> = {
  back: <path d="M15 5l-7 7 7 7M8 12h12" />,
  next: <path d="M9 5l7 7-7 7M16 12H4" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></>,
  sliders: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M10.3 3h3.4l.5 2.6 1.9 1.1 2.5-.9 1.7 2.9-2 1.7v2.2l2 1.7-1.7 2.9-2.5-.9-1.9 1.1-.5 2.6h-3.4l-.5-2.6-1.9-1.1-2.5.9-1.7-2.9 2-1.7v-2.2l-2-1.7 1.7-2.9 2.5.9 1.9-1.1z" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3.8 8.5h16.4M3.8 15.5h16.4" /></>,
  palette: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" /></>,
  moon: <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" />,
  system: <><rect x="3.5" y="5" width="17" height="11" rx="1.5" /><path d="M9 20h6" /></>,
  bookmark: <path d="M7 4h10v16l-5-4-5 4z" />,
  people: <><circle cx="9" cy="9" r="3" /><path d="M3.5 19c.4-3.4 2.5-5 5.5-5s5.1 1.6 5.5 5M15.5 6.3a3 3 0 0 1 0 5.4M17 14.3c2 .6 3.2 2.2 3.5 4.7" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="1.5" /><path d="M15.5 8.5v-4h-11v11h4" /></>,
  edit: <path d="M5 19l1-4L16 5l3 3L9 18z" />,
  trash: <path d="M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7" />,
  flame: <path d="M12 3c1 4 5 5.5 5 10.5a5 5 0 0 1-10 0c0-2 1-3.2 2-4.5.6 1 1.2 1.6 2 2 .5-3-.4-5.5 1-8z" />,
  crown: <path d="M4 18h16l1-10-5 4-4-7-4 7-5-4z" />,
  offline: <path d="M4 4l16 16M8.5 15.5a5 5 0 0 1 6 0M5 12a10 10 0 0 1 4-2.4M19 12a10 10 0 0 0-5-2.7M12 19h.01" />,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.7-.9 1.5M12 16.5v.01" /></>,
  down: <path d="M6 9.5l6 6 6-6" />,
  restart: <path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" />,
  sound: <><path d="M4 9.5h3.500L12 5.5v13L7.5 14.5H4z" /><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" /></>,
  mute: <><path d="M4 9.5h3.500L12 5.5v13L7.5 14.5H4z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></>,
  // modes
  survival: <path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z" fill="currentColor" fillOpacity=".28" />,
  casual: <><path d="M4 19c4-1 3-6 8-7s4-6 8-7" /><circle cx="4" cy="19" r="1.5" /><circle cx="20" cy="5" r="1.5" /></>,
  versus: <path d="M4 5l9 9M4 5h4M4 5v4M20 5l-9 9M20 5h-4M20 5v4M7 15l3 3M17 15l-3 3M8 17l-3 3M16 17l3 3" />,
  learn: <path d="M12 7c-2-1.8-5-2-8-1.5v12c3-.5 6-.3 8 1.5 2-1.8 5-2 8-1.5v-12c-3-.5-6-.3-8 1.5zM12 7v12" />,
  // Minigames, one family: 24 px grid, 1.8 px round strokes, soft fill for land, solid fill for what is asked.
  // A person who can turn all the way round.
  streetview: <><circle cx="12" cy="4.6" r="2.6" fill="currentColor" stroke="none" /><path d="M8.6 9h6.8l-.9 5.6h-1l-.5 4.4h-2l-.5-4.4h-1z" fill="currentColor" stroke="none" /><path d="M7.5 15.4C4.7 16 3 16.9 3 18c0 1.8 4 3.2 9 3.200s9-1.4 9-3.200c0-1.1-1.7-2-4.5-2.6" /></>,
  'flag-name': <><path d="M5 21.500V3" /><path d="M5 4.500c4.5-2.3 8.5 2.3 14.5 0v9.500c-6 2.3-10-2.3-14.5 0z" fill="currentColor" fillOpacity=".28" /></>,
  // One filled country among its neighbours.
  'territory-name': <><path d="M2.5 4.500h19v15h-19z" /><path d="M2.5 10.500l5.5-1M10 4.500l-2 5M16 8.500l5.5-1.500M9 15l-1.5 4.500M16.5 15l5 1" /><path d="M8 9.500l4-1.5 4 .5 1.5 3-1 3.5-4 .5L9 15l-1.5-2.500z" fill="currentColor" /></>,
  // Only the coastline: Africa.
  'outline-name': <path d="M8 3.300c2-.7 3.8-.6 5.4.2 1.6-.2 3.1.3 3.9 1.300l2 4.600h2.600c-.5 2.5-3.5 4.3-4 6.3.3 1.9-1.5 2.9-2 4.3-.8 1.2-2 1.4-3.2.9-1.3-1.8-1.3-3.5-2-5.4.3-1.7-.9-2.4-1-3.9-1.6-.2-3.5.4-5-.8C3 9.5 2.8 8 3.9 6.3 4.9 4.8 6.3 3.9 8 3.300z" />,
  'capital-name': <path d="M12 2.500l2.9 6 6.6.9-4.8 4.6 1.2 6.500L12 17.300l-5.9 3.2 1.2-6.500L2.5 9.400l6.6-.9z" fill="currentColor" fillOpacity=".28" />,
  'city-locate': <><path d="M12 17.500c-3.6-4-5.5-6.8-5.5-9.400a5.5 5.5 0 0 1 11 0c0 2.6-1.9 5.4-5.5 9.400z" fill="currentColor" fillOpacity=".28" /><circle cx="12" cy="8" r="1.9" fill="currentColor" stroke="none" /><path d="M7 17.300c-2.6.5-4 1.2-4 2 0 1.3 4 2.2 9 2.200s9-.9 9-2.200c0-.8-1.4-1.5-4-2" /></>,
  // A line from a start, and how far a city is off it.
  'line-city': <><path d="M2 14.5C7 7 14 4 22 4.5" strokeWidth="2.4" /><path d="M12.5 7.5l2.3 5.5" strokeDasharray=".1 3.2" strokeWidth="2.4" /><circle cx="16.2" cy="17" r="3.6" fill="currentColor" fillOpacity=".28" /><circle cx="16.2" cy="17" r="1.2" fill="currentColor" stroke="none" /></>,
  'territory-click': <><path d="M9.5 17.5L4.5 16 2.5 10.5l2-5.5L10.5 2.5l6.5 1.5 3 4.5" fill="currentColor" fillOpacity=".28" /><path d="M10.5 9.5l11 4.2-4.6 2-2 4.8z" fill="currentColor" /></>,
  // From one country over the next into a third.
  'country-path': <><path d="M12 7.5l4 2.3v4.6l-4 2.3-4-2.3V9.8z" /><path d="M4.5 3l3.5 2v4.3l-3.5 2.2L1.5 9.5V5zM19.5 12.5l3 2v4.5l-3 2-3.5-2v-4.5z" fill="currentColor" /></>,
  'city-path': <><circle cx="5" cy="18" r="2.7" fill="currentColor" /><circle cx="19" cy="6" r="2.7" fill="currentColor" /><path d="M8.5 17.500c5 0 1.5-11 7-11.3" strokeDasharray="2.6 3" /></>,
  'stat-guess': <><path d="M2.5 21h19M5.5 21v-6M10.5 21v-9.5" strokeWidth="2.2" /><path d="M14 21V11h4.500v10" fill="currentColor" fillOpacity=".28" /><path d="M14 4.300a2.3 2.3 0 1 1 3.2 2.100c-.7.3-1 .7-1 1.4" /></>,
  'stat-match': <><rect x="2.5" y="4" width="6" height="4.5" rx="1" fill="currentColor" /><rect x="2.5" y="15.5" width="6" height="4.5" rx="1" /><rect x="15.5" y="4" width="6" height="4.5" rx="1" /><rect x="15.5" y="15.5" width="6" height="4.5" rx="1" fill="currentColor" /><path d="M8.5 6.300l7 11.400M8.5 17.700l7-11.4" /></>,
};
export type IconName = GameMode | MinigameId | 'globe' | 'back' | 'next' | 'close' | 'check' | 'plus' | 'minus' | 'search' | 'sliders' | 'settings' | 'palette'
  | 'sun' | 'moon' | 'system' | 'bookmark' | 'people' | 'link' | 'copy' | 'edit' | 'trash' | 'flame' | 'crown' | 'offline' | 'help' | 'down' | 'restart' | 'sound' | 'mute';

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {P[name]}
  </svg>
);
