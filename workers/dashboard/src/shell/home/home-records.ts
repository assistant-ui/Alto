// Home as records the person's account keeps (workers/cloud/files/drive/home-layout.ts), so it is the same on all their devices, and
// this browser's Home (shell/home/layout.ts SavedHome, HomePin) as made from them. Each record says one thing of one icon, so two
// devices' changes meet icon by icon:
//
//   p|<icon>  where it stands: the grid or the dock, and its place there, a key between its neighbours' (fractional-indexing)
//   s|<icon>  whether it is on Home: "on", "off" (Hide from Home) or "gone" (removed)
//   a|<icon>  what it is: an app, for a device that doesn't have it, or a file or a folder (HomePin)
//   v|<name>  how Home shows: v|sort, and v|phone and v|desktop, a kind of device's own
//   arranged  when the person last arranged it, and whether that was on a Home that syncs, which a device's first sync asks (home-sync.ts)
//   joined    when a device's own Home took the place of the account's, at its first sync
//
// An icon is named the same on every device: "app:" and its app's oldest DID, "pin:…" (shell/home/layout.ts pinKey), "store" or
// "chat"; one that only this browser has (a build made here, a file kept here or on a host of the person's own) is "here:" and its id, and its records stay.
// Pure: home-sync.ts reads and writes.
import { generateNKeysBetween } from "fractional-indexing";
import { firstPartyDids, newApp, newDid } from "../../../app-moves";
import type { HomePin, SavedHome } from "./layout";
import type { InstalledApp } from "../../apps/records/model";
import { goneMark, onOwnHost } from "./home-icons";
import { SLOTS, STARTERS, TUCKED, standInKeys, starterKey } from "../../lib/public-apps";
import { parseDid } from "../../../../../packages/app-bundle/src/swbn/identity";

export interface Place {
  zone: "grid" | "dock";
  at: string;
}
export type Shown = "on" | "off" | "gone";
/** An app for a device without it: what its icon shows, and where its build is (catalog.ts storeApp, or remote-apps.ts by `url`). */
export interface HomeApp {
  did: string;
  name: string;
  icon?: string;
  description?: string;
  feed?: string;
  bundle?: string;
  url?: string;
}
export type Records = Record<string, unknown>;

const APP = "app:";
const HERE = "here:";
/** Whether an icon is this browser's alone: its records are never sent. */
export const isHere = (icon: string): boolean => icon.startsWith(HERE);
/** Makes the records of icons on other hosts this browser's alone, those it had from when they were sent (Dec 24, 2026, till 6 AM PT). */
export function keepHere(records: Records, pending: Record<string, unknown>): void {
  for (const k of Object.keys(records)) {
    if (!/^[spa]\|pin:/.test(k) || !onOwnHost(iconOf(k))) continue;
    records[`${k.slice(0, 2)}${HERE}${iconOf(k)}`] ??= records[k];
    delete records[k];
    delete pending[k];
  }
}
/** The icon a record is about. */
export const iconOf = (record: string): string => record.slice(record.indexOf("|") + 1);

type AppRecord = Pick<InstalledApp, "id" | "bundleId" | "name" | "icon" | "addedAt"> & Partial<Pick<InstalledApp, "signedHere" | "source" | "remote" | "updateUrl" | "bundleUrl">> & {
  description?: string;
  /** Every DID it ran as before, oldest first (apps/records/model.ts movedFromOf). */
  moved?: string[];
  /** Not the person's to have elsewhere: another account's person added it in this browser, or nobody did (home-sync.ts local). */
  foreign?: boolean;
};
/** This browser's Home, and the apps here in the order Home has them (listApps). */
export interface LocalHome extends SavedHome {
  pins: HomePin[];
  apps: AppRecord[];
}

