import { useEffect, useState } from "react";
import { SkeletonWait } from "../components/SkeletonReveal";
import { useLocation, useNavigate, useParams } from "react-router";
import { getApp, listApps, type AppSummary } from "../lib/apps";
import {
  CloudError,
  cloudBundleInfo,
  fetchCloudBundle,
  latestCloudBundle,
  liveWorkerStartPath,
} from "../lib/cloud";
import { findOrCreateLiveFile } from "../lib/live-files";
import { CLOUD, parseLiveWorkerId } from "../lib/live-workers/model";
import { loadHosts } from "../lib/live-workers/saved-hosts";
import { pressedInAlto } from "../lib/first-open";
import { launchLinks } from "../lib/sandbox";
import { parseDid } from "../lib/swbn/identity";
import { fromDidFeeds } from "../lib/app-source";
import { movedApp } from "../lib/did-moves";
import { compareReleases } from "../lib/swbn/release";
import { checkUpdateUrl, fetchPublished } from "../lib/swbn/updates";
import { relaunchTab } from "../lib/tabs";
import { installCloudBuild } from "../lib/updates";
import { appHash, installFrom } from "../lib/hosted";
import { offered, offeredWith } from "../lib/offered";
import { bundleUrl } from "../lib/bundle-url";
import { backendApp, callByDid, noteShellJoin, shareCall } from "../lib/backend";
import { copyOf } from "../../app-moves";
import { isTeamOnly } from "../../team-apps";
import { signIn } from "../lib/sign-in";
import { Button } from "../components/Button";
import { useArmed } from "../components/useArmed";
import { appUrl, cleanAppPath } from "../lib/app-url";
import { BUNDLE_HASH } from "../lib/swbn/integrity";
import { pageWait, shareOpen } from "../components/looks";

// A share link: /a/<app DID>/<LiveWorker id>?h=<bundle hash>#k=<invite key>
//
// Joining is the person's yes, asked here and joined by the shell (never by the app, which the cloud refuses): then
// the app opens on it, and its own join with the link's key (liveWorkers.launched()) is answered as done
// (backend.ts noteShellJoin). Opening it runs it: the LiveWorker becomes a live file
// in Recent, or the one this device already has, and opens in a tab. No
// install step. `h` names the build to fetch when this device has no copy
// of the app; it is a hint, never a requirement, and the newest build the
// cloud holds wins when it is higher. Whatever the bundle's source, it is
// verified like any app (signature, the DID's keys, label, alto.did), and
// the sandbox never runs a version older than one its origin ran.
//
// An app link, /a/<app DID>, opens the app on this device's file for it (made on first open); with #/<page>, on that
// page of the app (its own hash route: /a/<gallery's DID>#/what-is-alto opens the examples gallery's What is Alto page).

type Allowed = (did: string) => Promise<void>;

/**
 * The app by its DID (app-source.ts fromDidFeeds): the highest build its document's AltoUpdates feeds list, the next
 * feed's when one's can't be got, read by range from its URL where it can be (src/lib/hosted.ts), else downloaded
 * straight from its host (which must send CORS).
 */
function fromFeed(did: string, link: string, allowed: Allowed): Promise<AppSummary | undefined> {
  return fromDidFeeds(did, (best) => {
    const bundleUrl = checkUpdateUrl(best.src);
    return linkedApp(did, best.src, best.hash, link, allowed, async () => {
      if (typeof bundleUrl === "string") throw new Error(bundleUrl);
      const b = await fetchPublished(bundleUrl, "bundle");
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    });
  });
}

/**
 * A link's app from `url` (installFrom: by range, else downloaded by `download`), checked as the build `hash` names and
 * run under `did`. Undefined when it couldn't be got there; a bundle that isn't the app the link names is an error.
 */
