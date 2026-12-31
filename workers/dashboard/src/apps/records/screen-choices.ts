import { personNow } from "../../account/session";
import { deviceStore } from "../../platform/storage/device-store";
import type { AppSummary } from "./model";

// One choice per account, showing app, type and opened action. A reinstall, even with the same DID, needs consent again.
const KEY = "alto:screen-choices";
const choices = deviceStore<Record<string, string>>(KEY, (v) => v && typeof v === "object" ? v as Record<string, string> : {});
export const choiceKey = (did: string, type: string, action: string) => JSON.stringify([personNow(), did, type, action]);
export const installKey = (a: AppSummary) => JSON.stringify([a.bundleId, a.id, a.install ?? a.addedAt]);
export const chosen = (key: string) => choices.read()[key];

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
window.addEventListener("storage", (e) => { if (!e.key || e.key === KEY) changed(); });

export function onChoiceChanged(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function chooseScreen(key: string, app?: AppSummary) {
  choices.change((was) => {
    const next = { ...was };
    if (app) next[key] = installKey(app);
    else delete next[key];
    return next;
  });
  changed();
}
