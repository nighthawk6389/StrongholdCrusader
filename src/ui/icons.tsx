import type { ReactNode } from 'react';

/**
 * The game's own icons, drawn on a 24×24 grid in the colour of the text beside them. Emoji look different on every
 * phone (and out of place on all of them), so nothing on screen uses them.
 */
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const ICON_PATHS = {
  funds: <path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
  timber: (
    <g fill="currentColor">
      <rect x="3" y="6" width="18" height="4" rx="1" />
      <rect x="3" y="11" width="18" height="4" rx="1" opacity="0.8" />
      <rect x="3" y="16" width="18" height="4" rx="1" opacity="0.6" />
    </g>
  ),
  concrete: (
    <g fill="currentColor">
      <rect x="3" y="12" width="8" height="8" rx="1" />
      <rect x="13" y="12" width="8" height="8" rx="1" opacity="0.8" />
      <rect x="8" y="4" width="8" height="7" rx="1" opacity="0.65" />
    </g>
  ),
  food: (
    <g fill="currentColor">
      <circle cx="12" cy="14" r="7" />
      <path d="M12 7c0-2 1-3.5 3-4" stroke="currentColor" strokeWidth="2" fill="none" />
    </g>
  ),
  people: (
    <g fill="currentColor">
      <circle cx="9" cy="7.5" r="3.2" />
      <path d="M3 20c0-4 2.7-6.5 6-6.5s6 2.5 6 6.5z" />
      <circle cx="17" cy="9" r="2.6" opacity="0.7" />
      <path d="M14.5 20c.3-2.8 1.5-5 4-5 2.3 0 3.5 2 3.5 5z" opacity="0.7" />
    </g>
  ),
  steel: (
    <g fill="currentColor">
      <path d="M3 17l4-9h14l-4 9z" />
      <path d="M5 21l3-3h12l-3 3z" opacity="0.7" />
    </g>
  ),
  power: <path d="M13 2L4 14h6l-1 8 9-12h-6z" fill="currentColor" />,
  fuel: <path d="M12 3c3.2 4.6 6 8 6 11.2a6 6 0 0 1-12 0C6 11 8.8 7.6 12 3z" fill="currentColor" />,
  build: (
    <path d="M14 4l6 6-2 2-2-2-7 7.5a2 2 0 0 1-3-3L13 7l-1-1z" fill="currentColor" />
  ),
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" />,
  pause: <path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor" />,
  close: <path d="M6 6l12 12M18 6L6 18" {...line} strokeWidth={2.6} />,
  check: <path d="M4.5 12.5l5 5 10-11" {...line} strokeWidth={2.8} />,
  back: <path d="M14.5 5l-7 7 7 7" {...line} strokeWidth={2.6} />,
  next: <path d="M9.5 5l7 7-7 7" {...line} strokeWidth={2.6} />,
  lock: (
    <g>
      <rect x="5" y="11" width="14" height="9.5" rx="1.5" fill="currentColor" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" {...line} />
    </g>
  ),
  settings: (
    <g>
      <circle cx="12" cy="12" r="5.4" {...line} strokeWidth={3} />
      <path d="M12 2.6v3M12 18.4v3M2.6 12h3M18.4 12h3M5.4 5.4l2.1 2.1M16.5 16.5l2.1 2.1M18.6 5.4l-2.1 2.1M7.5 16.5l-2.1 2.1" {...line} strokeWidth={3} strokeLinecap="butt" />
    </g>
  ),
  fullscreen: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" {...line} strokeWidth={2.4} />,
  menu: <path d="M4 6.5h16M4 12h16M4 17.5h16" {...line} strokeWidth={2.4} />,
  alert: (
    <g>
      <path d="M12 3.5L2.8 19.6h18.4z" {...line} />
      <path d="M12 9.5v4.6M12 16.7v.3" {...line} />
    </g>
  ),
  rotate: <path d="M5 12a7 7 0 1 0 2.4-5.3M4.6 3.8l2.6 3-3.2 2.4" {...line} />,
  fire: <path d="M12.6 2.5c.8 3.6 5.9 6 5.9 11.4a6.5 6.5 0 0 1-13 0c0-2.4 1.2-4.2 2.6-5.6.2 1.7.8 2.7 1.8 3.3-.3-3.6.7-6.7 2.7-9.1z" fill="currentColor" />,
  upgrade: <path d="M12 20V10M6.5 13L12 7.4l5.5 5.6M5 3.8h14" {...line} strokeWidth={2.6} />,
  flag: (
    <g>
      <path d="M6 3v18" {...line} />
      <path d="M6 4h12.5l-3.4 4 3.4 4H6z" fill="currentColor" />
    </g>
  ),
  flare: (
    <g>
      <path d="M12 9.5v4.2l-2.4 7.8" {...line} />
      <circle cx="12" cy="7.6" r="2.6" fill="currentColor" />
      <path d="M12 1.6v1.6M6.4 7.6H4.8M19.2 7.6h-1.6M7.8 3.4l1.1 1.1M16.2 3.4l-1.1 1.1" {...line} />
    </g>
  ),
  advance: (
    <g>
      <circle cx="12" cy="12" r="6" {...line} />
      <path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5" {...line} />
    </g>
  ),
  patrol: <path d="M4 8.5h14M14.4 4.6l4 3.9-4 3.9M20 15.5H6M9.6 11.6l-4 3.9 4 3.9" {...line} />,
  quiet: (
    <g>
      <path d="M3.5 9.5v5h3.6l4.9 4V5.5l-4.9 4z" fill="currentColor" />
      <path d="M16 9.2l5 5.6M21 9.2l-5 5.6" {...line} />
    </g>
  ),
  hold: (
    <g>
      <path d="M12 3l7.5 2.8v5.6c0 4.7-3.1 7.9-7.5 9.6-4.4-1.7-7.5-4.9-7.5-9.6V5.8z" {...line} />
      <path d="M12 7.5v7.5M8.4 11.2h7.2" {...line} />
    </g>
  ),
  box: <path d="M4 8V4h4M11 4h3M17 4h3v4M20 11v3M20 17v3h-3M14 20h-3M8 20H4v-3M4 14v-3" {...line} />,
  battery: (
    <g>
      <rect x="2.5" y="7.5" width="16.5" height="9" rx="1.5" {...line} />
      <rect x="5.2" y="10.2" width="8" height="3.6" fill="currentColor" />
      <path d="M21.5 10.5v3" {...line} />
    </g>
  ),
  frag: (
    <g>
      <path d="M12 9.2c4 0 6.2 2.6 6.2 6s-2.4 6.3-6.2 6.3-6.2-2.9-6.2-6.3 2.2-6 6.2-6z" fill="currentColor" />
      <path d="M10 9.2V6h4v3.2M14 6h3.2l1.6 5" {...line} />
      <circle cx="7.6" cy="5.6" r="1.9" {...line} />
      <path d="M6.2 15.3h11.6M12 9.5v11.8" stroke="#14110d" strokeWidth="1.3" />
    </g>
  ),
  low: (
    <g>
      <circle cx="9" cy="6.5" r="2.3" fill="currentColor" />
      <path d="M9.5 9.5l2.5 4.2 4.5.6M12 13.7l-2.6 3 1.4 3.8M9.4 16.7H5.2" {...line} />
      <path d="M3 21h18" {...line} />
    </g>
  ),
  flash: (
    <g>
      <rect x="7.5" y="9" width="8" height="12" rx="1.6" fill="currentColor" />
      <path d="M9 9V5.5h5V9M14 5.5l4.5 1.5v5" {...line} />
      <path d="M7.5 13h8M7.5 17h8" stroke="#14110d" strokeWidth="1.4" />
    </g>
  ),
  charge: (
    <g>
      <rect x="3.5" y="9" width="17" height="11" rx="1.5" fill="currentColor" />
      <path d="M12 9V6.5c0-2 1.5-3 3.5-3h2" {...line} />
      <path d="M8.2 9v11M15.8 9v11" stroke="#14110d" strokeWidth="1.6" />
    </g>
  ),
  sensor: (
    <g>
      <path d="M12 21v-8" {...line} />
      <circle cx="12" cy="11" r="2.4" fill="currentColor" />
      <path d="M7.4 15.2a6.3 6.3 0 0 1 0-8.5M16.6 6.7a6.3 6.3 0 0 1 0 8.5M4.3 18a10.5 10.5 0 0 1 0-14.1M19.7 3.9a10.5 10.5 0 0 1 0 14.1" {...line} />
    </g>
  ),
  radio: (
    <g>
      <rect x="6" y="8" width="11" height="13" rx="1.5" fill="currentColor" />
      <path d="M8.5 8V2.5" {...line} />
      <path d="M9 11.5h5M9 14h5" stroke="#14110d" strokeWidth="1.5" />
      <path d="M20 9.5a4 4 0 0 1 0 5" {...line} />
    </g>
  ),
  book: (
    <g>
      <path d="M12 6.2C10 4.7 7 4.2 3.5 4.5v13.6c3.5-.3 6.5.2 8.5 1.7 2-1.5 5-2 8.5-1.7V4.5C17 4.2 14 4.7 12 6.2z" {...line} />
      <path d="M12 6.2v13.6" {...line} />
    </g>
  ),
  star: <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.5 1.2 6.4L12 17.2l-5.7 3.2 1.2-6.4L2.8 9.5l6.4-.8z" fill="currentColor" />,
  info: (
    <g>
      <circle cx="12" cy="12" r="8.6" {...line} />
      <path d="M12 11.2v5M12 7.6v.3" {...line} />
    </g>
  ),
  up: <path d="M12 6l8 12H4z" fill="currentColor" />,
  down: <path d="M12 18L4 6h16z" fill="currentColor" />,
  steady: <path d="M4 10h16v4H4z" fill="currentColor" />,
  ramp: <path d="M3 19.5L20.5 7v12.5z" fill="currentColor" />,
  run: <path d="M5 5l7 7-7 7M12.5 5l7 7-7 7" {...line} />,
  sound: (
    <g>
      <path d="M3.5 9.5v5h3.6l4.9 4v-13l-4.9 4z" fill="currentColor" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.3a8 8 0 0 1 0 11.4" {...line} />
    </g>
  ),
  tip: (
    <g>
      <path d="M8.6 15.6c-2-1.3-3.1-3.2-3.1-5.5a6.5 6.5 0 0 1 13 0c0 2.3-1.1 4.2-3.1 5.5v1.9H8.6z" {...line} />
      <path d="M9.5 21h5" {...line} />
    </g>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICON_PATHS;

/** An icon beside text says nothing of its own to a screen reader; one that stands alone needs a `label`. */
export function Icon({ name, size = 16, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className="icon" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {ICON_PATHS[name]}
    </svg>
  );
}
