import { useRef } from "react";
import { usePointer } from "./pointer";
import "./critter.css";

// Each on a grid of 96: its own color, what it is made of, the white of its eye and its pupil.
const CRITTERS = {
  pip: { color: "#f6eca9", body: <path d="M48 28v32" strokeWidth={36} />, legs: [40, 56], legsAt: 76, eye: [48, 34, 11], pupil: [51, 36, 5] },
  dash: { color: "#e09e83", body: <path d="M26 52h44" strokeWidth={36} />, legs: [22, 38, 58, 74], legsAt: 64, eye: [68, 50, 10], pupil: [71, 51, 4.5] },
  orb: { color: "#70b5f1", body: <path d="M48 56h.01" strokeWidth={56} />, legs: [], legsAt: 0, eye: [48, 54, 12], pupil: [48, 57, 5.5] },
  duo: { color: "#cfa6e8", body: <path d="M42 66h12M48 30h.01" strokeWidth={40} />, legs: [], legsAt: 0, eye: [48, 29, 10], pupil: [45, 30, 4.5] },
  arch: { color: "#a9c8cf", body: <path d="M21 74V46a27 27 0 0 1 54 0v28a3 3 0 0 1-3 3H24a3 3 0 0 1-3-3z" strokeWidth={6} fill="currentColor" />, legs: [29, 48, 67], legsAt: 74, eye: [48, 46, 12], pupil: [52, 44, 5.5] },
} as const;
export type CritterName = keyof typeof CRITTERS;

/** One of five small creatures, for an empty place or somebody without a picture. Its eye follows the pointer. `asleep`: it is shut. `label`: who it is, where the words beside it don't say. */
export function Critter({ name, size = 96, color, label, asleep }: { name: CritterName; size?: number; color?: string; label?: string; asleep?: boolean }) {
  const node = useRef<SVGSVGElement>(null);
  const pupil = useRef<SVGCircleElement>(null);
  const one = CRITTERS[name];
  const [eyeX, eyeY, eye] = one.eye;
  const [x, y, r] = one.pupil;
  usePointer((toX, toY) => {
    const box = node.current!.getBoundingClientRect();
    const k = 96 / (box.width || size);
    const [dx, dy] = [(toX - box.left) * k - eyeX, (toY - box.top) * k - eyeY];
    const far = Math.hypot(dx, dy) || 1;
    const reach = Math.min(eye - r - 1.5, far * 0.12) / far;
    if (pupil.current) pupil.current.style.translate = `${eyeX + dx * reach - x}px ${eyeY + dy * reach - y}px`;
  });
  return (
    <svg ref={node} className="critter" viewBox="0 0 96 96" width={size} height={size} role={label ? "img" : undefined} aria-label={label} aria-hidden={!label || undefined}>
      <g fill="none" color={color ?? one.color} stroke="currentColor" strokeLinecap="round">
        {one.legs.map((at) => (
          <path key={at} d={`M${at} ${one.legsAt}v8`} strokeWidth={8} />
        ))}
        {name === "orb" && <path d="M38 32 31 13m27 19 7-19" strokeWidth={6} />}
        {name === "orb" && <path d="M31 12h.01M65 12h.01" strokeWidth={10} />}
        {name === "duo" && <path d="M16 62h64" strokeWidth={8} />}
        {one.body}
      </g>
      {asleep ? (
        <path d={`M${eyeX - 8} ${eyeY}q8 7 16 0`} fill="none" stroke="#171717" strokeWidth={3} strokeLinecap="round" />
      ) : (
        <>
          <circle cx={eyeX} cy={eyeY} r={eye} fill="#fff" />
          <circle ref={pupil} cx={x} cy={y} r={r} fill="#171717" />
        </>
      )}
    </svg>
  );
}
