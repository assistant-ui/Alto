// What a piece's glass shows: the kit's orb, looking out at the corner of its surface, as a QuoteCard's does. A browser
// draws only a few moving ones to a page, so one is drawn, out of sight, and each piece on the screen has a copy of it.
import { Orb } from "alto-ui/kit/orb";
import { useEffect, useRef } from "react";

const SIZE = 64;
/** It barely moves, so this many milliseconds between two copies is smooth. */
const EVERY = 50;
/** The copies on the screen now. */
const seen = new Set<HTMLCanvasElement>();

/** The one that is drawn. */
export function Behind() {
  const node = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let last = 0;
    let frame = requestAnimationFrame(function copy(now) {
      frame = requestAnimationFrame(copy);
      const orb = node.current?.querySelector("canvas");
      if (!orb?.width || now - last < EVERY) return;
      last = now;
      for (const canvas of seen) {
        const to = canvas.getContext("2d")!;
        to.clearRect(0, 0, canvas.width, canvas.height);
        to.drawImage(orb, 0, 0, canvas.width, canvas.height);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <span ref={node} className="registry-orb-drawn" aria-hidden>
      <Orb seed="aiellie" size={SIZE} radius={SIZE / 2} speed={0.1} copied />
    </span>
  );
}

/** A copy of it, behind one piece. */
export function OrbCopy() {
  const node = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = node.current!;
    const observer = new IntersectionObserver(([entry]) => void (entry!.isIntersecting ? seen.add(canvas) : seen.delete(canvas)), { rootMargin: "80px" });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      seen.delete(canvas);
    };
  }, []);
  return <canvas ref={node} className="registry-orb" width={SIZE * 2} height={SIZE * 2} aria-hidden />;
}