/** The largest icon a record carries; an app with a larger one shows its letter until it is added. */
const ICON_MAX = 16 * 1024;
const publicUrl = (raw: string | undefined): string | undefined => {
  try {
    const u = new URL(raw ?? "");
    return u.protocol === "https:" && u.hostname.includes(".") && !/^[\d.]+$|\.(local|localhost|internal)$/.test(u.hostname) && !u.hostname.startsWith("[") ? u.href : undefined;
  } catch {
    return undefined;
  }
};
/** What another device needs of an app to add it, or undefined for one only this browser has: a build made or dropped in here, or a server it alone reaches. */
export function homeApp(a: AppRecord): HomeApp | undefined {
  const look = { did: a.bundleId, name: a.name.slice(0, 200), ...(a.icon && a.icon.length <= ICON_MAX && { icon: a.icon }), ...(a.description && { description: a.description.slice(0, 300) }) };
  if (a.foreign) return undefined;
  if (a.remote) return publicUrl(a.remote.url) ? { ...look, url: a.remote.url } : undefined;
  const did = parseDid(a.bundleId);
  if (!did || a.signedHere || a.source?.kind === "dev" || a.source?.kind === "push") return undefined;
  const [feed, bundle] = [publicUrl(a.updateUrl), publicUrl(a.bundleUrl)];
  return feed || bundle ? { ...look, ...(feed && { feed }), ...(bundle && { bundle }) } : undefined;
}
/**
 * An app's icon on every device: by the oldest DID it ran as, so one device's copy that moved and another's that never
 * had the old name are one app. `moved`: what this copy ran as before; Alto's own apps' DIDs are all known here.
 */
export function appIcon(did: string, moved: string[] = []): string {
  return APP + firstPartyDids(moved[0] ?? did).at(-1);
}
const iconFor = (a: AppRecord) => (homeApp(a) ? appIcon(a.bundleId, a.moved) : HERE + a.id);

/** The key of the icon Home has for an app that isn't here: one it adds by itself (SLOTS, STARTERS), or by its name in the account. */
const absentKey = (icon: string): string => (icon.startsWith(APP) ? (standInKeys(icon.slice(APP.length))[0] ?? icon) : icon);
/** Every key an icon may have here, the one it has now first. */
function keysOf(icon: string, here: ReadonlyMap<string, AppRecord>): string[] {
  const app = here.get(icon);
  const absent = absentKey(icon);
  if (!app) return [absent];
  return absent in SLOTS ? [absent, app.id] : [app.id, absent];
}
const pinIcon = (pin: HomePin) => (onOwnHost(pin.key) ? HERE + pin.key : pin.key);
const STARTER_ICONS = new Map(STARTERS.map((e) => [starterKey(e.id), appIcon(e.id)]));
const SLOT_ICONS = new Map(Object.entries(SLOTS).map(([key, did]) => [key, appIcon(did)]));

/** The apps here by their icons, and each icon by every key this browser's Home may call it. */
function here(local: LocalHome) {
  const apps = appsBy(local.apps);
  const icons = new Map<string, string>([...SLOT_ICONS, ...STARTER_ICONS, ...local.pins.map((p) => [p.key, pinIcon(p)] as const)]);
  for (const [icon] of apps) for (const key of keysOf(icon, apps)) icons.set(key, icon);
  return { apps, icon: (key: string): string | undefined => icons.get(key) ?? (key === "store" || key === "chat" || key.startsWith(APP) ? key : undefined) };
}
function appsBy(all: AppRecord[]): Map<string, AppRecord> {
  // Two copies of one app, under its old DID and its new, from before the shell knew them for one: the newer DID's is the
  // person's icon everywhere, as it is the one that opens (app-moves.ts copyOf), and the other stays this browser's own.
  const newest = (a: AppRecord) => Number(!!newApp(a.bundleId) && newDid(newApp(a.bundleId)!) === a.bundleId);
  const own = new Map<string, AppRecord>();
  for (const a of [...all].sort((a, b) => newest(b) - newest(a))) if (!own.has(iconFor(a))) own.set(iconFor(a), a);
  return new Map(all.map((a) => [own.get(iconFor(a)) === a ? iconFor(a) : HERE + a.id, a]));
}
/** The other copies here of the app whose icon is `icon`: removed elsewhere, the app leaves Home here with all of them. */
export const twins = (local: LocalHome, icon: string): string[] => [...appsBy(local.apps)].flatMap(([i, a]) => (i !== icon && iconFor(a) === icon ? [i] : []));

