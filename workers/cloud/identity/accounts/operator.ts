// What an operator does to one person's account in the cloud, for scripts/account.mjs (its runbook:
// workers/cloud/DELETING-ACCOUNTS.md). An entrypoint with no route: no Worker binds it, so it is reached only by who may
// deploy to this Cloudflare account, through a local bridge the script runs. POST a JSON { op, … }:
//
//   find   { email } | { handle } | { user }   the account's id
//   plan   { user, all, names? }   who it is, what deleting would delete, and what stays; changes nothing. File names only with names
//   ask    { user, all, from, by, pass? }   starts the 30 days (closing.ts). `from`: the address the request came from, the
//                               account's own. `pass`: { <app DID>: <handle> }, who gets a key Mint holds for them
//   cancel { user }
//   due    {}                   every account asked for, with its dates
//   lock   { user, by }         after the 30 days: shuts the account out
//   run    { user, all, by, at?, unlist?, skip?, abuse? }   deletes the next part, and answers { did, failed, next }: call again with at: next
//                               until null. Safe to stop and start over: each part looks at what is still there. `skip`: what
//                               failed, as it was named, to leave out for good. `abuse`: we close the account ourselves, and
//                               no file of theirs passes to somebody on it (hand-over.ts). Kept in the closing's record from the first
//                               run that says it: one started again without it passes nothing on either
//   told   { user, gone? }       the person was told which sign-ins weren't ended: the record's list of them goes; `gone`:
//                               what was left out too, deleted by hand meanwhile
//   reopen { user, by }         lets a deleted account in again, empty
//   sealed { of, ids, move? }   what objects of class `of` (SEALING) keep sealed, counted by the secret each value names
//                               (SECRETS.md); `move`: each is sealed again with the current secret first. No value is answered
//   wake   { app, after? }      runs one call into each file of an app, so a build's onUpgrade runs in files nobody opened
//
// `all`: the id of every object there is of each of ALL's classes, as Cloudflare lists them (scripts/account.mjs). Nothing
// here says which apps know a person: one can allow an app hosts, or agree that it knows them, and never have a file of it.
// So every app's store is asked, every file whether it knew them, every key Mint holds; and a list that lacks what the
// account's own records name is refused (#lacks).
//
// Never for someone on the team (isMember without the extra members), so a slip can't delete one's own.
import { WorkerEntrypoint } from "cloudflare:workers";
import type { CloudExports } from "../../platform/rpc";
import { appRunner, appStore, keptDid, storageDid, type StorageDid } from "../did/did-alias";
import { fail, json } from "../../answers";
import { log } from "../../platform/log";
import type { Env } from "../../platform/config";
import { notYet, type Closing } from "./closing";
import { parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { deleteSession, removeHost } from "../../agents/sessions/agentbase";
import { SESSION_APP } from "../../agents/sessions/protocol";
import { personStore } from "../../town";
import type { No } from "../../files/sharing/hand-over";
import type { StoreAbout } from "../../apps/store/app-store";
import type { About } from "./handles";
import { readShut } from "../recovery/restore";
import { currentKeyId } from "../../ai-keys";
import { ALL, SEALING } from "./operator-policy";

type All = Record<(typeof ALL)[number], string[]>;

interface AppPlan {
  app: string;
  /**
   * Theirs, in Trash too: deleted, but for one that passes to somebody on it (hand-over.ts). `handOver`: somebody is asked to take
   * it over and hasn't answered, or accepted and it isn't theirs yet, or the file didn't say. `passes`: who gets it if nobody
   * took it over by then, by their handle, else their id; `byLink`: they joined by a share link.
   */
  files: (StoreAbout["owned"][number] & { called?: string; handOver?: "waits" | "accepted" | "unknown"; passes?: string; byLink?: true })[];
  /** Other people's they are on: they leave them. */
  shared: number;
}
export interface Plan {
  user: string;
  closing: Closing | null;
  team: boolean;
  about: About;
  signIn: boolean;
  discord: boolean;
  apps: AppPlan[];
  invites: number;
  providers: string[];
  connections: number;
  aiKey: boolean;
  sessions: number;
  hosts: number;
  relays: number;
  notices: number;
  devices: number;
  /** Their stores, Mint's under a name and alto.town's under their handle, with every app in them: none is deleted. */
  published: { store: string; apps: { slug: string; listed: boolean; offered: boolean }[] }[];
  /** The keys Mint holds that they own or sign with, who else signs with each, and whom they said it passes to: handles, else ids. */
  keys: { did: string; owner: boolean; members: string[]; passes: string | null }[];
  /** Nothing of theirs is left but the closing's own record. */
  empty: boolean;
}

/** The parts, in order: what is theirs alone goes last. Connections go first: a file that goes drops those added for it, and says nothing of how they ended. */
const PARTS = ["connections", "files", "shared", "past", "agents", "relays", "published", "keys", "account"] as const;
/** Where a run is: a part, how many didn't answer so far, and for "past" the store and the file after which it goes on. */
interface At {
  part: (typeof PARTS)[number];
  failed?: number;
  store?: number;
  after?: number;
}
/** Files one call deletes or visits: each may wait on a provider. */
const BATCH = 5;
const VISIT = 25;

/** `run` for each of `list`, VISIT at a time. */
async function each<T, R>(list: readonly T[], run: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += VISIT) out.push(...(await Promise.all(list.slice(i, i + VISIT).map(run))));
  return out;
}
/** How long one object gets to answer, and a file to be deleted, its sign-ins ended at their providers. */
const ANSWER_MS = 20_000;
const PURGE_MS = 90_000;
/** `run`, or an error once it took `ms`: one object that hangs must not hold up the rest. */
async function within<T>(run: () => Promise<T>, ms = ANSWER_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`no answer in ${ms / 1000} s`)), ms)));
  try {
    return await Promise.race([run(), late]);
  } finally {
    clearTimeout(timer);
  }
}
/** A file as a run names it, for `skip` too. */
const nameOf = (app: string, f: { className: string; name: string }) => `${app} ${f.className}/${f.name}`;
const isIds = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.every((id) => typeof id === "string" && /^[0-9a-f]{64}$/.test(id));
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