async function linkedApp(did: string, url: string, hash: string | undefined, link: string, allowed: Allowed, download: () => Promise<ArrayBuffer>): Promise<AppSummary | undefined> {
  let failed: unknown;
  try {
    return await installFrom(url, {
      allowed,
      did,
      hash,
      source: { kind: "url", value: link },
      fallBack: true,
      fromLink: true,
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
 * or the publisher's feed, cached out of sight (its file goes to Recent). `allowed`: whether the link may bring it
 * (offered.ts): `offered` for one that names the app alone or a file nobody owns, `offeredWith` its file, `alreadyOffered`
 * once a host said the file is this person's.
 */
export async function appForLink(linked: string, linkedHint: string | undefined, link: string, allowed: (did: string) => Promise<void>): Promise<Pick<AppSummary, "id" | "bundleId" | "name">> {
  // A link to an app's old DID (from before a move: did-moves.ts) opens the app as it moved; its hint names an old build.
  const did = (await movedApp(linked)).did;
  const hint = did === linked ? linkedHint : undefined;
  let app: Pick<AppSummary, "id" | "bundleId" | "name"> | undefined = (await listApps()).find((a) => a.bundleId === did);
  // The newest build the cloud holds beats an older hint (links outlive builds). One signed as the DID this copy is still
  // to move to isn't its to run: the move brings it (did-moves.ts).
  const newest = await latestCloudBundle(did);
  const latest = newest?.did && newest.did !== did ? undefined : newest;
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
      ? await linkedApp(did, bundleUrl(did, best), best, link, allowed, () => fetchCloudBundle(did, best))
      : undefined;
    // Checked as its sandbox checks it (installBundle). Cached, not on Home: the live file below goes to Recent.
    app = cloud ?? (await fromFeed(did, link, allowed));
    if (!app) throw new Error("The app for this link can't be found.");
  }
  return app;
}

/** This device's file for LiveWorker `id` that a link or an invite named, of its app: the one it has, or one made now. In one step: two at once make one. */
export const fileForLink = (app: Pick<AppSummary, "id" | "bundleId" | "name">, id: string) =>
  findOrCreateLiveFile(app, (files) => files.find((g) => g.kind === "cloud" && g.actor === id), { kind: "cloud", actor: id, from: "link" });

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
  const [{ key, link }] = useState(() => {
    return {
      key: /^#k=([A-Za-z0-9_-]{16,64})$/.exec(window.location.hash)?.[1],
      link: window.location.href,
    };
  });

  useEffect(() => {
    let dead = false;
    (async () => {
      if (!parseDid(did)) throw new Error("This link is broken. Ask for it again.");
      if (hint !== undefined && !BUNDLE_HASH.test(hint)) throw new Error("This link is broken. Ask for it again.");
      if (id && !parseLiveWorkerId(id)) throw new Error("This link is broken. Ask for it again.");
      // A file on a host this Alto isn't signed in to opens only once the person adds the host: that page offers it, and
      // nothing asks the host anything before.
      const host = parseLiveWorkerId(id)?.host;
      if (host && host !== CLOUD && !(await loadHosts()).hosts.some((h) => h.id === host)) return void navigate(`/apps/${encodeURIComponent(id)}`, { replace: true });
      // Asks, then joins by `call`; whether they are in.
      const join = async (name: string, call: () => Promise<unknown>) => {
        if (dead) return false;
        const yes = await new Promise<boolean>((answer) => setAsking({ app: name, answer }));
        setAsking(null);
        if (!yes) {
          void navigate("/", { replace: true });
          return false;
        }
        try {
          await call();
        } catch (e) {
          if (!(e instanceof CloudError && e.code === "signed-out")) throw e;
          setSignedOut(true);
          return false;
        }
        return true;
      };
      // An app for the team alone comes only with a file that is theirs, so they join that first, by the app's DID.
      const first = !!key && !!id && isTeamOnly(did) && !copyOf(await listApps(), did);
      if (first && !(await join("its app", () => callByDid(did, id, "_join", { key })))) return;
      const app = await appForLink(did, hint, link, id ? offeredWith(id) : offered);
      if (key && id) {
        if (!first && !(await join(app.name ?? "this app", async () => shareCall(backendApp((await getApp(app.id))!), id, "_join", "POST", { key })))) return;
        noteShellJoin(id, key);
        await pressedInAlto(app.id);
      }
      // Found or made in one step: this effect runs twice in development, and two at once made two files of one link.
      const liveFile = id
        ? await fileForLink(app, id)
        : await findOrCreateLiveFile(app, (files) => files[0], { from: "link" });
      if (dead) return;
      launchLinks.set(liveFile.id, link);
      if (fromAddress?.address && !key) {
        // A file's address: its tab, open already (a reload, a copied link on this device) or new, goes to the page.
        const page = fromAddress.page;
        return void navigate(page && page !== "/" ? appUrl(liveFile.id, page) : `/apps/${liveFile.id}`, { replace: true });
      }
      relaunchTab(liveFile.id, key && id ? liveWorkerStartPath(id, key) : undefined);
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
      <div className={shareOpen} role="alert">
        <h2>Sign in to join this file</h2>
        <p>Someone shared it with you through Alto.</p>
        <button type="button" onClick={() => signIn()}>
          Sign in
        </button>
      </div>
    );
  }
  if (asking) {
    return (
      <div className={shareOpen} role="dialog" aria-labelledby="share-open-ask">
        <h2 id="share-open-ask">Join this shared file?</h2>
        <p>It opens in {asking.app}, and you get the role its link gives. People on the file will see your name, handle and picture. Only join links from people you know.</p>
        <div className="flex gap-2 mt-1">
          <Button className="secondary" onClick={() => asking.answer(false)}>
            Not now
          </Button>
          <Button disabled={!armed} onClick={() => asking.answer(true)}>
            Join
          </Button>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className={shareOpen} role="alert">
        <h2>Can't open this link</h2>
        <p>{error}</p>
      </div>
    );
  }
  return (
    <SkeletonWait label="Opening the link" className={pageWait} />
  );
}
