// The person's Home, the same on all their devices. Home always shows this browser's own copy (shell/home/layout.ts), at once and
// offline. Here, for the account signed in, what the person changes in it becomes records (home-records.ts), which wait
// in this browser until the account has them (workers/cloud/files/drive/home-layout.ts); and what their other devices changed comes
// into the copy. Every tab changes the copy, an older Alto's too, and the one the person sees syncs it.
//
// A browser's first sync with an account joins two Homes: the account's is how Home is once the person arranged it since
// it syncs, and until then the one arranged later is. What only the other has goes to its end. Each browser keeps the Home
// it had from before another took its place for EARLIER_MS, with a way back in Customize (more-panel.tsx).
//
// Signed out, the copy stays, but for what came from the account and isn't on this device. Another account that signs in
// here gets its own copy, and this one's waits for its person.
import { deviceId } from "../../account/account-resource";
import { WELCOME_FILE, pinKey, readHome, writeHome, type HomePin, type SavedHome } from "./layout";
import { fromOtherDevice } from "../../apps/install/opened";
import { invalidateApps, listApps, notifyAppsChanged, onAppsChanged } from "../../apps/records/store";
import { movedFromOf, type AppSummary } from "../../apps/records/model";
import { accountNow, loadAccount, onAccountChanged } from "../../account/session";
import { APPS, LIVE_FILES, META, done, req, transaction } from "../../lib/db";
import { setHomeView, viewNow, onHomeViewPicked, type HomeView } from "./home-view";
import { appIcon, changes, isHere, iconOf, join, keepHere, project, removedSince, sameHome, twins, unmarked, type HomeApp, type LocalHome, type Records, type Shown } from "./home-records";
import { unpressed } from "../../lib/first-open";
import { STARTER } from "../../lib/public-apps";
import { say } from "../../lib/say";
import { CLOUD, parseLiveWorkerId } from "../../lib/live-workers/model";
import { HOME_OF, personHere } from "../../lib/person-here";
import type { LiveFile } from "../../files/livefile/records";
import { ShellError } from "../../lib/shell-error";

/** What this browser keeps of an account's Home. */
interface Kept {
  /** It has read the account's Home whole since that has marks for removed icons (home-icons.ts): Dec 24, 2026. */
  marks?: true;
  /** The account's revision as last read; none until the first sync. */
  rev?: number;
  /** Every record, this browser's changes included, and those of the icons only it has. */
  records: Records;
  /** The records the account doesn't have yet, by when the person made each, on this device's clock. */
  pending: Record<string, number>;
  /** When the icons this browser knows as removed were, by the cloud's clock: one put back says so, and is later. */
  removed?: Record<string, number>;
  /** The latest time given to one, so none is older than one made before it, wherever the clock went. */
  clock: number;
  /** The cloud's clock less this one's. */
  offset: number;
  /** Since when the account has no room for some of them (home-layout.ts HOME_LIMITS); `told`: the person was told. */
  full?: { since: number; told?: true };
  /** The first sync's: only while the account has nothing. */
  first?: true;
  /** The files and folders on Home that came from another device. */
  received: string[];
  /** Those among them that aren't on this device, off its Home while nobody is signed in. */
  left?: HomePin[];
  /** Its copy while another account has Home here, and the apps there were. */
  aside?: { home: SavedHome & { pins: HomePin[] }; apps: string[] };
  /** The apps another account's person added here meanwhile. */
  foreign: string[];
}
const keptKey = (user: string) => HOME_OF + user;
/** Whose Home the copy is, and whether they signed out since. */
const ACTIVE = "home-sync-active";
interface Active {
  user: string;
  left?: true;
}
/** The Homes this browser had before another took their place (Earlier[]), the next to go back to last. */
const EARLIER = "home-earlier";
const EARLIER_MS = 30 * 24 * 3600_000;
interface Earlier {
  user: string;
  at: number;
  home: SavedHome & { pins: HomePin[] };
  told?: true;
}
/** When an icon of the shell's own could first be removed (Dec 22, 2026): a Home with one removed was arranged since. */
const REMOVABLE_AT = 1797919065000;

