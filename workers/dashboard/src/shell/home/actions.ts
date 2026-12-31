import { copiesOf } from "../../../app-moves";
import { done, META, HOME_HIDDEN, req, transaction } from "../../platform/storage/db";
import { neverOnHome, SLOTS, TUCKED, slotKeys } from "../../apps/catalog/public-apps";
import { STORE_ID } from "../tabs/tab-ids";
import { notifyAppsChanged, listApps } from "../../apps/records/store";
import { sortApps, homeIcons, placed, renamed, ORDER_KEY, DOCK_KEY, getHomeLayout, standInsOf, putHidden, type HomePin, PINS_KEY, pinKey, WELCOME_FILE, pinsOf, getHomePins } from "./layout";

/**
 * Hides icons, by their keys: each app is still the person's, on the device that has it, and Library puts it back.
 */
export const hideFromHome = (keys: string[]): Promise<void> => setIcons(keys, "hidden");
/** Removes the icons that stand for what isn't here (the store, an app until its first open): from the person's Home on every device. An app here goes with removeApps, its data too. */
export const removeFromHome = (keys: string[]): Promise<void> => setIcons(keys, "removed");
/** Puts hidden or removed icons back: an app here under every key that stands for it. */
export async function showOnHome(keys: string[]): Promise<void> {
  const names = (await listApps()).map((a) => [a.id, ...standInsOf(a)]);
  await setIcons([...new Set([...keys, ...names.filter((of) => of.some((key) => keys.includes(key))).flat()])], "shown");
}
/** Puts the icon of an app here on Home, or takes it off: by its slot's key where it is one of Home's own (SLOTS), else by its id. */
export async function appOnHome(id: string, on: boolean): Promise<void> {
  const slot = slotKeys(copiesOf(await listApps())).get(id);
  await (on ? showOnHome([id, ...(slot ? [slot] : [])]) : hideFromHome([slot ?? id]));
}
async function setIcons(keys: string[], as: "shown" | "hidden" | "removed"): Promise<void> {
  const tx = await transaction(META, "readwrite");
  await putHidden(tx.objectStore(META), keys, as);
  await done(tx);
  notifyAppsChanged();
}

/** Saves Home's layout after a drag there. */
export async function setHomeLayout(layout: { order: string[]; dock: string[] }): Promise<void> {
  const tx = await transaction(META, "readwrite");
  tx.objectStore(META).put([...layout.order], ORDER_KEY);
  tx.objectStore(META).put([...layout.dock], DOCK_KEY);
  await done(tx);
  notifyAppsChanged();
}

/**
 * Saves the order of the apps with these ids after a drag in a list of them that has Home's (Apps): the
 * ones on Home change places among themselves there, and its other icons keep theirs. One that isn't on it goes after the
 * app before it, which moves nothing there. `store`: the store's icons are on Home.
 */
export async function setAppsOrder(ids: readonly string[], store: boolean): Promise<void> {
  const [listed, kept, pins] = await Promise.all([listApps(), getHomeLayout(), getHomePins()]);
  const apps = listed.filter((a) => !a.brought);
  const { names } = homeIcons(apps);
  const saved = renamed(kept, names);
  const keyOf = (id: string) => names.get(id) ?? id;
  const listedIds = new Set(ids);
  /** The ones in that list: it has no Chat, or whichever app is the assistant. */
  const inList = apps.filter((a) => listedIds.has(a.id));
  const before = new Set([...saved.order, ...(saved.dock ?? [])]);
  const none = new Set([...(saved.hidden ?? []), ...TUCKED, ...apps.filter(neverOnHome).map((a) => keyOf(a.id))]);
  const moved = ids.map(keyOf);
  const on = moved.filter((k) => !none.has(k));
  // Every icon Home may have, as it adds them: which of them it shows now is the page's to say.
  const all = [
    ...new Set([
      ...apps.map((a) => keyOf(a.id)),
      ...pins.map((p) => p.key),
      ...(store ? Object.keys(SLOTS) : ["browse"]),
      ...(saved.away ?? []).map((a) => a.key),
      ...(store ? [STORE_ID] : []),
      ...before,
    ]),
  ].filter((k) => before.has(k) || !none.has(k));
  const movedKeys = new Set(moved);
  const next = on.values();
  const order = placed(all, saved).flatMap((k) => (!movedKeys.has(k) ? [k] : none.has(k) ? [] : [next.next().value!]));
  moved.forEach((k, i) => none.has(k) && order.splice(i && order.indexOf(moved[i - 1]!) + 1, 0, k));
  // One never placed that stands where it would anyway stays so, on Home and in the list as they are read: what comes to Home next still goes before the store.
  const read = (order: string[]) => [...placed(all.filter((k) => !none.has(k)), { order }), "", ...sortApps(inList, { order }).map((a) => a.id)].join();
  let to = order.length;
  if (to && !before.has(order[to - 1]!)) {
    const full = read(order);
    while (to && !before.has(order[to - 1]!) && read(order.slice(0, to - 1)) === full) to--;
  }
  await setHomeLayout({ order: order.slice(0, to), dock: [] });
}

