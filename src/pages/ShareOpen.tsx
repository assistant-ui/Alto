import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { getApp, installBundle, listApps, publisherLabel, type AppSummary } from "../lib/apps";
import { readBundleMeta } from "../lib/bundle-meta";
import {
  bundleHash,
  cloudBundleInfo,
  dataStartPath,
  fetchCloudBundle,
  FILE_LINK_DATA,
  latestCloudBundle,
  liveWorkerStartPath,
  LINK_ID,
  restoreReturnHash,
} from "../lib/cloud";
import { findOrCreateLiveFile } from "../lib/live-files";
import { parseLiveWorkerId } from "../lib/live-workers/model";
import { launchLinks, sandboxOrigin } from "../lib/sandbox";
import { checkIdentity, labelForId, parseDid, updateFeedsFromDidDocument } from "../lib/swbn/identity";
import { parseSignedBundle, verifySignatures } from "../lib/swbn/integrity";
import { readManifest, type ManifestInfo } from "../lib/swbn/manifest";
import { compareReleases } from "../lib/swbn/release";
import { parseUpdateManifest, pickUpdate } from "../lib/swbn/updates";
import { closeTab, getTabs, setStartPath } from "../lib/tabs";
import { installVerifiedUpdate } from "../lib/updates";

// A share link: /a/<app DID>/<LiveWorker id>?h=<bundle hash>#k=<invite key>
//
// Opening it just runs it (decision 19): the LiveWorker becomes a live file
// in Recent, or the one this device already has, and opens in a tab. No
// install step. `h` names the build to fetch when this device has no copy
// of the app; it is a hint, never a requirement, and the newest build the
// cloud holds wins when it is higher. Whatever the bundle's source, it is
// verified like any app (signature, the DID's keys, label, appos.did), and
// the sandbox never runs a version older than one its origin ran.
//
// A file link, /a/<app DID>/<name>#d=<data>, is a local file instead of an
// LiveWorker: this device's file for <name> (made on first open, in Recent), and
// the app gets <data> at launch to fill it (appos.launchData()).

interface Candidate {
  bytes: ArrayBuffer;
  name: string;
  icon?: string;
  manifest: ManifestInfo;
  publisher: { text: string; verified: boolean };
}

/** The DID document's AppOSUpdates feeds, and the highest build they list. */
async function fromFeed(did: string, origin: string): Promise<ArrayBuffer | undefined> {
  const res = await fetch(`${origin}/__appos/did?id=${encodeURIComponent(did)}`).catch(() => undefined);
  if (!res?.ok) return undefined;
  for (const feed of updateFeedsFromDidDocument(await res.json(), did)) {
    const m = await fetch(`${origin}/__appos/fetch-update?type=manifest&url=${encodeURIComponent(feed)}`).catch(() => undefined);
    if (!m?.ok) continue;
    const best = pickUpdate(parseUpdateManifest(await m.json(), feed), undefined);
    if (!best) continue;
    const b = await fetch(`${origin}/__appos/fetch-update?type=bundle&url=${encodeURIComponent(best.src)}`).catch(() => undefined);
    if (b?.ok) return b.arrayBuffer();
  }
  return undefined;
}

/** Checks a fetched bundle is this app, signed, and who published it. */
async function inspect(did: string, bytes: ArrayBuffer, origin: string): Promise<Candidate> {
  const signed = parseSignedBundle(new Uint8Array(bytes));
  if (signed.webBundleId !== did) throw new Error(`The link names ${did}, but the bundle is ${signed.webBundleId}.`);
  const signers = await verifySignatures(signed);
  const manifest = readManifest(signed.bundle);
  if (manifest.did !== undefined && manifest.did !== did) throw new Error("The bundle's manifest names another app.");
  const meta = readBundleMeta(signed.bundle);
  let verified = false;
  try {
    await checkIdentity(did, signers, await labelForId(did), { fetcher: (u) => fetch(`${origin}${u}`) });
    verified = true;
  } catch (e) {
    // Shown as "Unverified publisher"; the sandbox checks again before it runs anything.
    console.warn("[appos] publisher check:", e instanceof Error ? e.message : e);
    verified = false;
  }
  const label = publisherLabel({ bundleId: did, sandbox: undefined, verifiedId: verified ? did : undefined });
  return {
    bytes,
    name: meta.name ?? "App",
    icon: meta.icon,
    manifest,
    publisher: parseDid(did)?.method === "key" ? { text: "Unverified publisher", verified: false } : label,
  };
}

/**
 * The app a link names, ready to run: the copy on this device (updated first
 * when the cloud holds a newer build), else a verified bundle from the cloud
 * or the publisher's feed, cached out of sight (its file goes to Recent).
 */
