import type { DurableObjectStorage } from "cloudflare:workers";
import { checkIdentity, IdentityError, PublisherUnavailableError } from "../../../../packages/app-bundle/src/swbn/identity";
import { BUNDLE_MAX_BYTES, type UpdateEntry } from "../../../../packages/app-bundle/src/swbn/updates";
import { releaseLess, releaseOf, type Deployed, storedDeployed } from "../../apps/deployment/deploy";
import { compareReleases, releaseLabel, sameRelease, type Release } from "../../../../packages/app-bundle/src/swbn/release";
import { addedHosts, hostsText } from "../../../../packages/app-bundle/src/swbn/network";
import type { StorageDid } from "../../identity/did/did-alias";
import type { didFetcher } from "../../identity/did/documents";
import { TooBig, feedFailure, listedKey, logFeedFailure, type readFeeds } from "../../apps/store/bundles";
import { fail, json } from "../../answers";
import { log } from "../../platform/log";
import { jsonBody } from "../requests";
import type { KeptCall, Meta } from "./app-runner";
import { FileGone } from "./runner-errors";

/** A LiveWorker reads its feeds on a request at most this often (in memory; the store's poll is the rest). */
const FEED_MEMO_MS = 60_000;

/** A feed's bundle that isn't what the feed says (unsigned, another build, another hash): not tried again. */
class ListedBundleRefused extends Error {}

/** A build's DID document could not be read: nothing was decided about it, and it is tried again later. */
class IdentityOffline extends Error {}

interface Pending {
  hash: string;
  version: string;
  build?: number;
  by: string;
  denied?: boolean;
  /** The hosts it may reach that the running build may not (alto.network): the owner's approval names them. */
  reaches?: string[];
}

interface UpgradeDeps {
  kv(): DurableObjectStorage["kv"];
  meta(): Meta | undefined;
  running(): Deployed | undefined;
  store(app: StorageDid): {
    get(hash: string): Promise<Deployed | null>;
    fetch(request: Request): Promise<Response>;
    watchFeeds(app: StorageDid, feeds: string[]): Promise<void>;
    unallowedServerHosts(owner: string, network: Deployed["network"]): Promise<string[]>;
  };
  endWait(): void;
  trustedFeeds(running: Deployed, strict?: boolean): Promise<string[]>;
  readFeeds(feeds: string[]): ReturnType<typeof readFeeds>;
  getPublic(src: string, max: number, timeoutMs: number): Promise<Uint8Array>;
  didFetcher(): ReturnType<typeof didFetcher>;
}

export class RunnerUpgrades {
  constructor(private readonly deps: UpgradeDeps) {}

  #feedChecked = new Map<string, number>();
  /** When this LiveWorker last read its feeds for a newer build (followFeeds, platformFeedCheck). */
  #newestChecked = 0;
  /** Feed entries whose bundle or keys were refused: not fetched again this wake. */
  #feedRefused = new Set<string>();