const WELCOMED_KEY = "home-welcomed";

/** Puts a file or a folder on Home, at the end of its icons. False when it is there already: then it is only back on Home, if it was taken off. */
export async function addHomePin(pin: Omit<HomePin, "key">): Promise<boolean> {
  const key = pinKey(pin);
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  const pins = pinsOf(await req(meta.get(PINS_KEY)));
  const hidden = await req(meta.get(HOME_HIDDEN));
  const there = pins.some((p) => p.key === key);
  if (!there) meta.put([...pins, { ...pin, key }], PINS_KEY);
  if (Array.isArray(hidden) && hidden.includes(key)) meta.put((hidden as string[]).filter((k) => k !== key), HOME_HIDDEN);
  await done(tx);
  notifyAppsChanged();
  return !there || (Array.isArray(hidden) && hidden.includes(key));
}

/** Changes the pins Home keeps: `change` answers the new list. */
async function changePins(change: (pins: HomePin[]) => HomePin[]): Promise<void> {
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  meta.put(change(pinsOf(await req(meta.get(PINS_KEY)))), PINS_KEY);
  await done(tx);
  notifyAppsChanged();
}

/** Takes files and folders off Home, by their icons' keys. What they stand for stays where it is. */
export const removeHomePins = (keys: string[]) => changePins((pins) => pins.filter((p) => !keys.includes(p.key)));

const FAVORITES_KEY = "browse-favorites";

/** Library's Favorites, from before they were Alto's own pins, by the ids Library has, oldest first. forgetFavorites drops them. */
export async function oldFavorites(): Promise<string[]> {
  const kept: unknown = await req((await transaction(META, "readonly")).objectStore(META).get(FAVORITES_KEY));
  return Array.isArray(kept) ? (kept as string[]) : [];
}
export async function forgetFavorites(): Promise<void> {
  const tx = await transaction(META, "readwrite");
  tx.objectStore(META).delete(FAVORITES_KEY);
  await done(tx);
}

/** How Home shows one: as an icon (no `view`), or as a widget of a size. */
export const setHomePinView = (key: string, view: HomePin["view"]) =>
  changePins((pins) => pins.map((p) => (p.key === key ? { ...p, view } : p)));

/**
 * Takes Welcome off a signed-out Home that started with it, once, so one put back stays. Its file, where one was made,
 * is still in Library: they may have drawn on it. Whether it took it off. This can go Jan 28, 2027.
 */
export async function unwelcomeHome(): Promise<boolean> {
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  if (!(await req(meta.get(WELCOMED_KEY)))) return false;
  const key = pinKey({ kind: "file", id: WELCOME_FILE });
  const order = await req(meta.get(ORDER_KEY));
  meta.put(pinsOf(await req(meta.get(PINS_KEY))).filter((p) => p.key !== key), PINS_KEY);
  if (Array.isArray(order)) meta.put((order as string[]).filter((k) => k !== key), ORDER_KEY);
  meta.delete(WELCOMED_KEY);
  await done(tx);
  notifyAppsChanged();
  return true;
}
