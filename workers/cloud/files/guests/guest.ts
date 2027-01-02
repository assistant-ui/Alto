// The drafts of people without an account (guest-id.ts): one Guest per browser that made one, and one GuestCount for all.
//
// A draft is an ordinary cloud file (AppRunner, its row in AppStore) whose owner is the guest. Its Guest keeps the list,
// when each was last open and what each holds, deletes one that wasn't for GUEST.keepMs (alarm), and hands those over that
// somebody signed in asks for (claim): each keeps its id, and gets the account as its owner. Guests have no Drive, Inbox,
// Workspace or DbatStore, so nothing of theirs is anywhere else.
//
// All that changes the list runs one after the other (#one). Each step may be cut off by a restart, and is then done
// again by the alarm: a draft leaves the list last.
import type { CloudExports } from "../../platform/rpc";
import { DurableObject } from "cloudflare:workers";
import { GUEST, GUEST_APPS, GUEST_COST, GUEST_NO_MS, GUEST_SLICE_MS, askAgainAt, guestCookie, guestOf, isGuest, newGuest, nextDay } from "./guest-id";
import { appRunner, appStore, keptDid, didBatch, storageDid, type StorageDid } from "../../identity/did/did-alias";
import { ipBucket } from "../../../dashboard/src/files/livefile/protocol";
import { CLIENT_IP_HEADER, GUEST_HEADER, GUEST_SET_HEADER } from "../../../../packages/protocol/src/cloud-headers";
import { DAY_OVER, type GuestClaim, type GuestClaimed, type GuestDelete, type GuestDeleted, type GuestDrafts, type GuestMade, type GuestMake, type GuestRefusal, type GuestRoom } from "../../../../packages/protocol/src/guest-calls";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";
import { liveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { labelForId } from "../../../../packages/app-bundle/src/swbn/identity";
import { fail, json } from "../../answers";
import { randomId } from "../../b64";
import { sha256B64 } from "../../identity/oauth/oauth";
import { baseName, freeName, nameKey } from "../../../../packages/protocol/src/file-names";
import { ROOT } from "../drive/tree";
import { TOKEN_LIFETIME_S, isJkt, mintAppToken, type SigningKey } from "../../identity/auth/token";
import { jsonBody, zone } from "../../runtime/requests";
import { log } from "../../platform/log";
import { platformKeys } from "../../identity/keys";
import type { Env } from "../../platform/config";
import type { Deployed } from "../../apps/deployment/deploy";
import type { Purged } from "../../runtime/runner/app-runner";

interface Draft {
  id: string;
  /** The DID its data is kept under. */
  app: StorageDid;
  className: string;
  name: string;
  /** The create that made it (?once), so the same one sent again finds it. */
  once: string;
  title?: string;
  made: number;
  opened: number;
  /** When its page last came to it while it was closed for the day: whether that counts as opening it, #maybeDrop says. */
  came?: number;
  bytes: number;
  /** "making": its file may not be there yet. "going": being deleted. */
  state: "making" | "live" | "going";
  /** The account that claimed it, whose it is from then on: what is left of that is done again until it is done. */
  to?: { by: string; tz?: string };
}
interface State {
  guest: string;
  drafts: Draft[];
  /** Those an account has, for as long as its page may ask again. */
  moved?: { id: string; by: string; at: number }[];
  /** How often what is left of a claim was tried. */
  tries?: number;
}
type Made = Pick<GuestMade, "id" | "title">;
type Refused = { error: string; message: string; status: number; retryAfter?: number; hash?: string };
interface Making {
  guest: string;
  app: StorageDid;
  className: string;
  hash: string;
  once: string;
  title?: string;
  ip: string;
}

/** A draft still "making" after this: whoever made it was cut off. */
const MAKING_MS = 5 * 60_000;
/** What couldn't be done is tried again after this. */
const RETRY_MS = 60_000;
/** How long it is remembered who claimed a draft. */
const CLAIMED_MS = 24 * 3600_000;
/** How long another object gets to answer. */
const ANSWER_MS = 10_000;
const PURGE_MS = 30_000;

async function within<T>(run: Promise<T>, ms = ANSWER_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`no answer in ${ms / 1000} s`)), ms)));
  try {
    return await Promise.race([run, late]);
  } finally {
    clearTimeout(timer);
  }
}
const said = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : String(e));
const SIGN_IN_FOR_ONE = "Sign in to make a board.";
const off = (): Refused => ({ error: "guest-off", message: SIGN_IN_FOR_ONE, status: 429 });

const noRoom = (why: "full" | "day"): Refused => (why === "full" ? off() : { error: "guest-day", message: DAY_OVER, status: 429, retryAfter: Math.ceil((askAgainAt(Math.min(Date.now() + GUEST_NO_MS, nextDay())) - Date.now()) / 1000) });

