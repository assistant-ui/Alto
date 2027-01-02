// What an app by itself needs Alto's own dialogs for (chrome.tsx), heard before their code is here: a question to the
// person, a file to pick, the Share sheet, Settings, something said (say.ts), the menu. Kept until the dialogs take it.
import { anyPrompt, onAnyPrompt } from "../runtime/permissions/prompt-kinds";
import { currentPick, onPicks } from "../files/picker/picker";
import { currentAllow, onAllow } from "../runtime/dbat/remote";
import { SAY, SAY_WHILE } from "../shell/panels/say";
import { OPEN_AGENT_SESSION, OPEN_DRAFT, OPEN_FORK, OPEN_LIVE_FILE, OPEN_NEW_APP, OPEN_SHARE, type ForkAsk } from "../shell/shell-actions";
import { OPEN_SETTINGS } from "../shell/settings/open";

/** Opens another of the app's files here. */
export const OPEN_HERE = "alto:mini-open";
export const openHere = (id: string) => void window.dispatchEvent(new CustomEvent(OPEN_HERE, { detail: id }));

const HELD = [OPEN_SHARE, OPEN_SETTINGS];
let state = { any: false, menu: false };
let held: Event[] = [];
let taken = false;
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  for (const fn of listeners) fn();
};
export const chromeWanted = () => state;
export const onChromeWanted = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const wantMenu = (menu: boolean) => set({ menu, ...(menu && { any: true }) });

/** The dialogs' code didn't load: what wants them next asks for it again. */
export const chromeMissed = () => set({ any: false, menu: false });

/** The dialogs are here and listen: what was asked for meanwhile is told again. */
export function takeHeld(): void {
  if (taken) return;
  taken = true;
  const all = held;
  held = [];
  for (const e of all) window.dispatchEvent(new CustomEvent(e.type, { detail: (e as CustomEvent).detail }));
}

/** Alto's own window has these; an app by itself doesn't. They open there, in a window of its own. */
const alto = (path: string) => void window.open(path, "_blank", "noopener");

export function watchWanted(): void {
  const asked = () => (anyPrompt() || currentPick() || currentAllow()) && !state.any && set({ any: true });
  onAnyPrompt(asked);
  onPicks(asked);
  onAllow(asked);
  // What is said waits where it was said (say.ts): only the dialogs are fetched for it.
  for (const type of [SAY, SAY_WHILE]) window.addEventListener(type, () => set({ any: true }));
  for (const type of HELD)
    window.addEventListener(type, (e) => {
      if (taken) return;
      held.push(e);
      set({ any: true });
    });
  window.addEventListener(OPEN_LIVE_FILE, (e) => alto(`/apps/${encodeURIComponent((e as CustomEvent<string>).detail)}`));
  window.addEventListener(OPEN_AGENT_SESSION, (e) => alto(`/agents/${encodeURIComponent((e as CustomEvent<string>).detail)}`));
  window.addEventListener(OPEN_DRAFT, (e) => alto(`/dev/${encodeURIComponent((e as CustomEvent<{ id: string }>).detail.id)}`));
  window.addEventListener(OPEN_NEW_APP, () => alto("/"));
  window.addEventListener(OPEN_FORK, (e) => (e as CustomEvent<ForkAsk>).detail.answer(Promise.resolve(false)));
}
