import { useId } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./create-tiles.css";

/** What is drawn in chalk behind a tile's icon, on a picture of 120 by 84. */
const SKETCHES = {
  writing: "M12 26c2 22 8 34 14 30s6-24 12-24 6 26 14 28 10-32 18-32 6 34 14 38 10-32 24-26M4 80h34",
  slides: "M-4 46 84 30l10 58M8 60l66-10M12 72l44-5",
  grid: "M10-4v92M45-4v92M80-4v92M-4 19h110M-4 48h110",
  frame: "M14 16 100 9l6 60-92 5zM8 10h12v12H8zM94 3h12v12H94zM100 63h12v12h-12zM8 68h12v12H8z",
  bars: "M34 88v-6M62 88V72M88 88V58M114 88V42",
  arrow: "M-4 52h34v28H-4M30 70c30-2 52-18 76-46M90 24l17-3 2 18",
  shapes: "M52 40 80 4l30 32M-4 60h34v30M54 54l58-8v44M62 88c0-26 36-26 36 0",
} as const;

export type CreateTile = { label: string; icon: AnyIcon; color: "blue" | "orange" | "green" | "purple" | "red" | "pink" | "gray"; sketch?: keyof typeof SKETCHES; onClick: () => void };

/** The kinds of things that can be made, a tile each in a color of its own. Under the pointer its chalk drawing is drawn again. */
export function CreateTiles({ label, tiles }: { label: string; tiles: CreateTile[] }) {
  const chalk = useId();
  return (
    <div className="create-tiles" role="group" aria-label={label}>
      <svg width={0} height={0} aria-hidden>
        <filter id={chalk} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency={0.9} numOctaves={2} seed={4} />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -9 5.2" />
          <feComposite in="SourceGraphic" operator="in" />
        </filter>
      </svg>
      {tiles.map(({ label, icon, color, sketch, onClick }) => (
        <button key={label} type="button" className={`create-tile is-${color}`} onClick={onClick}>
          <span aria-hidden>
            {sketch && (
              <svg viewBox="0 0 120 84" preserveAspectRatio="xMidYMid slice" fill="none" stroke="currentColor" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" filter={`url(#${chalk})`}>
                <path pathLength={1} d={SKETCHES[sketch]} />
              </svg>
            )}
            <Icon name={icon} size={36} />
          </span>
          {label}
        </button>
      ))}
    </div>
  );
}
