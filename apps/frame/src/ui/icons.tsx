import type { ReactNode } from "react";

/** Original 16px line icons. */
const ICONS = {
  logo: <path d="M3 6.5V3h3.5M9.5 3H13v3.5M13 9.5V13H9.5M6.5 13H3V9.5" />,
  move: <path d="M4 2.5V13l3-3 2.4 4 1.5-.8-2.3-3.8H12.5z" strokeLinejoin="round" />,
  frame: <path d="M5.5 2v12M10.5 2v12M2 5.5h12M2 10.5h12" />,
  rect: <rect x="3" y="3" width="10" height="10" rx="1" />,
  ellipse: <circle cx="8" cy="8" r="5.5" />,
  line: <path d="M3 13 13 3" />,
  pen: (
    <>
      <path d="M8 1.8 12.4 7l-2.6 6.2H6.2L3.6 7z" strokeLinejoin="round" />
      <path d="M8 1.8v5.4" />
      <circle cx="8" cy="8.6" r="1.1" />
    </>
  ),
  path: <path d="M2.5 12.5c3-9 8-9 11-1" />,
  text: <path d="M3 3.5h10M8 3.5v10M6 13.5h4" />,
  hand: <path d="M5 8.5V4a1 1 0 0 1 2 0v3.5M7 7V3a1 1 0 0 1 2 0v4M9 7V3.6a1 1 0 0 1 2 0V8M11 8V5.6a1 1 0 0 1 2 0V10c0 2.5-1.8 4-4.2 4-1.8 0-3-.8-4-2.3L3.2 9.4a1 1 0 0 1 1.6-1.2L5 8.5" strokeLinejoin="round" />,
  group: <rect x="2.5" y="2.5" width="11" height="11" rx="1" strokeDasharray="2 1.6" />,
  undo: <path d="M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7" />,
  redo: <path d="m10.5 3.5 3 3-3 3M13.5 6.5h-7a3.5 3.5 0 0 0 0 7H9" />,
  eye: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <path d="m2.5 2.5 11 11" />
    </>
  ),
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  unlock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7" />
    </>
  ),
  chevron: <path d="m6 4 4 4-4 4" />,
  plus: <path d="M8 3v10M3 8h10" />,
  minus: <path d="M3 8h10" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  trash: <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" strokeLinejoin="round" />,
  layers: <path d="m8 2 6 3.5L8 9 2 5.5zM2 9l6 3.5L14 9" strokeLinejoin="round" />,
  sliders: <path d="M3 4.5h10M3 11.5h10M6 3v3M10 10v3" />,
  alignLeft: <path d="M2.5 2v12M5 4.5h8v2.5H5zM5 9h5v2.5H5z" />,
  alignCenter: <path d="M8 2v12M3.5 4.5h9V7h-9zM5 9h6v2.5H5z" />,
  alignRight: <path d="M13.5 2v12M3 4.5h8V7H3zM6 9h5v2.5H6z" />,
  alignTop: <path d="M2 2.5h12M4.5 5H7v8H4.5zM9 5h2.5v5H9z" />,
  alignMiddle: <path d="M2 8h12M4.5 3.5H7v9H4.5zM9 5h2.5v6H9z" />,
  alignBottom: <path d="M2 13.5h12M4.5 3H7v8H4.5zM9 6h2.5v5H9z" />,
  distributeH: <path d="M2.5 2v12M13.5 2v12M6.5 4.5h3v7h-3z" />,
  distributeV: <path d="M2 2.5h12M2 13.5h12M4.5 6.5h7v3h-7z" />,
  arrowRight: <path d="M2.5 8h11M10 4.5 13.5 8 10 11.5" />,
  arrowDown: <path d="M8 2.5v11M4.5 10 8 13.5 11.5 10" />,
  noLayout: <rect x="3" y="3" width="10" height="10" rx="1" strokeDasharray="1.5 2" />,
  textLeft: <path d="M2.5 4h11M2.5 8h7M2.5 12h9" />,
  textCenter: <path d="M2.5 4h11M4.5 8h7M3.5 12h9" />,
  textRight: <path d="M2.5 4h11M6.5 8h7M4.5 12h9" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      {ICONS[name]}
    </svg>
  );
}
