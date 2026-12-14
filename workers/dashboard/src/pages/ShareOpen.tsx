import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { getApp, listApps, type AppSummary } from "../lib/apps";
import {
  CloudError,
  cloudBundleInfo,
  dataStartPath,
  fetchCloudBundle,
  FILE_LINK_DATA,
  latestCloudBundle,
  liveWorkerStartPath,
  LINK_ID,
} from "../lib/cloud";
import { findOrCreateLiveFile } from "../lib/live-files";
import { parseLiveWorkerId } from "../lib/live-workers/model";
import { launchLinks } from "../lib/sandbox";
import { parseDid, updateFeedsFromDidDocument } from "../lib/swbn/identity";
import { browserDidFetch } from "../lib/swbn/did-fetch";
import { compareReleases } from "../lib/swbn/release";
import { checkUpdateUrl, fetchPublished, parseUpdateManifest, pickUpdate } from "../lib/swbn/updates";
import { closeTab, getTabs, setStartPath } from "../lib/tabs";
import { installCloudBuild } from "../lib/updates";
import { appHash, installFrom } from "../lib/hosted";
import { bundleUrl } from "../lib/bundle-url";
import { backendApp, noteShellJoin, shareCall } from "../lib/backend";
import { signIn } from "../lib/cloud";
import { useArmed } from "../components/useArmed";
import { cleanAppPath } from "../lib/app-url";

// A share link: /a/<app DID>/<LiveWorker id>?h=<bundle hash>#k=<invite key>
//
// Joining is the person's yes, asked here and joined by the shell (never by the app, which the cloud refuses): then
// the app opens on it, and its own join with the link's key (liveWorkers.launched()) is answered as done
// (backend.ts noteShellJoin). Opening it runs it: the LiveWorker becomes a live file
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
//
// An app link, /a/<app DID>, opens the app on this device's file for it (made on first open); with #/<page>, on that
// page of the app (its own hash route: /a/<gallery's DID>#/agents opens the examples gallery's Agents page).

/**
 * The DID document's AppOSUpdates feeds, and the highest build they list: read by range from its URL where it can be
 * (src/lib/hosted.ts), else downloaded straight from its host (which must send CORS).
 */
async function fromFeed(did: string, link: string): Promise<AppSummary | undefined> {
  const res = await browserDidFetch(`/__appos/did?id=${encodeURIComponent(did)}`).catch(() => undefined);
  if (!res?.ok) return undefined;
  for (const feed of updateFeedsFromDidDocument(await res.json(), did)) {
    const feedUrl = checkUpdateUrl(feed);
    if (typeof feedUrl === "string") continue;
    const m = await fetchPublished(feedUrl, "manifest").catch(() => undefined);
    if (!m) continue;
    const best = pickUpdate(parseUpdateManifest(JSON.parse(new TextDecoder().decode(m)), feed), undefined);
    if (!best) continue;
    const bundleUrl = checkUpdateUrl(best.src);
    const got = await linkedApp(did, best.src, best.hash, link, async () => {
      if (typeof bundleUrl === "string") throw new Error(bundleUrl);
      const b = await fetchPublished(bundleUrl, "bundle");
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    });
    if (got) return got;
  }
  return undefined;
}

/**
 * A link's app from `url` (installFrom: by range, else downloaded by `download`), checked as the build `hash` names and
 * run under `did`. Undefined when it couldn't be got there; a bundle that isn't the app the link names is an error.
 */
async function linkedApp(did: string, url: string, hash: string | undefined, link: string, download: () => Promise<ArrayBuffer>): Promise<AppSummary | undefined> {
  let failed: unknown;
  try {
    return await installFrom(url, {
      did,
      hash,
      source: { kind: "url", value: link },
      fallBack: true,
      download: () => download().catch((e: unknown) => ((failed = e), Promise.reject(e))),
    });
  } catch (e) {
    // A copy that isn't the build its hash names is an error, not a reason to look elsewhere.
    if (failed === e && !(e instanceof CloudError && e.code === "bad-hash")) return undefined;
    throw e;
  }
}

/**
 * The app a link names, ready to run: the copy on this device (updated first
 * when the cloud holds a newer build), else a verified bundle from the cloud
 * or the publisher's feed, cached out of sight (its file goes to Recent).
 */