const unwrap = <T>(a: { ok: T } | { refused: { message: string } }): T => {
  if ("refused" in a) throw new Error(a.refused.message);
  return a.ok;
};

export class Operator extends WorkerEntrypoint<Env> {
  get #x() {
    return this.ctx.exports;
  }
  get #dir() {
    return this.#x.Directory.getByName("all");
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const now = Date.now();
    try {
      if (b?.op === "find") return json({ user: await this.#find(b) });
      if (b?.op === "due") return json({ closings: await this.#dir.closings() });
      if (b?.op === "wake") return json(await this.#wake(String(b.app), Number(b.after) || 0));
      if (b?.op === "sealed") {
        const of = SEALING.find((s) => s === b.of);
        if (!of || !isIds(b.ids)) return fail("bad-request", `Name a class (${SEALING.join(", ")}) and its objects' ids.`, 400);
        return json(await this.#sealed(of, b.ids, b.move === true));
      }
      const user = b?.user;
      if (typeof user !== "string" || !user) return fail("bad-request", "Name the account by its id (find).", 400);
      const all = () => {
        const a = b!.all as All | undefined;
        if (!ALL.every((of) => isIds(a?.[of]))) throw new Error("Send every object's id (`all`), as scripts/account.mjs does: without them something would be missed.");
        return a!;
      };
      const skip = new Set(Array.isArray(b!.skip) ? b!.skip.filter((s): s is string => typeof s === "string") : []);
      if (b!.op === "plan") return json(await this.#plan(user, all(), { names: b!.names === true, skip }));
      if (b!.op === "told") return (await this.#dir.closingTold(user, b!.gone === true)) ? json({ told: true }) : fail("not-deleted", "The list stays: this account isn't deleted yet, and a run may still add to it. Tell them once it is.", 409);
      if (b!.op === "cancel") return (await this.#dir.closingCancel(user)) ? json({ cancelled: true }) : fail("too-late", "Nothing to cancel: nobody asked, or deleting may have begun.", 409);
      const by = b!.by;
      if (typeof by !== "string" || !by) return fail("bad-request", "Say who runs this (by).", 400);
      if (b!.op === "reopen") return (await this.#dir.closingReopen(user, by)) ? json({ reopened: true }) : fail("not-deleted", "This account isn't a deleted one.", 409);
      if (await this.#team(user)) return fail("team", "This account is on the team: it isn't deleted this way.", 403);
      if (b!.op === "ask") {
        const had = await this.#dir.closingOf(user);
        if (had?.done && had.locked) return fail("deleted", notYet(had, now)!, 409);
        const plan = await this.#plan(user, all(), { skip });
        // Only someone the cloud knows: a mistyped id would wait 30 days for nothing.
        if (plan.empty) return fail("nobody", "The cloud holds nothing of this account.", 404);
        const { email, verified } = plan.about;
        if (!email || !verified) return fail("no-email", "Alto has no confirmed address of this account: ask them to sign in once, then try again.", 409);
        if (typeof b!.from !== "string" || b!.from.trim().toLowerCase() !== email.toLowerCase()) return fail("other-email", "The request didn't come from this account's address. Is it another account? If not, they confirm from that address.", 409);
        const pass = await this.#passes(plan, b!.pass);
        log("closing-asked", {});
        return json({ closing: await this.#dir.closingAsk(user, by, pass) });
      }
      if (b!.op === "lock") {
        const c = await this.#dir.closingLock(user, by);
        if (!c?.locked || c.done) return fail("not-yet", notYet(c, now)!, 409);
        // Apps' own tokens are made from this record: none after it goes.
        await this.#x.DbatStore.getByName(user).wipe();
        return json({ closing: c });
      }
      if (b!.op === "run") {
        const no = notYet(await this.#dir.closingOf(user), now);
        if (no) return fail("not-yet", no, 409);
        const unlist = b!.unlist === true;
        const ids = all();
        // What it would stop at later, it says before anything is gone.
        if (!b!.at) await this.#check(await this.#plan(user, ids, { skip }), ids, unlist, skip);
        const at = (b!.at ?? { part: PARTS[0] }) as At;
        if (!PARTS.includes(at.part)) return fail("bad-request", "No such part.", 400);
        if (b!.abuse === true) await this.#dir.closingAbuse(user);
        const abuse = ((await this.#dir.closingOf(user)) as Closing | null)?.abuse !== false;
        const r = await this.#run(user, ids, at, unlist, by, skip, this.env.ALTO_HAND_OVER === "1" && !abuse);
        log("closing-run", { part: at.part, did: r.did.length, ...(r.failed.length ? { failed: r.failed.length } : {}) });
        return json(r);
      }
    } catch (e) {
      // To the operator, whole: this answers nobody else.
      return fail("failed", e instanceof Error ? e.message : String(e), 500);
    }
    return fail("bad-request", "No such op.", 400);
  }

  /** What the objects `ids` of class `of` keep sealed, together, and those that failed. One that `move` breaks off in is counted the next time. */
  async #sealed(of: (typeof SEALING)[number], ids: string[], move: boolean): Promise<{ current: string; by: Record<string, number>; failed: string[] }> {
    const by: Record<string, number> = {};
    const failed: string[] = [];
    await each(ids, async (id) => {
      try {
        const one = await within(() => this.#x[of].get(this.#x[of].idFromString(id)).sealed(move));
        for (const [k, count] of Object.entries(one.by)) by[k] = (by[k] ?? 0) + count;
        if (one.failed) failed.push(`${of} ${id}: ${one.failed} didn't open`);
      } catch (e) {
        failed.push(`${of} ${id}: ${said(e)}`);
      }
    });
    if (move) log("sealed-moved", { of, objects: ids.length, failed: failed.length });
    return { current: await currentKeyId(this.env), by, failed };
  }

  async #find(b: Record<string, unknown>): Promise<string | null> {
    if (typeof b.user === "string") return b.user;
    if (typeof b.handle === "string") return this.#dir.userOf(b.handle.replace(/^@/, "").toLowerCase());
    if (typeof b.email === "string") return this.#dir.userByEmail(b.email);
    return null;
  }

  async #team(user: string): Promise<boolean> {
    return (await this.#dir.memberNow(user, "")) === true;
  }

  /** Where the account may publish: its Mint store `slug`, and its own on alto.town (town.ts). */
  #stores(user: string, slug: string | null) {
    return new Map([...(slug ? [[slug, this.#x.MintStore.getByName(`s:${slug}`)] as const] : []), ["alto.town", personStore(this.#x, user)] as const]);
  }

  /**
   * Which of the account's own records name an object that `all` lacks: then the list isn't whole, and what it lacks would
   * be missed without a word. Undefined for none.
   */
  async #lacks(user: string, all: All): Promise<string | undefined> {
    const x = this.#x;
    const inbox = x.Inbox.getByName(user);
    const ws = x.Workspace.getByName(user);
    const [noted, profile, drive, invites, conn, agents, relays, slug] = await Promise.all([
      inbox.apps(), inbox.profile(), x.Drive.getByName(user).list(), inbox.invites(), x.GithubAccount.getByName(user).summary(), ws.fileAgents(), ws.relays(), x.MintStore.getByName("dir").storeOf(user),
    ]);
    const has = (of: keyof All, name: string) => all[of].includes(x[of].idFromName(name).toString());
    const apps = new Set([...noted, ...[...drive.files, ...invites, ...conn.custom, ...conn.shared, ...agents].map((r) => r.app)]);
    apps.delete(SESSION_APP);
    for (const app of apps) {
      const kept = await storageDid(x, app);
      if (has("AppStore", kept)) continue;
      // One that was never written to is rightly not in it.
      const { dids, files, known } = await within(() => appStore(x, kept).about(user));
      if (dids.length || files || known) return `the store of ${app}`;
    }
    for (const id of relays) if (!has("HookRelay", id) && (await within(() => x.HookRelay.getByName(id).live()))) return "a webhook relay of theirs";
    if (profile && !has("Inbox", user)) return "their own inbox";
    if (slug && !has("MintStore", `s:${slug}`)) return "their Mint store";
    if (!has("MintStore", `p:${user}`) && (await personStore(x, user).madeAt()) !== null) return "their store on alto.town";
    if (!all.MintStore.length) return "every key Mint holds";
    return all.AppStore.length ? undefined : "every app's store";
  }

  /** Each app's store and what it has of them; `did`: the DID it is under (did-alias.ts), whose files are found by it. One an operator left out (`skip`) isn't asked. */
  #apps(user: string, all: All, skip: ReadonlySet<string>): Promise<{ store: ReturnType<typeof appStore>; did: StorageDid | null; about: StoreAbout }[]> {
    const { AppStore } = this.#x;
    return each(all.AppStore.filter((id) => !skip.has(id)), async (id) => {
      const store = AppStore.get(AppStore.idFromString(id));
      const about = await within(() => store.about(user)).catch((e: unknown): never => {
        throw new Error(`An app's store failed (${id}): ${said(e)}. Try again; if it never answers, leave it out with --skip=${id}.`);
      });
      const did = about.dids.find((d) => AppStore.idFromName(d).toString() === id) ?? null;
      if (!did && about.files) throw new Error(`An app's store doesn't say which app it is, and it has files (${id}). Nothing was deleted in it. To leave it out: --skip=${id}.`);
      return { store, did: did ? keptDid(did) : null, about };
    });
  }

  /** Each key Mint holds that is theirs, or that they sign with. */
  async #keys(user: string, all: All, skip: ReadonlySet<string>): Promise<{ did: string; owner: boolean; members: string[] }[]> {
    const { MintStore } = this.#x;
    const held = await each(all.MintStore.filter((id) => !skip.has(id)), (id) =>
      within(() => MintStore.get(MintStore.idFromString(id)).heldOf(user)).catch((e: unknown) => {
        throw new Error(`One of Mint's records failed (${id}): ${said(e)}. Try again; if it never answers, leave it out with --skip=${id}.`);
      }),
    );
    return held.filter((k) => k !== null);
  }

  /** Who gets which key, as the leaving person said (`asked`: handles by the app's DID): each a person who signs with it now, whose account is open. */
  async #passes(plan: Plan, asked: unknown): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const [did, handle] of Object.entries((asked ?? {}) as Record<string, unknown>)) {
      const key = plan.keys.find((k) => k.did === did && k.owner);
      if (!key) throw new Error(`They own no key of ${did}.`);
      const name = String(handle).replace(/^@/, "").toLowerCase();
      const to = await this.#dir.userOf(name);
      if (!to || !key.members.includes(name)) throw new Error(`@${name} doesn't sign with the key of ${did}: it passes only to someone it is shared with.`);
      if ((await this.#dir.standing(to, null)) !== "member") throw new Error(`@${name}'s account isn't open.`);
      out[did] = to;
    }
    return out;
  }

  async #plan(user: string, all: All, { names = false, skip }: { names?: boolean; skip: ReadonlySet<string> }): Promise<Plan> {
    const lacks = await this.#lacks(user, all);
    if (lacks) throw new Error(`The list of the cloud's objects isn't whole: it lacks ${lacks}. Nothing was deleted. Try again in a minute; if it stays so, Cloudflare's listing changed (scripts/account.mjs everyObject).`);
    const x = this.#x;
    const ws = x.Workspace.getByName(user);
    const inbox = x.Inbox.getByName(user);
    const [closing, team, about, discord, stores, held, invites, conn, ai, sessions, trashed, hosts, relays, notices, devices, profile, slug] = await Promise.all([
      this.#dir.closingOf(user), this.#team(user), this.#dir.about(user, await personStore(x, user).namesWithApps()), this.#dir.discordLinkOf(user), this.#apps(user, all, skip), this.#keys(user, all, skip),
      inbox.invites(), x.GithubAccount.getByName(user).summary(), x.AiAccount.getByName(user).summary(),
      ws.sessions(), ws.trashedSessions(), ws.agentbaseHosts(), ws.relays(), inbox.list(), inbox.devices(), inbox.profile(), x.MintStore.getByName("dir").storeOf(user),
    ]);
    const drive = names ? await x.Drive.getByName(user).list() : undefined;
    const apps = stores.flatMap(({ did, about }) => {
      const left = <F extends { className: string; name: string }>(fs: F[]) => fs.filter((f) => !skip.has(nameOf(did!, f)));
      const [owned, shared] = [left(about.owned), left(about.shared)];
      // What a file an operator left out has goes with it: its row, and that the app knows them.
      if (!owned.length && !shared.length && (!about.known || about.owned.length + about.shared.length > 0)) return [];
      const called = (r: { className: string; name: string }) => drive?.files.find((f) => f.app === did && f.id === `cloud-${r.className}-${r.name}`)?.name;
      return [{ app: did ?? about.dids[0] ?? "an app with no build", files: owned.map((r): AppPlan["files"][number] => ({ ...r, ...(called(r) ? { called: called(r)! } : {}) })), shared: shared.length }];
    });
    await each(apps.flatMap((a) => a.files.filter((f) => f.people > 0 && f.deleted === undefined).map((f) => ({ app: a.app, f }))), async ({ app, f }) => {
      const look = await within(async () => await appRunner(x, await storageDid(x, app), f).platformHandOverLook(user)).catch((): No => ({ error: "silent", message: "", status: 503 }));
      if ("ask" in look && look.ask) f.handOver = look.ask.due === undefined ? "waits" : "accepted";
      else if ("error" in look) f.handOver = "unknown";
      const to = "ask" in look && look.ask?.due !== undefined ? look.ask.to : "whenGone" in look && look.whenGone && "to" in look.whenGone ? look.whenGone.to : undefined;
      if (to && this.env.ALTO_HAND_OVER === "1") f.passes = ((await this.#dir.handleOf(to)) as string | null) ?? to;
      if (f.passes && !("ask" in look && look.ask?.due !== undefined) && "whenGone" in look && look.whenGone && "byLink" in look.whenGone) f.byLink = true;
    });
    const published: Plan["published"] = [];
    for (const [store, at] of this.#stores(user, slug)) {
      const answer = await at.call(user, "apps", {});
      if ("refused" in answer && answer.refused.code === "no-store") continue;
      const mine = unwrap(answer).apps;
      if (mine.length) published.push({ store, apps: mine.map((a) => ({ slug: a.slug, listed: !a.unlisted, offered: !!a.production })) });
    }
    const handle = async (id: string) => (await this.#dir.handleOf(id)) ?? id;
    const keys = await Promise.all(held.map(async (k) => {
      const to = k.owner ? closing?.pass[k.did] : undefined;
      return { did: k.did, owner: k.owner, members: await Promise.all(k.members.map(handle)), passes: to && k.members.includes(to) ? await handle(to) : null };
    }));
    const providers = Object.entries(conn.providers).filter(([, p]) => p.connected).map(([id]) => id);
    const signIn = about.at !== null || profile !== null;
    const count = { invites: invites.length, connections: conn.custom.length, sessions: sessions.length + trashed.length, hosts: hosts.length, relays: relays.length, notices: notices.length, devices: devices.length };
    // An app's handle, and apps out of the store, stay.
    const empty = !apps.length && !keys.length && !about.handles.some((h) => h.now || h.becomes !== "the app's") && !signIn && !discord && !providers.length && !ai.key.saved && Object.values(count).every((n) => !n) && !published.some((p) => p.apps.some((a) => a.listed));
    return { user, closing, team, about, signIn, discord: discord !== null, apps, providers, aiKey: ai.key.saved, ...count, published, keys, empty };
  }

  /** Throws for what a person has to decide or wait for first, and for a `skip` that names nothing. */
  async #check(plan: Plan, all: All, unlist: boolean, skip: ReadonlySet<string>): Promise<void> {
    for (const s of skip) {
      const [, app, className, name] = /^(\S+) ([^/\s]+)\/(\S+)$/.exec(s) ?? [];
      // The run prints the DID the app's data is under, and skips by that alone.
      const kept = app && (await storageDid(this.#x, app));
      const there = kept ? kept === app && (await appStore(this.#x, kept).hasFile(className, name)) : ALL.some((of) => all[of].includes(s));
      if (!there) throw new Error(`Nothing was deleted. There is no "${s}" to leave out: give the name as the run printed it.`);
    }
    const listed = plan.published.flatMap((p) => p.apps.filter((a) => a.listed).map((a) => `${p.store}/${a.slug}`));
    // Other people's files run on these apps: they are taken out of the store, never deleted.
    if (listed.length && !unlist) throw new Error(`Nothing was deleted. They publish ${listed.join(", ")}: ask them, then run it with --unlist, which takes the apps out of the store.`);
    if (await readShut(this.env.BLOBS)) throw new Error("Nothing was deleted. A file is being restored (RESTORE.md), and may be one of theirs: finish that first.");
  }

  async #run(user: string, all: All, at: At, unlist: boolean, by: string, skip: ReadonlySet<string>, passOn: boolean): Promise<{ did: string[]; failed: string[]; next: At | null }> {
    const x = this.#x;
    const did: string[] = [];
    const failed: string[] = [];
    const to = (next: Omit<At, "failed"> | null) => ({ did, failed, next: next && { ...next, failed: (at.failed ?? 0) + failed.length } });
    const handle = async (id: string) => (((await this.#dir.handleOf(id)) as string | null)?.replace(/^/, "@") ?? id);
    const following = PARTS[PARTS.indexOf(at.part) + 1];
    const next = following ? { part: following } : null;

    // From here on it is about the account itself, and what others see of it: only once nothing is left to come back to.
    if (at.failed && PARTS.indexOf(at.part) >= PARTS.indexOf("published")) {
      throw new Error(`${at.failed} didn't answer or couldn't be done. Run it again: it goes on from there. What never works can be left out by its name: --skip="<as named above>". The account stays shut out.`);
    }

    if (at.part === "files") {
      const apps = await this.#apps(user, all, skip);
      // What they were taking over (hand-over.ts) says whose it is first. (An app's store a deploy behind has no such list.)
      const coming = apps.flatMap(({ did: app, about }) => (about.coming ?? []).filter((f) => !skip.has(nameOf(app!, f))).map((f) => ({ app: app!, f })));
      for (const { app, f } of coming) {
        await within(() => appRunner(x, app, f).platformOwnerTold()).catch((e: unknown) => failed.push(`${nameOf(app, f)}: ${said(e)} (it may be theirs)`));
      }
      for (const { store, did: app, about } of coming.length ? await this.#apps(user, all, skip) : apps) {
        let gone = 0;
        for (const f of about.owned.filter((f) => skip.has(nameOf(app!, f)))) {
          const place = nameOf(app!, f);
          // A run that tried it wrote down how they ended, or null: its answer never came, and some of them may have.
          const had = await this.#dir.closingEndingOf(user, place);
          if (typeof had === "string") continue;
          const holds = await within(() => appRunner(x, app!, f).platformSignsIn()).catch(() => null);
          if (holds === false) await this.#dir.closingEnding(user, place, "");
          else if (had === undefined) await this.#dir.closingEnding(user, place, holds ? "the file was left out: what it is signed in to stays so" : "the file was left out and doesn't answer: nobody knows whether it is signed in anywhere");
        }
        for (const f of about.owned.filter((f) => !skip.has(nameOf(app!, f)))) {
          if (gone === BATCH) return to({ part: "files" });
          try {
            const place = nameOf(app!, f);
            // One an editor is on goes to them, if it can (hand-over.ts): the file itself says, not the store's count of its
            // people, which may be behind. They leave it in the next part, as any file of other people's. Never deleted after
            // that: it refuses a purge for anybody but its owner.
            if (passOn) {
              const passed: { to: string } | { none: true } = await within(() => appRunner(x, app!, f).platformPassOn(user), PURGE_MS);
              if ("to" in passed) {
                did.push(`file ${place}: NOT DELETED, it is ${await handle(passed.to)}'s now`);
                gone++;
                continue;
              }
            }
            // As Trash's own purge (AppStore.purge): the file, its attachments, invites, connections and sign-ins, then its rows.
            await this.#dir.closingEnding(user, place);
            const purged = await within(() => appRunner(x, app!, f).platformPurgeOf(user), PURGE_MS);
            // Null: an earlier run had it gone, and wrote down what it knew.
            const notEnded = purged?.notEnded;
            if (purged) await this.#dir.closingEnding(user, place, notEnded ? `${notEnded} of the sign-ins in it, Google's usually` : "");
            if (purged?.stays) throw new Error(purged.stays);
            await store.forget(f.className, f.name);
            await x.Drive.getByName(user).forget(app!, `cloud-${f.className}-${f.name}`);
            did.push(`file ${place}${notEnded ? `: ${notEnded} of its sign-ins NOT ended there` : ""}`);
            gone++;
          } catch (e) {
            failed.push(`${nameOf(app!, f)}: ${said(e)} (their own file, to delete)`);
          }
        }
        if (gone) return to({ part: "files" });
      }
      return to(next);
    }

    if (at.part === "shared") {
      const inbox = x.Inbox.getByName(user);
      for (const i of await inbox.invites()) {
        const ref = parseLiveWorkerId(i.id);
        try {
          const f = ref && { className: ref.name, name: ref.key };
          if (f && !skip.has(nameOf(i.app, f))) await within(() => appRunner(x, keptDid(i.app), f).platformForgetPerson(user));
          await inbox.removeInvite(i.app, i.id);
          did.push(`invite to ${i.app}`);
        } catch (e) {
          failed.push(`${ref ? nameOf(i.app, { className: ref.name, name: ref.key }) : i.app}: ${said(e)} (an invite to it)`);
        }
      }
      for (const { store, did: app, about } of await this.#apps(user, all, skip)) {
        await each(about.shared.filter((f) => !skip.has(nameOf(app!, f))), async (f) => {
          try {
            await within(() => appRunner(x, app!, f).platformForgetPerson(user));
            // In case the file is gone and only its row was left.
            await store.setGrant(f.className, f.name, user, null);
            did.push(`left ${app} ${f.className}/${f.name}`);
          } catch (e) {
            failed.push(`${nameOf(app!, f)}: ${said(e)} (someone's, to leave)`);
          }
        });
      }
      return to(next);
    }

    // Files they were on once: each may still know their name (people()), and no list says which, so every file is asked.
    if (at.part === "past") {
      const n = at.store ?? 0;
      const { AppStore } = x;
      const id = all.AppStore[n];
      if (!id) return to(next);
      if (skip.has(id)) return to({ part: "past", store: n + 1 });
      const store = AppStore.get(AppStore.idFromString(id));
      const about = await within(() => store.about(user));
      const app = about.dids.find((d) => AppStore.idFromName(d).toString() === id);
      const page = app ? await store.filesAfter(at.after ?? 0, VISIT) : [];
      await each(page.filter((f) => !skip.has(nameOf(app!, f))), async (f) => {
        try {
          if (await within(() => appRunner(x, keptDid(app!), f).platformForgetPerson(user))) did.push(`name in ${app} ${f.className}/${f.name}`);
        } catch (e) {
          failed.push(`${nameOf(app!, f)}: ${said(e)} (someone's, which may name them)`);
        }
      });
      if (page.length === VISIT) return to({ part: "past", store: n, after: page.at(-1)!.row });
      // Last in each app: its files ask the store for the person's id as they leave.
      await store.forgetPerson(user);
      if (about.known) did.push(`what ${app ?? "an app"} knew of them`);
      return to({ part: "past", store: n + 1 });
    }

    if (at.part === "connections") {
      const account = x.GithubAccount.getByName(user);
      const s = await account.summary();
      for (const c of s.custom) {
        // By its id too: they may have two at one server.
        const place = `${new URL(c.url).host} (${c.id})`;
        if (c.auth === "oauth") await this.#dir.closingEnding(user, place);
        const gone = await account.removeCustom(c.id);
        if (gone.ended !== undefined) await this.#dir.closingEnding(user, place, gone.ended ? "" : "its server didn't say it did");
        const ref = gone.liveWorker ? parseLiveWorkerId(gone.liveWorker) : undefined;
        // It is gone for the file as well then; one that doesn't answer only goes on listing it.
        if (ref && gone.app) await within(() => appRunner(x, keptDid(gone.app!), { className: ref.name, name: ref.key }).platformConnectionUnbind({ id: c.id, user })).catch((e) => failed.push(`${place}: ${said(e)} (the file it was added for)`));
        did.push(`connection ${place}${gone.ended === false ? ", NOT ended there" : ""}`);
      }
      for (const id of await account.signedIn()) {
        // The error's name, or nothing when the provider ended it.
        await this.#dir.closingEnding(user, id);
        const why = await account.disconnect(id);
        await this.#dir.closingEnding(user, id, why ?? "");
        did.push(why === undefined ? `${id}, ended there` : `${id}, NOT ended there (${why})`);
      }
      await account.wipe();
      await x.AiAccount.getByName(user).wipe();
      did.push("connections, AI key and what they allowed each app");
      return to(next);
    }

    if (at.part === "agents") {
      const ws = x.Workspace.getByName(user);
      for (const id of await ws.agentbaseHosts()) {
        await removeHost(x, user, id);
        await ws.forgetAgentbaseHost(id);
        did.push(`agent host ${id}`);
      }
      // Those on a host went to Trash with it.
      for (const id of [...(await ws.sessions()), ...(await ws.trashedSessions()).map((s) => s.id)]) {
        try {
          await deleteSession(x, user, id);
          did.push(`agent session ${id}`);
        } catch (e) {
          failed.push(`agent session ${id}: ${said(e)}`);
        }
      }
      return to(next);
    }

    if (at.part === "relays") {
      type Targets = { [K in "HookRelay" | "Inbox"]: ReturnType<CloudExports[K]["get"]> };
      /** Asks every object of a class, but those left out; answers how many had something of theirs. */
      const ask = async <K extends keyof Targets>(of: K, run: (o: Targets[K]) => Promise<boolean>) =>
        (
          await each(all[of].filter((id) => !skip.has(id)), (id) =>
            within(() => run(x[of].get(x[of].idFromString(id)) as Targets[K])).catch((e: unknown) => {
              failed.push(`${id}: ${said(e)} (${of === "Inbox" ? "someone's inbox, which may name them" : "a webhook relay, which may be theirs"})`);
              return false;
            }),
          )
        ).filter(Boolean).length;
      for (const id of await x.Workspace.getByName(user).relays()) {
        await x.HookRelay.getByName(id).remove(user);
        await x.Workspace.getByName(user).relayGone(id);
        did.push(`webhook relay ${id}`);
      }
      const old = await ask("HookRelay", (o) => o.forgetOwner(user));
      if (old) did.push(`their id in ${old} webhook relays that ran out`);
      const asked = await ask("Inbox", (o) => o.forgetSender(user));
      if (asked) did.push(`invites they sent, and their handle in notices, in ${asked} people's Inboxes`);
      return to(next);
    }

    if (at.part === "published") {
      const stores = this.#stores(user, await x.MintStore.getByName("dir").storeOf(user));
      for (const p of (await this.#plan(user, all, { skip })).published) {
        for (const { slug } of p.apps.filter((a) => a.listed)) {
          if (!unlist) throw new Error(`They published ${p.store}/${slug} meanwhile: run it with --unlist.`);
          unwrap(await stores.get(p.store)!.call(user, "unlist", { app: slug }));
          did.push(`unlisted ${p.store}/${slug}`);
        }
      }
      return to(next);
    }

    if (at.part === "keys") {
      const closing = await this.#dir.closingOf(user);
      const { MintStore } = x;
      const of = new Map((await this.#keys(user, all, skip)).map((k) => [k.did, k]));
      // Every one of Mint's records: one may have a question of theirs that was never answered (key-challenge), and no key.
      await each(all.MintStore.filter((id) => !skip.has(id)), async (id) => {
        const held = MintStore.get(MintStore.idFromString(id));
        const key = await within(() => held.heldOf(user));
        const to = key ? closing!.pass[key.did] : undefined;
        // Their account may have closed in the 30 days since.
        const open = to !== undefined && (await this.#dir.standing(to, null)) === "member";
        const how = await within(() => held.heldLeave(user, open ? to : undefined));
        if (key && how) did.push(`key of ${key.did}: ${{ passed: "passed to whom they named", kept: `no owner now; ${of.get(key.did)?.members.length ?? "the"} others still sign with it`, deleted: "deleted", left: "they no longer sign with it" }[how]}`);
      });
      return to(next);
    }

    // The connections and the AI account again: an editor may have added a server to a file of theirs before it went.
    for (const c of ["GithubAccount", "AiAccount", "DbatStore", "Workspace", "Drive", "Inbox"] as const) {
      await x[c].getByName(user).wipe();
      did.push(c);
    }
    await this.#dir.forgetPerson(user, await personStore(x, user).namesWithApps());
    did.push("handles, email and Discord link");
    const left = await this.#plan(user, all, { skip });
    if (!left.empty) throw new Error("Something of the account is still there: look at the plan, and run it again.");
    await this.#dir.closingFinish(user, by, [...skip]);
    return to(null);
  }

  async #wake(app: string, after: number): Promise<{ woke: number; failed: number; next: number | null }> {
    const kept = await storageDid(this.#x, app);
    const page = await appStore(this.#x, kept).filesAfter(after, VISIT);
    const r = await Promise.allSettled(page.map((f) => appRunner(this.#x, kept, f).platformWake()));
    return { woke: r.filter((a) => a.status === "fulfilled" && a.value === true).length, failed: r.filter((a) => a.status === "rejected").length, next: page.length === VISIT ? page.at(-1)!.row : null };
  }
}