const fresh = (): Kept => ({ records: {}, pending: {}, clock: 0, offset: 0, received: [], foreign: [] });
const get = <T>(tx: IDBTransaction, key: string) => req(tx.objectStore(META).get(key)) as Promise<T | undefined>;
const put = (tx: Tx, key: string, value: unknown) => void tx.objectStore(META).put(value, key);

const keptOf = async (tx: IDBTransaction, user: string) => {
  const kept = await get<Kept>(tx, keptKey(user));
  if (kept) keepHere(kept.records, kept.pending);
  return kept;
};

/** A transaction on Home, and the apps there are as it began: read before it, as their records hold whole builds. */
type Tx = IDBTransaction & { apps: AppSummary[] };
/** Runs `fn` on this browser's Home, whole: in one transaction with everything it reads. `fn` says whether Home changed. */
async function onHome<T>(fn: (tx: Tx) => Promise<{ changed?: boolean; answer: T }>): Promise<T> {
  for (;;) {
    const apps = await listApps();
    const tx = await transaction([APPS, META, LIVE_FILES], "readwrite");
    const written = done(tx);
    written.catch(() => {});
    // One came or went since: a removed app is told from a hidden one by its record alone.
    const ids = new Set((await req(tx.objectStore(APPS).getAllKeys())) as string[]);
    if (ids.size !== apps.length || apps.some((a) => !ids.has(a.id))) {
      await written;
      invalidateApps();
      continue;
    }
    const { changed, answer } = await fn(Object.assign(tx, { apps }));
    await written;
    if (changed) notifyAppsChanged();
    return answer;
  }
}

/** The files hidden on this device are kept in the same list as Home's icons off it (lib/db.ts HOME_HIDDEN): they are none of Home's. */
const files = (home: SavedHome) => (home.hidden ?? []).filter((k) => parseLiveWorkerId(k));
/**
 * Whether an app here that nobody asked to have on every device is this browser's alone (LocalHome's `foreign`), by what
 * the account says of it: else it is that app of the account's. `opened`: it is only opened (brought.ts), so not on Home.
 * The person's own always are the account's.
 */
type Alone = (said: Shown | undefined, opened: boolean) => boolean;
/** In a first sync: it says nothing, but where the account has it on Home and it is more than opened. So it neither puts back one hidden or removed there, nor makes this Home the later one. */
const AT_FIRST: Alone = (said, opened) => said !== "on" || opened;
/** From then on: what the account says of it holds here too, so a removal takes it off Home here. One only opened has no part in it: the icon it has from another device stays that one's. */
const SINCE: Alone = (said, opened) => said === undefined || opened;

