// Explore asks Alto for listing rows, tools and a details panel. Alto tells this tab
// whether the panel still shows the app it asked for.
// Explore can also tell Alto to fall back to its own list.
import type { App, Tool } from "../../../workers/dashboard/explore/app-details";
import { NO_CHECKED_PARENT, parentOrigin } from "../../../packages/sdk/src/page/parent-origin";

/** Alto, where it is around this page and may be told. */
function shell(): string | undefined {
  const origin = parentOrigin();
  return window.parent === window || !origin || origin === NO_CHECKED_PARENT ? undefined : origin;
}

/** An error took the whole page down: Alto shows its own list instead. */
export function stopped() {
  const origin = shell();
  if (origin) window.parent.postMessage({ type: "alto:store-stopped" }, origin);
}

let seq = 0;
/** Undefined when Alto refuses, is from before this, or doesn't answer. */
function ask<T>(type: string, data: Record<string, unknown> = {}, wait = 20_000): Promise<T | undefined> {
  const origin = shell();
  if (!origin) return Promise.resolve(undefined);
  const id = `explore-${++seq}`;
  return new Promise((resolve) => {
    const done = (answer?: T) => {
      clearTimeout(timer);
      removeEventListener("message", hear);
      resolve(answer);
    };
    const hear = (e: MessageEvent) => {
      const d = e.data as { type?: unknown; id?: unknown; error?: unknown } | null;
      if (e.source === window.parent && e.origin === origin && d?.type === `${type}:reply` && d.id === id) done(d.error ? undefined : (d as T));
    };
    const timer = setTimeout(done, wait);
    addEventListener("message", hear);
    window.parent.postMessage({ type, id, ...data }, origin);
  });
}

/** What Alto lists for this person beside everyone's, and whether they may read the list itself. */
export const moreRows = () => ask<{ apps: App[]; catalog: boolean }>("alto:store-rows");
export const toolsOf = ({ did }: App) => ask<{ tools: Tool[] | null }>("alto:store-tools", { did }).then((r) => r?.tools ?? null);
/** How long Alto has to show it: later it doesn't, as this page has its own sheet open then. */
const SHOW_MS = 1000;
/** Shows `app`'s info beside this page, in Alto's own panel. False where Alto doesn't: it is from before this, this page is in the side window, or this app isn't the person's store. */
export const showInfo = ({ did }: App) => ask("alto:store-show", { did, until: Date.now() + SHOW_MS }, SHOW_MS).then((r) => !!r);
/** The menu of an app of the person's, which Alto draws under its button. False where Alto doesn't, as in the side window. */
export const showMenu = ({ did }: App, button: HTMLElement) => {
  const { right, bottom } = button.getBoundingClientRect();
  return ask("alto:store-menu", { did, x: right, y: bottom, until: Date.now() + SHOW_MS }, SHOW_MS).then((r) => !!r);
};
/** Whether a page of Alto's may open in this window: only Alto can do that. */
export const inAlto = () => !!shell();
/** To a page of Alto's, in this window. False where Alto doesn't: it is from before this, or this app isn't the person's store. */
export const goTo = (path: string) => ask("alto:store-page", { path, until: Date.now() + SHOW_MS }, SHOW_MS).then((r) => !!r);
/** The app this tab asked to see, while the panel shows it, and the one whose menu is up. */
export interface Shown {
  did?: string;
  menu?: string;
}
export function onShown(fn: (shown: Shown) => void): () => void {
  const hear = (e: MessageEvent) => {
    const d = e.data as (Shown & { type?: unknown }) | null;
    if (e.source === window.parent && e.origin === shell() && d?.type === "alto:store-shown") fn({ did: d.did, menu: d.menu });
  };
  addEventListener("message", hear);
  return () => removeEventListener("message", hear);
}