const shown = (r: Records, icon: string) => r[`s|${icon}`] as Shown | undefined;
const placeOf = (r: Records, icon: string) => r[`p|${icon}`] as Place | undefined;
/** The icons with a place in `zone`, in its order; two at one place (two devices each put one there) by their names, on every device alike. */
const inZone = (r: Records, zone: Place["zone"]): string[] =>
  Object.keys(r)
    .filter((k) => k.startsWith("p|") && (r[k] as Place).zone === zone)
    .map(iconOf)
    .sort((a, b) => cmp(placeOf(r, a)!.at, placeOf(r, b)!.at) || cmp(a, b));
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The longest run of `items` whose places already ascend: they keep them, and only the rest get new ones. */
function keeps(items: string[], at: (icon: string) => string | undefined): Set<string> {
  const best: { len: number; prev: number }[] = [];
  let end = -1;
  items.forEach((icon, i) => {
    const here = at(icon);
    if (here === undefined) return void best.push({ len: 0, prev: -1 });
    let [len, prev] = [1, -1];
    for (let j = 0; j < i; j++) {
      const there = at(items[j]!);
      if (there !== undefined && there < here && best[j]!.len + 1 > len) [len, prev] = [best[j]!.len + 1, j];
    }
    best.push({ len, prev });
    if (end < 0 || len > best[end]!.len) end = i;
  });
  const kept = new Set<string>();
  for (let i = end; i >= 0; i = best[i]!.prev) kept.add(items[i]!);
  return kept;
}

/** The places that put `items` in `zone` in this order, moving as few as can be. */
export function arrange(r: Records, zone: Place["zone"], items: string[]): Records {
  const at = (icon: string) => (placeOf(r, icon)?.zone === zone ? placeOf(r, icon)!.at : undefined);
  const kept = keeps(items, at);
  const out: Records = {};
  for (let i = 0; i < items.length; ) {
    if (kept.has(items[i]!)) {
      i++;
      continue;
    }
    let j = i;
    while (j < items.length && !kept.has(items[j]!)) j++;
    const after = i ? ((out[`p|${items[i - 1]}`] as Place | undefined)?.at ?? at(items[i - 1]!)!) : null;
    generateNKeysBetween(after, j < items.length ? at(items[j]!)! : null, j - i).forEach((key, n) => (out[`p|${items[i + n]}`] = { zone, at: key } satisfies Place));
    i = j;
  }
  return out;
}
/** The end of the grid, after every icon with a place there. */
const append = (r: Records, icons: string[]): Records => (icons.length ? arrange(r, "grid", [...inZone(r, "grid"), ...icons]) : {});