async function local(tx: Tx, kept: Kept, alone = SINCE): Promise<LocalHome> {
  const home = await readHome(tx);
  // The app the Welcome board brought by being on a signed-out Home (shell/home/actions.ts unwelcomeHome), until the person makes or
  // opens a file of it, or docks it: nobody asked for it, so it goes on no other device. Nor does one a link brought
  // that they haven't pressed in (first-open.ts) or docked, or haven't added (brought.ts), or one another account's person added.
  const welcome = (await req(tx.objectStore(LIVE_FILES).get(WELCOME_FILE))) as LiveFile | undefined;
  const all = welcome ? ((await req(tx.objectStore(LIVE_FILES).getAll())) as LiveFile[]) : [];
  const brought = all.some((f) => f.app === welcome?.app && f.id !== WELCOME_FILE) ? undefined : welcome?.app;
  const docked = (a: AppSummary) => !!home.dock?.includes(a.id);
  const opened = (a: AppSummary) => !!a.brought && !docked(a);
  const unasked = (a: AppSummary) => ((a.id === brought || unpressed(a)) && !docked(a)) || opened(a) || kept.foreign.includes(a.id);
  const apps = tx.apps.map((a) => ({ ...a, moved: movedFromOf(a) }));
  return {
    ...home,
    hidden: (home.hidden ?? []).filter((k) => !parseLiveWorkerId(k)),
    apps: apps.map((a) => (unasked(a) && alone(kept.records[`s|${appIcon(a.bundleId, a.moved)}`] as Shown | undefined, opened(a)) ? { ...a, foreign: true } : a)),
  };
}
/** Writes what the records make of Home, where that is another than it is. */
async function show(tx: Tx, kept: Kept): Promise<boolean> {
  const was = await local(tx, kept);
  // What was removed is in the records now. In the account's first sync, which may start over without them, once it has them.
  const next = { ...project(kept.records, was), ...(kept.first && was.removed && { removed: was.removed }) };
  // One a link opened here before it came to Home from another device is theirs, as one opened after (apps/install/opened.ts broughtMarks).
  const theirs = tx.apps.filter((a) => a.brought?.as === "link" && fromOtherDevice(next, a.bundleId));
  for (const { id } of theirs) tx.objectStore(APPS).put({ ...(await req(tx.objectStore(APPS).get(id))), brought: undefined });
  if (sameHome(was, next)) return !!theirs.length;
  for (const pin of next.pins) if (!was.pins.some((p) => p.key === pin.key) && !kept.received.includes(pin.key)) kept.received.push(pin.key);
  writeHome(tx, { ...next, hidden: [...files(await readHome(tx)), ...(next.hidden ?? [])] });
  return true;
}

function write(kept: Kept, records: Records, arranged: boolean) {
  const at = (kept.clock = Math.max(Date.now(), kept.clock + 1));
  if (arranged) records = { ...records, arranged: { at: at + kept.offset, synced: true } satisfies Arranged };
  for (const [k, v] of Object.entries(records)) {
    kept.records[k] = v;
    if (!isHere(iconOf(k))) kept.pending[k] = at;
  }
}
/** Notes what the person changed on Home since it was last looked at. */
async function note(tx: Tx, kept: Kept) {
  const { records, arranged } = changes(kept.records, await local(tx, kept));
  if (Object.keys(records).length) write(kept, records, arranged);
}

/** Makes Home here `user`'s: theirs already, or their own copy in place of whose it was. */
async function enter(user: string): Promise<void> {
  await onHome(async (tx) => {
    const active = await get<Active>(tx, ACTIVE);
    if (active?.user === user && !active.left) return { answer: undefined };
    const kept = (await keptOf(tx, user)) ?? fresh();
    const home = await readHome(tx);
    if (active?.user === user) {
      // Back: what was away with them returns, before anything here is taken for a change of theirs.
      writeHome(tx, { ...home, pins: [...home.pins, ...(kept.left ?? []).filter((p) => !home.pins.some((q) => q.key === p.key))] });
      delete kept.left;
    } else if (active) {
      const theirs = (await keptOf(tx, active.user)) ?? fresh();
      const { apps } = tx;
      theirs.aside = { home: { ...home, hidden: (home.hidden ?? []).filter((k) => !parseLiveWorkerId(k)) }, apps: apps.map((a) => a.id) };
      put(tx, keptKey(active.user), theirs);
      const mine = kept.aside;
      kept.foreign = [...new Set([...kept.foreign, ...apps.map((a) => a.id).filter((id) => !mine?.apps.includes(id))])];
      delete kept.aside;
      const own = mine?.home ?? { order: [], pins: [] };
      writeHome(tx, { ...own, pins: [...own.pins, ...(kept.left ?? []).filter((p) => !own.pins.some((q) => q.key === p.key))], hidden: [...files(home), ...(own.hidden ?? [])] });
      delete kept.left;
    }
    put(tx, keptKey(user), kept);
    put(tx, ACTIVE, { user } satisfies Active);
    return { changed: !!active, answer: undefined };
  });
}