export async function appForLink(did: string, hint: string | undefined, link: string): Promise<Pick<AppSummary, "id" | "bundleId" | "name">> {
  const origin = sandboxOrigin(await labelForId(did));
  let app: Pick<AppSummary, "id" | "bundleId" | "name"> | undefined = (await listApps()).find((a) => a.bundleId === did);
  // The newest build the cloud holds beats an older hint (links outlive builds).
  const latest = await latestCloudBundle(did);
  if (app) {
    // One origin, one active version: another build only if it is newer.
    const installed = (await getApp(app.id))!;
    const have = { version: installed.version ?? "0", build: installed.build };
    for (const h of [latest?.hash, hint]) {
      if (!h || h === (await bundleHash(installed.bundle))) continue;
      const info = h === latest?.hash ? latest : await cloudBundleInfo(did, h);
      if (info && compareReleases(info, have) > 0) {
        await installVerifiedUpdate(installed.id, await fetchCloudBundle(did, h));
        break;
      }
    }
  } else {
    let bytes: ArrayBuffer | undefined;
    let hintError: Error | undefined;
    const best =
      latest && hint && latest.hash !== hint
        ? compareReleases(latest, (await cloudBundleInfo(did, hint)) ?? { version: "0" }) > 0
          ? latest.hash
          : hint
        : (hint ?? latest?.hash);
    if (best) bytes = await fetchCloudBundle(did, best).catch((e: Error) => ((hintError = e), undefined));
    if (hintError?.message.includes("does not match")) throw hintError;
    bytes ??= await fromFeed(did, origin);
    if (!bytes) throw new Error("This app could not be found: the link's build is not in the appOS cloud and its publisher lists none.");
    await inspect(did, bytes, origin);
    // Cached, not on Home: the live file below goes to Recent.
    app = await installBundle(bytes, { kind: "url", value: link });
  }
  return app;
}

export function ShareOpen() {
  const { did: rawDid = "", id = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  // The router has decoded the segment already; decode only if it hasn't.
  const did = rawDid.startsWith("did:") ? rawDid : decodeURIComponent(rawDid);
  const hint = new URLSearchParams(location.search).get("h") ?? undefined;
  // Back from sign-in, the #k the redirect dropped comes back first.
  const [{ key, data, link }] = useState(() => {
    restoreReturnHash();
    return {
      key: /^#k=([A-Za-z0-9_-]{16,64})$/.exec(window.location.hash)?.[1],
      data: FILE_LINK_DATA.exec(window.location.hash)?.[1],
      link: window.location.href,
    };
  });

  useEffect(() => {
    let dead = false;
    (async () => {
      if (!parseDid(did)) throw new Error("This link does not name an app.");
      if (hint !== undefined && !/^[0-9a-f]{128}$/.test(hint)) throw new Error("This link's build hash is malformed.");
      if (id && !LINK_ID.test(id)) throw new Error("This link's id is malformed.");
      const app = await appForLink(did, hint, link);
      const fileLink = data && id ? id : undefined;
      // Otherwise the link names a LiveWorker (a share link, or a link for someone who holds a role).
      if (!fileLink && id && !parseLiveWorkerId(id)) throw new Error("This link doesn't name a shared board.");
      // Found or made in one step: this effect runs twice in development, and two at once made two files of one link.
      const liveFile = fileLink
        ? await findOrCreateLiveFile(app, (files) => files.find((g) => g.kind === "local" && g.link === fileLink), { link: fileLink, from: "link" })
        : id
          ? await findOrCreateLiveFile(app, (files) => files.find((g) => g.kind === "cloud" && g.actor === id), { kind: "cloud", actor: id, from: "link" })
          : await findOrCreateLiveFile(app, (files) => files[0], { from: "link" });
      if (dead) return;
      if (fileLink && data) setStartPath(liveFile.id, dataStartPath(data));
      else if (key && id) setStartPath(liveFile.id, liveWorkerStartPath(id, key));
      launchLinks.set(liveFile.id, link);
      // An open tab relaunches, so it lands on the LiveWorker.
      if (getTabs().includes(liveFile.id)) closeTab(liveFile.id);
      navigate(`/apps/${liveFile.id}`, { replace: true });
    })().catch((e: unknown) => !dead && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      dead = true;
    };
    // The link is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [did, hint]);

  if (error) {
    return (
      <div className="share-open" role="alert">
        <h2>Can't open this link</h2>
        <p>{error}</p>
      </div>
    );
  }
  return (
    <div className="share-open" role="status">
      <p>Opening…</p>
    </div>
  );
}

async function installedHash(id: string): Promise<string | undefined> {
  const app = await getApp(id);
  return app ? bundleHash(app.bundle) : undefined;
}