/** What the person changed here since `r`: the records that say so. `by`: whether it was their own arranging, rather than an app that came or went. */
export function changes(r: Records, local: LocalHome): { records: Records; arranged: boolean } {
  const { apps, icon } = here(local);
  const hidden = new Set((local.hidden ?? []).flatMap((k) => icon(k) ?? []));
  /** Hidden since any Remove (shell/home/layout.ts putHidden). */
  const off = new Set((local.away ?? []).flatMap((a) => (a.off ? (icon(a.key) ?? []) : [])));
  const removed = new Set((local.removed ?? []).flatMap((k) => icon(k) ?? []));
  const out: Records = {};
  let arranged = false;
  const say = (k: string, v: unknown) => void (JSON.stringify(r[k]) === JSON.stringify(v) || (out[k] = v));

  // The apps here, and what they are.
  for (const [i, a] of apps) {
    const now = shown(r, i);
    if (!hidden.has(i)) say(`s|${i}`, "on");
    else if (now !== "off" && now !== "gone") say(`s|${i}`, "off");
    // What an app is, once: devices each have their own build of it, and would write over each other for ever.
    const what = isHere(i) ? undefined : homeApp(a);
    const had = r[`a|${i}`] as HomeApp | undefined;
    // And again once it moved to another DID: the feed that has its builds is the new one's.
    if (what && (!had || (had.did !== a.bundleId && a.moved?.includes(had.did)))) out[`a|${i}`] = what;
  }
  // The icons with no app here. One this browser has never heard of says nothing.
  for (const i of new Set([...SLOT_ICONS.values(), ...STARTER_ICONS.values(), "store", "chat", ...Object.keys(r).filter((k) => k.startsWith("s|") && !k.startsWith("s|pin:") && !k.startsWith(`s|${HERE}`)).map(iconOf)])) {
    if (apps.has(i)) continue;
    const now = shown(r, i);
    // "gone" only where Remove was pressed. Anything else off Home is hidden, which can be undone.
    if (hidden.has(i) && removed.has(i) && !off.has(i)) say(`s|${i}`, "gone");
    else if (hidden.has(i) && now !== "off" && now !== "gone") say(`s|${i}`, "off");
    if (!hidden.has(i) && (now === "off" || now === "gone")) say(`s|${i}`, "on");
  }
  // Files and folders: one that isn't among the pins was taken off, but for one this browser hasn't heard the whole of.
  const pins = new Map(local.pins.map((p) => [pinIcon(p), p]));
  for (const [i, pin] of pins) {
    say(`s|${i}`, hidden.has(i) ? "off" : "on");
    say(`a|${i}`, pin);
  }
  for (const k of Object.keys(r)) if (/^s\|(here:)?pin:/.test(k) && r[k] !== "gone" && r[`a|${iconOf(k)}`] !== undefined && !pins.has(iconOf(k))) say(k, "gone");
  arranged = Object.keys(out).some((k) => k.startsWith("s|") && (r[k] !== undefined || out[k] !== "on"));

  // Where they stand. An icon the lists leave out keeps the place it had (one an older Alto here doesn't know).
  const next = { ...r, ...out };
  const list = (keys: string[]) => [...new Set(keys.flatMap((k) => icon(k) ?? []))].filter((i) => i !== "chat" && (apps.has(i) || pins.has(i) || shown(next, i) !== undefined || i === "store" || [...SLOT_ICONS.values()].includes(i)));
  const dock = list(local.dock ?? []);
  const grid = list(local.order).filter((i) => !dock.includes(i));
  for (const [zone, items] of [["grid", grid], ["dock", dock]] as const) {
    const known = inZone(next, zone).filter((i) => items.includes(i));
    if (known.join("\n") === items.join("\n")) continue;
    const moved = arrange(next, zone, items);
    // One with no place yet only came here: nobody arranged anything.
    arranged ||= Object.keys(moved).some((k) => r[k] !== undefined);
    Object.assign(out, moved);
    Object.assign(next, moved);
  }
  // One new here goes to the grid's end, on every device, but for those the dock starts with (dashboard.tsx DOCKED).
  const slots = [...SLOT_ICONS.values()];
  Object.assign(out, append(next, [...apps.keys(), ...pins.keys()].filter((i) => !placeOf(next, i) && !slots.includes(i))));
  // One put back is said whole: of a removed one the account has only its mark. So is an app with each change to it, as another device may have removed it unheard.
  for (const k of Object.keys(out)) if (k.startsWith("s|") && out[k] !== "gone") for (const of of r[k] === "gone" || k.startsWith(`s|${APP}`) ? ["p", "a"] : []) { const rest = `${of}|${iconOf(k)}`; if (r[rest] !== undefined) out[rest] ??= r[rest]; }
  return { records: out, arranged };
}

/** This browser's Home as `r` has it: `away`, the apps on it that aren't here, by the keys of their icons, but for those Home has no icon for. */
export function project(r: Records, local: LocalHome): SavedHome & { pins: HomePin[] } {
  const { apps } = here(local);
  const pins = Object.keys(r).flatMap((k) => (/^a\|(here:)?pin:/.test(k) && (shown(r, iconOf(k)) ?? "on") !== "gone" ? [r[k] as HomePin] : []));
  const pinned = new Map(pins.map((p) => [pinIcon(p), p]));
  // As this browser had them, so nothing is written over what is the same.
  const rank = new Map(local.pins.map((p, i) => [p.key, i]));
  pins.sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity) || cmp(a.key, b.key));
  const key = (i: string): string | undefined => {
    if (i.startsWith(HERE)) return pinned.get(i)?.key ?? (apps.has(i) ? i.slice(HERE.length) : undefined);
    if (i.startsWith("pin:")) return pinned.has(i) ? i : undefined;
    return keysOf(i, apps)[0];
  };
  const order = inZone(r, "grid").flatMap((i) => key(i) ?? []);
  const dock = inZone(r, "dock").flatMap((i) => key(i) ?? []);
  const hidden: string[] = [];
  const away: NonNullable<SavedHome["away"]> = [];
  for (const k of Object.keys(r)) {
    if (!k.startsWith("s|")) continue;
    const i = iconOf(k);
    const state = r[k] as Shown;
    if (state !== "on") {
      const own = key(i);
      // Gone, it is off Home under its app's own icon too, should that go (apps/records/remove.ts removeApp).
      if (own) hidden.push(own);
      if (state === "gone" && apps.has(i) && absentKey(i) !== own) hidden.push(absentKey(i));
    }
    const what = r[`a|${i}`] as HomeApp | undefined;
    if (i.startsWith(APP) && !apps.has(i) && state !== "gone" && what && !TUCKED.has(absentKey(i))) away.push({ key: absentKey(i), off: state === "off", app: what });
  }
  return { order, ...((dock.length || local.dock) && { dock }), hidden, ...(away.length && { away }), pins };
}