/** A file or a folder of the Alto cloud on Home: the account's whose Home it is. `here`: the files on this device, by id. */
const ofCloud = (p: HomePin, here: ReadonlyMap<string, LiveFile>) => p.host === CLOUD || [p.id, here.get(p.id)?.actor, ...(here.get(p.id)?.actors ?? [])].some((id) => id && parseLiveWorkerId(id)?.host === CLOUD);
const filesHere = async (tx: IDBTransaction) => new Map(((await req(tx.objectStore(LIVE_FILES).getAll())) as LiveFile[]).map((f) => [f.id, f]));

/** What is pinned on Home, for who is here to see: the cloud's only while Home is theirs (a sign-in that ran out leaves it as it was). */
export async function shownPins(pins: HomePin[]): Promise<HomePin[]> {
  const tx = await transaction([META, LIVE_FILES], "readonly");
  const [active, here] = await Promise.all([get<Active>(tx, ACTIVE), filesHere(tx)]);
  // No Home of an account's here yet: what is on it is this device's, or a first sync's to take in.
  const user = personHere();
  if (!active || user === undefined || (!active.left && active.user === user)) return pins;
  return pins.filter((p) => !ofCloud(p, here));
}

/** The apps on the Home of the account whose Home is here, as it has them: each with the feed and the address it was added by. */
export async function accountApps(): Promise<HomeApp[]> {
  const tx = await transaction(META, "readonly");
  const active = await get<Active>(tx, ACTIVE);
  const kept = active && !active.left ? await get<Kept>(tx, keptKey(active.user)) : undefined;
  return Object.entries(kept?.records ?? {}).flatMap(([k, v]) => (k.startsWith("a|app:") ? [v as HomeApp] : []));
}

/** Signed out: what came from the account and isn't on this device leaves Home, and every file and folder of the cloud, and what the person changed is kept for when they are back. */
export async function leaveHome(): Promise<void> {
  await onHome(async (tx) => {
    const active = await get<Active>(tx, ACTIVE);
    if (!active || active.left) return { answer: undefined };
    const kept = (await keptOf(tx, active.user)) ?? fresh();
    if (kept.rev !== undefined) await note(tx, kept);
    const all = await filesHere(tx);
    const here = new Set([...all.values()].flatMap((f) => [f.id, ...(f.actor ? [f.actor] : [])]));
    const home = await readHome(tx);
    const gone = (p: HomePin) => (kept.received.includes(p.key) && !here.has(p.id)) || ofCloud(p, all);
    kept.left = home.pins.filter(gone);
    const { away: _, ...rest } = home;
    writeHome(tx, { ...rest, pins: home.pins.filter((p) => !gone(p)) });
    put(tx, keptKey(active.user), kept);
    put(tx, ACTIVE, { ...active, left: true } satisfies Active);
    return { changed: true, answer: undefined };
  });
}

interface Answer {
  rev: number;
  records: { k: string; v: unknown; at?: number }[];
  moved?: true;
  refused?: string[];
  marks?: true;
}
class Refused extends ShellError {}
async function post(user: string, body: object): Promise<{ answer: Answer; offset: number }> {
  const sent = Date.now();
  const res = await fetch(`/api/cloud/home?as=${encodeURIComponent(user)}`, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ device: deviceId(), now: sent, marks: true, ...body }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 409) void loadAccount(true);
  if (!res.ok) throw new Refused(String(res.status));
  // To the second, less half the way there and back: enough to tell which of two Homes was arranged later.
  const date = Date.parse(res.headers.get("date") ?? "");
  return { answer: (await res.json()) as Answer, offset: Number.isNaN(date) ? 0 : date - (sent + Date.now()) / 2 };
}

