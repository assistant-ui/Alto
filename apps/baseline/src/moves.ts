// Moving a note about the wall by its handle: with the pointer, or with the arrow keys. The others make room as it goes,
// and the file hears of it once, where it is let go. Escape puts it back.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { sawMove, type Moved, type SawMove } from "alto-ui/as-seen";
import { above, place } from "../shared/order";

/** How far the pointer goes before it is a drag, and how near the wall's edge it scrolls, how fast. */
const SLOP = 4;
const EDGE = 96;
const SPEED = 12;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

/** `notes`: as the file has them (order.ts). `order`: each one's place on the wall while one is moved, for CSS: the page's elements stay where they are, so nothing is let go of. */
export function useMoves(notes: { id: number }[], current: () => (Moved & { id: number })[], onMove: (id: number, under: number | null, seen: SawMove) => void) {
  const wall = useRef<HTMLUListElement>(null);
  const [held, setHeld] = useState<{ id: number; under: number | null }>();
  const shown = (held ? place(notes, held.id, held.under) : notes).map((note) => note.id).reverse();
  const latest = useRef({ shown, onMove });
  latest.current = { shown, onMove };
  const holds = !!held;
  // Said on the document, whose cursor it changes everywhere. A :has() there has Chrome style the whole wall again for each element that comes or goes.
  useLayoutEffect(() => {
    if (!holds) return;
    document.documentElement.dataset.held = "";
    return () => void delete document.documentElement.dataset.held;
  }, [holds]);

  const cards = () => [...wall.current!.children] as HTMLElement[];
  /** Draws the wall anew, and glides each card there from where it was. `but`: the one in hand. */
  const glide = (change: () => void, but?: HTMLElement) => {
    const was = new Map(cards().map((card) => [card, card.getBoundingClientRect()]));
    flushSync(change);
    for (const card of cards()) {
      const from = was.get(card);
      if (!from || card === but) continue;
      for (const old of card.getAnimations()) if (old.id === "glide") old.cancel();
      const to = card.getBoundingClientRect();
      const [x, y] = [from.left - to.left, from.top - to.top];
      if ((x || y) && !calm.matches) card.animate({ translate: [`${x}px ${y}px`, "0px 0px"] }, { id: "glide", duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" });
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>, id: number) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const box = wall.current!;
    const card = e.currentTarget.closest("li")!;
    const { pointerId, clientX: x0, clientY: y0 } = e;
    const at = card.getBoundingClientRect();
    const now = current();
    const from = above(now, id);
    const saw = sawMove(now.find((n) => n.id === id));
    let [x, y] = [x0, y0];
    let frame = 0;
    /** After this many on the wall, itself not counted. */
    const go = (index: number) => {
      const rest = latest.current.shown.filter((one) => one !== id);
      glide(() => setHeld({ id, under: rest[index - 1] ?? null }), card);
    };
    const draw = () => {
      if (!card.isConnected) return end(false);
      const edge = box.getBoundingClientRect();
      const pull = Math.max(0, 1 - (y - edge.top) / EDGE) - Math.max(0, 1 - (edge.bottom - y) / EDGE);
      if (pull) box.scrollTop -= Math.max(-1, Math.min(1, pull)) * SPEED;
      // Where its middle is on the wall, whatever is scrolled. offsetLeft and offsetTop are the places the cards glide to.
      const left = at.left + x - x0 - edge.left;
      const top = at.top + y - y0 - edge.top + box.scrollTop;
      const [cx, cy] = [left + card.offsetWidth / 2, top + card.offsetHeight / 2];
      const { shown } = latest.current;
      const mine = shown.indexOf(id);
      const others = cards().filter((one) => one !== card);
      const over = others.find((one) => cx >= one.offsetLeft && cx <= one.offsetLeft + one.offsetWidth && cy >= one.offsetTop && cy <= one.offsetTop + one.offsetHeight);
      if (over) {
        // Past the middle of the one it is over, so that a tall card and a short one don't trade places over and over.
        const index = shown.indexOf(Number(over.dataset.id));
        const past = over.offsetTop === card.offsetTop ? cx - over.offsetLeft - over.offsetWidth / 2 : cy - over.offsetTop - over.offsetHeight / 2;
        if (index > mine ? past > 0 : past < 0) go(index);
      } else {
        const last = others.find((one) => Number(one.dataset.id) === shown.at(-1));
        if (last && cy > last.offsetTop && (cy > last.offsetTop + last.offsetHeight || cx > last.offsetLeft + last.offsetWidth)) go(shown.length - 1);
      }
      card.style.translate = `${left - card.offsetLeft}px ${top - card.offsetTop}px`;
      frame = requestAnimationFrame(draw);
    };
    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      [x, y] = [ev.clientX, ev.clientY];
      if (frame || Math.hypot(x - x0, y - y0) < SLOP) return;
      flushSync(() => setHeld({ id, under: from }));
      draw();
    };
    const end = (keep: boolean) => {
      cancelAnimationFrame(frame);
      off.abort();
      if (!frame) return;
      const { shown, onMove } = latest.current;
      const under = shown[shown.indexOf(id) - 1] ?? null;
      const moved = keep && under !== from;
      glide(() => {
        card.style.translate = "";
        setHeld(undefined);
        if (moved) onMove(id, under, saw);
      });
    };
    const off = new AbortController();
    const { signal } = off;
    window.addEventListener("pointermove", move, { signal });
    window.addEventListener("pointerup", (ev) => ev.pointerId === pointerId && end(true), { signal });
    window.addEventListener("pointercancel", (ev) => ev.pointerId === pointerId && end(false), { signal });
    window.addEventListener("keydown", (ev) => ev.key === "Escape" && (ev.preventDefault(), end(false)), { signal });
  };

  const onKeyDown = (e: KeyboardEvent, id: number) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step || held) return;
    e.preventDefault();
    const now = current();
    const shown = now.map((n) => n.id).reverse();
    const rest = shown.filter((one) => one !== id);
    const at = shown.indexOf(id);
    const index = at + step;
    if (index >= 0 && index <= rest.length) glide(() => onMove(id, rest[index - 1] ?? null, sawMove(now.find((n) => n.id === id))));
  };

  return { wall, held: held?.id, order: (id: number) => (held ? shown.indexOf(id) : undefined), onPointerDown, onKeyDown };
}
