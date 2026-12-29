// How loud a song is from its start to its end, and where it is now: press or drag to go there. The bars it is at swell with the sound.
import type { CSSProperties } from "react";
import "./wave.css";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** `shape`: how loud each part is, 0 to 1. `level`: how loud it is now. `bars`: how many to draw of them. */
export function Wave({ shape, level = 0, at, length, bars = shape.length, onSeek }: { shape: number[]; level?: number; at: number; length: number; bars?: number; onSeek: (to: number) => void }) {
  const each = shape.length / bars;
  const part = length ? at / length : 0;
  return (
    <div className="wave">
      {Array.from({ length: bars }, (_, i) => {
        const loud = Math.max(...shape.slice(Math.floor(i * each), Math.ceil((i + 1) * each)));
        const near = Math.max(0, 1 - Math.abs(i + 0.5 - part * bars) / 4);
        return <i key={i} data-played={i + 0.5 < part * bars || undefined} style={{ height: `${Math.max(9, loud * 70)}%`, "--swell": 1 + near * level * 0.6 } as CSSProperties} />;
      })}
      <input type="range" aria-label="Where it is" aria-valuetext={`${clock(at)} of ${clock(length)}`} min={0} max={length || 1} step={0.1} value={at} onChange={(e) => onSeek(e.currentTarget.valueAsNumber)} />
    </div>
  );
}