/** The record "arranged". `synced`: on a Home that syncs, so `at` is when; without it, a guess from before (arrangedAt). */
interface Arranged {
  at: number;
  synced?: true;
}
const WELCOME = pinKey({ kind: "file", id: WELCOME_FILE });
/** What a signed-out Home placed by itself until Dec 28, 2026 (shell/home/actions.ts unwelcomeHome): nobody arranged it. */
const placedAtFirst = (key: string) => key === WELCOME || key.startsWith(STARTER);
/** When this browser's Home was last arranged, as far as it shows: 0 for one nobody arranged. Nothing kept the time before the first sync. */
function arrangedAt(home: LocalHome): number {
  if (!home.dock && !home.hidden?.length && [...home.order, ...home.pins.map((p) => p.key)].every(placedAtFirst)) return 0;
  return Math.max(1, home.hidden?.length ? REMOVABLE_AT : 0, ...home.apps.map((a) => (a.foreign ? 0 : a.addedAt || 0)));
}

/** Keeps Home as it is here, before another device's takes its place. */
const keepEarlier = async (tx: Tx, user: string, { apps: _, away: __, removed: ___, ...home }: LocalHome) => put(tx, EARLIER, [...(await earliers(tx)), { user, at: Date.now(), home }] satisfies Earlier[]);
/** The ones kept, less those whose time is over. */
const earliers = async (tx: IDBTransaction) => ((await get<Earlier[]>(tx, EARLIER)) ?? []).filter((e) => Date.now() - e.at < EARLIER_MS);

/** The first sync: the account's Home and this browser's, joined (home-records.ts join). */
async function first(user: string): Promise<void> {
  const { answer, offset } = await post(user, { since: 0, writes: [] });
  await onHome(async (tx) => {
    const active = await get<Active>(tx, ACTIVE);
    const kept = await keptOf(tx, user);
    if (active?.user !== user || active.left || !kept || kept.rev !== undefined) return { answer: undefined };
    const account: Records = Object.fromEntries(unmarked(answer.records, {}, await local(tx, kept, () => false)).map((r) => [r.k, r.v]));
    const home = await local(tx, { ...kept, records: account }, AT_FIRST);
    const at = arrangedAt(home);
    const held = account.arranged as Arranged | undefined;
    const empty = !answer.records.length;
    const wins = empty || (!!at && !held?.synced && at + offset > (held?.at ?? 0));
    const records = join(account, home, wins);
    const view = viewNow();
    for (const [k, v] of Object.entries(viewRecords(view))) if (account[k] === undefined && JSON.stringify(v) !== JSON.stringify(viewRecords()[k])) records[k] = v;
    kept.offset = offset;
    kept.records = { ...account };
    if (empty) kept.first = true;
    kept.rev = answer.rev;
    if (answer.marks) kept.marks = true;
    write(kept, records, false);
    if (wins && at) {
      kept.records.arranged = { at: at + offset } satisfies Arranged;
      kept.pending.arranged = kept.clock;
    }
    // This one's takes the place of what the others show: they keep theirs too.
    if (wins && !empty) write(kept, { joined: { at: at + offset } }, false);
    const changed = await show(tx, kept);
    if (changed && !empty && at) await keepEarlier(tx, user, home);
    put(tx, keptKey(user), kept);
    return { changed, answer: undefined };
  });
  await showView(user);
}

