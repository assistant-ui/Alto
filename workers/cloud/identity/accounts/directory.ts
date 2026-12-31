import { DurableObject } from "cloudflare:workers";
import type { Membership } from "../auth/auth";
import { Directory as HandleDirectory, type About, type Holder, type Standing } from "./handles";
import { discordAccess, DiscordLinks, type DiscordAccess } from "../../integrations/discord";
import { Closings, type Closing } from "./closing";
import { AdminChanges, type AdminChange } from "./admin-changes";
import { HandleError } from "../../../../packages/protocol/src/handles";
import { firstSecret } from "../../ai-keys";
import { AllStorage } from "../../files/storage/person-storage";
import type { Env } from "../../platform/config";
import { log } from "../../platform/log";

/** What userOf and set answer somebody who asks for too many handles. */
export interface Refused {
  error: { code: string; message: string; status: number };
}

export class Directory extends DurableObject<Env> {
  #dir = new HandleDirectory(this.ctx.storage.sql, this.env.ALTO_TEAM_NAMES, () => firstSecret(this.env));
  #discord = new DiscordLinks(this.ctx.storage.sql);
  #stored = new AllStorage(this.ctx.storage.sql, this.ctx.storage.kv);
  // Accounts being deleted (closing.ts), for the operator (operator.ts) and ShellEntry's check.
  #closings = new Closings(this.ctx.storage.sql);
  closings(): Closing[] {
    return this.#closings.all();
  }
  closingOf(user: string): Closing | null {
    return this.#closings.of(user);
  }
  closingAsk(user: string, by: string, pass: Record<string, string>): Closing {
    return this.#closings.ask(user, by, pass, Date.now());
  }
  closingCancel(user: string): boolean {
    return this.#closings.cancel(user, Date.now());
  }
  closingAbuse(user: string): void {
    this.#closings.abuse(user);
  }
  closingLock(user: string, by: string): Closing | null {
    return this.#closings.lock(user, by, Date.now());
  }
  closingEnding(user: string, place: string, why?: string): void {
    this.#closings.ending(user, place, why);
  }
  closingEndingOf(user: string, place: string): string | null | undefined {
    return this.#closings.endingOf(user, place);
  }
  closingTold(user: string, gone = false): boolean {
    return this.#closings.told(user, gone);
  }
  closingFinish(user: string, by: string, skipped: string[]): void {
    this.#closings.finish(user, by, skipped, Date.now());
  }
  closingReopen(user: string, by: string): boolean {
    return this.#closings.reopen(user, by);
  }
  closingsForget() {
    return this.#closings.forgetOld(Date.now());
  }
  lockedOut(): string[] {
    return this.#closings.locked();
  }
  // What Alto's admins change for someone else: the links to confirm, and the log (admin-changes.ts).
  #admin = new AdminChanges(this.ctx.storage.sql);
  adminAsk(by: string, asked: Record<string, unknown>) {
    return this.#admin.ask(by, asked, Date.now());
  }
  adminPrepare(id: string, change: AdminChange) {
    return this.#admin.prepare(id, change, Date.now());
  }
  adminLink(id: string, by: string): ReturnType<AdminChanges["of"]> {
    return this.#admin.of(id, by, Date.now());
  }
  adminTake(id: string, by: string) {
    return this.#admin.take(id, by, Date.now(), (handle) => this.#dir.userOf(handle));
  }
  adminNote(id: string, event: Parameters<AdminChanges["note"]>[1], detail?: Record<string, unknown>): void {
    this.#admin.note(id, event, Date.now(), detail);
  }
  adminSweep(): void {
    this.#admin.sweep(Date.now());
  }
  adminUnsettled() {
    // An owner whose account is being deleted gets nothing written in it any more.
    return this.#admin.unsettled(Date.now()).filter((u) => !this.#closings.shut(u.change.owner));
  }
  adminLog(before?: number) {
    return this.#admin.log(before);
  }
  /** What is kept of who someone is, for an operator to tell them from another (operator.ts). */
  about(user: string, apps: string[]): About {
    return this.#dir.about(user, apps);
  }
  /** Forgets an account being deleted: its handles (handles.ts forget), email, orgs and Discord link. */
  forgetPerson(user: string, apps: string[]): void {
    this.#dir.forget(user, apps);
    this.#admin.sweep(Date.now(), user);
    this.#discord.forget(user);
    this.#stored.forget(user);
  }
  // How much each person keeps here (person-storage.ts), as their Workspace last told it.
  storageNote(user: string, files: number, builds: number): void {
    if (!this.#closings.shut(user)) this.#stored.note(user, files, builds, this.memberNow(user, "") === true);
  }
  storageUncounted(limit: number): string[] {
    return this.#stored.uncounted(limit);
  }
  storageHour() {
    return this.#stored.hour(Date.now());
  }
  userByEmail(email: string): string | null {
    return this.#dir.userByEmail(email);
  }
  // The Discord gate's links and flows (discord.ts).
  /** The looks under way, by person. */
  #discordLooks = new Map<string, Promise<DiscordAccess>>();
  discordAccess(user: string, pressed = false): Promise<DiscordAccess> {
    let look = this.#discordLooks.get(user);
    if (!look) {
      look = discordAccess(this, this.env, user, log, pressed).finally(() => this.#discordLooks.delete(user));
      this.#discordLooks.set(user, look);
    }
    return look;
  }
  discordLinkOf(user: string) {
    return this.#discord.linkOf(user);
  }
  discordLink(user: string, discord: string, member = true): boolean | "used" {
    return this.#discord.link(user, discord, member, Date.now());
  }
  discordNoteCheck(user: string, discord: string, member: boolean, at = Date.now()): void {
    this.#discord.noteCheck(user, discord, member, at);
  }
  discordBegin(user: string, back: string) {
    return this.#discord.begin(user, back, Date.now());
  }
  /** The hourly cleanup's: forgets what ran out (discord.ts). */
  discordSweep(): void {
    this.#discord.sweep(Date.now());
  }
  discordTake(state: string) {
    return this.#discord.take(state, Date.now());
  }
  claim(user: string, suggested: string | undefined): string {
    const had = this.#dir.handleOf(user);
    if (had) return had;
    const handle = this.#dir.claim(user, suggested, Date.now());
    // With each new person: how many ids and handles there are of each form. After the answer, and never in its way.
    this.ctx.waitUntil(
      Promise.resolve().then(() => {
        try {
          log("handle-forms", this.#dir.forms());
        } catch {
          log("handle-forms-failed", {});
        }
      }),
    );
    return handle;
  }
  handleOf(user: string): string | null {
    return this.#dir.handleOf(user);
  }
  /** Refuses `asker` more handles than one person types: whether somebody has one is told here alone, in userOf and set. */
  async #tooMany(asker: string): Promise<Refused | undefined> {
    if (!this.env.HANDLES_LIMIT || (await this.env.HANDLES_LIMIT.limit({ key: asker })).success) return undefined;
    return { error: { code: "too-many", message: "Too many handles at once. Try again in a minute.", status: 429 } };
  }
  userOf(handle: string, past?: boolean): Promise<string | null>;
  userOf(handle: string, past: boolean, asker: string): Promise<string | null | Refused>;
  /**
   * Who has `handle`; with `past`, who had it too: an old handle is never anyone else's, so its files' addresses go on.
   * `asker`: the person who typed it and hears whether somebody has it, who is limited (#tooMany). Left out only where the
   * answer doesn't tell them: a file's address, or one of Alto's team asking.
   */
  async userOf(handle: string, past = false, asker?: string): Promise<string | null | Refused> {
    const refused = asker === undefined ? undefined : await this.#tooMany(asker);
    if (refused) return refused;
    return past ? (this.#dir.holder(handle)?.user ?? null) : this.#dir.userOf(handle);
  }
  holder(handle: string): Holder | null {
    return this.#dir.holder(handle);
  }
  mayPublish(user: string, handle: string): boolean {
    return this.#dir.mayPublish(user, handle);
  }
  confirm(user: string, handle: string): void {
    this.#dir.confirm(user, handle, Date.now());
  }
  noteMembership(user: string, m: Membership): void {
    // Being deleted, or deleted: a device or an agent of theirs that asks brings nothing back.
    if (this.#closings.shut(user)) return;
    this.#dir.noteMembership(user, m, Date.now());
  }
  standing(user: string, extraMembers: string | null): Standing | undefined {
    // Being deleted, or deleted (closing.ts): what they let in ends as for an account that accounts closed.
    return this.#closings.shut(user) ? "closed" : this.#dir.standing(user, extraMembers);
  }

  memberNow(user: string, extraMembers: string): boolean | undefined {
    return this.#dir.memberNow(user, extraMembers);
  }
  listedNow(user: string, list: string): boolean {
    return this.#dir.listedNow(user, list);
  }
  membershipAt(user: string): number | null {
    return this.#dir.membershipAt(user);
  }
  sameOrg(a: string, b: string): boolean {
    return this.#dir.sameOrg(a, b);
  }
  /** The next people for the cleanup of ended sessions (sweepSessions), by id; none once it went over everyone. */
  sweep(limit: number): string[] | null {
    const at = this.ctx.storage.kv.get<string | null>("sessions-swept");
    return at === null ? null : this.#dir.people(at ?? "", limit);
  }
  /** It is done up to this person, or, with null, over everyone. */
  swept(last: string | null): void {
    this.ctx.storage.kv.put("sessions-swept", last);
  }
  /** The handles of those of `users` who have one: the Share sheet shows each person's. */
  handlesOf(users: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const u of users.slice(0, 500)) {
      const h = this.#dir.handleOf(u);
      if (h) out[u] = h;
    }
    return out;
  }
  async set(user: string, handle: unknown): Promise<{ handle?: string; error?: Refused["error"] }> {
    const refused = await this.#tooMany(user);
    if (refused) return refused;
    try {
      return { handle: this.#dir.set(user, handle, Date.now()) };
    } catch (e) {
      if (e instanceof HandleError) return { error: { code: e.code, message: e.message, status: e.status } };
      throw e;
    }
  }
}
