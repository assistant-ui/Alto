import { missed, useOpeningRetry } from "../files/opening/retry";
import { useEffect, useState } from "react";
import { SkeletonWait } from "../components/skeleton-reveal";
import { useLocation, useNavigate, useParams } from "react-router";
import { getApp, listApps } from "../apps/records/store";
import { openedHere } from "../apps/install/opened";
import type { AppSummary } from "../apps/records/model";
import { CloudError } from "../platform/cloud/request";
import { noAnswer } from "../platform/cloud/refusal";
import { loadAccount } from "../account/session";
import { findOrCreateLiveFile } from "../files/livefile/create";
import { CLOUD, parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { loadHosts } from "../runtime/live-workers/saved-hosts";
import { pressedInAlto } from "../runtime/permissions/first-open";
import { launchLinks } from "../files/sharing/open-share";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { fromDidFeeds } from "../apps/install/app-source";
import { movedApp } from "../apps/moves/did-moves";
import { compareReleases } from "../../../../packages/app-bundle/src/swbn/release";
import { checkUpdateUrl, fetchPublished } from "../../../../packages/app-bundle/src/swbn/updates";
import { relaunchTab } from "../shell/tabs/tabs";
import { installCloudBuild } from "../apps/updates/other-builds";
import { installBuild } from "../apps/install/install-hosted";
import { offered, offeredWith } from "../apps/install/offered";
import { bundleUrl } from "../../../../packages/protocol/src/bundle-url";
import { askLink, joinByLink, noteShellJoin, type LinkGives } from "../runtime/live-workers/sharing";
import { copyOf } from "../../app-moves";
import { isTeamOnly } from "../../team-apps";
import { signIn } from "../account/sign-in/sign-in";
import { Name } from "../components/file-name";
import { Button } from "../components/button";
import { useArmed } from "../components/use-armed";
import { Avatar } from "../components/avatar";
import { quotedName, shownName } from "../../../../packages/protocol/src/shown-name";
import { appUrl, cleanAppPath } from "../shell/tabs/navigation/location";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";
import { pageWait, shareOpen } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { liveWorkerStartPath } from "../files/sharing/links";
import { cloudBundleInfo, fetchCloudBundle, latestCloudBundle, latestCloudBundleOrThrow } from "../apps/install/cloud-bundles";
import { appHash } from "../apps/bundles/bytes";

// A share link: /a/<app DID>/<LiveWorker id>?h=<bundle hash>#k=<invite key>
//
// The person is told what the link gives before they join: the file's name, its owner and their role (askLink). Only
// someone signed in who holds a link that works hears it; signed out, the page names the app alone.
// Joining is the person's yes, asked here and joined by the shell (never by the app, which the cloud refuses): then
// the app opens on it, and its own join with the link's key (liveWorkers.launched()) is answered as done
// (noteShellJoin). Opening it runs it: the LiveWorker becomes a live file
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

/** How long the cloud's word on an address (PathOpen) stands for its newest build: the open it was asked for, not one a restored tab makes later. */
const JUST_NOW_MS = 60_000;

/**
 * The app by its DID (fromDidFeeds): the highest build its document's AltoUpdates feeds list, the next
 * feed's when one's can't be got, read by range from its URL where it can be, else downloaded
 * straight from its host (which must send CORS).
 */
function fromFeed(did: string, link: string, allowed: Allowed): Promise<AppSummary | undefined> {
  return fromDidFeeds(did, (best) => {
    const bundleUrl = checkUpdateUrl(best.src);
    return linkedApp(did, best, link, allowed, async () => {
      if (typeof bundleUrl === "string") throw new Error(bundleUrl);
      const b = await fetchPublished(bundleUrl, "bundle");
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    });
  });
}

/**
 * A link's app from `build` (installBuild: by range, else downloaded by `download`), checked as the build its hash names and
 * run under `did`. Undefined when it couldn't be got there; a bundle that isn't the app the link names is an error.
 */
async function linkedApp(did: string, build: { src: string; hash?: string }, link: string, allowed: Allowed, download: () => Promise<ArrayBuffer>): Promise<AppSummary | undefined> {
  let failed: unknown;
  try {
    return await installBuild(build, {
      allowed,
      did,
      source: { kind: "url", value: link },
      fallBack: true,
      opened: "link",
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
 * or the publisher's feed, cached out of sight (its file goes to Recent). `allowed`: whether the link may bring it:
 * `offered` for one that names the app alone or a file nobody owns, `offeredWith` its file, `alreadyOffered`
 * once a host said the file is this person's. `newest`: the hint is no link's word but the cloud's of just now
 * (resolvePath), so it is the newest build it holds, and isn't asked for again.
 */
export async function appForLink(linked: string, linkedHint: string | undefined, link: string, allowed: (did: string) => Promise<void>, newest = false): Promise<Pick<AppSummary, "id" | "bundleId" | "name">> {
  // A link to an app's old DID (from before a move) opens the app as it moved; its hint names an old build.
  const did = (await movedApp(linked)).did;
  const hint = did === linked ? linkedHint : undefined;
  let app: Pick<AppSummary, "id" | "bundleId" | "name"> | undefined = (await listApps()).find((a) => a.bundleId === did);
  // The newest build the cloud holds beats an older hint (links outlive builds). One signed as the DID this copy is still
  // to move to isn't its to run: the move brings it.
  const ask = async (get = latestCloudBundle) => {
    const held = await get(did);
    return held?.did && held.did !== did ? undefined : held;
  };
  if (app) {
    await openedHere(app.id, "link");
    // One origin, one active version: another build only if it is newer.
    const installed = (await getApp(app.id))!;
    if (newest && hint && hint === (await appHash(installed))) return app;
    const latest = await ask();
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
    const latest = newest && hint ? undefined : await ask();
    const best =
      latest && hint && latest.hash !== hint
        ? compareReleases(latest, (await cloudBundleInfo(did, hint)) ?? { version: "0" }) > 0
          ? latest.hash
          : hint
        : (hint ?? latest?.hash);
    // The cloud's copy, read by range: nothing downloaded. Downloaded whole only when that read fails.
    const cloud = best
      ? await linkedApp(did, { src: bundleUrl(did, best), hash: best }, link, allowed, () => fetchCloudBundle(did, best))
      : undefined;
    // Checked as its sandbox checks it (installBundle). Cached, not on Home: the live file below goes to Recent.
    app = cloud ?? (await fromFeed(did, link, allowed));
    if (!app) {
      // Only the cloud can say there's no build. If it holds one, the download may work next time.
      const there = await ask(latestCloudBundleOrThrow);
      throw there ? new CloudError("unreachable", noAnswer()) : new Error("The app for this link can't be found.");
    }
  }
  return app;
}

/** This device's file for LiveWorker `id` that a link or an invite named, of its app: the one it has, or one made now. In one step: two at once make one. */
export const fileForLink = (app: Pick<AppSummary, "id" | "bundleId" | "name">, id: string) =>
  findOrCreateLiveFile(app, (files) => files.find((g) => g.kind === "cloud" && g.actor === id), { kind: "cloud", actor: id, from: "link" });

export function ShareOpen() {
  const { signInLabel } = useCloudSignIn();
  // The router has decoded the segment already; a second decode would throw on a stray '%'.
  const { did = "", id = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState<{ text: string; signedOut: boolean; again: boolean } | null>(null);
  const { wait, notice } = useOpeningRetry(did + "/" + id);
  const [attempt, setAttempt] = useState(0);
  // A share link's question: join the file, as the app it opens in (none known yet for a team app). `answer` says yes or no.
  const [asking, setAsking] = useState<{ app?: string; gives: LinkGives & { member?: undefined }; answer: (yes: boolean) => void } | null>(null);
  const [signedOut, setSignedOut] = useState<{ app?: string } | null>(null);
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
  // Back from sign-in, the page's start has already put back the #k the redirect dropped.
  const [{ key, link }] = useState(() => {
    return {
      key: /^#k=([A-Za-z0-9_-]{16,64})$/.exec(window.location.hash)?.[1],
      link: window.location.href,
    };
  });

  useEffect(() => {
    let dead = false;
    let joining = false;
    // The cloud's word on this file and its app alone, not on another link's. A clock set back since makes it none.
    const asked = (location.state as { asked?: { app: string; id: string; at: number } } | null)?.asked;
    const age = Date.now() - (asked?.at ?? 0);
    const justNow = asked?.app === did && asked.id === id && age >= 0 && age < JUST_NOW_MS;
    (async () => {
      if (!parseDid(did)) throw new Error("This link is broken. Ask for it again.");
      if (hint !== undefined && !BUNDLE_HASH.test(hint)) throw new Error("This link is broken. Ask for it again.");
      if (id && !parseLiveWorkerId(id)) throw new Error("This link is broken. Ask for it again.");
      // A file on a host this Alto isn't signed in to opens only once the person adds the host: that page offers it, and
      // nothing asks the host anything before.
      const host = parseLiveWorkerId(id)?.host;
      if (host && host !== CLOUD && !(await loadHosts()).hosts.some((h) => h.id === host)) return void navigate(`/apps/${encodeURIComponent(id)}`, { replace: true });
      // Says what the link gives, asks, then joins; whether they are in. `app`: the app it opens in, once it is known.
      const join = async (key: string, app?: string) => {
        const out = () => (setSignedOut({ app }), false);
        if ((await loadAccount()).status === "signed-out") return out();
        try {
          const gives = await askLink(did, id, key);
          // On it already, and the link gives no more.
          if (gives.member) return true;
          if (dead) return false;
          const yes = await new Promise<boolean>((answer) => setAsking({ app, gives, answer }));
          setAsking(null);
          if (!yes) {
            void navigate("/", { replace: true });
            return false;
          }
          joining = true;
          await joinByLink(did, id, key);
          joining = false;
          return true;
        } catch (e) {
          if (!(e instanceof CloudError && e.code === "signed-out")) throw e;
          return out();
        }
      };
      // An app for the team alone comes only with a file that is theirs, so they join that first, by the app's DID.
      const first = !!key && !!id && isTeamOnly(did) && !copyOf(await listApps(), did);
      if (first && !(await join(key))) return;
      const app = await appForLink(did, hint, link, id ? offeredWith(id) : offered, justNow);
      if (key && id) {
        if (!first && !(await join(key, shownName(app.name ?? "", did)))) return;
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
    })().catch((e: unknown) => {
      if (dead) return;
      if (!joining && missed(e)) return wait(() => setAttempt((n) => n + 1), e.message);
      setError({ text: e instanceof Error ? e.message : String(e), signedOut: e instanceof CloudError && e.code === "signed-out", again: e instanceof CloudError && !e.answered });
    });
    return () => {
      dead = true;
    };
    // The link is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [did, id, hint, attempt]);

  if (signedOut) {
    return (
      <div className={shareOpen} role="alert">
        <h2>Sign in to join this file</h2>
        <p>{signedOut.app ? `It opens in ${signedOut.app}.` : "Someone shared it with you through Alto."}</p>
        <button type="button" onClick={() => signIn()}>
          {signInLabel}
        </button>
      </div>
    );
  }
  if (asking) {
    const { app, gives, answer } = asking;
    const can = gives.role === "editor" ? "You can edit" : "You can view";
    return (
      <div className={shareOpen} role="dialog" aria-labelledby="share-open-ask" aria-describedby="share-open-file">
        <h2 id="share-open-ask">Join this shared file?</h2>
        {/* The file's name is its owner's words: in a frame of its own, cut to a line or two, apart from Alto's. */}
        <div id="share-open-file" className="flex items-center gap-3 w-full max-w-100 min-w-0 py-3 px-4 border border-border rounded-md bg-background text-left">
          <Avatar label={gives.owner.handle ?? "?"} image={gives.owner.image} />
          <span className="grid min-w-0 flex-1">
            <bdi className="text-ui font-book wrap-anywhere line-clamp-2">{gives.name ? <Name>{quotedName(gives.name, 200)}</Name> : "A file"}</bdi>
            {gives.owner.handle && <span className="text-caption text-muted-foreground wrap-anywhere">Owned by @{gives.owner.handle}</span>}
            {app && <span className="text-caption text-muted-foreground wrap-anywhere">Opens in {app}</span>}
          </span>
          <span className="text-ui whitespace-nowrap">{can}</span>
        </div>
        <p>People on the file will see your name, handle and picture. Only join files from people you know.</p>
        <div className="flex gap-2 mt-1">
          <Button className="secondary" onClick={() => answer(false)}>
            Not now
          </Button>
          <Button disabled={!armed} onClick={() => answer(true)}>
            Join
          </Button>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className={shareOpen} role="alert">
        <h2>{error.signedOut ? "Sign in to open this link" : "Can't open this link"}</h2>
        <p>{error.text}</p>
        {error.signedOut ? <Button onClick={() => signIn()}>{signInLabel}</Button> : error.again && <Button onClick={() => (setError(null), setAttempt((n) => n + 1))}>Try again</Button>}
      </div>
    );
  }
  return notice || (
    <SkeletonWait label="Opening the link" className={pageWait} />
  );
}
