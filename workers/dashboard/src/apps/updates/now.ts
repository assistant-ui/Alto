import { getApp, updateApp } from "../records/store";
import { addedHosts, hostsText } from "../../../../../packages/app-bundle/src/swbn/network";
import { PublisherUnavailableError } from "../../../../../packages/app-bundle/src/swbn/identity";
import { DEV_ORIGINS } from "./dev-origins";
import { parseSignedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { pinRefuses } from "../install/app-source";
import { readManifest } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { compareReleases, releaseLabel } from "../../../../../packages/app-bundle/src/swbn/release";
import { UpdateError, checkUpdateUrl } from "../../../../../packages/app-bundle/src/swbn/updates";
import { appManifest } from "../bundles/manifest";
import { servedFrom } from "../bundles/hosted";
import { feedUrl, heldFor, message, releaseOf, type CheckResult } from "./feed";
import { feedEntries } from "./published";
import { NetworkHeld, allowedBuild } from "./checks";
import { bytesHash } from "../../../../../packages/app-bundle/src/swbn/verify";
import { apply, applyBundle, moveHosted } from "./apply";
import { after, idle, once, recordFailure, running } from "./one-at-a-time";
import { checkForUpdate } from "./check";
import { askHeld, askIfHeld, installHeld } from "./held";

/** Installs the update App info offers ("ask" mode or a manual check). */
export async function installUpdate(id: string, { quiet = false } = {}): Promise<CheckResult> {
  await idle(id);
  // The check waited for may have queued the build itself (auto mode): applied now, as asked.
  const queued = (await getApp(id))?.updates;
  if (!queued?.available && queued?.pending) return applyPending(id);
  return once(id, async () => {
    const app = await getApp(id);
    const entry = app?.updates?.available;
    if (!app || !entry) return { status: "none" };
    try {
      return await apply(app, entry);
    } catch (error) {
      return recordFailure(id, error);
    }
  }).then(quiet ? undefined : askIfHeld(id));
}

/** The URL is only a hint. Check the signed release and pinned hash again before moving to it. */
export function applyPending(id: string, action: "launch" | "explicit" = "explicit"): Promise<CheckResult> {
  return once(id, async () => {
    const fresh = await getApp(id);
    const pending = fresh?.updates?.pending;
    if (!fresh || !pending) return { status: "none" };
    try {
      const bundle = fresh.pendingBundle;
      if (pending.src) {
        const entry = { ...pending, src: pending.src };
        if (!servedFrom(entry.src)) {
          if (action !== "launch") return await apply(fresh, entry);
          throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
        }
        const moved = await moveHosted(fresh, entry, false);
        if (!moved) throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
        return moved;
      }
      if (!(bundle instanceof ArrayBuffer)) throw new UpdateError("The downloaded update couldn't be used. Check for updates again.");
      // Queued whole before builds that add hosts were held: dropped, and the next check holds it.
      const queued = parseSignedBundle(new Uint8Array(bundle));
      // Pinned since it was queued: refused before the copy stores it.
      const refused = pinRefuses(fresh, queued);
      if (refused) throw new UpdateError(refused);
      const next = readManifest(queued.bundle);
      if (addedHosts(appManifest(fresh).network, next.network).length && !allowedBuild(fresh, await bytesHash(new Uint8Array(bundle)))) {
        throw new UpdateError(`${releaseLabel(releaseOf(next))} wants to reach ${hostsText(addedHosts(appManifest(fresh).network, next.network))}: it waits for your OK.`);
      }
      return await applyBundle(fresh, bundle, true);
    } catch (error) {
      // Queued before builds that add hosts were held: held now, and asked about as the app next opens.
      if (error instanceof NetworkHeld) {
        await updateApp(id, { pendingBundle: undefined, updates: { pending: undefined } }, { when: (current) => current.updates?.pending?.hash === pending.hash });
        return recordFailure(id, error);
      }
      // A temporarily unreachable publisher can be retried. Never run the candidate on cached authority.
      const retry = error instanceof PublisherUnavailableError;
      const text = retry ? "Couldn't reach this app's publisher to check the update. Alto tries again later." : message(error);
      await updateApp(id, {
        ...(!retry && { pendingBundle: undefined }),
        updates: { ...(!retry && { pending: undefined }), lastError: text, lastCheck: Date.now() },
      }, { notify: true, when: (current) => current.updates?.pending?.hash === pending.hash });
      return { status: "failed", error: text };
    }
  });
}

/** An app's own asks for its newest build answer from memory this soon after a check. */
export const UPDATE_NOW_MIN_MS = 15_000;
const askedAt = new Map<string, number>();

/**
 * The app asks for its newest build now (alto.checkForUpdate: its server
 * said it is too old, or it came back into view). Its feed is checked and
 * what the feed lists is applied at once, whatever the update setting: the
 * frame relaunches with it. Only the app's own feed counts (the same checks
 * as any update: signed as this app, a higher build). At most one feed fetch
 * per UPDATE_NOW_MIN_MS per app, but for the person's own press (`asked`: an Update button).
 * A shown file (`quiet`) leaves any question about new hosts for when the app opens.
 */
export async function updateNow(id: string, { asked = false, quiet = false } = {}): Promise<CheckResult> {
  const pending = (await getApp(id))?.updates?.pending;
  if (pending) {
    await running.get(id);
    if ((await getApp(id))?.updates?.pending) return applyPending(id);
  }
  const held = heldFor(await getApp(id));
  if (held && !held.allowed) return (quiet ? undefined : await askHeld(id)) ?? { status: "held", version: held.version, build: held.build, hosts: held.hosts };
  const last = askedAt.get(id) ?? -Infinity;
  if (!asked && Date.now() - last < UPDATE_NOW_MIN_MS) return { status: "none" };
  askedAt.set(id, Date.now());
  // Applied as found, not queued and then applied: a build downloaded whole is staged once.
  const result = await checkForUpdate(id, { manual: true, install: true });
  if (result.status === "ready") return applyPending(id);
  if (result.status === "available") return installUpdate(id, { quiet });
  return quiet ? result : askIfHeld(id)(result);
}

/**
 * Update, pressed on an app whose build its host no longer keeps (AppView's Gone). A staged build goes in first, with
 * no question: it needs no new hosts; so does a held build the person already allowed. Else a build held for new hosts is asked about, once, even after an earlier Not
 * now; with none held, the feed is checked now and a newly held build asked about the same way. After a Not now, the
 * newest build in the feed that needs no new hosts goes in, when there is one newer than this; else the answer is held.
 */
export async function updateGone(id: string): Promise<CheckResult> {
  if ((await getApp(id))?.updates?.pending) {
    const staged = await applyPending(id);
    if (staged.status === "updated") return staged;
  }
  // A held build the person already allowed is as good as staged: it goes in, with no question. When it can't be had
  // (its host lost it, or offline), the feed is checked and its newest installable build goes in instead; only when
  // that finds nothing does the press say why the allowed one failed, and the next press tries it again.
  const held = heldFor(await getApp(id));
  if (held?.allowed) {
    const allowed = await installHeld(id, held).catch((error: unknown): CheckResult => ({ status: "failed", error: message(error) }));
    if (allowed.status === "updated") return allowed;
    const checked = await updateNow(id, { asked: true }).catch((): CheckResult => ({ status: "none" }));
    if (checked.status === "updated") return checked;
    const other = await withoutNewHosts(id).catch((): CheckResult => ({ status: "none" }));
    return other.status === "updated" ? other : allowed;
  }
  const result = held ? ((await askHeld(id, { opening: true })) ?? { status: "none" }) : await updateNow(id, { asked: true });
  if (result.status !== "held") return result;
  const fallback = await withoutNewHosts(id).catch((): CheckResult => ({ status: "none" }));
  return fallback.status === "updated" ? fallback : result;
}

/** The newest build in the app's feed, newer than its own, that needs no new hosts, installed; "none" without one. */
function withoutNewHosts(id: string): Promise<CheckResult> {
  return after(id, async () => {
    const app = await getApp(id);
    const feed = app && feedUrl(app);
    const url = feed && checkUpdateUrl(feed, DEV_ORIGINS);
    if (!app || !url || typeof url === "string") return { status: "none" };
    const held = heldFor(app);
    const newer = (await feedEntries(url.href)).filter((e) => compareReleases(e, releaseOf(app)) > 0 && (!held || e.hash !== held.hash)).sort((a, b) => compareReleases(b, a));
    for (const entry of newer) {
      try {
        return await apply(app, entry);
      } catch (error) {
        // This one wants new hosts too: an older one may not.
        if (error instanceof NetworkHeld) continue;
        return recordFailure(id, error);
      }
    }
    return { status: "none" };
  });
}
