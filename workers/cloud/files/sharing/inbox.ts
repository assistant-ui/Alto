import { DurableObject } from "cloudflare:workers";
import type { GrantRole } from "../../../dashboard/src/lib/live-workers/model";
import { cleanImage } from "../../identity/auth/token";
import { loggedAlarm } from "../../alarm-error";
import { HAND_OVER, askNotice, askNoticeKey, type HandOverAsk } from "./hand-over";
import { forget, wakeBy, type By } from "../../decided";
import { MAX_DEVICES, decidePush, pushGone, pushPayload, sendPush, vapidErrorCode, vapidKey, type PushDevice, type PushPolicy } from "../../push";
import { log } from "../../platform/log";
import { type Env, shellOrigins, LIMITS } from "../../platform/config";

export interface Notice {
  app: string;
  title: string;
  body?: string;
  at: number;
  /** One notice per key: a newer one takes its place (a file's storage notice, storage-warning.ts; an app's notify(), push.ts appNoticeKey). */
  key?: string;
  /**
   * Where a tap opens it, in the shell: a file's address (/<handle>/<folders>/<name>) for a storage notice, the file
   * as /a/<app>/<id> for an app's notify(), Home (/) for an invite, which waits there.
   */
  path?: string;
  /** What somebody typed (a file's name, an admin's reason), which the shell sets apart from Alto's words. An admin's change alone has it. */
  said?: { label: string; text: string }[];
  /** Whom an admin's change or a hand-over (hand-over.ts) is about, and how it reads once that account is deleted (Inbox forgetSender). Never sent to the shell. */
  person?: { id: string; gone: Pick<Notice, "title" | "body" | "said"> };
  /** An admin's change (admin-changes.ts) the person hasn't put away: it stands first. As list() says, never kept. */
  unseen?: true;
  /** Alto's line in place of what the app sent, till the person allows it notifications (Inbox list). */
  held?: true;
  /** Alto's own words (a file filling up, an invite, an admin's change), not the app's: as list() says, never kept. */
  own?: true;
  /** The invite it is about, to be answered from it: as list() says, never kept. */
  invite?: Pick<Invite, "app" | "id">;
}

/** The Inbox key of an invite's notice, which goes with the invite. */
export const inviteNoticeKey = (app: string, id: string) => `invite ${app} ${id}`;

/** Whether a notice is Alto's own, not an app's words. An app's key starts otherwise (push.ts appNoticeKey). */
const ownNotice = (n: Notice) => /^(?:storage|invite|admin|handover) /.test(n.key ?? "");

/**
 * A share waiting on its person (#membersCall): the file, who shared it, as what, and until when. It gives no access
 * until they accept it in Home; declined, withdrawn or past INVITE_MS, it is gone for both sides.
 */
export interface Invite {
  app: string;
  id: string;
  role: GrantRole;
  by: string;
  /** The sender's handle: their verified account, never a name they chose. */
  byHandle?: string;
  title?: string;
  at: number;
  expiresAt: number;
}

