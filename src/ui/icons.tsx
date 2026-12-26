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
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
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
  // modes
  survival: <><rect x="3" y="8" width="16" height="9" rx="2" /><path d="M21.5 11v3M12 8.5l-2.5 4h3l-1.5 4" /></>,
  casual: <><path d="M4 19c4-1 3-6 8-7s4-6 8-7" /><circle cx="4" cy="19" r="1.5" /><circle cx="20" cy="5" r="1.5" /></>,
  versus: <path d="M4 5l9 9M4 5h4M4 5v4M20 5l-9 9M20 5h-4M20 5v4M7 15l3 3M17 15l-3 3M8 17l-3 3M16 17l3 3" />,
  learn: <path d="M12 7c-2-1.8-5-2-8-1.5v12c3-.5 6-.3 8 1.5 2-1.8 5-2 8-1.5v-12c-3-.5-6-.3-8 1.5zM12 7v12" />,
  // minigames
  streetview: <><circle cx="12" cy="6" r="2.5" /><path d="M9 11h6l-1 5h-4zM7 18c-2 .4-3 1-3 1.7C4 21 8 21.5 12 21.5s8-.5 8-1.8c0-.7-1-1.3-3-1.7" /></>,
  'flag-name': <path d="M6 21V4M6 5c4-2.5 7 2.5 12 0v9c-5 2.5-8-2.5-12 0" />,
  'territory-name': <><path d="M4 8l5-4 6 2 5 4-2 6 1 4-7-1-5 1-3-5z" /><path d="M10.2 10.2a2 2 0 1 1 2.6 2c-.6.2-.8.5-.8 1.1M12 15.8v.01" /></>,
  'capital-name': <><circle cx="12" cy="12" r="8.5" /><path d="M12 7l1.5 3.3 3.5.4-2.6 2.4.7 3.6-3.1-1.8-3.1 1.8.7-3.6L7 10.7l3.5-.4z" /></>,
  'city-locate': <><circle cx="12" cy="12" r="6" /><path d="M12 2.5v6M12 15.5v6M2.5 12h6M15.5 12h6" /></>,
  'line-city': <><path d="M4 20L20 4" /><path d="M3.5 14.5L14.5 3.5M9.5 20.5l11-11" strokeDasharray="2.5 3" /></>,
  'territory-click': <><path d="M10 18l-4-1-3-5 1-6 6-3 6 2 4 4" /><path d="M12 11l8.5 3.5-3.7 1.6-1.6 3.7z" /></>,
  'country-path': <><path d="M3 9l5-4 4 4-2 5-5 1zM12 9l5-3 4 4-1 5-5 1-5-2M10 14l1 5 4 1 .5-4" /></>,
  'city-path': <><circle cx="5" cy="17.5" r="2.5" /><circle cx="19" cy="6.5" r="2.5" /><path d="M7.2 16.2L11 10l3 4 3.2-5.5" /></>,
  'stat-guess': <path d="M4 20h16M6.5 20v-6M11 20V9M15.5 20V4M20 9h-2" />,
  'stat-match': <path d="M4 6h5M4 12h5M4 18h5M15 6h5M15 12h5M15 18h5M9 6l6 6M9 12l6-6M9 18h6" />,
};
export type IconName = GameMode | MinigameId | 'globe' | 'back' | 'next' | 'close' | 'check' | 'plus' | 'minus' | 'search' | 'sliders' | 'settings' | 'palette'
  | 'sun' | 'moon' | 'system' | 'bookmark' | 'people' | 'link' | 'copy' | 'edit' | 'trash' | 'menu' | 'flame' | 'crown' | 'offline';

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {P[name]}
  </svg>
);