/** Whose share of the day a draft's cost is (GUEST_COST.share): an IPv4 address's, or an IPv6 /48's. */
const networkOf = (ip: string): string => {
  const at = ipBucket(ip);
  return at.includes(":") ? `${at.split(":").slice(0, 3).join(":")}::/48` : at;
};
/** Addresses this isolate was told of that may make no draft before then: a flood from one asks nobody again. */
const addressOver = new Map<string, number>();
/** The refusal when too many drafts came from this address lately; undefined otherwise, and then this one is counted. */
async function overAddress(exports: CloudExports, ip: string): Promise<Refused | undefined> {
  const at = ipBucket(ip);
  const block = networkOf(ip);
  for (const [key, most] of [[at, GUEST.perAddress], ...(block !== at ? ([[block, GUEST.perBlock]] as const) : [])] as const) {
    const quota: { ok: boolean; retryAfter?: number } = await exports.FileQuota.getByName(`guest:${key}`).take(most);
    if (quota.ok) continue;
    const retryAfter = quota.retryAfter ?? 3600;
    if (addressOver.size >= 10_000) addressOver.clear();
    addressOver.set(key, Date.now() + retryAfter * 1000);
    return { error: "guest-limit", message: SIGN_IN_FOR_ONE, status: 429, retryAfter };
  }
  return undefined;
}
/** What GuestCount said last of all drafts and of one network's, for a few seconds. */
const roomSeen = new Map<string, { at: number; may: "ok" | "full" | "day" }>();
const ROOM_SEEN_MS = 10_000;
/** The refusal known before anybody new is made: the address may make no more, or there is no room, or no money left today. */
async function overNow(exports: CloudExports, ip: string): Promise<Refused | undefined> {
  const net = networkOf(ip);
  for (const key of [ipBucket(ip), net]) {
    const until = addressOver.get(key) ?? 0;
    if (until > Date.now()) return { error: "guest-limit", message: SIGN_IN_FOR_ONE, status: 429, retryAfter: Math.ceil((until - Date.now()) / 1000) };
  }
  const seen = roomSeen.get(net);
  let may = seen && Date.now() - seen.at < ROOM_SEEN_MS ? seen.may : undefined;
  if (!may) {
    may = (await exports.GuestCount.getByName("all").room(net)) as "ok" | "full" | "day";
    if (roomSeen.size >= 10_000) roomSeen.clear();
    roomSeen.set(net, { at: Date.now(), may });
  }
  return may === "ok" ? undefined : noRoom(may);
}

