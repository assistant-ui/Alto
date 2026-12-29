// Liquid glass, a setting in the bar: every component's background lets through what is behind it, and bends it at its
// edge where the kit's own glass does (alto-ui/kit's Glass). The styles make the backgrounds clear (styles.css, under
// data-glass). This finds what has one, in the kit's own CSS, so a new piece needs nothing for it.
import { BENDS, glassFilter } from "alto-ui/kit";
import { keep, kept } from "alto-ui/kept";
import { useSyncExternalStore } from "react";
import { rules } from "./kit-code";

const KEY = "glass";
const SVG = "http://www.w3.org/2000/svg";
/** What asks for all of the attention, over a scrim. */
const MODAL = ".confirm, .dialog, .drawer";
const told = new Set<() => void>();
let on = kept<boolean>(KEY) ?? false;
let stop: (() => void) | undefined;

/** What has a surface of its own: a background of the kit's, and a shadow or a hairline around it. */
function surfaces(): string {
  const found = rules().flatMap(({ rule }) => {
    if (!(rule instanceof CSSStyleRule) || /::|glass/.test(rule.selectorText)) return [];
    const ground = rule.style.getPropertyValue("background") || rule.style.getPropertyValue("background-color");
    return /^var\(--(kit-)?(surface|glass)\)$/.test(ground.trim()) && rule.style.getPropertyValue("box-shadow") ? [rule.selectorText] : [];
  });
  // An example's own, written on the element.
  return [...new Set(found), '.stage [style*="background: var(--surface)"]'].join(",");
}

/** Makes each surface glass, now and as it comes, until it is stopped. */
function start(): () => void {
  const every = surfaces();
  const svg = document.body.appendChild(document.createElementNS(SVG, "svg"));
  svg.setAttribute("class", "glass-map");
  svg.setAttribute("aria-hidden", "true");
  const lenses = new Map<HTMLElement, SVGGElement | undefined>();
  let made = 0;

  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const place = lenses.get(target as HTMLElement);
      const filter = place && glassFilter(`${place.id}-bend`, target as HTMLElement);
      if (filter) place.innerHTML = filter;
    }
  });
  const add = (self: HTMLElement) => {
    if (lenses.has(self)) return;
    // Over the whole page, which is frosted under it instead: the dimmed page would show through as gray.
    if (self.matches(MODAL)) {
      self.dataset.lens = "modal";
      return void lenses.set(self, undefined);
    }
    const floats = /absolute|fixed/.test(getComputedStyle(self).position);
    // Never glass on glass: what lies in a surface is only clear. What floats over one, or over the page, has words under it, so it is frosted.
    const inside = self.parentElement?.closest(every);
    if (inside && !floats) return;
    const place = self.closest(".stage, .bar");
    const box = self.getBoundingClientRect();
    const over = () =>
      [...lenses.keys()].some((other) => {
        if (!place!.contains(other)) return false;
        const its = other.getBoundingClientRect();
        return box.left < its.right && its.left < box.right && box.top < its.bottom && its.top < box.bottom;
      });
    const frosted = !!inside || !place || over();
    self.dataset.lens = frosted ? "frosted" : "";
    if (frosted || !BENDS) return void lenses.set(self, undefined);
    const its = svg.appendChild(document.createElementNS(SVG, "g"));
    its.id = `lens${made++}`;
    lenses.set(self, its);
    self.style.setProperty("--lens", `url(#${its.id}-bend)`);
    sizes.observe(self);
  };
  const drop = (self: HTMLElement) => {
    delete self.dataset.lens;
    self.style.removeProperty("--lens");
    sizes.unobserve(self);
    lenses.get(self)?.remove();
    lenses.delete(self);
  };
  const look = (root: Element) => {
    if (root instanceof HTMLElement && root.matches(every)) add(root);
    root.querySelectorAll<HTMLElement>(every).forEach(add);
  };
  const comes = new MutationObserver((changes) => {
    for (const { addedNodes } of changes) for (const node of addedNodes) if (node instanceof Element && node.isConnected) look(node);
    if (changes.some((c) => c.removedNodes.length)) for (const self of lenses.keys()) if (!self.isConnected) drop(self);
  });
  look(document.body);
  comes.observe(document.body, { childList: true, subtree: true });
  return () => {
    comes.disconnect();
    for (const self of [...lenses.keys()]) drop(self);
    sizes.disconnect();
    svg.remove();
  };
}

function apply() {
  document.documentElement.toggleAttribute("data-glass", on);
  stop?.();
  stop = on ? start() : undefined;
}
// Once the page's styles are there to look through.
if (on) document.readyState === "complete" ? apply() : addEventListener("load", apply, { once: true });

export function setGlass(next: boolean) {
  on = next;
  keep(KEY, on || undefined);
  apply();
  told.forEach((tell) => tell());
}
export const useGlass = () => useSyncExternalStore((tell) => (told.add(tell), () => told.delete(tell)), () => on);