/** Sends what waits and takes what the other devices changed: also with nothing to send, where Home here is from before revision `pull` (Infinity: whatever it is). */
async function sync(user: string, pull: number): Promise<void> {
  const read = () =>
    onHome(async (tx) => {
      const active = await get<Active>(tx, ACTIVE);
      const kept = await keptOf(tx, user);
      if (active?.user !== user || active.left || kept?.rev === undefined) return { answer: undefined };
      await note(tx, kept);
      const changed = await show(tx, kept);
      put(tx, keptKey(user), kept);
      return { changed, answer: kept };
    });
  // What there was no room for waits for the next sync.
  const refused = new Set<string>();
  for (;;) {
    const kept = await read();
    if (!kept) return;
    // A request's worth: the cloud takes 1 MB, and an app's record has its icon.
    const writes: { k: string; v: unknown; at: number; after?: number }[] = [];
    let size = 0;
    for (const [k, at] of Object.entries(kept.pending)) {
      if (refused.has(k)) continue;
      size += k.length + JSON.stringify(kept.records[k]).length + 40;
      if (writes.length && (size > 400_000 || writes.length >= 400)) break;
      writes.push({ k, v: kept.records[k], at, ...(kept.records[k] !== "gone" && kept.removed?.[k] && { after: kept.removed[k] }) });
    }
    if (!writes.length && kept.marks && pull <= kept.rev!) return;
    pull = 0;
    const { answer, offset } = await post(user, { since: kept.marks ? kept.rev : 0, writes, ...(kept.first && { expect: 0 }) });
    await onHome(async (tx) => {
      const now = await keptOf(tx, user);
      const active = await get<Active>(tx, ACTIVE);
      if (!now || active?.user !== user || active.left) return { answer: undefined };
      if (answer.moved) {
        // Another device's first sync came first: this one's starts over, with a Home to join.
        put(tx, keptKey(user), { ...fresh(), foreign: now.foreign });
        return { answer: undefined };
      }
      // What the person did here while it was on its way counts before what came back.
      await note(tx, now);
      const sent = new Map(writes.map((w) => [w.k, w.at]));
      if (!sent.has("joined") && answer.records.some((r) => r.k === "joined" && JSON.stringify(r.v) !== JSON.stringify(now.records.joined))) await keepEarlier(tx, user, await local(tx, now));
      const home = await local(tx, now);
      for (const k of answer.refused ?? []) refused.add(k);
      for (const { k, v, at: removed } of unmarked(answer.records, now.records, home)) {
        // Its own removal, maybe put back while that was on its way, or another's: but not one that a change waiting here hadn't heard of.
        if (now.pending[k] === undefined || sent.has(k)) {
          if (removed) (now.removed ??= {})[k] = removed;
          else delete now.removed?.[k];
        }
        if (now.pending[k] !== undefined && now.pending[k] !== sent.get(k)) continue;
        if (k.startsWith("s|") && v === "gone" && now.records[k] !== "gone") for (const twin of twins(home, iconOf(k))) now.records[`s|${twin}`] = "off";
        now.records[k] = v;
      }
      for (const [k, at] of sent) if (now.pending[k] === at && !refused.has(k)) delete now.pending[k];
      if (refused.size) now.full ??= { since: Date.now() };
      else if (writes.length) delete now.full;
      now.rev = answer.rev;
      if (answer.marks) now.marks = true;
      now.offset = offset;
      delete now.first;
      const changed = await show(tx, now);
      put(tx, keptKey(user), now);
      return { changed, answer: undefined };
    });
    if (answer.moved) return first(user).then(() => sync(user, 0));
    // The cloud is of before marks still: the next sync asks again.
    if (!answer.marks) return showView(user);
    await showView(user);
  }
}

// --- How Home shows (home-view.ts): its order for all devices, how and how large for each kind of them.

