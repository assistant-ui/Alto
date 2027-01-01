import { getApp, listApps, updateApp } from "../records/store";
import { type InstalledApp } from "../records/model";
import { sha512Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { namedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { didFeeds } from "../install/app-source";
import { readCbor } from "../../../../../packages/app-bundle/src/swbn/cbor";
import { UpdateError } from "../../../../../packages/app-bundle/src/swbn/updates";
import { replaceBundle } from "../install/install-bundle";
import { fetchBundle } from "../bundles/bytes";
import { bundleUrl } from "../../../../../packages/protocol/src/bundle-url";
import { firstToday } from "../../platform/storage/daily";
import { fileShellCount } from "../../platform/telemetry/error-filing";
import { feedUrl } from "./feed";
import { checkForUpdate } from "./check";
import { askHeld } from "./held";

/** Chrome's integrity block magic, at a .swbn's start after its CBOR array head and byte string head. */
const SWBN_MAGIC = [0x84, 0x48, 0xf0, 0x9f, 0x96, 0x8b, 0xf0, 0x9f, 0x93, 0xa6];

/**
 * Whether the app this device keeps is a build signed before Alto dropped .swbn (AUI-846), which no sandbox opens now:
 * its stored bytes are one, or its host serves one (named by its 128-digit SHA-512, where a build hash has 64).
 */
export function onSwbn(app: Pick<InstalledApp, "bundle" | "bundleHash">): boolean {
  if (app.bundleHash) return /^[0-9a-f]{128}$/.test(app.bundleHash);
  const head = new Uint8Array(app.bundle, 0, Math.min(SWBN_MAGIC.length, app.bundle.byteLength));
  return head.length === SWBN_MAGIC.length && SWBN_MAGIC.every((b, i) => head[i] === b);
}

/** Once a day per browser, how many apps it keeps as a .swbn: counts alone, never which (error-reports.ts COUNT_CODES). */
export async function countSwbn(): Promise<void> {
  if (!(await firstToday("swbn-apps-counted"))) return;
  let n = 0;
  for (const a of await listApps()) {
    // A build named by its hash isn't read for it.
    const app = a.bundleHash ? { bundleHash: a.bundleHash, bundle: new ArrayBuffer(0) } : await getApp(a.id);
    if (app && onSwbn(app)) n++;
  }
  fileShellCount("swbn-apps/checked", 1);
  fileShellCount("swbn-apps/installed", n);
}

/**
 * An app kept here as a .swbn (onSwbn), moved to a build its sandbox opens before it launches, its data kept as any
 * update keeps it: its feed's newest build, installed now whatever its update setting (every App Store app has a .wbn
 * build); else, for an app this device signed (made here, or installed unsigned), its own files signed again with its
 * key as its next build. Else it can't open until its publisher sends a new build: it says so (App info's problem, and
 * the error the open shows), and nothing else changes. It can go once countSwbn finds none on any device.
 */
export async function moveFromSwbn(stored: InstalledApp): Promise<InstalledApp> {
  let app = stored;
  // An update queued in the old format goes: the feed's build replaces it.
  if (app.updates?.pending && (/^[0-9a-f]{128}$/.test(app.updates.pending.hash ?? "") || (app.pendingBundle instanceof ArrayBuffer && onSwbn({ bundle: app.pendingBundle })))) {
    await updateApp(app.id, { pendingBundle: undefined, updates: { pending: undefined } });
  }
  let why: string | undefined;
  // A build installed without a feed (an old one whose manifest named none): the feed its DID document lists now, else
  // the App Store's for its DID. Kept as the app's update URL; the build it installs names its own.
  if (!feedUrl(app)) {
    const found = (await didFeeds(app.bundleId).catch(() => []))[0] ?? (await (await import("../catalog/catalog")).loadCatalog().catch(() => [])).find((c) => c.id === app.bundleId)?.feed;
    if (found) {
      await updateApp(app.id, { updateUrl: found });
      app = (await getApp(app.id)) ?? app;
    }
  }
  if (feedUrl(app)) {
    let result = await checkForUpdate(app.id, { manual: true, install: true });
    if (result.status === "held") result = (await askHeld(app.id, { opening: true })) ?? result;
    const fresh = await getApp(app.id);
    if (fresh && !onSwbn(fresh)) return fresh;
    why = result.status === "failed" ? result.error : result.status === "held" ? "its new build waits for your OK to reach more hosts" : "its feed lists no newer build";
  }
  // An app this device signed (made here, or installed unsigned): its own files, signed again, whatever its feed said.
  if (app.signedHere) {
    // The .wbn after the integrity block: the files this device signed, signed again in the format it opens. An app its
    // host serves (a fork moved to the cloud) is read from there first, as the build its record names.
    try {
      const bytes = app.bundle.byteLength ? new Uint8Array(app.bundle) : await keptSwbn(app);
      // Named as the app it is here (a dev build's manifest can name the did:web it is published as).
      const unsigned = namedBundle(bytes.subarray(readCbor(bytes).end), app.signedHere);
      await replaceBundle(app.id, unsigned.slice().buffer, app.source);
      const fresh = await getApp(app.id);
      if (fresh && !onSwbn(fresh)) return fresh;
    } catch (error) {
      // Its build can't be had or signed again: it says so below, as any app that can't move.
      console.warn("[alto] re-signing a .swbn install failed", error);
      why ??= "it couldn't be signed again on this device";
    }
  }
  const problem = `${app.name} was installed in a format Alto no longer opens (.swbn)${why ? `, and ${why.replace(/^\p{Lu}(?!\p{Lu})/u, (c) => c.toLowerCase()).replace(/\.+$/, "")}` : ""}. It opens again once it gets a new build from its publisher.`;
  // Moved meanwhile (another pane opened it): that build opens.
  const now = await getApp(app.id);
  if (now && !onSwbn(now)) return now;
  await updateApp(app.id, { problem }, { notify: true, when: (current) => onSwbn(current) });
  throw Object.assign(new Error(problem), { code: "needs-update" });
}

/** The .swbn bytes of an app its host serves, checked against the SHA-512 its record names. */
async function keptSwbn(app: InstalledApp): Promise<Uint8Array> {
  if (!app.bundleUrl || !app.bundleHash) throw new UpdateError(`${app.name}'s build isn't on this device or a host.`);
  // The Alto cloud's builds had an address on the shell's origin (/api/cloud/bundles/<DID>/<hash>) then.
  const ours = new URL(app.bundleUrl, location.origin).pathname.startsWith("/api/cloud/bundles/");
  const bytes = new Uint8Array(await fetchBundle(ours ? bundleUrl(app.bundleId, app.bundleHash) : app.bundleUrl));
  if ((await sha512Hex(bytes)) !== app.bundleHash) throw new UpdateError(`${app.bundleUrl} isn't the build ${app.name} runs.`);
  return bytes;
}
