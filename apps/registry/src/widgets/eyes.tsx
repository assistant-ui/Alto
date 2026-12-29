// They look like Alto's AgentDots, which hold still; these two eyes follow the pointer and blink.
import { useEffect, useRef, type CSSProperties } from "react";
import "./eyes.css";

/** `blinks`: they blink each time it changes. `mood`: happy, or looking down; without one they look at the pointer. */
export function Eyes({ size = 44, blinks = 0, mood }: { size?: number; blinks?: number; mood?: "happy" | "down" }) {
  const eyes = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const at = eyes.current!;
    at.style.translate = mood === "down" ? `0 ${size * 0.14}px` : "";
    if (mood) return;
    const look = (e: PointerEvent) => {
      // They can be gone a moment before this stops.
      const box = at.parentElement?.getBoundingClientRect();
      if (!box) return;
      const [x, y] = [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2];
      const far = Math.hypot(x, y) || 1;
      const reach = (Math.min(1, far / 120) * size) / 8 / far;
      at.style.translate = `${x * reach}px ${y * reach}px`;
    };
    window.addEventListener("pointermove", look, { passive: true });
    return () => window.removeEventListener("pointermove", look);
  }, [mood, size]);
  return (
    <span className="eyes" data-mood={mood} style={{ "--size": `${size}px` } as CSSProperties} aria-hidden>
      <span ref={eyes}>
        <i key={`${blinks} left`} data-blink={blinks || undefined} />
        <i key={`${blinks} right`} data-blink={blinks || undefined} />
      </span>
    </span>
  );
}
