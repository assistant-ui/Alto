import type { EndedWhy } from "../../agents/sessions/protocol";
import { DurableObject } from "cloudflare:workers";
import type { KeptSession } from "../../agents/sessions/agentbase";
import { RELAY_LIMITS } from "../../agents/relay/relay-client";
import { appRunner, appStore, didBatch, type StorageDid } from "../did/did-alias";
import type { StoreAbout } from "../../apps/store/app-store";
import { listedHolders, type RoleName, type RolesState } from "../../../../packages/app-bundle/src/app-roles";
import { loggedAlarm } from "../../alarm-error";
import { allStorageKey, allStorageNotice, storageWarning } from "../../files/storage/storage-warning";
import { PersonStorage, RECOUNT_MS, STORAGE, amount, fileKey, type StorageKind, type StorageUse } from "../../files/storage/person-storage";
import { AssistantFiles, copied, decide, decideDraft, type AssistantGrants, type AssistantMay } from "../../agents/assistant-files";
import { log } from "../../platform/log";
import { type Env, LIMITS } from "../../platform/config";

/** The files with an agent of theirs a person's Workspace keeps pointers to, for the Accounts page. */
const FILE_AGENTS = 200;

/** The agent sessions a person's Workspace lists. */
const AGENT_SESSIONS = 100;

/** The Agentbase hosts a person's Workspace lists. */
const AGENTBASE_HOSTS = 50;

/** A count of everything a person keeps, under way: the apps left, and how many of the first one's files are done. */
interface StorageCount {
  user: string;
  started: number;
  apps?: string[];
  from?: number;
  missed?: number;
}

/** The files one round of it asks. */
const COUNTED_AT_ONCE = 200;

/** One person's own bookkeeping: how much they keep, their webhook relays' count, and pointers to the files they let an agent into. */
export class Workspace extends DurableObject<Env> {
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  /** The webhook relays this person made, by id. */
  relays(): string[] {
    return [...this.ctx.storage.kv.list<number>({ prefix: "relay:" })].map(([k]) => k.slice("relay:".length));
  }
  /**
   * The webhook relays this person made (relay.ts), by id: false, and none noted, when they have RELAY_LIMITS.perAccount
   * already. A relay that expires or is removed drops itself (relayGone).
   */
  async relayMade(id: string): Promise<boolean> {
    const kv = this.ctx.storage.kv;
    const counted = () => [...kv.list<number>({ prefix: "relay:" })].map(([k, at]) => ({ id: k.slice("relay:".length), at }));
    if (counted().length >= RELAY_LIMITS.perAccount) {
      // Full: only live relays count. One whose relayGone never came (its cleanup failed) gives its place back here. A
      // place taken in the last minute is a relay still being made (relayRoute takes it before create()): it stays.
      for (const { id: old, at } of counted()) {
        if (Date.now() - at < 60_000) continue;
        const live = await (this.ctx.exports.HookRelay.getByName(old) as unknown as { live(): Promise<boolean> }).live().catch(() => true);
        if (!live) kv.delete(`relay:${old}`);
      }
      if (counted().length >= RELAY_LIMITS.perAccount) return false;
    }
    kv.put(`relay:${id}`, Date.now());
    return true;
  }
  /** One of this person's files ran `n` schedules: when they may go on, once all its files ran LIMITS.schedulesPerPersonHour this hour. */
  schedulesRan(n: number): number | null {
    const kv = this.ctx.storage.kv;
    const hour = Math.floor(Date.now() / 3600_000);
    const ran = kv.get<{ hour: number; n: number }>("schedules-ran");
    const now = (ran?.hour === hour ? ran.n : 0) + n;
    kv.put("schedules-ran", { hour, n: now });
    return now > LIMITS.schedulesPerPersonHour ? (hour + 1) * 3600_000 : null;
  }

  relayGone(id: string): void {
    this.ctx.storage.kv.delete(`relay:${id}`);
  }

  // --- How much they keep here (person-storage.ts). `user`: whose Workspace this is.