  /**
   * Decides which backend version serves this client: the build that made the instance runs it (one that never ran starts on the first client's); a newer
   * client upgrades it only if the running version's own feed lists that
   * version, or the owner approves (a user's own instance: implicitly). Answers the refusal; nothing lets it through.
   */
  async gate(call: KeptCall, isOwner: boolean): Promise<Response | undefined> {
    if (!this.deps.meta()) throw new FileGone();
    const { version, build, hash } = call.client;
    const client: Release = { version, build };
    // A CLI carries no bundle: the build the LiveWorker runs serves it, and it never starts one (followFeeds may have moved it to its feed's newest).
    // The host's own call for an OS role (Call.serving) carries none either, nor another file's call (Call.from).
    if ((call.via === "cli" || call.agent || call.serving || call.session || call.beside || call.from) && !hash) {
      if (this.deps.running()) return;
      return fail("not-started", "Open this file in Alto once; a CLI can't start its LiveWorker.", 409);
    }
    if (!version || !hash) {
      return fail("client-version", "Send x-alto-client-version and x-alto-client-hash.", 400);
    }
    let running = this.deps.running();
    const store = this.deps.store(call.app);
    if (!running) {
      const record: Deployed | null = await store.get(hash);
      if (!this.deps.meta()) throw new FileGone();
      if (!record) {
        return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
      }
      this.deps.kv().put("running", record);
      log("instance-started", { app: call.app, version: record.version });
      return;
    }
    if (hash !== running.bundleHash && releaseLess(releaseOf(running), client)) {
      const upgraded =
        (await this.#upgradeFromFeed(running, client, hash).catch((e) => {
          logFeedFailure(this.deps.kv(), call.app, e);
          return false;
        })) ||
        // The owner's own newer client is the owner's approval (a DID document that can't be read: asked again next time).
        (isOwner && (await this.#upgradeTo(hash, "owner", call.user).catch((e) => {
          if (e instanceof IdentityOffline) return false;
          throw e;
        })));
      // Another request may have upgraded the LiveWorker while this one waited: re-read before asking anyone.
      running = this.deps.running();
      if (!running) throw new FileGone();
      let now = this.pending();
      if (!upgraded && hash !== running.bundleHash && releaseLess(releaseOf(running), client)) {
        if (!now || now.hash !== hash) {
          const record: Deployed | null = await store.get(hash);
          if (!this.deps.meta()) throw new FileGone();
          if (!record) {
            return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
          }
          const reaches = addedHosts(running.network, storedDeployed(record).network);
          now = { hash, version, build, by: call.user, ...(reaches.length ? { reaches } : {}) };
          this.deps.kv().put("pending", now);
        }
        const runs = releaseLabel(releaseOf(running));
        const wants = releaseLabel(client);
        const reaching = now.reaches?.length ? `, which wants to reach ${hostsText(now.reaches)}` : "";
        return fail(
          now.denied ? "upgrade-denied" : "upgrade-pending",
          now.denied ? `This live file runs ${runs}; its owner declined ${wants}.` : `This live file runs ${runs}; its owner must approve ${wants}${reaching}.`,
          409,
          {
            running: running.version,
            runningBuild: running.build,
            requested: version,
            requestedBuild: build,
            canApprove: isOwner,
            ...(now.reaches?.length ? { reaches: now.reaches } : {}),
          },
        );
      }
    }
  }

  /**
   * Upgrades if a trusted feed lists the client's build. The host reads the feed itself. One that lists it is enough: a
   * feed that can't be read throws only when no other does.
   */
  async #upgradeFromFeed(running: Deployed, client: Release, clientHash: string): Promise<boolean> {
    const key = `${running.bundleHash}:${client.build ?? ""}:${client.version}`;
    if ((this.#feedChecked.get(key) ?? 0) > Date.now() - 60_000) return false;
    this.#feedChecked.set(key, Date.now());
    const said = await this.deps.readFeeds(await this.deps.trustedFeeds(running));
    if (!this.deps.meta()) return false;
    for (const { feed, entries } of said) {
      const entry = entries?.find((e) => sameRelease(e, client));
      if (!entry) continue;
      const refused = listedKey(entry);
      if (this.#feedRefused.has(refused)) return false;
      let hash: string;
      try {
        hash = await this.#storeListed(running, entry, clientHash);
      } catch (e) {
        if (e instanceof ListedBundleRefused) this.#feedRefused.add(refused);
        throw e;
      }
      return this.#upgradeTo(hash, `feed ${feed}`);
    }
    const failed = feedFailure(said);
    if (failed) throw failed;
    return false;
  }

  /**
   * A feed entry's bundle in this app's store, fetched when it isn't there
   * (AppStore.put verifies its signature): its hash. Throws
   * ListedBundleRefused when the bundle isn't what the feed says.
   */
  async #storeListed(running: Deployed, entry: UpdateEntry, clientHash?: string): Promise<string> {
    const store = this.deps.store(this.deps.meta()!.app);
    if (entry.hash && (clientHash === undefined || entry.hash === clientHash) && (await store.get(entry.hash))) return entry.hash;
    const bytes = await this.deps.getPublic(entry.src, BUNDLE_MAX_BYTES, 60_000).catch((e: unknown) => {
      // It is read in one request here, so a bigger build is skipped like a refused one, not asked for again.
      throw e instanceof TooBig ? new ListedBundleRefused(`the feed's bundle is over ${BUNDLE_MAX_BYTES >> 20} MB, the most a LiveWorker follows`) : e;
    });
    const res: Response = await store.fetch(
      new Request(`https://store/put?did=${encodeURIComponent(running.did)}`, { method: "POST", body: bytes as BodyInit }),
    );
    const out = (await res.json()) as { hash?: string; version?: string; build?: number; message?: string };
    if (res.status >= 500) throw new Error(`the store couldn't take the feed's bundle: ${out.message}`);
    if (!res.ok || !out.hash) throw new ListedBundleRefused(`the feed's bundle was refused: ${out.message}`);
    if (out.version !== entry.version || out.build !== entry.build) {
      throw new ListedBundleRefused(`the feed lists ${releaseLabel(entry)} but its bundle is ${releaseLabel({ version: out.version, build: out.build })}`);
    }
    if (entry.hash && entry.hash !== out.hash) throw new ListedBundleRefused("the feed's hash does not match its bundle");
    return out.hash;
  }

  /**
   * Moves the LiveWorker to the newest build its running build's trusted feeds
   * list above the highest it ran, by the rules a page's newer build
   * follows (#upgradeTo: the keys must follow from the running build's, the
   * release must be higher). A listed build that is refused (another signer,
   * a bundle that isn't what the feed says) is skipped for the next one
   * down; nothing below the running build is ever tried. True if it
   * upgraded. A feed or DID document that can't be read throws: it may list a
   * newer one. Nothing changed, and the caller tries again later.
   */
  async #upgradeToNewest(running: Deployed, feeds: string[]): Promise<boolean> {
    const said = await this.deps.readFeeds(feeds);
    const failed = feedFailure(said);
    if (failed) throw failed;
    const listed = said.flatMap((s) => s.entries ?? []).filter((e) => releaseLess(running.highest, e));
    listed.sort((a, b) => compareReleases(b, a));
    for (const entry of listed) {
      if (!this.deps.meta()) return false; // Purged while the feed was being read.
      const key = listedKey(entry);
      if (this.#feedRefused.has(key)) continue;
      let hash: string;
      try {
        hash = await this.#storeListed(running, entry);
      } catch (e) {
        if (!(e instanceof ListedBundleRefused)) throw e;
        log("feed-bundle-refused", { app: running.did, version: entry.version, build: entry.build, message: e.message });
        this.#feedRefused.add(key);
        continue;
      }
      if (await this.#upgradeTo(hash, "feed (newest listed)")) return true;
      // Another request moved it meanwhile: the next check starts from there.
      if (this.deps.running()?.bundleHash !== running.bundleHash) return false;
      this.#feedRefused.add(key);
    }
    return false;
  }

  /**
   * On a request, at most once per FEED_MEMO_MS: tells the app's store which
   * feeds the running build trusts (it polls them from then on), and reads
   * them here too, so a request that finds the LiveWorker behind (a CLI's
   * included) moves it first. A feed that can't be read, or an upgrade that
   * fails, leaves the running build serving.
   */
  async followFeeds(app: StorageDid) {
    const running = this.deps.running();
    if (!running || this.#newestChecked > Date.now() - FEED_MEMO_MS) return;
    this.#newestChecked = Date.now();
    try {
      const feeds = await this.deps.trustedFeeds(running, true);
      await this.deps.store(app).watchFeeds(app, feeds);
      await this.#upgradeToNewest(running, feeds);
      logFeedFailure(this.deps.kv(), app, undefined);
    } catch (e) {
      logFeedFailure(this.deps.kv(), app, e);
    }
  }

  platformBundlesInUse(): string[] {
    return [this.deps.running()?.bundleHash, this.deps.kv().get<Pending>("pending")?.hash].filter((h): h is string => !!h);
  }

  async platformFeedCheck(): Promise<"upgraded" | "current" | "idle"> {
    const meta = this.deps.meta();
    const running = this.deps.running();
    if (!meta || meta.purging || !running) return "idle";
    this.#newestChecked = Date.now();
    return (await this.#upgradeToNewest(running, await this.deps.trustedFeeds(running, true))) ? "upgraded" : "current";
  }

  /**
   * Switches the instance to a stored bundle: the DID's current keys must
   * include a signer, and the version must be higher. A build whose alto.network lists a host the running one doesn't
   * moves it only when the owner said so (`approvedBy`: their own newer client, or their approval) and their shell said
   * they allowed those hosts, which an app a link brought hasn't been until they press in it: a
   * feed or a link alone never widens what the file's backend may reach. Its
   * onUpgrade runs before the next call into the facet (AppRunner #upgraded), whichever call that is. False when refused; throws
   * IdentityOffline when the DID document can't be read, so no caller counts that as a refusal.
   */
  async #upgradeTo(hash: string, reason: string, approvedBy?: string): Promise<boolean> {
    const before = this.deps.meta();
    const running = this.deps.running();
    if (!before || before.purging || !running || (approvedBy !== undefined && approvedBy !== before.owner)) return false;
    const stored: Deployed | null = await this.deps.store(before.app).get(hash);
    const record = stored && storedDeployed(stored);
    if (!record || !releaseLess(running.highest, releaseOf(record))) return false;
    const added = addedHosts(running.network, record.network).length;
    const allowed = !added || (approvedBy !== undefined && !(await this.deps.store(before.app).unallowedServerHosts(approvedBy, record.network)).length);
    if (!allowed) {
      log("upgrade-held", { app: record.did, version: record.version, build: record.build, reason, hosts: added });
      return false;
    }
    let identity;
    try {
      identity = await checkIdentity(record.did, record.identity.signers, { fetcher: this.deps.didFetcher() });
    } catch (e) {
      if (e instanceof PublisherUnavailableError) throw new IdentityOffline(e.message);
      if (e instanceof IdentityError) {
        log("upgrade-refused", { app: record.did, version: record.version, message: e.message });
        return false;
      }
      throw e;
    }
    // A concurrent request switched the instance while the identity check ran: one upgrade.
    const meta = this.deps.meta();
    const now = this.deps.running();
    if (!meta || meta.purging || !now || (approvedBy !== undefined && approvedBy !== meta.owner)) return false;
    if (now.bundleHash !== running.bundleHash) return now.bundleHash === record.bundleHash;
    // A lower feed entry must not discard a newer request waiting for the owner in Trash.
    const pending = meta.deleted !== undefined && this.pending();
    if (pending && releaseLess(releaseOf(record), pending)) return false;
    const next: Deployed = { ...record, identity, highest: releaseOf(record) };
    this.deps.kv().put("running", next);
    this.deps.kv().delete("pending");
    this.deps.endWait();
    log("upgraded", { app: record.did, from: running.version, to: record.version, reason });
    return true;
  }

  /** The waiting update request, if it is still above what this instance has run (a stale one is dropped). */
  pending(): Pending | undefined {
    const pending = this.deps.kv().get<Pending>("pending");
    const running = this.deps.running();
    if (pending && running && !releaseLess(running.highest, { version: pending.version, build: pending.build })) {
      this.deps.kv().delete("pending");
      return undefined;
    }
    return pending;
  }

  async upgradeCall(request: Request, meta: Meta, isOwner: boolean): Promise<Response> {
    const pending = this.pending();
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!isOwner) return fail("forbidden", "Only the live file's owner can approve updates.", 403);
    if (!pending) return fail("none", "No update is waiting.", 404);
    const approvedBy = meta.owner;
    const body = (await jsonBody(request)) as { approve?: unknown } | null;
    if (this.deps.meta()?.owner !== approvedBy) return fail("forbidden", "Only the live file's owner can approve updates.", 403);
    if (body?.approve === true) {
      let ok: boolean;
      try {
        ok = await this.#upgradeTo(pending.hash, "approved", approvedBy);
      } catch (e) {
        if (e instanceof IdentityOffline) return fail("identity-offline", "The app's identity couldn't be checked just now; try again.", 503);
        throw e;
      }
      if (!ok) return fail("upgrade-refused", "That version can't run here: it isn't newer than this one, its publisher's keys don't match, or you haven't allowed the hosts it wants to reach in Alto.", 409);
      return json({ upgraded: true, version: pending.version });
    }
    this.deps.kv().put("pending", { ...pending, denied: true });
    log("upgrade-denied", { app: meta.app, version: pending.version });
    return json({ upgraded: false });
  }
}
