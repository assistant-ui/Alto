// The person's notifications, as their button has them: what apps sent them
// (alto.notify()), and Alto's own. The cloud keeps them, which are put away and until when they were looked at, so each
// device shows the same. Read as Alto starts, each time it comes back into view, every few minutes, as they open, and
// as another window of this browser changed them.
import { useSyncExternalStore } from "react";
import { accountNow, onAccount } from "../../account/session";
import { appWithBundleId } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { grantsOf } from "../../runtime/permissions/permissions";
import { failed } from "../panels/say";
import { dropNotice, noticesNow, readNotices, type CloudNotice } from "./cloud-notices";
import { INVITE_ANSWERED } from "../../files/sharing/invitations";

/** `from`: the app it is from, if this device has it. `ask`: that app, when it was never asked whether it may send notifications. */
export type Note = CloudNotice & { id: string; from?: InstalledApp; ask?: InstalledApp };
type Now = { notes?: Note[]; read: number };

const EVERY_MS = 5 * 60_000;
const NOTHING: Now = { read: 0 };
let now = NOTHING;
let who: string | undefined;
let reading = 0;
/** What was put away here: a read asked for before the cloud heard still has it. */
const away = new Set<string>();
const listeners = new Set<() => void>();
const set = (next: Now) => {
  now = next;
  for (const fn of listeners) fn();
};

/**
 * An app never allowed notifications has one line, Alto's (`held`), with the question; one Alto can't ask about here has
 * none. It is asked from its newest. What an admin of Alto changed comes first, as the cloud lists it.
 */
async function shown(list: CloudNotice[]): Promise<Note[]> {
  const apps = new Map<string, Promise<{ from?: InstalledApp; askable: boolean }>>();
  const appOf = (did: string) => {
    let it = apps.get(did);
    if (!it) {
      it = (async () => {
        const from = await appWithBundleId(did).catch(() => undefined);
        const askable = !!from?.apis?.includes("notifications") && (await grantsOf(did).catch(() => ({ notifications: "unread" }) as const)).notifications === undefined;
        return { from, askable };
      })();
      apps.set(did, it);
    }
    return it;
  };
  const asked = new Set<string>();
  const out: Note[] = [];
  for (const n of list) {
    const { from, askable } = await appOf(n.app);
    const ask = askable && !asked.has(n.app);
    asked.add(n.app);
    if (n.held && !ask) continue;
    out.push({ ...n, id: `${n.key ?? n.app} ${n.at}`, from, ...(ask ? { ask: from } : {}) });
  }
  return out;
}

export async function loadNotices(): Promise<void> {
  const account = accountNow();
  const user = account.status === "signed-in" ? account.user.id : undefined;
  if (user !== who) {
    who = user;
    set(NOTHING);
  }
  if (!user) return;
  const mine = ++reading;
  try {
    const { notifications, read = 0 } = await noticesNow();
    const notes = await shown(notifications);
    if (mine === reading && who === user) set({ notes: notes.filter((n) => !away.has(n.id)), read: Math.max(read, now.read) });
  } catch {
    // What was read stays, and the next look reads again.
  }
}

const load = () => void loadNotices();
const inView = () => document.visibilityState === "visible" && load();
/** Told once the cloud has what was done here: a window in view reads again, a hidden one as it is looked at. */
const windows = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-notices");
const tellWindows = () => windows?.postMessage(null);
const answered = () => (load(), tellWindows());
let timer: ReturnType<typeof setInterval> | undefined;
let offAccount: (() => void) | undefined;
function subscribe(fn: () => void) {
  if (listeners.size === 0) {
    offAccount = onAccount(load);
    load();
    timer = setInterval(inView, EVERY_MS);
    document.addEventListener("visibilitychange", inView);
    window.addEventListener(INVITE_ANSWERED, answered);
    windows?.addEventListener("message", inView);
  }
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size > 0) return;
    offAccount?.();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", inView);
    window.removeEventListener(INVITE_ANSWERED, answered);
    windows?.removeEventListener("message", inView);
  };
}

/** `notes`: none until they are read. `fresh`: how many are new. */
export function useNotices(): { notes?: Note[]; fresh: number } {
  const { notes, read } = useSyncExternalStore(subscribe, () => now);
  return { notes, fresh: notes?.filter((n) => n.at > read).length ?? 0 };
}

/** They are looking at them: none of these is new any more. */
export function lookedAtNotices(): void {
  const at = Math.max(0, ...(now.notes ?? []).map((n) => n.at));
  if (at <= now.read) return;
  set({ ...now, read: at });
  void readNotices(at).then(tellWindows, () => {});
}

/** Puts one away. It comes back if the cloud didn't hear. */
export function dismissNotice(n: Note): void {
  away.add(n.id);
  set({ ...now, notes: now.notes?.filter((x) => x.id !== n.id) });
  void dropNotice(n).then(tellWindows, (e: unknown) => {
    away.delete(n.id);
    failed(e);
    load();
  });
}

/** Whether they show in the corner: one answer for the button, which is in the sidebar's foot or the page's corner, and for them. */
let shows = false;
const watching = new Set<() => void>();
const show = (next: boolean) => {
  shows = next;
  for (const fn of watching) fn();
};
export const toggleNotices = () => show(!shows);
export const closeNotices = () => show(false);
export const useNoticesOpen = () => useSyncExternalStore((fn) => (watching.add(fn), () => watching.delete(fn)), () => shows);
