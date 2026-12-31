import { deviceStore } from "../../platform/storage/device-store";

// One choice per account, showing app, type and opened action. A reinstall, even with the same DID, needs consent again.
const KEY = "alto:screen-choices";
const choices = deviceStore<Record<string, string>>(KEY, (v) => v && typeof v === "object" ? v as Record<string, string> : {});
export const chosen = (key: string) => choices.read()[key];

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
window.addEventListener("storage", (e) => { if (!e.key || e.key === KEY) changed(); });

export function onChoiceChanged(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function chooseScreen(key: string, install?: string) {
  choices.change((was) => {
    const next = { ...was };
    if (install) next[key] = install;
    else delete next[key];
    return next;
  });
  changed();
}