export async function appForLink(did: string, hint: string | undefined, link: string): Promise<Pick<AppSummary, "id" | "bundleId" | "name">> {
  let app: Pick<AppSummary, "id" | "bundleId" | "name"> | undefined = (await listApps()).find((a) => a.bundleId === did);
  // The newest build the cloud holds beats an older hint (links outlive builds).
  const latest = await latestCloudBundle(did);
  if (app) {
    // One origin, one active version: another build only if it is newer.
    const installed = (await getApp(app.id))!;
    const have = { version: installed.version ?? "0", build: installed.build };
    for (const h of [latest?.hash, hint]) {
      if (!h || h === (await appHash(installed))) continue;
      const info = h === latest?.hash ? latest : await cloudBundleInfo(did, h);
      if (info && compareReleases(info, have) > 0) {
        // Read by range from the cloud's copy, stored copy or not.
        await installCloudBuild(installed.id, h);
        break;
      }
    }
  } else {
    const best =
      latest && hint && latest.hash !== hint
        ? compareReleases(latest, (await cloudBundleInfo(did, hint)) ?? { version: "0" }) > 0
          ? latest.hash
          : hint
        : (hint ?? latest?.hash);
    // The cloud's copy, read by range: nothing downloaded. Downloaded whole only when that read fails.
    const cloud = best
      ? await linkedApp(did, bundleUrl(did, best), best, link, () => fetchCloudBundle(did, best))
      : undefined;
    // Checked as its sandbox checks it (installBundle). Cached, not on Home: the live file below goes to Recent.
    app = cloud ?? (await fromFeed(did, link));
    if (!app) throw new Error("This app could not be found: the link's build is not in the appOS cloud and its publisher lists none.");
  }
  return app;
}

export function ShareOpen() {
  // The router has decoded the segment already; a second decode would throw on a stray '%'.
  const { did = "", id = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  // A share link's question: join the file, as the app it opens in. `answer` says yes or no.
  const [asking, setAsking] = useState<{ app: string; answer: (yes: boolean) => void } | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const armed = useArmed();

  const hint = new URLSearchParams(location.search).get("h") ?? undefined;
  // From a file's own address (PathOpen): the app's page it named, if any.
  const [fromAddress] = useState(() => {
    const state = location.state as { address?: true; page?: string } | null;
    if (state || id || !window.location.hash.startsWith("#/")) return state;
    // An app link's page: the app's own hash route.
    const page = cleanAppPath(`/${window.location.hash}`);
    return page ? { address: true as const, page } : null;
  });
  // Back from sign-in, main.tsx has already put back the #k the redirect dropped.
  const [{ key, data, link }] = useState(() => {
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
      // A file link's id is its name; any other id is a LiveWorker's (a share link, or a link for someone who holds
      // a role), on the cloud or another host.
      const fileLink = data && id ? id : undefined;
      if (fileLink && !LINK_ID.test(fileLink)) throw new Error("This link's id is malformed.");
      if (!fileLink && id && !parseLiveWorkerId(id)) throw new Error("This link doesn't name a shared file.");
      const app = await appForLink(did, hint, link);
      if (key && id && !fileLink) {
        if (dead) return;
        const yes = await new Promise<boolean>((answer) => setAsking({ app: app.name ?? "this app", answer }));
        setAsking(null);
        if (!yes) return void navigate("/", { replace: true });
        try {
          await shareCall(backendApp((await getApp(app.id))!), id, "_join", "POST", { key });
        } catch (e) {
          if (e instanceof CloudError && e.code === "signed-out") return void setSignedOut(true);
          throw e;
        }
        noteShellJoin(id, key);
      }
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
      if (fromAddress?.address && !key) {
        // A file's address: its open tab (a reload, a copied link on this device) stays and goes to the page; else the
        // new tab starts on it.
        const page = fromAddress.page;
        if (getTabs().includes(liveFile.id)) return void navigate(`/apps/${liveFile.id}${page && page !== "/" ? page : ""}`, { replace: true });
        if (page) setStartPath(liveFile.id, page);
        return void navigate(`/apps/${liveFile.id}`, { replace: true });
      }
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

  if (signedOut) {
    return (
      <div className="share-open" role="alert">
        <h2>Sign in to join this file</h2>
        <p>Someone shared it with you through appOS.</p>
        <button type="button" onClick={() => signIn()}>
          Sign in
        </button>
      </div>
    );
  }
  if (asking) {
    return (
      <div className="share-open" role="dialog" aria-labelledby="share-open-ask">
        <h2 id="share-open-ask">Join this shared file?</h2>
        <p>It opens in {asking.app}, and you get the role its link gives. Only join links from people you know.</p>
        <button type="button" disabled={!armed} onClick={() => asking.answer(true)}>
          Join
        </button>{" "}
        <button type="button" onClick={() => asking.answer(false)}>
          Not now
        </button>
      </div>
    );
  }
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