export class Inbox extends DurableObject<Env> {
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  /**
   * Puts an invite in, in place of one for the same file: false, and nothing put, when its sender already has
   * LIMITS.invitesPendingFromOne others waiting here.
   */
  addInvite(i: Invite): boolean {
    const rest = this.invites().filter((x) => !(x.app === i.app && x.id === i.id));
    if (rest.filter((x) => x.by === i.by).length >= LIMITS.invitesPendingFromOne) return false;
    // One that ran out leaves the list here: what said so, with its sender's name, goes with it.
    this.#dropOldInvites();
    this.ctx.storage.kv.put("invites", [i, ...rest].slice(0, 200));
    return true;
  }
  /** The open invites `by` sent here. */
  invitesFrom(by: string): Invite[] {
    return this.invites().filter((x) => x.by === by);
  }
  #dropOldInvites() {
    const open = new Set(this.invites().map((i) => inviteNoticeKey(i.app, i.id)));
    const all = this.ctx.storage.kv.get<Notice[]>("list") ?? [];
    const rest = all.filter((n) => !(ownNotice(n) && n.key!.startsWith("invite ") && !open.has(n.key!)));
    if (rest.length !== all.length) this.ctx.storage.kv.put("list", rest);
  }
  /**
   * Someone's account is deleted: the invites they sent here go, open or run out, what they asked to hand over too, and what
   * said so with their name. An admin's change about them stays, and what became of a hand-over, and names them no more.
   */
  forgetSender(user: string): boolean {
    this.#dropOldInvites();
    const theirs = (this.ctx.storage.kv.get<Invite[]>("invites") ?? []).filter((x) => x.by === user);
    for (const i of theirs) this.removeInvite(i.app, i.id);
    const asks = this.ctx.storage.kv.get<HandOverAsk[]>("hand-overs") ?? [];
    const asked = asks.some((a) => a.from === user);
    if (asked) this.#keepHandOvers(asks.filter((a) => a.from !== user));
    let named = false;
    for (const key of ["admin-notices", "list"]) {
      const all = this.ctx.storage.kv.get<Notice[]>(key) ?? [];
      if (!all.some((n) => n.person?.id === user)) continue;
      named = true;
      this.ctx.storage.kv.put(key, all.map(({ person, ...n }) => (person?.id === user ? { ...n, ...person.gone } : { ...n, ...(person ? { person } : {}) })));
    }
    return theirs.length > 0 || asked || named;
  }
  removeInvite(app: string, id: string) {
    const all = this.ctx.storage.kv.get<Invite[]>("invites") ?? [];
    const rest = all.filter((x) => !(x.app === app && x.id === id));
    if (rest.length !== all.length) this.ctx.storage.kv.put("invites", rest);
    this.remove(inviteNoticeKey(app, id));
  }
  // What they are asked to take over (hand-over.ts), with one notice for each person who asks.
  /** The asks still open, newest first. */
  handOvers(): HandOverAsk[] {
    const now = Date.now();
    return (this.ctx.storage.kv.get<HandOverAsk[]>("hand-overs") ?? []).filter((a) => a.expiresAt > now);
  }
  /** Puts an ask in, in place of one for the same file: false, and nothing put, when too many wait here. */
  addHandOver(ask: HandOverAsk): boolean {
    const rest = this.handOvers().filter((a) => !(a.app === ask.app && a.file === ask.file));
    if (rest.length >= HAND_OVER.waiting || rest.filter((a) => a.from === ask.from).length >= HAND_OVER.waitingFromOne) return false;
    this.#keepHandOvers([ask, ...rest]);
    return true;
  }
  /** Takes out that ask alone: another for the same file may have come since. */
  dropHandOver(app: string, file: string, id: string) {
    const all = this.ctx.storage.kv.get<HandOverAsk[]>("hand-overs") ?? [];
    const rest = all.filter((a) => !(a.app === app && a.file === file && a.id === id));
    if (rest.length !== all.length) this.#keepHandOvers(rest);
  }
  #keepHandOvers(asks: HandOverAsk[]) {
    const was = this.ctx.storage.kv.get<HandOverAsk[]>("hand-overs") ?? [];
    this.ctx.storage.kv.put("hand-overs", asks);
    for (const from of new Set([...was, ...asks].map((a) => a.from))) {
      const theirs = asks.filter((a) => a.from === from);
      if (theirs.length === was.filter((a) => a.from === from).length && theirs.every((a) => was.some((w) => w.id === a.id))) continue;
      if (theirs.length) this.add(askNotice(from, theirs));
      else this.remove(askNoticeKey(from));
    }
  }
  /** Counts one ask this person sends: false once they sent HAND_OVER.asksPerHour in this hour. */
  sendHandOver(): boolean {
    const hour = Math.floor(Date.now() / 3600_000);
    const sent = this.ctx.storage.kv.get<{ hour: number; n: number }>("hand-overs-sent");
    const n = sent?.hour === hour ? sent.n + 1 : 1;
    if (n > HAND_OVER.asksPerHour) return false;
    this.ctx.storage.kv.put("hand-overs-sent", { hour, n });
    return true;
  }
  /** Counts one invite this person sends: false once they sent LIMITS.invitesPerHour in this hour. */
  sendInvite(): boolean {
    const hour = Math.floor(Date.now() / 3600_000);
    const sent = this.ctx.storage.kv.get<{ hour: number; n: number }>("invites-sent");
    const n = sent?.hour === hour ? sent.n + 1 : 1;
    if (n > LIMITS.invitesPerHour) return false;
    this.ctx.storage.kv.put("invites-sent", { hour, n });
    return true;
  }
  /** Counts `n` more of `what` for this person today (UTC): false, and nothing counted, when that is over LIMITS[what]. */
  spend(what: "newFilesPerDay" | "buildBytesPerDay", n: number): boolean {
    const day = Math.floor(Date.now() / 86_400_000);
    const spent = this.ctx.storage.kv.get<{ day: number; n: number }>(`spent:${what}`);
    const total = (spent?.day === day ? spent.n : 0) + n;
    if (total > LIMITS[what]) return false;
    this.ctx.storage.kv.put(`spent:${what}`, { day, n: total });
    return true;
  }
  /** The invites still open, newest first. */
  invites(): Invite[] {
    const now = Date.now();
    return (this.ctx.storage.kv.get<Invite[]>("invites") ?? []).filter((x) => x.expiresAt > now);
  }
  /**
   * Keeps a notice, in place of one with its key. `push` (an app's notify()): also sends it to the person's devices,
   * if they allowed the app notifications, under the name they allowed it as; until they do, list() doesn't show it.
   * False, and nothing kept: the app sent this person LIMITS.notifyPerAppHour this hour.
   */
  add(n: Notice, push = false): boolean {
    const kv = this.ctx.storage.kv;
    if (push) {
      const hour = Math.floor(Date.now() / 3600_000);
      const sent = kv.get<{ hour: number; apps: Record<string, number> }>("notices-sent");
      const apps = sent?.hour === hour ? sent.apps : {};
      if ((apps[n.app] ?? 0) >= LIMITS.notifyPerAppHour) return false;
      kv.put("notices-sent", { hour, apps: { ...apps, [n.app]: (apps[n.app] ?? 0) + 1 } });
    }
    const rest = (kv.get<Notice[]>("list") ?? []).filter((x) => n.key === undefined || x.key !== n.key);
    // An app's oldest go first, so none pushes out another's notices, or Alto's own.
    let mine = 0;
    kv.put("list", [n, ...rest].filter((x) => ownNotice(x) || x.app !== n.app || ++mine <= LIMITS.noticesPerApp).slice(0, 100));
    const policy = push ? this.pushApps()[n.app] : undefined;
    if (policy?.allowed && policy.name) this.ctx.waitUntil(this.#push(n, policy.name));
    return true;
  }
  /**
   * What an admin of Alto changed for this person: kept apart, under no limit and before every other notice, until they
   * put it away (dismissNotice), so that no number of invites and apps' notices hides it. The same one again changes nothing.
   */
  addAdminNotice(n: Notice): void {
    const kv = this.ctx.storage.kv;
    const unseen = kv.get<Notice[]>("admin-notices") ?? [];
    if (![...unseen, ...(kv.get<Notice[]>("list") ?? [])].some((x) => x.key === n.key)) kv.put("admin-notices", [n, ...unseen]);
  }
  /**
   * They put this notice away: it goes from every device, an admin's change too. Named by its time as well, so a newer one
   * that took its key's place meanwhile stays. `held`: Alto's line for an app they never answered goes, with what it stood for.
   */
  dismissNotice({ key, app, at, held }: { key?: string; app: string; at: number; held?: boolean }): void {
    const kv = this.ctx.storage.kv;
    for (const list of ["admin-notices", "list"]) {
      const all = kv.get<Notice[]>(list) ?? [];
      const rest = all.filter((x) => (held ? ownNotice(x) || x.app !== app || x.at > at : x.at !== at || x.key !== key || (key === undefined && x.app !== app)));
      if (rest.length !== all.length) kv.put(list, rest);
    }
  }
  /** Until when they have looked at their notices: one after it is new to them, on every device. */
  noticesRead(at?: number): number {
    const was = this.ctx.storage.kv.get<number>("notices-read") ?? 0;
    if (at === undefined || at <= was) return was;
    this.ctx.storage.kv.put("notices-read", at);
    return at;
  }
  /** Takes out the notice with this key, once what it told of is over. */
  remove(key: string) {
    const all = this.ctx.storage.kv.get<Notice[]>("list") ?? [];
    const rest = all.filter((x) => x.key !== key);
    if (rest.length !== all.length) this.ctx.storage.kv.put("list", rest);
  }
  /**
   * The notices as the person sees them, newest first, after what an admin changed and they haven't seen. An app's words show only once they allowed it notifications: one
   * they never answered has one line, in Alto's words, from its newest notice (`held`); one they refused has none.
   * Alto's own always show (`own`), an invite's while the invite is open.
   */
  list(): Notice[] {
    const apps = this.pushApps();
    const held = new Set<string>();
    const invites = new Map(this.invites().map(({ app, id }) => [inviteNoticeKey(app, id), { app, id }]));
    const asks = new Set(this.handOvers().map((a) => askNoticeKey(a.from)));
    const out: Notice[] = (this.ctx.storage.kv.get<Notice[]>("admin-notices") ?? []).map(({ person: _, ...n }) => ({ ...n, own: true, unseen: true }));
    for (const { person: _, ...n } of this.ctx.storage.kv.get<Notice[]>("list") ?? []) {
      const policy = apps[n.app];
      if (ownNotice(n)) {
        const invite = invites.get(n.key!);
        if (invite || !/^(?:invite|handover ask) /.test(n.key!) || asks.has(n.key!)) out.push({ ...n, own: true, ...(invite && { invite }) });
      } else if (policy?.allowed) out.push(n);
      else if (!policy && !held.has(n.app)) {
        held.add(n.app);
        out.push({ app: n.app, title: "Wants to send you notifications", at: n.at, held: true });
      }
    }
    return out;
  }

  // Web push (workers/cloud/push.ts): each app's notifications grant, and the devices the person turned notifications on for.
  pushApps(): Record<string, PushPolicy> {
    return this.ctx.storage.kv.get<Record<string, PushPolicy>>("push-apps") ?? {};
  }
  /** Sets (or with null, forgets) each app's grant as the person decided it at `at`, over an earlier decision only (decidePush). */
  setPushApps(patch: Record<string, PushPolicy | null>, at: number, by?: By): Record<string, PushPolicy | null> {
    const held = { apps: this.pushApps(), decided: this.ctx.storage.kv.get<Record<string, number>>("push-decided") ?? {}, by: this.ctx.storage.kv.get<Record<string, By>>("push-decided-by") ?? {} };
    const { next, stands } = decidePush(held, patch, at, by);
    this.ctx.storage.kv.put("push-apps", next.apps);
    this.ctx.storage.kv.put("push-decided", next.decided);
    this.ctx.storage.kv.put("push-decided-by", next.by ?? {});
    this.ctx.waitUntil(this.tidy());
    return stands;
  }
  /** Drops when and where those were decided once that is past its use (decided.ts forget). */
  async tidy(): Promise<void> {
    const kv = this.ctx.storage.kv;
    if (!kv.get("push-decided")) return;
    const ledger = { at: kv.get<Record<string, number>>("push-decided") ?? {}, by: kv.get<Record<string, By>>("push-decided-by") ?? {} };
    const next = forget(ledger, Date.now());
    kv.put("push-decided", ledger.at);
    kv.put("push-decided-by", ledger.by);
    await wakeBy(this.ctx.storage, next);
  }
  alarm(): Promise<void> {
    return loggedAlarm("Inbox", () => this.tidy());
  }
  /** The devices the person turned notifications on for, newest first: ShellEntry lists them by id (GET /push/devices), never by endpoint. */
  devices(): PushDevice[] {
    return this.ctx.storage.kv.get<PushDevice[]>("push-devices") ?? [];
  }
  /** A device turned on, in place of its subscription before; past MAX_DEVICES the oldest goes. */
  addDevice(d: PushDevice) {
    this.ctx.storage.kv.put("push-devices", [d, ...this.devices().filter((x) => x.endpoint !== d.endpoint)].slice(0, MAX_DEVICES));
  }
  /** A device turned off or signed out of, or one its push service says is gone. */
  removeDevices(endpoints: string[]) {
    const all = this.devices();
    const rest = all.filter((x) => !endpoints.includes(x.endpoint));
    if (rest.length !== all.length) this.ctx.storage.kv.put("push-devices", rest);
  }
  async #push(n: Notice, name: string) {
    const devices = this.devices();
    if (!devices.length) return;
    let key;
    try {
      key = await vapidKey(this.env);
    } catch (e) {
      log("push-error", { app: n.app, code: vapidErrorCode(e) });
      return;
    }
    if (!key) return;
    const payload = pushPayload(n, name);
    const contact = shellOrigins(this.env)[0]!;
    const sent = await Promise.allSettled(devices.map((d) => sendPush(d, payload, key, contact)));
    const statuses = sent.map((r) => (r.status === "fulfilled" ? r.value.status : 0));
    const now = Date.now();
    const gone = devices.filter((d, i) => pushGone(statuses[i]!, d, now)).map((d) => d.endpoint);
    if (gone.length) this.removeDevices(gone);
    const failed = statuses.filter((s) => s < 200 || (s >= 300 && s !== 404 && s !== 410));
    log("push", { app: n.app, devices: devices.length, sent: statuses.filter((s) => s >= 200 && s < 300).length, gone: gone.length, ...(failed.length ? { failed } : {}) });
  }
  /** The apps the user has LiveWorkers of here (ShellEntry GET /actors reads them): noted when they list or make one. */
  noteApp(did: string) {
    const apps = this.apps();
    if (!apps.includes(did)) this.ctx.storage.kv.put("apps", [...apps, did].slice(-LIMITS.appsPerUser));
  }
  apps(): string[] {
    return this.ctx.storage.kv.get<string[]>("apps") ?? [];
  }
  /** The person's name and avatar as accounts last gave them (ShellEntry, on each app token). No email: only the Directory keeps one (handles.ts). */
  setProfile(p: Profile) {
    const prev = this.ctx.storage.kv.get<Profile>("profile");
    if (prev?.name !== p.name || prev?.image !== p.image) this.ctx.storage.kv.put("profile", p);
  }
  profile(): Profile | null {
    const p = this.ctx.storage.kv.get<Profile>("profile");
    if (!p) return null;
    const { image, ...rest } = p;
    return { ...rest, ...(cleanImage(image) ? { image: cleanImage(image) } : {}) };
  }
}

/** What Alto shows of a person besides their id: a display name and an avatar URL. Never an email. */
export interface Profile {
  name?: string;
  image?: string;
}
