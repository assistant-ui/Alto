// Alto, the shell's mascot, and its mark (public/icons/icon.svg is this face, still; the PNGs beside it are drawn from
// it): a circle with two dot eyes. It holds still where it is always in view (the dock, the header, the corner). `alive`,
// at the top of a chat, its eyes follow the pointer and blink now and then; reduced motion holds them still. Drawn in the ink and the ground, so it reads on any wallpaper, light or dark.
import { useEffect, useRef } from "react";
import { watchPointer } from "./Critter";

/** How far the eyes go toward the pointer, on the mark's 40 grid. */
const REACH = 2.2;

export function AltoFace({ size = 48, alive }: { size?: number; alive?: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const eyes = useRef<SVGGElement>(null);
  useEffect(() => {
    if (!alive) return;
    return watchPointer((point) => {
      const el = svg.current;
      const pair = eyes.current;
      if (!el || !pair) return;
      if (!point) return void (pair.style.transform = "");
      const rect = el.getBoundingClientRect();
      if (!rect.width) return;
      // From between the eyes, toward the pointer: further as it is further, up to the reach.
      const k = 40 / rect.width;
      const dx = (point.x - rect.left) * k - 20;
      const dy = (point.y - rect.top) * k - 17.5;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const go = Math.min(REACH, dist * 0.03);
      pair.style.transform = `translate(${((dx / dist) * go).toFixed(2)}px,${((dy / dist) * go).toFixed(2)}px)`;
    });
  }, [alive]);
  return (
    // Alto's face: a circle in the ink, its two dot eyes in the ground. `alive`, the eyes ease toward the
    // pointer and blink together now and then.
    <svg ref={svg} viewBox="0 0 40 40" className="alto-face block flex-none overflow-visible" width={size} height={size} aria-hidden>
      <circle cx="20" cy="20" r="20" className="alto-face-head fill-solid" />
      <g ref={eyes} className={`alto-face-eyes fill-background ${alive ? "[transition:transform_120ms_ease-out] [&_circle]:[transform-box:fill-box] [&_circle]:[transform-origin:center] [&_circle]:[animation:alto-blink_6s_cubic-bezier(0.4,0,0.2,1)_infinite] motion-reduce:[transition:none]! motion-reduce:[&_circle]:[animation:none]!" : ""}`}>
        <circle cx="15.2" cy="17.5" r="3" />
        <circle cx="24.8" cy="17.5" r="3" />
      </g>
    </svg>
  );
}
