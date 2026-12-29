import type { DurableObjectStorage } from "cloudflare:workers";
import type { Deployed } from "../../apps/deployment/deploy";
import { isGuest } from "../../files/guests/guest-id";
import { refusedText } from "../../files/storage/person-storage";
import { refusedNotice, refusedNoticeKey, storageNotice, storageNoticeKey, storageWarning, type RefusedKind } from "../../files/storage/storage-warning";
import { LIMITS } from "../../platform/config";
import { log } from "../../platform/log";
import type { CloudExports } from "../../platform/rpc";
import type { Meta } from "./app-runner";

/** How long until Alto tells someone again that a write in this file was refused (AppRunner platformRefused). */
const REFUSED_AGAIN_MS = 20_000;
/** `before`: the database's size once a scheduled write was refused and its transaction had ended (sealCtx). Attachments and older runtimes leave only `true`. */
type RefusalMarker = true | { before: number };
/** What its guest's other drafts hold is asked again after this, when it didn't grow itself. */
const GUEST_ROOM_MS = 5_000;

interface StorageDeps {
  kv(): DurableObjectStorage["kv"];
  meta(): Meta | undefined;
  running(): Deployed | undefined;
  size(): Promise<number>;
  store(app: Meta["app"]): Pick<ReturnType<CloudExports["AppStore"]["getByName"]>, "setSize">;
  tellStored(options?: { again: true }): Promise<string | undefined>;
  id(meta: Meta): string;
  named(meta: Meta): Promise<{ name: string } | null>;
  addressPath(meta: Meta): Promise<string | undefined>;
  userOf(caller: unknown): Promise<string | undefined>;
  guestRoom(): Promise<void>;
  refusedTold(): Map<string, number>;
  inbox(user: string): Pick<ReturnType<CloudExports["Inbox"]["getByName"]>, "add" | "remove">;
  drive(user: string): Pick<ReturnType<CloudExports["Drive"]["getByName"]>, "say">;
  waitUntil(work: Promise<unknown>): void;
}

export class RunnerStorage {
  constructor(private readonly deps: StorageDeps) {}

  #writes = 0;
  /** When it last asked what the guest's other drafts leave it. */
  #guestMeasured = 0;