/** The keys off Home here of the icons that are removed and that a Home with `had` on it had no place for. */
export function removedSince(r: Records, local: LocalHome, had: string[]): string[] {
  const { icon } = here(local);
  const then = new Set(had.map(icon));
  return (local.hidden ?? []).filter((k) => icon(k) && !then.has(icon(k)) && (shown(r, icon(k)!) === "gone" || local.removed?.includes(k)));
}

/** The account's records as this browser knows them, the marks of removed icons as those icons: one it never heard of is left out, as there is nothing here to remove. */
export function unmarked(records: readonly { k: string; v: unknown; at?: number }[], known: Records, local: LocalHome): { k: string; v: unknown; at?: number }[] {
  if (!records.some((r) => r.k.startsWith("s|#"))) return [...records];
  const icons = new Set([...Object.keys(known).filter((k) => /^[spa]\|/.test(k)).map(iconOf), ...appsBy(local.apps).keys(), ...local.pins.map(pinIcon), ...SLOT_ICONS.values(), ...STARTER_ICONS.values(), "store", "chat"]);
  const marks = new Map([...icons].map((i) => [`s|${goneMark(i)}`, `s|${i}`]));
  return records.flatMap((r) => (!r.k.startsWith("s|#") ? [r] : marks.has(r.k) ? [{ ...r, k: marks.get(r.k)! }] : []));
}

/** Whether two Homes are the same to this browser. */
export const sameHome = (a: SavedHome & { pins: HomePin[] }, b: SavedHome & { pins: HomePin[] }): boolean =>
  JSON.stringify([a.order, a.dock, [...(a.hidden ?? [])].sort(), a.removed ?? [], a.away ?? [], a.pins]) === JSON.stringify([b.order, b.dock, [...(b.hidden ?? [])].sort(), b.removed ?? [], b.away ?? [], b.pins]);

/**
 * A browser's first sync with a Home the account has already: the records to write so that nothing of either is lost.
 * `wins`: this browser's was arranged later, so it is how Home is now, with what only the account has at the grid's end;
 * else the account's is, with what only this browser has at its end.
 */
export function join(account: Records, local: LocalHome, wins: boolean): Records {
  // Where the account's Home stands, one hidden here whose app isn't here says nothing of it, as a removed one.
  const mine = changes({}, wins ? local : { ...local, removed: local.hidden }).records;
  const out: Records = {};
  const slots = [...SLOT_ICONS.values()];
  if (!wins) {
    const added = Object.keys(mine).filter((k) => k.startsWith("s|") && mine[k] !== "gone" && account[k] === undefined).map(iconOf);
    for (const i of added) for (const of of ["s", "a"]) if (mine[`${of}|${i}`] !== undefined) out[`${of}|${i}`] = mine[`${of}|${i}`];
    // In the order they had here, and never the ones the dock starts with, which are there on every device.
    const order = [...inZone(mine, "dock"), ...inZone(mine, "grid")].filter((i) => added.includes(i) && !placeOf(account, i));
    return { ...out, ...append(account, order) };
  }
  for (const [k, v] of Object.entries(mine)) if (!(k.startsWith("a|") && account[k] !== undefined)) out[k] = v;
  // One Home has by itself (Browse, the App Store) says nothing of being on it: standing here, it is, though another device removed it.
  for (const i of [...slots, "store"]) if (placeOf(mine, i) && mine[`s|${i}`] === undefined && (shown(account, i) ?? "on") !== "on") out[`s|${i}`] = "on";
  const theirs = [...inZone(account, "dock"), ...inZone(account, "grid")].filter((i) => !placeOf(mine, i) && i !== "store" && !slots.includes(i));
  return { ...out, ...append({ ...mine }, theirs) };
}
