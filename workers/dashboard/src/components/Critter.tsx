import { createElement, useEffect, useRef } from "react";

// Critters: the Base design system's cast, in Base's own look. Each is drawn on a 96 grid in one field colour, with a
// single eye whose pupil follows the pointer.
export type CritterName = "pip" | "dash" | "orb" | "duo" | "arch";

type Shape = ["rect" | "circle" | "line" | "path", Record<string, number | string>];

interface CritterSpec {
  label: string;
  /** The field colour the shape wears (--field-* in styles.css). */
  ground: "butter" | "coral" | "sky" | "orchid" | "mist";
  shapes: Shape[];
  /** cx, cy, r of the white of the eye. */
  eye: [number, number, number];
  /** cx, cy, r of the pupil at rest. */
  pupil: [number, number, number];
}

const CRITTERS: Record<CritterName, CritterSpec> = {
  pip: {
    label: "Pip", ground: "butter",
    shapes: [
      ["rect", { x: 36, y: 76, width: 8, height: 12, rx: 4 }],
      ["rect", { x: 52, y: 76, width: 8, height: 12, rx: 4 }],
      ["rect", { x: 30, y: 10, width: 36, height: 68, rx: 18 }],
    ],
    eye: [48, 34, 11], pupil: [51, 36, 5],
  },
  dash: {
    label: "Dash", ground: "coral",
    shapes: [
      ["rect", { x: 18, y: 62, width: 8, height: 14, rx: 4 }],
      ["rect", { x: 34, y: 62, width: 8, height: 14, rx: 4 }],
      ["rect", { x: 54, y: 62, width: 8, height: 14, rx: 4 }],
      ["rect", { x: 70, y: 62, width: 8, height: 14, rx: 4 }],
      ["rect", { x: 8, y: 34, width: 80, height: 36, rx: 18 }],
    ],
    eye: [68, 50, 10], pupil: [71, 51, 4.5],
  },
  orb: {
    label: "Orb", ground: "sky",
    shapes: [
      ["line", { x1: 38, y1: 32, x2: 31, y2: 13 }],
      ["line", { x1: 58, y1: 32, x2: 65, y2: 13 }],
      ["circle", { cx: 31, cy: 12, r: 5 }],
      ["circle", { cx: 65, cy: 12, r: 5 }],
      ["circle", { cx: 48, cy: 56, r: 28 }],
    ],
    eye: [48, 54, 12], pupil: [48, 57, 5.5],
  },
  duo: {
    label: "Duo", ground: "orchid",
    shapes: [
      ["rect", { x: 12, y: 58, width: 14, height: 8, rx: 4 }],
      ["rect", { x: 70, y: 58, width: 14, height: 8, rx: 4 }],
      ["rect", { x: 22, y: 46, width: 52, height: 40, rx: 20 }],
      ["circle", { cx: 48, cy: 30, r: 20 }],
    ],
    eye: [48, 29, 10], pupil: [45, 30, 4.5],
  },
  arch: {
    label: "Arch", ground: "mist",
    shapes: [
      ["rect", { x: 24, y: 74, width: 10, height: 12, rx: 5 }],
      ["rect", { x: 43, y: 74, width: 10, height: 12, rx: 5 }],
      ["rect", { x: 62, y: 74, width: 10, height: 12, rx: 5 }],
      ["path", { d: "M18 74V46a30 30 0 0 1 60 0v28a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6z" }],
    ],
    eye: [48, 46, 12], pupil: [52, 44, 5.5],
  },
};

// One pointer listener shared by every critter on the page.
type Point = { x: number; y: number } | null;
const watchers: ((point: Point) => void)[] = [];
let pointer: Point = null;
let frame = 0;

function onPointer(e: PointerEvent) {
  pointer = e.type === "pointerleave" ? null : { x: e.clientX, y: e.clientY };
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    watchers.forEach((fn) => fn(pointer));
  });
}

function watchPointer(fn: (point: Point) => void): () => void {
  if (!watchers.length) {
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointer);
  }
  watchers.push(fn);
  fn(pointer);
  return () => {
    watchers.splice(watchers.indexOf(fn), 1);
    if (watchers.length) return;
    window.removeEventListener("pointermove", onPointer);
    window.removeEventListener("pointerdown", onPointer);
    document.documentElement.removeEventListener("pointerleave", onPointer);
  };
}

/** One character from the cast, as a picture beside text that names it. */
export function Critter({ shape, size = 96 }: { shape: CritterName; size?: number }) {
  const spec = CRITTERS[shape];
  const body = `var(--field-${spec.ground})`;
  const svg = useRef<SVGSVGElement>(null);
  const pupil = useRef<SVGCircleElement>(null);

  useEffect(
    () =>
      watchPointer((point) => {
        const el = svg.current;
        const dot = pupil.current;
        if (!el || !dot) return;
        if (!point) return void (dot.style.transform = "");
        const rect = el.getBoundingClientRect();
        if (!rect.width) return;
        const k = 96 / rect.width;
        const dx = (point.x - rect.left) * k - spec.eye[0];
        const dy = (point.y - rect.top) * k - spec.eye[1];
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const reach = Math.min(spec.eye[2] - spec.pupil[2] - 1.5, dist * 0.12);
        const tx = spec.eye[0] + (dx / dist) * reach - spec.pupil[0];
        const ty = spec.eye[1] + (dy / dist) * reach - spec.pupil[1];
        dot.style.transform = `translate(${tx.toFixed(2)}px,${ty.toFixed(2)}px)`;
      }),
    [spec],
  );

  return (
    <svg ref={svg} viewBox="0 0 96 96" className="critter" width={size} height={size} aria-hidden>
      {spec.shapes.map(([tag, attrs], i) =>
        createElement(tag, {
          key: i,
          ...attrs,
          ...(tag === "line" ? { fill: "none", stroke: body, strokeWidth: 6, strokeLinecap: "round" } : { fill: body }),
        }),
      )}
      <circle cx={spec.eye[0]} cy={spec.eye[1]} r={spec.eye[2]} fill="#fff" />
      <circle ref={pupil} className="critter-pupil" cx={spec.pupil[0]} cy={spec.pupil[1]} r={spec.pupil[2]} fill="#151515" />
    </svg>
  );
}
