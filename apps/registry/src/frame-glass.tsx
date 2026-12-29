// Liquid glass inside a component's frame (view.tsx). The frame is sealed, so the page's own glass (glass.ts) can't reach
// into it: this is built into what the frame runs on (vite.config.ts), and waits for the page to say that glass is on.
// Then each surface that looks like the kit's is made as clear as the kit's, with the kit's orb behind its corner.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { glassFilter } from "../../../packages/ui/src/kit/glass-filter";
import { Orb } from "../../../packages/ui/src/kit/orb";

/** What the page says: `surface` and `shadow` are the kit's as they are now, light or dark, and `bends` whether this browser bends. */
export type GlassNote = { glass: boolean; bends: boolean; surface: string; shadow: string };
type At = { top: number; left: number };

const SIZE = 64;
const SVG = "http://www.w3.org/2000/svg";
/** The kit's --surface as a computed color, light and dark. */
const SURFACES = ["rgb(255, 255, 255)", "rgb(38, 38, 38)"];
const LOOK = `
@media not (prefers-reduced-transparency: reduce) {
[data-lens] { background: color-mix(in srgb, var(--lens-surface) 52%, transparent) !important; box-shadow: var(--lens-shadow) !important; -webkit-backdrop-filter: blur(12px) saturate(1.8); backdrop-filter: blur(2px) var(--lens, blur(12px)) blur(1px) saturate(1.6); }
[data-lens="frosted"] { background: color-mix(in srgb, var(--lens-surface) 76%, transparent) !important; -webkit-backdrop-filter: blur(24px) saturate(1.8); backdrop-filter: blur(24px) saturate(1.8); }
}
.lens-orb { position: absolute; z-index: -1; animation: lens-turn 90s linear infinite; }
@keyframes lens-turn { to { rotate: 1turn; } }
@media (prefers-reduced-motion: reduce) { .lens-orb { animation: none; } }`;

/** The orb, drawn only while the frame is on the screen: a browser draws a few moving ones at a time. */
function Behind({ at }: { at: At }) {
  const [seen, setSeen] = useState(false);
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry!.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return (
    <span ref={setNode} className="lens-orb" style={{ ...at, width: SIZE, height: SIZE }}>
      {seen && <Orb seed="aiellie" size={SIZE} radius={SIZE / 2} speed={0.1} />}
    </span>
  );
}

function start({ bends, surface, shadow }: GlassNote): () => void {
  const root = document.getElementById("root")!;
  document.documentElement.style.setProperty("--lens-surface", surface);
  document.documentElement.style.setProperty("--lens-shadow", shadow);
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = LOOK;
  const svg = document.body.appendChild(document.createElementNS(SVG, "svg"));
  svg.setAttribute("style", "position:absolute;width:0;height:0");
  const place = document.body.appendChild(document.createElement("div"));
  const behind = createRoot(place);
  const lenses = new Map<HTMLElement, SVGGElement | undefined>();
  let made = 0;

  const draw = () => {
    for (const [self, place] of lenses) {
      const filter = place && glassFilter(`${place.id}-bend`, self);
      if (filter) place.innerHTML = filter;
    }
    const first = [...lenses.keys()].find((self) => !self.dataset.lens);
    if (!first) return behind.render(null);
    // Where it stands, whatever it is turned or moved by just now: at the top right, or across from there where a moving picture of its own is in that corner.
    let [top, left] = [0, 0];
    for (let at: HTMLElement | null = first; at; at = at.offsetParent as HTMLElement | null) (top += at.offsetTop), (left += at.offsetLeft);
    const box = first.getBoundingClientRect();
    const own = [...first.querySelectorAll("canvas")].some((c) => {
      const its = c.getBoundingClientRect();
      return its.right > box.right - SIZE / 2 && its.top < box.top + SIZE / 2;
    });
    behind.render(<Behind at={own ? { top: top + first.offsetHeight - SIZE + 20, left: left - 18 } : { top: top - 22, left: left + first.offsetWidth - SIZE + 18 }} />);
  };
  const sizes = new ResizeObserver(draw);
  const look = () => {
    for (const self of lenses.keys()) if (!self.isConnected) (lenses.get(self)?.remove(), sizes.unobserve(self), lenses.delete(self));
    for (const self of root.querySelectorAll<HTMLElement>("*")) {
      if (lenses.has(self) || self.offsetWidth < 32 || self.offsetHeight < 24) continue;
      const { backgroundColor, boxShadow, position } = getComputedStyle(self);
      if (!SURFACES.includes(backgroundColor) || boxShadow === "none") continue;
      // As on the page: never glass on glass, and what floats over one is frosted.
      const inside = self.parentElement?.closest("[data-lens]");
      if (inside && !/absolute|fixed/.test(position)) continue;
      self.dataset.lens = inside ? "frosted" : "";
      const its = !inside && bends ? svg.appendChild(document.createElementNS(SVG, "g")) : undefined;
      if (its) {
        its.id = `lens${made++}`;
        self.style.setProperty("--lens", `url(#${its.id}-bend)`);
      }
      lenses.set(self, its);
      sizes.observe(self);
    }
    draw();
  };
  const comes = new MutationObserver(look);
  look();
  comes.observe(root, { childList: true, subtree: true });
  return () => {
    comes.disconnect();
    sizes.disconnect();
    for (const self of lenses.keys()) {
      delete self.dataset.lens;
      self.style.removeProperty("--lens");
    }
    behind.unmount();
    for (const node of [place, svg, style]) node.remove();
  };
}

let stop: (() => void) | undefined;
let last = "";
addEventListener("message", (e) => {
  const note = e.data as GlassNote | null;
  // Only the page that frames this one says so.
  if (e.source !== parent.parent || typeof note?.glass !== "boolean") return;
  const now = JSON.stringify(note);
  if (now === last) return;
  last = now;
  stop?.();
  stop = note.glass ? start(note) : undefined;
});