export class Guest extends DurableObject<Env> {
  get #x() {
    return this.ctx.exports;
  }
  #state(): State | undefined {
    return this.ctx.storage.kv.get<State>("state");
  }
  /** One change of the state as it is now. Nothing awaits in it. */
  #change(change: (s: State) => void): State | undefined {
    const s = this.#state();
    if (!s) return undefined;
    change(s);
    this.ctx.storage.kv.put("state", s);
    return s;
  }
  #set(id: string, change: (d: Draft) => void) {
    this.#change((s) => {
      const d = s.drafts.find((d) => d.id === id);
      if (d) change(d);
    });
  }
  #queue: Promise<unknown> = Promise.resolve();
  #one<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.#queue.then(run);
    this.#queue = turn.catch(() => {});
    return turn;
  }
  #runner(d: Draft) {
    return appRunner(this.#x, keptDid(d.app), d);
  }
  #count() {
    return this.#x.GuestCount.getByName("all");
  }

  /** A new draft, or the one the same create made. */
  make(ask: Making): Promise<Made | Refused> {
    return this.#one(() => this.#make(ask));
  }
  async #make({ guest, app, className, hash, once, title, ip }: Making): Promise<Made | Refused> {
    const s = this.#state();
    let draft = s?.drafts.find((d) => d.app === app && d.className === className && d.once === once);
    if (draft?.state === "live") return { id: draft.id, title: draft.title };
    if (!draft) {
      const drafts = s?.drafts ?? [];
      if (drafts.length >= GUEST.drafts) return { error: "guest-drafts", message: `You have ${GUEST.drafts} drafts. Sign in to keep them and make more, or delete one.`, status: 409 };
      if (drafts.reduce((n, d) => n + d.bytes, 0) + GUEST.floorBytes > GUEST.bytes) return { error: "guest-drafts", message: "Your drafts are full. Sign in to keep them and make more, or delete one.", status: 409 };
      const over = await overAddress(this.#x, ip);
      if (over) return over;
      const name = (await sha256B64(["once", guest, app, className, once].join("\n"))).slice(0, 22);
      const now = Date.now();
      if (title) title = freeName(title, new Set(drafts.flatMap((d) => (d.title ? [nameKey(d.title)] : []))));
      draft = { id: liveWorkerId({ host: "cloud", name: className, key: name }), app, className, name, once, title, made: now, opened: now, bytes: 0, state: "making" };
      this.ctx.storage.kv.put("state", { ...s, guest, drafts: [...drafts, draft] } satisfies State);
      await this.#arm();
    }
    // Every time: a create cut off here comes again, and a draft the count doesn't know could never be written to.
    const may: "ok" | "full" | "day" = await this.#count().take(draft.id, networkOf(ip));
    if (may !== "ok") {
      await this.#leave(draft);
      return noRoom(may);
    }
    const call = { app, user: guest, target: { kind: "actor", className, name: draft.name, call: "_create", path: "/" }, client: { hash } };
    let res: Response;
    try {
      res = await within(this.#runner(draft).fetch(new Request("https://runner.invalid/", { method: "POST", headers: { "x-alto-call": JSON.stringify(call) } })), PURGE_MS);
    } catch (e) {
      // It may have been made: the same create again finds out, and else the alarm deletes it.
      log("guest-make-cut", { app, message: said(e) });
      return { error: "try-again", message: "Alto was interrupted. Try again.", status: 503, retryAfter: 1 };
    }
    if (res.status === 201) {
      await res.body?.cancel();
      this.#set(draft.id, (d) => (d.state = "live"));
      return { id: draft.id, title: draft.title };
    }
    const no = (await res.json().catch(() => null)) as { error?: string; message?: string; hash?: string } | null;
    await this.#drop(draft);
    return { error: no?.error ?? "cloud-error", message: no?.message ?? "Couldn't make the draft. Try again.", status: res.status, ...(no?.hash ? { hash: no.hash } : {}) };
  }

  /** The guest's drafts, as their browser lists them. */
  list(): { app: StorageDid; id: string; title?: string; opened: number }[] {
    const s = this.#state();
    return (s?.drafts ?? []).filter((d) => d.state === "live" && !d.to).map(({ app, id, title, opened }) => ({ app, id, title, opened }));
  }
  /** Whether the guest has a draft of `app`: only then does its page get a token. */
  has(app: StorageDid): boolean {
    return this.list().some((d) => d.app === app);
  }
  /** Its runner: the draft was in use then. */
  seen(id: string, at: number): void {
    if (this.#state()) this.#set(id, (d) => (d.opened = Math.max(d.opened, at)));
  }
  /** The edge: its page came to it then, and was told that it is closed for the day. */
  came(id: string, at: number): void {
    if (this.#state()) this.#set(id, (d) => (d.came = at));
  }
  /** Their person starts to sign in: as if they had opened each. */
  touch(): void {
    if (this.list().length) this.#change((s) => s.drafts.forEach((d) => (d.opened = Date.now())));
  }
  /** What `id` holds now, or would with `ask`: as Workspace.storageSet answers for a person's file. */
  room(id: string, bytes: number, ask: boolean): { ok: boolean; used: number; limit: number } {
    const drafts = this.#state()?.drafts ?? [];
    const mine = drafts.find((d) => d.id === id);
    const used = drafts.reduce((n, d) => n + (d === mine ? 0 : d.bytes), 0) + bytes;
    if (ask && used > GUEST.bytes && bytes > (mine?.bytes ?? 0)) return { ok: false, used: used - bytes + (mine?.bytes ?? 0), limit: GUEST.bytes };
    if (mine && mine.bytes !== bytes) this.#set(id, (d) => (d.bytes = bytes));
    return { ok: true, used, limit: GUEST.bytes };
  }

  /** Deletes a draft for good, as its guest asked. False: no such draft of theirs. */
  delete(id: string): Promise<boolean> {
    return this.#one(async () => {
      const d = this.#state()?.drafts.find((d) => d.id === id && !d.to);
      if (!d) return false;
      await this.#drop(d);
      return true;
    });
  }

  /** The draft goes for good: its file, its row in the app's store, its place in the count. Throws while the file can't. */
  async #drop(d: Draft, owner = this.#state()!.guest): Promise<void> {
    this.#set(d.id, (d) => (d.state = "going"));
    try {
      const gone: Purged | null = await within(this.#runner(d).platformPurgeOf(owner), PURGE_MS);
      if (gone?.stays) throw new Error(gone.stays);
      await within(appStore(this.#x, keptDid(d.app)).forget(d.className, d.name));
      await this.#leave(d);
    } catch (e) {
      // It is no draft of theirs any more: the alarm deletes the rest.
      await this.#arm();
      throw e;
    }
  }
  /** Off the list, and out of the count; with the last one the guest is forgotten. */
  async #leave(d: Draft): Promise<void> {
    await within(this.#count().give(d.id));
    const s = this.#change((s) => (s.drafts = s.drafts.filter((x) => x.id !== d.id)))!;
    // What it held is the others' now.
    if (d.bytes) await Promise.all(s.drafts.filter((x) => x.state === "live" && !x.to).map((x) => within<void>(this.#runner(x).platformGuestRoom()).catch(() => {})));
    if (!s.drafts.some((x) => x.app === d.app)) await this.#forgetIn(s.guest, d.app);
    if (s.drafts.length || s.moved?.length) return;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  /** The app's store names the guest no more, once none of its files is theirs: their id there is nobody's: a token that still names it opens nothing (app-entry.ts). */
  async #forgetIn(guest: string, app: StorageDid): Promise<void> {
    await within(appStore(this.#x, app).forgetPerson(guest));
  }

  /**
   * The drafts `ids` are `person`'s from now on, who signed in with the guest's browser; the others stay the guest's. Asked
   * again, it finishes what was cut off, as the alarm does. `moved`: those of `ids` that are theirs; `left`: how many aren't
   * yet. "taken": one is another account's already, and nothing was done.
   */
  async claim(person: string, ids: string[], tz?: string): Promise<GuestClaimed | "taken"> {
    if (isGuest(person)) throw new Error("A guest claims nothing.");
    return this.#one(async () => {
      const s = this.#state();
      const asked = (s?.drafts ?? []).filter((d) => ids.includes(d.id) && d.state !== "going");
      if (asked.some((d) => d.to && d.to.by !== person) || s?.moved?.some((m) => ids.includes(m.id) && m.by !== person)) return "taken";
      if (asked.length) {
        this.#change((s) => s.drafts.forEach((d) => asked.some((a) => a.id === d.id) && (d.to = { by: person, ...(tz ? { tz } : {}) })));
        await this.#arm();
        log("guest-claim", { drafts: asked.length });
        await this.#moveAll();
      }
      const now = this.#state();
      return { moved: (now?.moved ?? []).filter((m) => ids.includes(m.id)).map((m) => m.id), left: (now?.drafts ?? []).filter((d) => ids.includes(d.id) && d.to).length };
    });
  }
  /** Every claimed draft on its way. One home file at most comes of them (#move), so an app's go one after the other. */
  async #moveAll(): Promise<void> {
    const drafts = this.#state()!.drafts.filter((d) => d.to);
    await Promise.all(
      [...new Set(drafts.map((d) => d.app))].map(async (app) => {
        for (const d of drafts.filter((d) => d.app === app)) {
          try {
            await this.#move(d, d.to!);
          } catch (e) {
            log("guest-claim-error", { app, message: said(e) });
          }
        }
      }),
    );
    await this.#arm();
  }
  async #move(d: Draft, { by, tz }: NonNullable<Draft["to"]>): Promise<void> {
    const { guest } = this.#state()!;
    if (d.state === "going") return this.#drop(d);
    const store = appStore(this.#x, keptDid(d.app));
    const claimed: boolean = await within(this.#runner(d).platformClaim(guest, by));
    if (!claimed) {
      // Not made yet, perhaps: whoever makes it may still be at it.
      if (d.state === "making" && Date.now() - d.made < MAKING_MS) return;
      return this.#drop(d);
    }
    const about = await guestApp(this.#x, d.app);
    const home: boolean = await within(store.claimGuest(d.className, d.name, guest, by, about?.home === true));
    // A second Stickies beside their own says since when it is from.
    const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz ?? "UTC" }).format(d.made);
    const title = about?.home && !home ? `${about.title} from ${day}` : (about?.title ?? "Untitled");
    await within(this.#x.Drive.getByName(by).add(d.app, d.id, d.title ?? title, ROOT, home ? undefined : { draft: true }));
    await within(this.#x.Inbox.getByName(by).noteApp(d.app));
    this.#change((s) => s.moved?.some((m) => m.id === d.id) || (s.moved = [...(s.moved ?? []), { id: d.id, by, at: Date.now() }]));
    await this.#leave(d);
  }
  /** Before what is left of a claim is tried again: an account deleted meanwhile gets nothing more, and the drafts go. */
  async #dropOfClosed(): Promise<void> {
    const dir = this.#x.Directory.getByName("all");
    const { guest, drafts } = this.#state()!;
    for (const by of new Set(drafts.flatMap((d) => (d.to ? [d.to.by] : [])))) {
      const [locked, standing]: [string[], string | undefined] = await within(Promise.all([dir.lockedOut(), dir.standing(by, null)]));
      if (!locked.includes(by) && standing !== "closed") continue;
      for (const d of drafts.filter((d) => d.to?.by === by)) await this.#drop(d, guest).catch(() => this.#drop(d, by));
    }
  }

  /** Wakes this when the next draft is due. */
  async #arm(): Promise<void> {
    const s = this.#state();
    if (!s) return;
    const at = [
      ...s.drafts.map((d) => (d.to ? Date.now() + RETRY_MS * 2 ** Math.min(s.tries ?? 0, 6) : d.state === "live" ? d.opened + GUEST.keepMs : d.state === "making" ? d.made + MAKING_MS : 0)),
      ...(s.moved ?? []).map((m) => m.at + CLAIMED_MS),
    ];
    if (at.length) await this.ctx.storage.setAlarm(Math.max(Math.min(...at), Date.now() + 1000));
  }

  /** Never throws: an alarm that keeps throwing is dropped, and the drafts would stay for good. */
  async alarm(): Promise<void> {
    let failed = false;
    const or = async (what: string, run: () => Promise<void>) => {
      try {
        await run();
      } catch (e) {
        failed = true;
        log(what, { message: said(e) });
      }
    };
    await this.#one(async () => {
      const s = this.#state();
      if (!s) return;
      if (s.drafts.some((d) => d.to)) {
        this.#change((s) => (s.tries = (s.tries ?? 0) + 1));
        await or("guest-claim-error", async () => {
          await this.#dropOfClosed();
          await this.#moveAll();
        });
      } else if (s.tries) this.#change((s) => delete s.tries);
      for (const { id } of s.drafts.filter((d) => !d.to)) await or("guest-drop-error", () => this.#maybeDrop(id));
      const now = this.#change((s) => (s.moved = s.moved?.filter((m) => Date.now() < m.at + CLAIMED_MS)));
      if (now && !now.drafts.length && !now.moved?.length) await this.ctx.storage.deleteAll();
    });
    if (failed) await this.ctx.storage.setAlarm(Date.now() + 10 * RETRY_MS);
    else await this.#arm();
  }
  async #maybeDrop(id: string): Promise<void> {
    const now = Date.now();
    const draft = () => this.#state()?.drafts.find((d) => d.id === id);
    let d = draft();
    if (!d || (d.state === "making" && now < d.made + MAKING_MS)) return;
    if (d.state === "live") {
      if (now < d.opened + GUEST.keepMs) return;
      // Its runner knows of an opening this never heard of, and whether a page has it open now.
      const use: { opened: number; open: boolean; changed?: number } | null = await within(this.#runner(d).platformGuestUse());
      if (use) this.seen(id, use.open ? Date.now() : use.opened);
      // One left open comes back by itself, for good: that counts for GUEST.tabMs, as a page does while the draft is open.
      const came = draft()?.came;
      if (use && came !== undefined) this.seen(id, Math.min(came, (use.changed ?? d.made) + GUEST.tabMs));
      d = draft();
      if (!d || Date.now() < d.opened + GUEST.keepMs) return;
    }
    await this.#drop(d);
    log("guest-draft-expired", { app: d.app });
  }
}

/** How far two machines' clocks may be apart. */
const CLOCKS_MS = 60_000;
/** What there has to be for a new draft: its making, its first start, what it then holds and the time its first page pays for (app-runner.ts #guestPays), or it would be read-only as it is made. */
const FIRST_USE = GUEST_COST.make + GUEST_COST.start + GUEST_COST.hold + GUEST_COST.command + 2 * GUEST_COST.batch + (GUEST_SLICE_MS / 1000) * GUEST_COST.second;

/** What the day (UTC) cost so far, as GUEST_COST counts. Drafts give back what they don't use: whether it is spent is seen from this each time. */
interface Day {
  day: number;
  all: number;
}
/** A network's part of it, and how much of that was since GUEST_COST.tight of the day was spent. */
interface Net {
  all: number;
  late: number;
}
/** What is kept of a network: a number alone, all of it, before `late`. Whatever isn't an amount counts as nothing, or it would refuse everybody there. */
const netOf = (kept: unknown): Net => {
  const amount = (n: unknown) => (typeof n === "number" && n > 0 ? n : 0);
  const n = (typeof kept === "object" && kept) || { all: kept };
  return { all: amount((n as Partial<Net>).all), late: amount((n as Partial<Net>).late) };
};
const isSpent = (d: Day) => d.all + FIRST_USE > GUEST_COST.day;
const isTight = (d: Day) => d.all >= GUEST_COST.day * GUEST_COST.tight;

/**
 * All guests' drafts there are, and what they cost today: how many may be, how much, and our word when either grows. A draft
 * asks once for each GUEST_COST.batch, so what is counted here is at most some 30,000 calls a day.
 */
export class GuestCount extends DurableObject<Env> {
  /** Each draft's address (#key). */
  #live?: Map<string, string>;
  #nets = new Map<string, Net>();
  #day?: Day;
  /** How many live drafts each network has. */
  #places = new Map<string, number>();
  #all(): Map<string, string> {
    if (!this.#live) {
      this.#live = new Map([...this.ctx.storage.kv.list<string>({ prefix: "live:" })].map(([k, net]) => [k.slice("live:".length), net]));
      for (const net of this.#live.values()) this.#places.set(net, (this.#places.get(net) ?? 0) + 1);
    }
    return this.#live;
  }
  /** `asked`: the day a draft asks for. Its clock may be a moment ahead at midnight. */
  #today(asked = 0): Day {
    const { kv } = this.ctx.storage;
    const now = Date.now();
    const day = Math.floor((asked > Math.floor(now / 86_400_000) ? now + CLOCKS_MS : now) / 86_400_000);
    if (!this.#day) {
      this.#day = kv.get<Day>("day");
      this.#nets = new Map([...kv.list({ prefix: "net:" })].map(([k, n]) => [k.slice("net:".length), netOf(n)]));
    }
    // Nor back again, for one whose clock is behind.
    if (this.#day && this.#day.day >= day) return this.#day;
    if (this.#day) log("guest-day", { dollars: this.#day.all / 1e6, addresses: this.#nets.size, drafts: this.#all().size });
    for (const net of this.#nets.keys()) kv.delete(`net:${net}`);
    this.#nets = new Map();
    this.#day = { day, all: 0 };
    kv.put("day", this.#day);
    return this.#day;
  }
  #add(d: Day, net: string, cost: number) {
    const { kv } = this.ctx.storage;
    const was = this.#nets.get(net) ?? { all: 0, late: 0 };
    const n = { all: Math.max(0, was.all + cost), late: Math.max(0, was.late + (isTight(d) ? cost : 0)) };
    d.all = Math.max(0, d.all + cost);
    this.#nets.set(net, n);
    kv.put(`net:${net}`, n);
    kv.put("day", d);
    if (cost < 0) return;
    const dollars = `$${(d.all / 1e6).toFixed(2)} of $${GUEST_COST.day / 1e6}`;
    if (isSpent(d)) this.#say("spent", `Drafts of people without an account cost all they may today (${dollars}): they are read-only, and new visitors are asked to sign in, until midnight UTC or until enough is given back`);
    else if (d.all >= GUEST_COST.day * GUEST_COST.alarmAt) this.#say("dear", `Drafts of people without an account cost ${dollars} so far today. At all of it they are read-only until midnight UTC`);
  }
  /** How much more may be spent on a network's drafts today. */
  #left(d: Day, net: string): number {
    if (isSpent(d)) return 0;
    const n = this.#nets.get(net) ?? { all: 0, late: 0 };
    return Math.max(0, Math.min(GUEST_COST.day - d.all, GUEST_COST.share - n.all, isTight(d) ? GUEST_COST.shareTight - n.late : Infinity));
  }
  /** Whether a network's draft that needs `least` can have it now. */
  #fits(d: Day, net: string, least: number): boolean {
    return least <= this.#left(d, net);
  }
  /** An address as it is kept here: nobody reads it back from this. */
  async #key(address: string): Promise<string> {
    let salt = this.ctx.storage.kv.get<string>("salt");
    if (!salt) this.ctx.storage.kv.put("salt", (salt = randomId(16)));
    return (await sha256B64(`${salt}\n${address}`)).slice(0, 16);
  }

  /** Whether there is no place for one more of `net`'s: none at all, or, once places run short, it has its part. */
  #isFull(net: string): boolean {
    const n = this.#all().size;
    if (n >= GUEST.alarmAt && (this.#places.get(net) ?? 0) >= GUEST.perNetworkTight) return true;
    if (n >= GUEST.live) this.#say("full", `Alto has all the drafts of people without an account it takes (${n}): new visitors are asked to sign in`);
    return n >= GUEST.live;
  }
  /** Whether one more draft may be made from `address` now, or why not. */
  async room(address: string): Promise<"ok" | "full" | "day"> {
    const net = await this.#key(address);
    if (this.#isFull(net)) return "full";
    return this.#fits(this.#today(), net, FIRST_USE) ? "ok" : "day";
  }
  /** A new draft from `address`: whether it may be, or why not. */
  async take(id: string, address: string): Promise<"ok" | "full" | "day"> {
    if (this.#all().has(id)) return "ok";
    const net = await this.#key(address);
    const live = this.#all();
    const d = this.#today();
    if (this.#isFull(net)) return "full";
    // Room for its first use too, or it would be read-only as it is made.
    if (!this.#fits(d, net, FIRST_USE)) return "day";
    live.set(id, net);
    this.#places.set(net, (this.#places.get(net) ?? 0) + 1);
    this.#pace();
    this.ctx.storage.kv.put(`live:${id}`, net);
    this.#add(d, net, GUEST_COST.make);
    if (live.size >= GUEST.alarmAt) this.#say("many", `There are ${live.size} drafts of people without an account, of ${GUEST.live} at most. ALTO_GUEST_DRAFTS "0" stops new ones`);
    return "ok";
  }
  give(id: string): void {
    const net = this.#all().get(id);
    if (net === undefined) return;
    this.#all().delete(id);
    const left = (this.#places.get(net) ?? 1) - 1;
    if (left > 0) this.#places.set(net, left);
    else this.#places.delete(net);
    this.ctx.storage.kv.delete(`live:${id}`);
  }
  /**
   * Draft `id` wants `cost` more on `day`, and no less than `least`: how much it was `given`, which is counted from now on.
   * None: it is only read from here on, and what that may cost is counted at once, unless it was (`counted`). `day`: the one it is by the clock
   * here; another than asked, and nothing was done.
   */
  spend(id: string, cost: number, least: number, day: number, counted = false): { day: number; given: number } {
    const net = this.#all().get(id);
    const d = this.#today(day);
    if (d.day !== day || net === undefined) return { day: d.day, given: 0 };
    const given = this.#fits(d, net, least) ? Math.min(cost, this.#left(d, net)) : 0;
    if (given || !counted) this.#add(d, net, given || GUEST_COST.read + (least >= GUEST_COST.start ? GUEST_COST.start : 0));
    return { day, given };
  }
  /** Whether draft `id`, refused before for `needs`, may ask again: what the edge wants to know before it wakes the draft (app-entry.ts). */
  more(id: string, needs: number): boolean {
    const net = this.#all().get(id);
    return net === undefined || this.#fits(this.#today(), net, needs || FIRST_USE);
  }
  /** Draft `id` didn't need `cost` of what it was given on `day`. */
  back(id: string, cost: number, day: number): void {
    const net = this.#all().get(id);
    const d = this.#today();
    if (net === undefined || d.day !== day || !(cost > 0)) return;
    this.#add(d, net, -cost);
  }
  /** New drafts in the last hour, in parts of ten minutes. */
  #pace() {
    const { kv } = this.ctx.storage;
    const part = Math.floor(Date.now() / 600_000);
    const parts = (kv.get<{ part: number; n: number }[]>("made") ?? []).filter((p) => p.part > part - 6);
    const now = parts.find((p) => p.part === part);
    if (now) now.n++;
    else parts.push({ part, n: 1 });
    kv.put("made", parts);
    const n = parts.reduce((n, p) => n + p.n, 0);
    if (n >= GUEST.hourAlarm) this.#say("pace", `${n} new drafts of people without an account within an hour: a launch, or somebody taking the places. ALTO_GUEST_DRAFTS "0" stops new ones`);
  }
  /** An error line, which nomOS makes a case of: each once a day. */
  #say(what: "many" | "full" | "dear" | "spent" | "pace", message: string) {
    const day = Math.floor(Date.now() / 86_400_000);
    if (this.ctx.storage.kv.get(`said:${what}`) === day) return;
    this.ctx.storage.kv.put(`said:${what}`, day);
    console.error(JSON.stringify({ src: "alto-cloud", event: "guest-drafts-error", message }));
  }
}

/** The app a guest may have drafts of that `did` is, under whichever of its DIDs. */
export async function guestApp(exports: CloudExports, did: string): Promise<(typeof GUEST_APPS)[number] | undefined> {
  const kept = await storageDid(exports, did);
  for (const a of GUEST_APPS) if (a.did === did || (await storageDid(exports, a.did)) === kept) return a;
  return undefined;
}

/** What a create may send as `once`, as app-entry.ts takes it. */
const ONCE = /^[A-Za-z0-9_-]{16,128}$/;
const refusal = ({ error, message, status, retryAfter, hash }: Refused) => {
  log("guest-refused", { why: error });
  return json({ error, message, ...(hash ? { hash } : {}), ...(retryAfter ? { until: Date.now() + retryAfter * 1000 } : {}) } satisfies GuestRefusal, status, retryAfter ? { "Retry-After": String(retryAfter) } : {});
};

/** Whether a guest asks the shell's routes too often. */
export const guestBusy = async (env: Env, guest: string): Promise<boolean> => !!env.GUEST_SHELL_LIMIT && !(await env.GUEST_SHELL_LIMIT.limit({ key: guest })).success;

/** A guest's app token, as ShellEntry's /token gives a person's, bound to the page's key. */
export async function guestToken(key: SigningKey, guest: string, app: string, jkt: string) {
  const { token, claims } = await mintAppToken(key, { sub: guest, aud: app, lbl: await labelForId(app), jkt });
  return { token, user: guest, app, exp: claims.exp, expiresAt: claims.exp * 1000, lifetime: TOKEN_LIFETIME_S };
}

/**
 * ShellEntry's /guest routes. The dashboard Worker brings the cookie's value in GUEST_HEADER and keeps the one an answer
 * has in GUEST_SET_HEADER ("" for none), which no page gets to read. `person`: who is signed in, if anyone is.
 *
 *   POST /guest/drafts { app, class, hash, jkt, once, title? }   a new draft, and who its guest is
 *   GET  /guest                                          the guest's drafts, or null
 *   GET  /guest/room                                     whether a new visitor would get a draft now
 *   POST /guest/claim { ids, tz? }                       those drafts are the signed-in person's; the others stay the guest's
 *   POST /guest/delete { ids }                           those are deleted for good
 */
export async function guestRoute(request: Request, path: string, person: string | undefined, env: Env, exports: CloudExports): Promise<Response> {
  const { signing, verifying } = await platformKeys(exports);
  const known = await guestOf(request.headers.get(GUEST_HEADER), verifying);
  if (known && (await guestBusy(env, known.guest))) return fail("too-many", "Too many at once.", 429, { until: Date.now() + 60_000 });
  if (path === "/guest" && request.method === "GET") {
    if (!known) return json(null);
    const drafts: ReturnType<Guest["list"]> = await exports.Guest.getByName(known.guest).list();
    const batch = didBatch(exports);
    return json({ guest: known.guest, drafts: await Promise.all(drafts.map(async (d) => ({ ...d, app: await batch.publicDid(d.app) }))) } satisfies GuestDrafts);
  }
  if (path === "/guest/room" && request.method === "GET") {
    const address = request.headers.get(CLIENT_IP_HEADER) ?? "unknown";
    // Counted apart from the drafts asked for: whoever asks this makes one next.
    const often = env.GUEST_NEW_LIMIT && !(await env.GUEST_NEW_LIMIT.limit({ key: `room:${networkOf(address)}` })).success;
    const room = env.ALTO_GUEST_DRAFTS === "1" && !often && !(await overNow(exports, address));
    return json({ room } satisfies GuestRoom);
  }
  if ((path === "/guest/claim" || path === "/guest/delete") && request.method === "POST") {
    const claim = path === "/guest/claim";
    if (claim && !person) return fail("signed-out", "Sign in with assistant-ui.", 401);
    const b = (await jsonBody(request)) as Partial<Record<keyof (GuestClaim & GuestDelete), unknown>> | null | undefined;
    const ids = b?.ids;
    if (!Array.isArray(ids) || ids.length > 20 || !ids.every((id): id is string => typeof id === "string" && id.length <= 200)) return fail("bad-request", "Send { ids }: the drafts.", 400);
    // The cookie goes once nothing is left that it opens.
    const answer = async (body: object, status = 200) => {
      const rest: ReturnType<Guest["list"]> = known ? await exports.Guest.getByName(known.guest).list() : [];
      return json(body, status, rest.length || ("left" in body && body.left) ? {} : { [GUEST_SET_HEADER]: "" });
    };
    if (!claim) {
      const deleted: string[] = [];
      if (known) for (const id of new Set(ids)) if (await exports.Guest.getByName(known.guest).delete(id)) deleted.push(id);
      return answer({ deleted } satisfies GuestDeleted);
    }
    if (!known) return answer({ moved: [], left: 0 } satisfies GuestClaimed);
    const r: GuestClaimed | "taken" = await exports.Guest.getByName(known.guest).claim(person!, ids, zone(b!.tz));
    return r === "taken" ? answer({ error: "guest-claimed", message: "Another account has these drafts." }, 409) : answer(r);
  }
  if (path !== "/guest/drafts" || request.method !== "POST") return fail("not-found", "Not found", 404);
  if (person) return fail("signed-in", "Somebody is signed in: make the file as theirs.", 409);
  const b = (await jsonBody(request)) as Partial<Record<keyof GuestMake, unknown>> | null | undefined;
  const { app: did, hash, jkt, once } = b ?? {};
  if (typeof did !== "string" || typeof hash !== "string" || !BUNDLE_HASH.test(hash) || !isJkt(jkt) || typeof once !== "string" || !ONCE.test(once)) return fail("bad-request", "Send { app, class, hash, jkt, once }.", 400);
  const about = await guestApp(exports, did);
  if (!about || about.className !== b!.class) return fail("guest", "Sign in to use this app.", 403);
  if (env.ALTO_GUEST_DRAFTS !== "1") return refusal(off());
  const address = request.headers.get(CLIENT_IP_HEADER) ?? "unknown";
  if (env.GUEST_NEW_LIMIT && !(await env.GUEST_NEW_LIMIT.limit({ key: networkOf(address) })).success) return refusal({ error: "guest-limit", message: SIGN_IN_FOR_ONE, status: 429, retryAfter: 60 });
  const app = await storageDid(exports, did);
  const record: Deployed | null = await appStore(exports, app).get(hash);
  if (!record?.backend?.classes.includes(about.className)) return refusal({ error: "bundle-unknown", message: "The cloud lacks this build.", status: 409, hash });
  const ask = { app, className: about.className, hash, once, title: baseName(b?.title, "") || undefined, ip: address };
  // Refused before anything reaches an object, and then before one made for it.
  const over = known ? undefined : await overNow(exports, ask.ip);
  if (over) return refusal(over);
  const make = async (guest: string): Promise<Made | Refused> => exports.Guest.getByName(guest).make({ guest, ...ask });
  const guest = known?.guest ?? newGuest();
  const made = await make(guest);
  if ("error" in made) return refusal(made);
  log("guest-draft-made", { app });
  return json({ id: made.id, title: made.title, guest, ...(await guestToken(signing, guest, did, jkt)) } satisfies GuestMade, 201, { [GUEST_SET_HEADER]: await guestCookie(signing, guest) });
}
