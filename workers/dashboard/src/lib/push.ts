// Web push for the notices apps send (env.alto.notify; workers/cloud/push.ts), the shell's side.
//
// - Each app's grant ("notifications", src/runtime/permissions/permissions.ts), for an app that lists it in alto.apis, is in the
//   account, through the grant outbox, so the cloud pushes only for the apps the person allowed.
// - Each device is turned on in Settings, from a click (Safari and Firefox ask only then): the shell asks the browser,
//   subscribes its service worker (src/sw.js, production builds only), and gives the account the subscription.
// - A device holds one account's subscription. Turning it on makes a new one, which ends any before it (another
//   account's too); signing out ends it; and at start, one this device holds for anyone but who is signed in here
//   ends. So a push never shows where its person isn't signed in.
// - Settings lists the account's devices (by an id, with when each was turned on and what it is, never an endpoint)
//   and stops any of them, a lost or stolen one too: it gets no more pushes, and stays signed in.
// - Taking a notice out of the Inbox (its key, Inbox remove) is never a push, since Safari ends a subscription whose
//   pushes show nothing. The shell closes the notifications whose notice is gone as it opens or comes back into view.
import { useEffect, useState } from "react";
import { serviceWorkers } from "../../../sandbox/src/service-worker";
import { accountResource, decisionPut, type Clicked } from "../account/account-resource";
import { loadAccount, onAccount } from "../account/session";
import { META, committed, req, store } from "./db";
import { isIos, isStandalone } from "./pwa";
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys";
import { standing } from "./ai-account";
import { pushDeviceId, type PushDeviceSummary, type PushPolicy, type PushSummary } from "../../../cloud/push";
import { cloudWord } from "../runtime/live-workers/hosts";
import { notifications } from "../shell/notices/cloud-notices";

/** Settings shows Notifications (it waited for apps to be able to ask for the grant). */
export const PUSH_READY = true;

const push = accountResource<PushSummary>("push");

/** The account's push: the key devices subscribe with (null: not set up here), and each app's grant. Null signed out. */
export const loadCloudPush = push.load;

/**
 * Sets (or, null, forgets: ask again) an app's notifications grant in the account, as `as` (the cloud refuses it,
 * "other-user", when someone else is signed in): the grant outbox's (src/runtime/permissions/grant-outbox.ts). `at`: when the person
 * made it; the account takes it only if no later decision stands there. Resolves with the decision that stands after,
 * which the kept answer takes first. Throws the refusal.
 */
export async function putPushPolicy(did: string, policy: PushPolicy | null, as: string, clicked: Clicked): Promise<PushPolicy | null> {
  const stands = standing<PushPolicy>(await push.call("repeatable", ...decisionPut("/apps", { [did]: policy }, as, clicked)), did, policy);
  takePushPolicy(as, did, stands);
  void loadCloudPush(true);
  return stands;
}

/** The kept answer takes a policy the account took (here, or in another tab: grant-outbox.ts). */
export function takePushPolicy(as: string, did: string, policy: PushPolicy | null): void {
  push.patch(as, (s) => {
    if (policy) s.apps[did] = policy;
    else delete s.apps[did];
  });
}

/**
 * Where this device stands: no web push here; an iPhone or iPad, which gets it only with Alto on its Home Screen;
 * notifications blocked for Alto in the browser; off; or on, for the account signed in here.
 */
export type DevicePush = "unsupported" | "home-screen" | "blocked" | "off" | "on";

/** Who this device's subscription is for, and its endpoint: kept beside it, since the browser keeps no owner. */
const OWNER_KEY = "push-owner";
type Owner = { user: string; endpoint: string };
const readOwner = async () => (await req((await store("readonly", META)).get(OWNER_KEY))) as Owner | undefined;
async function writeOwner(owner: Owner | undefined) {
  const s = await store("readwrite", META);
  if (owner) await committed(s.put(owner, OWNER_KEY));
  else await committed(s.delete(OWNER_KEY));
}

/** Only production builds register the service worker that shows a push (src/lib/pwa.ts). */
const supported = () => import.meta.env.PROD && !!serviceWorkers() && "PushManager" in window && "Notification" in window;
/**
 * This device's subscription. The browser is asked only where there can be one: notifications are allowed, or one was
 * turned on here (its owner). Most people have neither, and a start asks nothing for them.
 */