  #stored = new PersonStorage(this.ctx.storage.kv);
  /** Whether they are on the team, which has no limit: asked again after a minute. */
  #team?: { is: boolean; at: number };
  async #limit(user: string): Promise<number | null> {
    if (!this.#team || Date.now() - this.#team.at > 60_000) this.#team = { is: (await this.ctx.exports.Directory.getByName("all").memberNow(user, "")) === true, at: Date.now() };
    return this.#team.is ? null : STORAGE.bytes;
  }
  async storage(user: string, kind: StorageKind): Promise<StorageUse> {
    const limit = await this.#limit(user);
    return { used: this.#stored.total(kind), limit };
  }
  /**
   * `key` (a file, or a store's builds of theirs) holds `bytes` now. With `ask` it would once they are added: `ok` false,
   * and nothing noted, when they don't fit. Either way what they use, for the file to know whether more fits.
   */
  async storageSet(user: string, kind: StorageKind, key: string, bytes: number, ask = false): Promise<StorageUse & { ok: boolean }> {
    const limit = await this.#limit(user);
    // Nothing awaits from here to the write: another file's ask sees this one's.
    const now = Date.now();
    const s = this.#stored;
    const had = s.has(kind, key);
    if (ask && limit !== null && bytes > had && s.total(kind) - had + bytes > limit) {
      log("storage-full", { kind });
      if (kind === "files") this.#storageNotice(user, key, s.total(kind), limit, true);
      // Before anyone is told that twice: rows of files that are gone, if there are any.
      void this.countStorage(user, 86_400_000);
      return { ok: false, used: s.total(kind), limit };
    }
    // Until everything they had is counted, a file that tells its size for the first time may be an old one.
    s.set(kind, key, bytes, now, this.ctx.storage.kv.get("storage-counted") === undefined && !had && !ask);
    const grew = s.grewPast(limit === null ? STORAGE.teamDayBytes : STORAGE.dayBytes, now);
    if (grew !== undefined) console.error(JSON.stringify({ src: "alto-cloud", event: "storage-person-error", message: `${limit === null ? "Someone on the team" : "One person"} added unusually much to their storage today (${user}: ${amount(grew)} today, ${amount(s.total("files"))} of files and ${amount(s.total("builds"))} of builds now)` }));
    if (kind === "files") this.#storageNotice(user, key, s.total(kind), limit);
    this.#tellAll(user);
    void this.countStorage(user, RECOUNT_MS);
    return { ok: true, used: s.total(kind), limit };
  }
  /** Their notice that it fills up (storage-warning.ts): one when it does, one when it is full or something was `refused`, none once there is room again. */
  #storageNotice(user: string, key: string, used: number, limit: number | null, refused = false) {
    const kv = this.ctx.storage.kv;
    const said = kv.get<"filling" | "full">("storage-said");
    const next = limit === null ? "clear" : storageWarning(used, limit, said !== undefined);
    const inbox = this.ctx.exports.Inbox.getByName(user);
    if (next === "clear") {
      if (!said) return;
      kv.delete("storage-said");
      this.ctx.waitUntil(inbox.remove(allStorageKey).catch(() => {}));
      return;
    }
    // A single thing too big for what is left says so where it was refused: this is for a storage that is filling.
    const say = limit !== null && used / limit >= 0.8 && (refused || used >= limit) ? "full" : next === "warn" ? "filling" : undefined;
    if (!say || said === "full" || say === said) return;
    kv.put("storage-said", say);
    this.ctx.waitUntil(inbox.add(allStorageNotice(key.split("\n")[0]!, used, limit!, say === "full", Date.now())).catch(() => {}));
  }
  #toldAll?: { all: number; at: number };
  /** The Directory's row of it: at once for a change of 10 MB, else with the first change after 10 minutes. */
  #tellAll(user: string, now = false) {
    const [files, builds] = [this.#stored.total("files"), this.#stored.total("builds")];
    const was = this.#toldAll;
    if (!now && was && Math.abs(files + builds - was.all) < 10 * 1024 ** 2 && Date.now() - was.at < 600_000) return;
    this.#toldAll = { all: files + builds, at: Date.now() };
    this.ctx.waitUntil(this.ctx.exports.Directory.getByName("all").storageNote(user, files, builds).catch(() => (this.#toldAll = was)));
  }
  /** Counts everything they have (alarm), unless that was done within `every`, or is under way. */
  async countStorage(user: string, every = 0): Promise<void> {
    const kv = this.ctx.storage.kv;
    if (kv.get("storage-count") || Date.now() - (kv.get<number>("storage-counted") ?? 0) < every) return;
    kv.put("storage-count", { user, started: Date.now() } satisfies StorageCount);
    await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
  alarm(): Promise<void> {
    return loggedAlarm("Workspace", () => this.#count());
  }
  /** One round: COUNTED_AT_ONCE files of one app, each asked what it holds. An app or a file that doesn't answer keeps the rows it has. */
  async #count(): Promise<void> {
    const kv = this.ctx.storage.kv;
    const c = kv.get<StorageCount>("storage-count");
    if (!c) return;
    const x = this.ctx.exports;
    if (!c.apps) {
      const [noted, drive]: [string[], { files: { app: string }[] }] = await Promise.all([x.Inbox.getByName(c.user).apps(), x.Drive.getByName(c.user).list()]);
      const batch = didBatch(x);
      c.apps = [...new Set(await Promise.all([...noted, ...drive.files.map((f) => f.app), ...this.#stored.apps()].filter((app) => app.startsWith("did:")).map(batch.storageDid)))];
    }
    const app = c.apps[0] as StorageDid | undefined;
    if (app) {
      const about: StoreAbout | undefined = await appStore(x, app).about(c.user).catch(() => undefined);
      const from = c.from ?? 0;
      const owned = about?.owned ?? [];
      for (let i = from; i < Math.min(owned.length, from + COUNTED_AT_ONCE); i += 20) {
        await Promise.all(owned.slice(i, i + 20).map((f) => appRunner(x, app, f).platformStored(c.user).catch(() => void (c.missed = (c.missed ?? 0) + 1))));
      }
      if (from + COUNTED_AT_ONCE < owned.length) c.from = from + COUNTED_AT_ONCE;
      else {
        if (about) this.#stored.keepOnly(app, new Set(owned.map((f) => fileKey({ app, ...f }))), c.started, Date.now());
        c.apps.shift();
        delete c.from;
      }
    }
    // Wiped meanwhile: the account is being deleted (operator.ts).
    if (!kv.get("storage-count")) return;
    if (c.apps.length) {
      kv.put("storage-count", c);
      await this.ctx.storage.setAlarm(Date.now());
      return;
    }
    this.#stored.sum();
    kv.put("storage-counted", Date.now());
    kv.delete("storage-count");
    if (c.missed) log("storage-count-missed", { files: c.missed });
    this.#tellAll(c.user, true);
  }

  /**
   * The files this person let an agent into (the consent page's or the device page's Allow, ShellEntry decide): which
   * file and which grant, so the Accounts page can list their agents there and end them. Only a pointer: each file
   * keeps its grant and answers for it (AppRunner platformAgentOf). At most FILE_AGENTS, the oldest go.
   */
  noteFileAgent(n: { app: string; lw: string; grant: string }) {
    const kv = this.ctx.storage.kv;
    kv.put(`fileagent:${n.app}\n${n.lw}\n${n.grant}`, { ...n, at: Date.now() });
    const all = [...kv.list<{ at: number }>({ prefix: "fileagent:" })].sort((a, b) => a[1].at - b[1].at);
    for (const [k] of all.slice(0, Math.max(0, all.length - FILE_AGENTS))) kv.delete(k);
  }
  fileAgents(): { app: string; lw: string; grant: string }[] {
    return [...this.ctx.storage.kv.list<{ app: string; lw: string; grant: string }>({ prefix: "fileagent:" })].map(([, n]) => ({ app: n.app, lw: n.lw, grant: n.grant }));
  }
  forgetFileAgent(n: { app: string; lw: string; grant: string }) {
    this.ctx.storage.kv.delete(`fileagent:${n.app}\n${n.lw}\n${n.grant}`);
  }

  /**
   * This person's agent sessions (agent-session.ts), by id: false, and none noted, at AGENT_SESSIONS. None makes room by
   * itself: a session not listed here would go on, its agents connected, where the person can't see or end it.
   */
  noteSession(id: string): boolean {
    const kv = this.ctx.storage.kv;
    if ([...kv.list<number>({ prefix: "session:" })].length >= AGENT_SESSIONS) return false;
    kv.put(`session:${id}`, Date.now());
    return true;
  }
  sessions(): string[] {
    return [...this.ctx.storage.kv.list<number>({ prefix: "session:" })].sort((a, b) => b[1] - a[1]).map(([k]) => k.slice("session:".length));
  }
  /** The same, each with what is kept of it for when it can't be read (agentbase.ts keepSession). */
  notedSessions(): { id: string; kept?: KeptSession }[] {
    return this.sessions().map((id) => {
      const kept = this.ctx.storage.kv.get<KeptSession>(`kept:${id}`);
      return { id, ...(kept ? { kept } : {}) };
    });
  }
  /** Only while it is among them: one that ended meanwhile leaves nothing here. */
  keepSession(v: KeptSession): void {
    if (this.ctx.storage.kv.get(`session:${v.id}`) !== undefined) this.ctx.storage.kv.put(`kept:${v.id}`, v);
  }
  /** One of them ended: it is in Trash (AgentSession), and no longer counts. */
  trashSession(s: { id: string; name: string; deleted: number; why?: EndedWhy; /** Whether its agent ran on one of the person's hosts; none from a build before this was told. */ onHost?: boolean }): void {
    const kv = this.ctx.storage.kv;
    const at = kv.get<number>(`session:${s.id}`) ?? kv.get<{ at: number }>(`trashed:${s.id}`)?.at ?? Date.now();
    kv.put(`trashed:${s.id}`, { name: s.name, deleted: s.deleted, ...(s.why ? { why: s.why } : {}), ...(s.onHost !== undefined ? { onHost: s.onHost } : {}), at });
    kv.delete(`session:${s.id}`);
    kv.delete(`kept:${s.id}`);
  }
  /** Back from Trash, in its old place among them: false, and it stays there, at AGENT_SESSIONS. */
  restoreSession(id: string): boolean {
    const kv = this.ctx.storage.kv;
    if (kv.get(`session:${id}`) !== undefined) return true;
    if (this.sessions().length >= AGENT_SESSIONS) return false;
    kv.put(`session:${id}`, kv.get<{ at: number }>(`trashed:${id}`)?.at ?? Date.now());
    kv.delete(`trashed:${id}`);
    return true;
  }
  /** This person's agent sessions in Trash, the last to go there first. */
  trashedSessions(): { id: string; name: string; deleted: number; why?: EndedWhy; onHost?: boolean }[] {
    return [...this.ctx.storage.kv.list<{ name: string; deleted: number; why?: EndedWhy; onHost?: boolean }>({ prefix: "trashed:" })].map(([k, s]) => ({ id: k.slice("trashed:".length), name: s.name, deleted: s.deleted, ...(s.why ? { why: s.why } : {}), ...(s.onHost !== undefined ? { onHost: s.onHost } : {}) })).sort((a, b) => b.deleted - a.deleted);
  }
  /** It was deleted for good. */
  forgetSession(id: string) {
    this.ctx.storage.kv.delete(`session:${id}`);
    this.ctx.storage.kv.delete(`kept:${id}`);
    this.ctx.storage.kv.delete(`trashed:${id}`);
  }

  /** This person's Agentbase hosts (agentbase.ts), by id: false, and none noted, at AGENTBASE_HOSTS, as noteSession. */
  noteAgentbaseHost(id: string): boolean {
    const kv = this.ctx.storage.kv;
    if ([...kv.list<number>({ prefix: "abhost:" })].length >= AGENTBASE_HOSTS) return false;
    kv.put(`abhost:${id}`, Date.now());
    return true;
  }
  agentbaseHosts(): string[] {
    return [...this.ctx.storage.kv.list<number>({ prefix: "abhost:" })].sort((a, b) => a[1] - b[1]).map(([k]) => k.slice("abhost:".length));
  }
  forgetAgentbaseHost(id: string) {
    this.ctx.storage.kv.delete(`abhost:${id}`);
  }

  /**
   * Which app holds each of this person's OS roles (none: the built-in one; roles.ts). A holder Alto doesn't list,
   * picked while it had a developer mode, reads as none; its row and the old "roles-dev" flag stay as they are.
   */
  roles(): RolesState {
    return { holders: listedHolders(this.ctx.storage.kv.get("roles")) };
  }
  /** Gives `role` to `app`, or with null back to the built-in one. The checks are pickHolder's (roles.ts). */
  setRole(role: RoleName, app: string | null): RolesState {
    const holders = this.roles().holders;
    if (app) holders[role] = app;
    else delete holders[role];
    this.ctx.storage.kv.put("roles", holders);
    return this.roles();
  }

  /** What their assistant may do in their files (agents/assistant-files.ts, whose checks these are). */
  assistantGrants(): AssistantGrants {
    return new AssistantFiles(this.ctx.storage.kv).grants();
  }
  assistantMay(...[now, asked]: [Parameters<typeof decide>[1], Parameters<typeof decide>[2]]): AssistantMay {
    return decide(new AssistantFiles(this.ctx.storage.kv), now, asked);
  }
  assistantDraft(chat: string, named: readonly string[] | undefined, worked?: boolean): AssistantMay {
    return decideDraft(new AssistantFiles(this.ctx.storage.kv), chat, named, worked);
  }
  /** Conversation `to` has what was said in `from`, as its copy or as it was linked there: it has read what that one had. */
  assistantCopied(from: string, to: string, worked?: boolean, toWorked?: boolean): void {
    copied(new AssistantFiles(this.ctx.storage.kv), from, to, worked === true, toWorked === true);
  }
  /** A conversation with their assistant is deleted, or Chat's whole file (AssistantFiles.forget). */
  assistantDeleted(which: { chat: string } | { until: number }): void {
    new AssistantFiles(this.ctx.storage.kv).forget(which);
  }
  assistantForget({ file, app }: { file?: string; app?: string }): AssistantGrants {
    const kept = new AssistantFiles(this.ctx.storage.kv);
    const grants = kept.grants();
    if (file) delete grants.files[file];
    if (app) delete grants.apps[app];
    kept.put(grants);
    return grants;
  }
}