  /**
   * Measures the file on the first write request of each wake and every 25th after (#writes is this instance's; an
   * update is measured as it ends, AppRunner #measureUpdate). __altoSize runs in its facet, on a prototype app code can't change
   * (wrap). The quota itself is the facet's (sealCtx), which app code can't reach: over it,
   * only writes that grow the file are refused, so a full file can still be opened and cleaned up
   * (assistant-ui/alto#69).
   */
  async measure() {
    if (this.deps.running() && isGuest(this.deps.meta()?.owner ?? "")) {
      // At every write: how big it may get depends on what the guest's other drafts hold now.
      const size = Number(await this.deps.size());
      const grew = size !== this.deps.kv().get<number>("size");
      if (grew) this.deps.kv().put("size", size);
      else if (Date.now() - this.#guestMeasured < GUEST_ROOM_MS) return;
      this.#guestMeasured = Date.now();
      return void (await this.deps.tellStored({ again: true }));
    }
    if (this.deps.kv().get("stored-full")) await this.recheckFull();
    if (this.#writes++ % 25 === 0 && this.deps.running()) {
      await this.sized(Number(await this.deps.size()));
    }
  }

  /** What the file holds, just measured: kept for its next update's room (AppRunner #updateRoom), and told to the Files app and, once it fills up, its owner (best effort). */
  async sized(size: number) {
    const meta = this.deps.meta();
    if (!meta) return;
    // Growth since the last measurement may have happened before the refused write.
    const refused = this.deps.kv().get<RefusalMarker>("refused:database");
    if (refused) {
      const changed = refused === true ? size > (this.deps.kv().get<number>("size") ?? size) : size !== refused.before;
      if (changed) this.saved("database");
    }
    this.deps.kv().put("size", size);
    await this.deps.store(meta.app).setSize(meta.className, meta.name, size).catch(() => {});
    await this.#storageWarning(meta, size).catch(() => {});
    await this.deps.tellStored();
  }

  #fullChecked = 0;
  /** While its owner's storage is full: whether it still is, asked every 10 seconds at most. */
  async recheckFull(): Promise<void> {
    if (Date.now() - this.#fullChecked < 10_000) return;
    this.#fullChecked = Date.now();
    await this.deps.tellStored({ again: true });
  }
  /** A write of that kind was saved, or there is room again: the notice that a schedule's wasn't goes (AppRunner platformRefused). */
  saved(...kinds: RefusedKind[]) {
    const meta = this.deps.meta();
    for (const kind of kinds) {
      if (!meta || !this.deps.kv().get(`refused:${kind}`)) continue;
      this.deps.kv().delete(`refused:${kind}`);
      this.deps.waitUntil(this.deps.inbox(meta.owner).remove(refusedNoticeKey(meta.app, this.deps.id(meta), kind)).catch(() => {}));
    }
  }

  /** The runtime's word (sayFull) that a write of `caller`'s was refused: Alto says why in their open pages. */
  async refused(what: unknown, caller: unknown, scheduled: boolean, attachment: boolean, before?: unknown): Promise<void> {
    const meta = this.deps.meta();
    // A guest has no Home that hears it, nor an Inbox: their app says it. Their other drafts may hold less by now.
    if (meta && isGuest(meta.owner)) {
      if (Date.now() - this.#guestMeasured < 1000) return;
      this.#guestMeasured = Date.now();
      return this.deps.guestRoom();
    }
    if (!meta || (what !== "owner" && what !== "file")) return;
    const user = await this.deps.userOf(caller);
    const now = Date.now();
    if (!user) return;
    // A schedule's, with nobody there to see it, and perhaps again every minute: one notice, kept until saved.
    if (scheduled) {
      const kind: RefusedKind = attachment ? "attachment" : "database";
      const key = `refused:${kind}`;
      const pending = this.deps.kv().get<RefusalMarker>(key);
      const baseline = !attachment && typeof before === "number" && Number.isSafeInteger(before) && before >= 0 ? { before } : undefined;
      if (pending) {
        if (baseline && (pending === true || pending.before !== baseline.before)) this.deps.kv().put(key, baseline);
        return;
      }
      const [named, path] = await Promise.all([this.deps.named(meta), this.deps.addressPath(meta)]);
      await this.deps.inbox(meta.owner).add(refusedNotice({ app: meta.app, id: this.deps.id(meta), name: named?.name, path }, kind, refusedText(what, true), now));
      this.deps.kv().put(key, baseline ?? true);
      return;
    }
    if (now - (this.deps.refusedTold().get(user) ?? 0) < REFUSED_AGAIN_MS) return;
    if (this.deps.refusedTold().size > 1000) this.deps.refusedTold().clear();
    this.deps.refusedTold().set(user, now);
    await this.deps.drive(user).say(refusedText(what, user === meta.owner));
  }

  /**
   * A file filling up is told before it refuses writes (storageWarning): at STORAGE_WARN of
   * LIMITS.storageBytes its owner gets one notice in their Alto Inbox, naming the file and opening it when tapped, and
   * the log has a `storage-warning` line; the notice goes once the file is back under STORAGE_WARN_CLEAR, and only then
   * can it come again.
   */
  async #storageWarning(meta: Meta, size: number) {
    const next = storageWarning(size, LIMITS.storageBytes, this.deps.kv().get<boolean>("storage-warned") === true);
    const inbox = this.deps.inbox(meta.owner);
    if (next === "clear") {
      this.deps.kv().delete("storage-warned");
      this.saved("database");
      await inbox.remove(storageNoticeKey(meta.app, this.deps.id(meta)));
    }
    if (next !== "warn") return;
    this.deps.kv().put("storage-warned", true);
    log("storage-warning", { app: meta.app, className: meta.className, name: meta.name, size, limit: LIMITS.storageBytes });
    const [named, path] = await Promise.all([this.deps.named(meta), this.deps.addressPath(meta)]);
    await inbox.add(storageNotice({ app: meta.app, id: this.deps.id(meta), name: named?.name, path }, size, LIMITS.storageBytes, Date.now()));
  }
}