const KIND = typeof screen !== "undefined" && Math.min(screen.width, screen.height) < 600 ? "phone" : "desktop";
const viewRecords = (v: Pick<HomeView, "show" | "sort" | "size"> = { show: "grid", sort: "manual", size: "medium" }): Records => ({ "v|sort": v.sort, [`v|${KIND}`]: { show: v.show, size: v.size } });
async function showView(user: string) {
  const kept = await onHome(async (tx) => ({ answer: await keptOf(tx, user) }));
  const now = viewNow();
  const sort = kept?.records["v|sort"] as HomeView["sort"] | undefined;
  const own = kept?.records[`v|${KIND}`] as Pick<HomeView, "show" | "size"> | undefined;
  const next = { ...now, ...(sort && { sort }), ...own };
  if (next.sort !== now.sort || next.show !== now.show || next.size !== now.size) setHomeView({ sort: next.sort, show: next.show, size: next.size }, false);
}
async function noteView(): Promise<void> {
  await onHome(async (tx) => {
    const active = await get<Active>(tx, ACTIVE);
    const kept = active && !active.left ? await keptOf(tx, active.user) : undefined;
    if (!active || kept?.rev === undefined) return { answer: undefined };
    const picked = Object.fromEntries(Object.entries(viewRecords(viewNow())).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(kept.records[k] ?? viewRecords()[k])));
    if (Object.keys(picked).length) write(kept, picked, false);
    put(tx, keptKey(active.user), kept);
    return { answer: undefined };
  });
  // This tab sends it.
  notifyAppsChanged();
}

/** How long the account has had no room before the person is told. */
const FULL_MS = 10 * 60_000;
/** Whether to tell the person that what they add to Home stays on this device, as their Home is full: once, until there was room again. */
export const tellFull = (): Promise<boolean> =>
  onHome(async (tx) => {
    const active = await get<Active>(tx, ACTIVE);
    const kept = active && !active.left ? await keptOf(tx, active.user) : undefined;
    if (!active || !kept?.full || kept.full.told || Date.now() - kept.full.since < FULL_MS) return { answer: false };
    put(tx, keptKey(active.user), { ...kept, full: { ...kept.full, told: true } });
    return { answer: true };
  });

// --- The way back

/** Whose Home is here now, and the ones before it that are theirs. */
async function theirs(tx: IDBTransaction) {
  const active = await get<Active>(tx, ACTIVE);
  const all = await earliers(tx);
  return { all, last: active?.left ? undefined : all.filter((e) => e.user === active?.user).at(-1) };
}
/** Whether this browser keeps a Home from before another took its place; `untold` until the person was told of it. */
export async function earlierHome(): Promise<{ untold: boolean } | undefined> {
  const { last } = await theirs(await transaction(META, "readonly"));
  return last && { untold: !last.told };
}
export const toldEarlier = (): Promise<void> =>
  onHome(async (tx) => {
    const { all, last } = await theirs(tx);
    if (last) put(tx, EARLIER, all.map((e) => (e === last ? { ...e, told: true } : e)));
    return { answer: undefined };
  });
/** Home as this browser had it before, now on every device, with what came since at its end; what was removed since stays so. The one it replaces is kept in turn, behind the others. */
export const restoreEarlier = (): Promise<void> =>
  onHome(async (tx) => {
    const { all, last } = await theirs(tx);
    if (!last) return { answer: undefined };
    const { away, removed, ...now } = await readHome(tx);
    const { order, dock, hidden, pins } = last.home;
    const placed = new Set([...order, ...(dock ?? [])]);
    const kept = (await keptOf(tx, last.user)) ?? fresh();
    const gone = removedSince(kept.records, await local(tx, kept), [...placed]);
    writeHome(tx, {
      order: [...order, ...[...(now.dock ?? []), ...now.order].filter((k) => !placed.has(k))],
      ...(dock ? { dock } : now.dock && { dock: [] }),
      hidden: [...new Set([...files(now), ...(hidden ?? []), ...gone])],
      removed,
      pins: [...pins, ...now.pins.filter((p) => !pins.some((q) => q.key === p.key))],
      away,
    });
    const home = { ...now, hidden: (now.hidden ?? []).filter((k) => !parseLiveWorkerId(k)) };
    put(tx, EARLIER, [{ user: last.user, at: Date.now(), home, told: true }, ...all.filter((e) => e !== last)] satisfies Earlier[]);
    return { changed: true, answer: undefined };
  });

// --- When it syncs