async function subscription(): Promise<PushSubscription | null> {
  if (Notification.permission !== "granted" && !(await readOwner())) return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

const listeners = new Set<() => void>();
function onDevicePushChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

/** What each state means, where the person turns notifications on (Settings) or allows an app (its prompt). */
export const DEVICE_PUSH_TEXT: Record<DevicePush, string> = {
  unsupported: "This browser can't get notifications from Alto. Your other devices can.",
  "home-screen": "On iPhone and iPad, notifications come only to Alto on the Home Screen: in Safari, tap Share, then Add to Home Screen.",
  blocked: "Notifications are blocked for Alto in this browser's settings.",
  off: "Off on this device.",
  on: "On for this device.",
};

async function devicePush(): Promise<DevicePush> {
  if (!supported()) return isIos() && !isStandalone() ? "home-screen" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const [account, sub, owner] = await Promise.all([loadAccount(), subscription(), readOwner()]);
  return account.status === "signed-in" && sub && owner?.user === account.user.id && owner.endpoint === sub.endpoint ? "on" : "off";
}

/** The service worker, once it runs; it registers a moment after the page loads (src/lib/pwa.ts). */
async function worker(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Alto's service worker isn't running. Reload Alto and try again.")), 10_000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

const dropDevice = (endpoint: string, keepalive = false) =>
  push.open("repeatable", "/devices", { method: "DELETE", body: JSON.stringify({ endpoint }), keepalive });

/**
 * Turns notifications on for this device, for the account signed in. Call it from a click: Safari and Firefox show the
 * browser's question only then, so it's asked before anything here awaits. Throws why not.
 */
export function turnOnPush(): Promise<void> {
  if (!supported()) return Promise.reject(new Error("This browser can't get notifications from Alto."));
  const asked = Notification.permission === "granted" ? Promise.resolve("granted") : Notification.requestPermission();
  return (async () => {
    if ((await asked) !== "granted") throw new Error("The browser didn't allow notifications for Alto. Try again, or allow them in this browser's settings.");
    const account = await loadAccount();
    if (account.status !== "signed-in") throw new Error(`Sign in to ${cloudWord()} to get notifications.`);
    const key = (await loadCloudPush())?.key;
    if (!key) throw new Error("Notifications aren't set up on this Alto yet.");
    const reg = await worker();
    // A new subscription for this account: the one before ends, whoever's it was, and leaves the account if it was this one's.
    const before = await reg.pushManager.getSubscription();
    if (before) {
      if ((await readOwner())?.user === account.user.id) await dropDevice(before.endpoint).catch(() => {});
      await before.unsubscribe();
      await writeOwner(undefined);
    }
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(fromBase64(key)) });
    // Its user agent only names it in Settings' list ("Chrome on Mac"): the account keeps that name, not the user agent.
    await push.open("repeatable", "/devices", { method: "PUT", body: JSON.stringify({ ...sub.toJSON(), userAgent: navigator.userAgent }) }).catch(async (e: unknown) => {
      await sub.unsubscribe();
      throw e;
    });
    await writeOwner({ user: account.user.id, endpoint: sub.endpoint });
  })().finally(changed);
}

/**
 * Turns notifications off for this device: the account drops its subscription, and the browser ends it. Ended here
 * even when the account can't be reached: the next push to it then answers 410, and the account drops it.
 */
export async function turnOffPush(): Promise<void> {
  const sub = supported() ? await subscription() : null;
  try {
    if (sub) {
      await dropDevice(sub.endpoint).catch(() => {});
      await sub.unsubscribe();
    }
    await writeOwner(undefined);
  } finally {
    changed();
  }
}

/** The account's devices with notifications on, newest first, as Settings lists them. Throws why not. */
export async function loadPushDevices(): Promise<PushDeviceSummary[]> {
  return (await push.call<{ devices: PushDeviceSummary[] }>("repeatable", "/devices")).devices;
}

/** This device's id in that list: its subscription's, when it holds one for the account signed in here. */
export async function thisPushDeviceId(): Promise<string | undefined> {
  const [account, owner] = await Promise.all([loadAccount(), readOwner()]);
  return account.status === "signed-in" && owner?.user === account.user.id ? pushDeviceId(owner.endpoint) : undefined;
}

/** Takes a device out of the account by its id, so it gets no more pushes. This device is turned off instead (turnOffPush). */
export async function removePushDevice(id: string): Promise<void> {
  if (id === (await thisPushDeviceId())) return turnOffPush();
  await push.open("repeatable", `/devices/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Tells `fn` this device's state, now and each time it or who is signed in changes, until the function it returns is called. */
export function watchDevicePush(fn: (state: DevicePush) => void): () => void {
  let live = true;
  const read = () => void devicePush().then((s) => live && fn(s));
  read();
  const off = [onDevicePushChanged(read), onAccount(read)];
  return () => {
    live = false;
    for (const stop of off) stop();
  };
}

/** This device's state, read again when it changes; undefined while it's read. */
export function useDevicePush(): DevicePush | undefined {
  const [state, setState] = useState<DevicePush>();
  useEffect(() => watchDevicePush(setState), []);
  return state;
}

/** Signing out (src/account/sign-in/sign-out.ts signOut): this device's subscription ends with the sign-in, as turnOffPush ends it. */
export async function endPushForSignOut(): Promise<void> {
  const sub = supported() ? await subscription() : null;
  if (!sub) return;
  await Promise.allSettled([dropDevice(sub.endpoint, true), sub.unsubscribe()]);
  await writeOwner(undefined);
}

/**
 * At start: a subscription this device holds for anyone but who is signed in here now ends (they signed out where it
 * couldn't, or their sign-in ran out). Signed in, the notifications whose notice is gone close, now and each time
 * Alto comes back into view.
 */
export async function startPush(): Promise<void> {
  if (!supported()) return;
  const account = await loadAccount();
  if (account.status !== "signed-in" && account.status !== "signed-out") return;
  const [sub, owner] = await Promise.all([subscription(), readOwner()]);
  if (sub && (account.status === "signed-out" || owner?.user !== account.user.id || owner.endpoint !== sub.endpoint)) {
    await sub.unsubscribe();
    await writeOwner(undefined);
    changed();
  }
  if (account.status !== "signed-in" || !sub) return;
  void closeRemoved();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void closeRemoved();
  });
}

/** Closes this device's notifications whose notice the Inbox no longer has under its key (removed, or replaced and gone). */
async function closeRemoved(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  // Only a notice with a key can be taken out.
  const shown = ((await reg?.getNotifications()) ?? []).filter((n) => typeof (n.data as { key?: unknown } | null)?.key === "string");
  if (!shown.length) return;
  const kept = await notifications().catch(() => undefined);
  if (!kept) return;
  const keys = new Set(kept.map((k) => k.key));
  for (const n of shown) if (!keys.has((n.data as { key: string }).key)) n.close();
}
