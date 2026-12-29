import { useLayoutEffect, useRef } from "react";
import type { State } from "../backend/src/host";
import { elementOf } from "./canvas";

const running = new Set<Animation>();

export function finishDrawing() {
  for (const animation of running) animation.cancel();
  running.clear();
}

function groups(roots: HTMLElement[]) {
  const unique = [...new Set(roots)];
  let top = unique.filter((el) => !unique.some((other) => other !== el && other.contains(el)));
  if (top.length === 1) {
    let group = top[0]!;
    while (group.childElementCount === 1 && group.firstElementChild?.hasAttribute("data-layer")) {
      group = group.firstElementChild as HTMLElement;
    }
    const children = [...group.querySelectorAll<HTMLElement>(":scope > [data-layer]")];
    if (children.length >= 2 && children.length <= 6) top = children;
  }
  if (top.length > 6) {
    const boards = new Set(top.map((el) => el.closest<HTMLElement>(".design-board")));
    top = [...boards].filter((el): el is HTMLElement => !!el).slice(0, 6);
  }
  return top;
}

export function useDrawing({ drawing }: State) {
  const last = useRef(drawing?.request);
  const request = drawing?.request;
  useLayoutEffect(() => {
    if (!drawing || last.current === request) return;
    last.current = request;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    if (reduced.matches || document.hidden) return;
    const inserting = drawing.added.length > 0;
    const targets = (inserting ? drawing.added : drawing.changed).flatMap((id) => elementOf(id) ?? []);
    const items = inserting ? groups(targets) : [...new Set(targets)].slice(0, 6);
    const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease").trim() || "ease-out";
    for (const [i, item] of items.entries()) {
      const animation = item.animate([{ opacity: inserting ? 0 : 0.55 }, {}], {
        id: "design-drawing", duration: inserting ? 180 : 150, delay: inserting ? [0, 50, 90, 100, 105, 110][i] : 0,
        fill: "backwards", easing,
      });
      running.add(animation);
      animation.onfinish = animation.oncancel = () => running.delete(animation);
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    for (const name of ["keydown", "pointerdown", "wheel", "visibilitychange"]) document.addEventListener(name, finishDrawing, options);
    reduced.addEventListener("change", finishDrawing, options);
    return () => { controller.abort(); finishDrawing(); };
  }, [request]);
}