const waiting = new Set<() => void>();
/** Whether Home here was `user`'s already. If not, it answers once their first sync ended, however it did. */
export async function homeHere(user: string): Promise<boolean> {
  const tx = await transaction(META, "readonly");
  const [active, kept] = await Promise.all([get<Active>(tx, ACTIVE), get<Kept>(tx, keptKey(user))]);
  if (active?.user === user && !active.left && kept?.rev !== undefined) return true;
  await new Promise<void>((go) => waiting.add(go));
  return false;
}

const RETRY_MS = [2_000, 10_000, 30_000, 120_000];
/** How long after a change it is sent: a drag, or several removed, is one request. */
const SETTLE_MS = 250;
/** How often Home is read while its socket is down. */
const POLL_MS = 60_000;
const PING_MS = 45_000;

/**
 * At start: each tab syncs while the person sees it, and hears then when another device changed Home. A hidden one does
 * nothing (a browser may have it asleep): the copy is every tab's, so what one brings all of them show.
 */
export function startHomeSync(): void {
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again: { pull: number } | undefined;
  let socket: { user: string; ws: WebSocket } | undefined;
  const seen = () => document.visibilityState === "visible";

  const soon = (pull: number, ms = SETTLE_MS) => {
    again = { pull: Math.max(pull, again?.pull ?? 0) };
    clearTimeout(timer);
    if (running || !seen()) return;
    if (ms) timer = setTimeout(() => void run(), ms);
    else void run();
  };
  const run = async () => {
    const { pull } = again ?? { pull: 0 };
    again = undefined;
    running = true;
    let failed = false;
    try {
      const account = accountNow();
      if (account.status === "signed-in") {
        const user = account.user.id;
        await enter(user);
        listen(user);
        const kept = await onHome(async (tx) => ({ answer: await keptOf(tx, user) }));
        if (kept?.rev === undefined) await first(user);
        await sync(user, pull);
      } else if (account.status === "signed-out" || (account.status === "unavailable" && !account.unreachable)) {
        listen(undefined);
        await leaveHome();
      }
      tries = 0;
    } catch {
      // Out of reach, or refused for now: Home here is as it is, and its changes wait.
      failed = true;
    }
    running = false;
    if (accountNow().status === "signed-in") {
      for (const go of waiting) go();
      waiting.clear();
    }
    if (failed) soon(Infinity, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    else if (again) soon(0);
  };
  const listen = (user: string | undefined) => {
    if (socket && socket.user === user && socket.ws.readyState <= WebSocket.OPEN) return;
    socket?.ws.close();
    socket = undefined;
    if (!user || !seen()) return;
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/cloud/home/watch`);
    socket = { user, ws };
    ws.onmessage = (e) => {
      const said = JSON.parse(String(e.data)) as { t?: unknown; rev?: unknown; text?: unknown };
      if (said.t === "home") soon(Number(said.rev), 0);
      // Alto's own word on what someone just did, from the cloud (workers/cloud/files/drive/owner.ts Drive say).
      else if (said.t === "say" && typeof said.text === "string") say(said.text, true);
    };
    // What changed before it was open.
    ws.onopen = () => soon(Infinity);
  };
  setInterval(() => {
    if (socket?.ws.readyState === WebSocket.OPEN) socket.ws.send('{"t":"ping"}');
  }, PING_MS);
  setInterval(() => {
    if (socket?.ws.readyState !== WebSocket.OPEN) soon(Infinity);
  }, POLL_MS);
  onAppsChanged(() => soon(0));
  onAccountChanged(() => soon(Infinity, 0));
  onHomeViewPicked(() => void noteView().catch(() => {}));
  addEventListener("online", () => soon(Infinity, 0));
  document.addEventListener("visibilitychange", () => (seen() ? soon(Infinity, 0) : listen(undefined)));
  void loadAccount().then(() => soon(Infinity, 0));
}
