// What Alto tells this app and no other (workers/dashboard/src/lib/store-lists.ts), so the SDK has no call for it: the rows
// beside everyone's list, and the tools an app's files serve agents.
import type { App, Tool } from "../../../workers/dashboard/explore/AppDetails";
import { NO_CHECKED_PARENT, parentOrigin } from "../../../packages/sdk/src/parent-origin";

let seq = 0;
/** Undefined when Alto refuses, is from before this, or doesn't answer. */
function ask<T>(type: string, data: Record<string, unknown> = {}): Promise<T | undefined> {
  const origin = parentOrigin();
  if (window.parent === window || !origin || origin === NO_CHECKED_PARENT) return Promise.resolve(undefined);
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
    const timer = setTimeout(done, 20_000);
    addEventListener("message", hear);
    window.parent.postMessage({ type, id, ...data }, origin);
  });
}

export const moreRows = () => ask<{ apps: App[] }>("alto:store-rows").then((r) => r?.apps);
export const toolsOf = ({ did }: App) => ask<{ tools: Tool[] | null }>("alto:store-tools", { did }).then((r) => r?.tools ?? null);
