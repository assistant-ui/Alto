import { getApp, listApps, onAppsChanged, sandboxTrust, updateApp, type InstalledApp, type VerifiedSummary } from "./apps";
import { authorLine } from "./publisher";
import { asTrust, canOpenCached, PUBLISHER_REQUIRED, type Trust } from "./swbn/identity";
import { backendApp, serveBackend, uploadedBuild, warmBackend } from "./backend";
import { appHash, hasSeed, isHosted, prefetchColdSeed, readHosted, saveHosted, takeSeed } from "./hosted";
import { checkLoadedBuild } from "./loaded-build";
import { hex, sha256, sha256Hex } from "./swbn/digest";
import {
  CloudError,
  createLiveText,
  driveChange,
  loadAccount,
  resolvePath,
  shareLink,
} from "./cloud";
import { signIn } from "./sign-in";
import { CLOUD, parseLiveWorkerId, type Role } from "./live-workers/model";
import { liveWorkerHost } from "./live-workers/hosts";
import { fileAppErrorReport, fileAppPerfReport, fileShellError, noLongerOpens, reportOpenRefusal } from "./error-filing";
import { ackRemoved, getLiveFile, liveFilesOf, peekRemoved, takeRemoved, updateLiveFile, type LiveFile } from "./live-files";
import { DEVICE, hostLabel, moveToHost, newFromDialog, openHomeFile } from "./files";
import { listOwn, loadOwnFiles, ownAt, recentOwn } from "./app-files";
import { createFile, pickFiles } from "./picker";
import { allFiles, closeOpenWebOf, filesChange, liveFileToOpen, mayListFiles } from "./files-app";
import { askOwner } from "./owner-prompts";
import { requestOpenWeb } from "./open-web";
import { requestInstall } from "./app-install";
import { openApp } from "./files";
import { requestStorage } from "./storage";
import { MAX_FILE_BYTES, byteLength, liveFileUrl } from "../livefile/protocol";
import { serveLiveFile } from "../livefile/serve";
import { logFromMessage, markRunning, pushLog } from "./logs";
import { appForLaunch, holdBuild, updateNow } from "./updates";
import { appVisible } from "./pwa";
import { PROVIDER_REFUSALS } from "../../../cloud/connections";
import { askToConnect, askToRaiseLimit, askToSetUpAi, frameAllowFor, grantsOf, isCapability, isProvider, mayAsk, PROVIDERS, refreshAccountGrants, requestPermission } from "./permissions";
import { declares, notDeclared, type Api } from "./swbn/manifest";
import { CapabilityError } from "./capabilities/errors";
import { ADD_PAUSED, addCancelled, mayAct, mayAdd, RATE_LIMITED, SHELL_ACTIONS } from "./shell-actions";
import { ConnectionError, connectionCall, connectionList, loadCloudProvider, removeConnection, requestConnection } from "./connections-account";
import { serveAi } from "./capabilities/ai";
import { identitySummary } from "./swbn/verify";
import { onThemeChanged, theme } from "./theme";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl, hiddenBootFrame, warmSandboxOrigin, type BootErrorData, type BootLoadedData, type SandboxFrameOptions } from "./sandbox-frame";
import type { StoreBoot } from "./store-boot";
import { ask as askKept, askKey, forgetKept, keep, keepKey } from "./kept";
import { bootTarget, runsOn } from "./origins";
import { BOOT_VERSION, ERASE_PATH, KEEP_LABEL } from "../../../sandbox/src/config";
import { SDK_REQUESTS } from "./sdk-requests";
import { serveEmbeds, type EmbedOf, type EmbedShell } from "./embeds";
import { fileToEmbed } from "./embed-file";
import { addShellPart, askToLeave } from "./dbcr";
import { brokerHello, brokerHelloFor, connectHost, hostOffline } from "./dbat";
import { onShellHost } from "../../../../packages/appos/src/dbat";
import { hostSignIn } from "./sign-in-start";

/**
 * Whose an app's device key is here (kept.ts keepKey): the person signed in to appOS, "" on a shell with no one
 * signed in; null while the sign-in can't be read (the page then keeps its own and tells the shell nothing).
 */
async function keyOwner(): Promise<string | null> {
  const a = await loadAccount();
  if (a.status === "signed-in") return a.user.id;
  return a.status === "loading" || (a.status === "unavailable" && a.unreachable) ? null : "";
}

/** Where each live file was opened from, when it was a share link: sign-in comes back there. */
export const launchLinks = new Map<string, string>();

/** Asks the shell's router to open a live file (Layout listens). */
export const OPEN_LIVE_FILE = "appos:open-live-file";
/** Asks the shell to open Settings: detail is the pane to show (Layout listens). */
export const OPEN_SETTINGS = "appos:open-settings";
/** Settings' panes (src/components/Settings.tsx). */
export type SettingsPane = "ai" | "roles" | "connections" | "notifications" | "permissions" | "accounts";
/** Opens Settings, a dialog over the page that is open, at a pane. */
export const openSettings = (pane: SettingsPane = "ai") => void window.dispatchEvent(new CustomEvent(OPEN_SETTINGS, { detail: pane }));
/** Asks the shell for Quick open, its search of apps, drafts, files and places (Layout listens). */
export const OPEN_QUICK = "appos:quick-open";
/** Opens Quick open over the page that is open, as ⌘K does. */
export const openQuickOpen = () => void window.dispatchEvent(new Event(OPEN_QUICK));
/** Asks the shell to show a file's Share sheet: detail { appId, LiveWorker } (Layout listens). */
export const OPEN_SHARE = "appos:open-share";

const NEEDS_GESTURE = "Settings opens only from the person's click or key press in the app, within a few seconds of it.";
const NEEDS_REDIRECT_GESTURE = "A sign-in takes the tab only from the person's click or key press in the app.";
/** How long after the person's click in the app its sign-in may still take the tab (sandbox's tappedAt). */
const TAP_MS = 2 * 60_000;

const NEEDS_SHARE_GESTURE = "The Share sheet opens only from the person's click or key press in the app, within a few seconds of it.";

/**
 * Whether the person just clicked or typed in `iframe`: this page has transient user activation (a click or key press
 * in a frame gives it to every frame above, for a few seconds) and the focus is in that frame, not elsewhere in the
 * shell. A browser without navigator.userActivation goes by the focus alone.
 */
function clickedIn(iframe: HTMLIFrameElement): boolean {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return (activation?.isActive ?? true) && document.activeElement === iframe;
}

/**
 * The requests that are an API appos.apis lists (swbn/manifest.ts APIS), by message: refused at once ("not-declared")
 * for an app whose manifest has appos.apis without it. "ai" and "microphone" are their ports' (appos:ai, appos:voice)
 * and the permission prompt's (requestPermission).
 */
const API_OF: Record<string, Api> = {
  "appos:files-list": "files",
  "appos:files-recent": "files",
  "appos:files-open": "files",
  "appos:files-new": "files",
  "appos:files-open-address": "files",
  "appos:files-all": "files",
  "appos:files-open-in": "files",
  "appos:files-do": "files",
  "appos:files-close-open-web": "files",
  "appos:new-grain": "files",
  "appos:open-grain": "files",
  "appos:share-file": "files",
  "appos:install": "install",
};

/** Throws `refuse(message)` when the app's manifest has appos.apis without `api`. */
function mustDeclare<E extends Error>(app: Pick<InstalledApp, "apis">, api: Api | undefined, refuse: (message: string) => E): void {
  if (api && !declares(app.apis, api)) throw refuse(notDeclared(api));
}

/** How long an app's hello waits for its file to move to a host; the SDK gives the whole hello 20 s. */
const MOVE_WAIT_MS = 10_000;

/** What a read-only frame (a file another app shows, appos.embedFile) may ask its shell: to start, its tokens, and reads. */
const READ_ONLY_ASKS = new Set([
  "appos:hello",
  "appos:removed-done",
  "appos:dbat-broker",
  "appos:dbat-connect",
  "appos:dbat-build",
  "appos:files-list",
  "appos:files-recent",
  "appos:check-update",
]);
const READ_ONLY = "This file is shown inside another app, read-only. Open it to change it.";

/** What the @assistant-ui/appos SDK in an app's frame asks its shell. `embed`: the frame is a page another app shows. */
async function cloudRequest(
  app: InstalledApp,
  liveFile: LiveFile | undefined,
  msg: Record<string, unknown>,
  embed?: EmbedOf,
  loadCurrent?: () => Promise<InstalledApp>,
): Promise<Record<string, unknown>> {
  if (SHELL_ACTIONS.has(String(msg.type)) && !mayAct(app.id)) throw new CloudError("rate-limited", RATE_LIMITED);
  // A file another app shows (appos.embedFile) is read-only: its frame starts and reads, and changes nothing through
  // the shell either (no rename, no share, no new file). Its title is the file's own, so a set-title is let go quietly.
  if (embed?.role === "viewer" && !READ_ONLY_ASKS.has(String(msg.type))) {
    if (msg.type === "appos:set-title") return {};
    throw new CloudError("read-only", READ_ONLY);
  }
  const readCurrent = () => (loadCurrent ? loadCurrent() : getApp(app.id).then((a) => a ?? app));
  if (msg.type === "appos:hello") {
    const preflight = msg.preflight === true;
    // An SDK that says when its app deleted their data (`acks`, then appos:removed-done) keeps them here until it does,
    // so a launch closed before the deletes ran hands them over again. An older SDK's hello takes them.
    const keep = preflight || msg.acks === true;
    const [current, removed] = await Promise.all([readCurrent(), keep ? peekRemoved(app.id) : takeRemoved(app.id)]);
    // Never drain removed files on `<head>` preflight: an app on an older SDK sends its own appos:hello after startup.
    if (preflight && removed.length) return { preflightSkipped: true };
    // A file on this device of an app with LiveWorkers moves to the person's host before the app learns which file it
    // runs (files.ts moveToHost), so the app only ever opens file.actor. No host, or none that answers in time: it
    // stays here for this launch.
    if (liveFile && !embed && liveFile.kind === "local" && !liveFile.actor && !liveFile.live && !liveFile.actors) {
      const actor = await Promise.race([
        moveToHost(current, liveFile.id).catch(() => {
          fileShellError("move-failed", "A file on this device didn't move to a host");
          return undefined;
        }),
        new Promise<undefined>((r) => setTimeout(r, MOVE_WAIT_MS)),
      ]);
      // The rest of this launch (shares, access) sees the file where it is now.
      if (actor) Object.assign(liveFile, { kind: "cloud", actor });
    }
    return {
      did: current.bundleId,
      name: app.name,
      version: current.version ?? "0",
      ...(current.build !== undefined ? { build: current.build } : {}),
      // The file this frame runs, and local live files deleted since the app last ran.
      ...(liveFile
        ? {
            grain: {
              id: liveFile.id,
              kind: liveFile.kind,
              primary: liveFile.primary === true,
              ...(liveFile.actor ? { actor: liveFile.actor } : {}),
              ...(liveFile.actors ? { actors: liveFile.actors } : {}),
              ...(liveFile.title ? { title: liveFile.title } : {}),
            },
          }
        : {}),
      removed,
      // A page another app shows (src/lib/embeds.ts): which app, and what is selected there now.
      // A file's (appos.embedFile) runs as a viewer at most (`role`): @assistant-ui/appos caps its own calls with it too.
      ...(embed ? { embedded: { app: embed.by, ...(embed.role ? { role: embed.role } : {}) }, selection: embed.selection.get() } : {}),
      // DBAT: where this host's broker is (src/lib/dbat.ts), for the app's own token (backend.token()). A file on
      // another host gets its host's broker only when the app first needs it (appos:dbat-broker): looking it up costs
      // that host a request, and most apps never make a direct call.
      ...(onShellHost(liveFile?.actor) && brokerHello() ? { dbat: brokerHello() } : {}),
    };
  }
  if (msg.type === "appos:removed-done") {
    if (Array.isArray(msg.ids)) await ackRemoved(app.id, msg.ids.filter((id): id is string => typeof id === "string"));
    return {};
  }
  // The newest copy: an update may have replaced the bundle since launch.
  const current = await readCurrent();
  mustDeclare(current, API_OF[String(msg.type)], (m) => new CloudError("not-declared", m));
  const did = current.bundleId;
  const here = liveFile?.id ?? app.id;
  // Apps from a URL's server have no bundle, so no build and no cloud backend. An app its host serves has both.
  if (current.remote && msg.type !== "appos:new-grain" && msg.type !== "appos:open-grain" && msg.type !== "appos:set-title") {
    throw new CloudError("unavailable", "Apps from a URL have no appOS cloud backend.");
  }
  switch (msg.type) {
    case "appos:new-grain": {
      // appos.newLiveFile(): the shell's New dialog (host, folder, name) when the app has LiveWorkers and a host to
      // make one on; else a file on this device, as Home's New makes it. Opens in its own tab.
      const at = window.location.pathname;
      const id = await newFromDialog(current);
      if (!id) throw new CloudError("cancelled", "No file was made.");
      const made = (await getLiveFile(id))!;
      // Not over another tab the person went to while it was made: the app gets the file either way.
      if (window.location.pathname === at) window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: made.id }));
      // Not `id`: that names the request its reply answers.
      return { file: made.id, kind: made.kind };
    }
    case "appos:move-file":
      // Builds of Dec 14, 2026 asked for the move the hello now makes (appos.moveLiveFile(), never released): they get
      // where the file is, at once. Remove on Jan 14, 2027, with its line in sdk-requests.ts.
      return liveFile?.actor ? { actor: liveFile.actor } : {};
    case "appos:files-new": {
      // appos.files.create(): the shell's New dialog; only the file the user made reaches the app.
      const kind = typeof msg.kind === "string" ? msg.kind : undefined;
      const actor = await createFile(current, kind ? { kind } : {});
      if (!actor) throw new CloudError("cancelled", "No file was made.");
      return { actor };
    }
    case "appos:open-grain": {
      // appos.openLiveFile(id): another of this app's own files, in its tab, as App info opens it.
      const file = typeof msg.file === "string" ? await getLiveFile(msg.file) : undefined;
      if (!file || file.app !== app.id) throw new CloudError("no-file", "That file is gone.");
      window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: file.id }));
      return {};
    }
    case "appos:files-open": {
      // The shell's picker: only what the user picks or makes there reaches the app.
      const kind = typeof msg.kind === "string" ? msg.kind : undefined;
      const picked = await pickFiles(current, { multiple: msg.multiple === true, ...(kind ? { kind } : {}) });
      if (!picked) throw new CloudError("cancelled", "Nothing was picked.");
      return picked;
    }
    case "appos:files-list":
    case "appos:files-recent":
    case "appos:files-open-address": {
      // appos.files.list(), recent() and open(address): this app's own files the person can reach, what they are and
      // where, never their data, never another app's (src/lib/app-files.ts).
      const own = await loadOwnFiles(current);
      if (msg.type === "appos:files-list") return { files: listOwn(own, typeof msg.folder === "string" ? msg.folder : undefined) };
      if (msg.type === "appos:files-recent") return { files: recentOwn(own, msg.limit) };
      const file = ownAt(own, msg.address);
      // Another app's, one they can't reach, or nothing: the same answer.
      if (!file) throw new CloudError("no-file", "None of this app's files you can open is at that address.");
      window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: await openHomeFile(file) }));
      return {};
    }
    case "appos:open-web": {
      // appos.requestOpenWeb(): appOS's own prompt opens this frame's file to the open web.
      const actor = liveFile?.actor;
      if (!actor || parseLiveWorkerId(actor)?.host !== "cloud") throw new CloudError("bad-request", "Only files in the appOS cloud open to the web.");
      const title = (await getLiveFile(liveFile.id))?.title || current.name;
      return { ...(await requestOpenWeb(current, actor, title)) };
    }
    case "appos:install": {
      // appos.install(bundle): appOS's own prompt, then the app installs and opens in a tab (src/lib/app-install.ts).
      const installed = await requestInstall(current, msg.bundle);
      window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: await openApp(installed.id) }));
      return { app: { name: installed.name, did: installed.bundleId } };
    }
    case "appos:storage": {
      // appos.requestStorage(bytes): more room for this frame's file's blobs, within what its host gives, once its owner
      // allows it in appOS's own prompt.
      const actor = liveFile?.actor;
      if (!actor) throw new CloudError("no-file", "This page runs no file to give room to.");
      const title = (await getLiveFile(liveFile.id))?.title || current.name;
      return { ...(await requestStorage(current, actor, title, msg.bytes)) };
    }
    case "appos:files-close-open-web": {
      // The Files app only: closes a file it listed (appos.files.all(), openWeb) to the web.
      if (!mayListFiles(did)) throw new CloudError("forbidden", "Only the Files app closes other apps' files.");
      if (typeof msg.key !== "string" || !(await closeOpenWebOf(msg.key))) throw new CloudError("no-file", "That file is gone.");
      return {};
    }
    case "appos:files-do": {
      // The Files app only: rename, move, delete, share, fork and Trash, and its hosts' folders (src/lib/files-app.ts).
      if (!mayListFiles(did)) throw new CloudError("forbidden", "Only the Files app changes other apps' files.");
      return filesChange(did, msg, {
        erase: eraseAppData,
        share: (appId, liveWorker, title) => window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId, liveWorker, title } })),
        open: (id) => window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id })),
        askFork: (fork, fileName) => askOwner({ appName: fork.name, icon: fork.icon, appKey: fork.key, publisher: authorLine(fork), fileName, fork: true }),
      });
    }
    case "appos:files-all":
    case "appos:files-open-in": {
      // The Files app only: every file's place, never its data (src/lib/files-app.ts).
      if (!mayListFiles(did)) throw new CloudError("forbidden", "Only the Files app lists every file.");
      if (msg.type === "appos:files-all") return { ...(await allFiles(did)) };
      const id = typeof msg.key === "string" ? await liveFileToOpen(msg.key) : undefined;
      if (!id) throw new CloudError("no-file", "That file is gone.");
      window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
      return {};
    }
    case "appos:set-title": {
      // The app names the file it runs, as a document names itself.
      const title = typeof msg.title === "string" ? msg.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
      if (liveFile && title) await updateLiveFile(liveFile.id, { title });
      // A cloud file its user owns: its name in their files too, until they rename it (workers/cloud/drive.ts). Anyone else's: no-file.
      if (liveFile?.actor && title && parseLiveWorkerId(liveFile.actor)?.host === "cloud") {
        await driveChange({ op: "rename", auto: true, app: did, id: liveFile.actor, name: title.replace(/[/\\]/g, "-") }).catch(() => {});
      }
      return {};
    }
    case "appos:share-link": {
      // appos.share() before SDK 0.0.24 made its own link (the cloud's _invite) and asked for its URL here; 0.0.24's opens
      // the Share sheet. An app frame's _invite is refused now and opens the Share sheet (backend.ts shareCallOf), so
      // nothing reaches this but a key an app already had. It goes once no build older than 0.0.24 runs.
      const liveWorker = typeof msg.actor === "string" ? msg.actor : "";
      const key = typeof msg.key === "string" ? msg.key : "";
      if (!parseLiveWorkerId(liveWorker) || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
        throw new CloudError("bad-request", "share-link needs a LiveWorker id and its key.");
      }
      return { url: shareLink(did, liveWorker, await appHash(current), key) };
    }
    case "appos:share-sheet": {
      // appos.share(id): the shell's one Share sheet for the file, the same for every app.
      const liveWorker = typeof msg.actor === "string" ? msg.actor : "";
      if (parseLiveWorkerId(liveWorker)?.host !== "cloud") throw new CloudError("bad-request", "Only files in the appOS cloud are shared here.");
      // Only a file of this app's: the one it runs, or another of its files the person has.
      const own = liveFile?.actor === liveWorker || !!liveFile?.actors?.includes(liveWorker) || (await liveFilesOf(app.id)).some((g) => g.actor === liveWorker);
      if (!own) throw new CloudError("no-file", "That isn't one of this app's files.");
      window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId: app.id, liveWorker } }));
      return {};
    }
    case "appos:share-file": {
      // Moves this file to the cloud as a live file: no owner, the link is
      // the key. Already live: its link.
      if (!liveFile) throw new CloudError("no-file", "This app runs no file to share.");
      const fileId = liveFile.id;
      // One share of a file at a time, in every window of the shell: a second asks after the first made its cloud
      // file, and gets that one's link, not a second cloud copy that edits apart from it.
      const once = <T>(fn: () => Promise<T>): Promise<T> => (navigator.locks ? navigator.locks.request(`appos:share-file:${fileId}`, fn) : fn());
      return once(async () => {
        const now = await getLiveFile(fileId);
        if (!now) throw new CloudError("no-file", "This file is gone.");
        if (now.kind === "cloud") throw new CloudError("bad-request", "Shared live files share with appos.share().");
        if (now.live) return { url: liveFileUrl(location.origin, now.live.id, now.live.key), created: false };
        const data = typeof msg.data === "string" ? msg.data : undefined;
        if (data === undefined) throw new CloudError("bad-request", "share-file needs the file's data as text.");
        if (byteLength(data) > MAX_FILE_BYTES) throw new CloudError("too-big", `Shared files are capped at ${MAX_FILE_BYTES / 1024} KB.`);
        const live = await createLiveText(did, data, await appHash(current));
        await updateLiveFile(now.id, { live });
        return { url: liveFileUrl(location.origin, live.id, live.key), created: true };
      });
    }
    case "appos:sign-in":
      // Only from the signed-out state: a frame can't bounce a signed-in user away.
      if ((await loadAccount()).status === "signed-out") signIn(launchLinks.get(here) ?? `/apps/${here}`);
      return {};
    case "appos:check-update": {
      // The app asks for its newest build now (appos.checkForUpdate): its feed, applied at once (updates.ts updateNow).
      const result = await updateNow(app.id);
      return { ...result };
    }
    case "appos:dbat-broker": {
      // An app's own call to a file on another host, or to its server: that host's broker, framed here the first time.
      const dbat = await brokerHelloFor(callActor(msg.to, liveFile?.actor));
      return dbat ? { dbat } : {};
    }
    case "appos:dbat-connect":
      // An app whose target's host refused its token (login_required, consent_required): "Connect <host>", then its
      // broker again. Only the shell's question and the host's own page: the app learns only whether to ask again.
      {
        const actor = callActor(msg.to, liveFile?.actor);
        const connected = await connectHost(actor);
        // Out of reach for no reason the person can fix here: the app shows its plain offline state, not a sheet.
        return connected ? { connected } : { connected, ...((await hostOffline(actor)) ? { offline: true } : {}) };
      }
    case "appos:dbat-build":
      // The build the app's own calls to a host name, held by that host first. Only that: the calls themselves go from
      // the app's origin with its own token, never through here.
      {
        // A file on another host: that host holds the build (host-client.ts), not the cloud.
        const named = parseLiveWorkerId(callActor(msg.to, liveFile?.actor))?.host;
        const other = named && named !== CLOUD ? liveWorkerHost(named) : undefined;
        if (other?.holdBuild) return { hash: await other.holdBuild(backendApp(current), msg.again === true) };
        return { hash: await uploadedBuild(backendApp(current), msg.again === true) };
      }
  }
  throw new CloudError("unknown", "Unknown request.");
}


/**
 * The origin an app runs on. Production uses `<key>.<sandbox-domain>`: set
 * VITE_APPOS_SANDBOX_ORIGIN="https://{key}.apps.auiusercontent.com".
 * On localhost each app gets `<key>.localhost:10032`. Any other host has no
 * wildcard name for apps, and the sandbox runs no app on a host without one
 * (APP_HOST_SUFFIXES in workers/sandbox/src/config.ts): the origin built there
 * names no app, and launch refuses it (NO_APP_HOST).
 * VITE_APPOS_SANDBOX_PORT moves the dev sandbox to another port.
 */
export function sandboxOrigin(key: string): string {
  const template = import.meta.env.VITE_APPOS_SANDBOX_ORIGIN as
    | string
    | undefined;
  if (template) return template.replace("{key}", key);
  const port = (import.meta.env.VITE_APPOS_SANDBOX_PORT as string | undefined) || "10032";
  const { protocol, hostname } = location;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return `http://${key}.localhost:${port}`;
  }
  return `${protocol}//${hostname}:${port}`;
}

/** Why apps can't run from this page's host, or undefined when they can (see sandboxOrigin). */
const NO_APP_HOST =
  !import.meta.env.VITE_APPOS_SANDBOX_ORIGIN && location.hostname !== "localhost" && location.hostname !== "127.0.0.1"
    ? `Apps can't run from ${location.hostname}: open appOS on localhost, or build it with VITE_APPOS_SANDBOX_ORIGIN.`
    : undefined;

/**
 * Warm the sandbox's shared connection on the keep origin, which names no app. Installed apps' origins
 * aren't looked up ahead of an open, since each lookup would tell the sandbox zone's DNS a salted label the person
 * isn't loading (AUI-856).
 */
export function warmSandbox(): void {
  if (!NO_APP_HOST) warmSandboxOrigin(sandboxOrigin(KEEP_LABEL));
}

/** Each app's frames launch() runs in this page, by app id. */
const appFrames = new Map<string, Set<HTMLIFrameElement>>();

/** Ends the app's running frames in this page: each goes to about:blank, so its pagehide runs and nothing writes after. */
async function stopFrames(appId: string): Promise<void> {
  await Promise.all(
    [...(appFrames.get(appId) ?? [])].map(
      (iframe) =>
        new Promise<void>((done) => {
          const timer = setTimeout(done, 2000);
          iframe.addEventListener("load", () => (clearTimeout(timer), done()), { once: true });
          iframe.src = "about:blank";
        }),
    ),
  );
}

/**
 * Erases what an app's origin stores (its local data and the sandbox's copy
 * of the bundle), in a hidden boot page. For deleting an app's last local
 * live file. Its frames open in this page stop first, so a running app can't
 * write its data back after the erase. Resolves once the sandbox says it is done.
 */
async function eraseOrigin(app: Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId">, mark?: (step: EraseMark) => void): Promise<void> {
  mark?.("stop");
  await stopFrames(app.id);
  // The origin the app runs on now, with the salt it was opened with: the sandbox erases only this appOS's copy of the
  // app it names. On its erase page (workers/sandbox/src/erase-page.ts), not its boot page: the service worker never
  // answers that page, so a copy whose worker or boot page is broken still goes.
  const { url } = await bootTarget(app, ERASE_PATH);
  // Its old origin and companion origin may take 25 s (workers/sandbox/src/erase-copy.ts), the origin itself 15 s more.
  // Its error keeps the frame's code ("no-sandbox": no answer in time; else the sandbox's refusal), for the remove's
  // report, and with no answer, the step the page last said it was on ("load": it never started erasing).
  let step = "load";
  const onOther = (data: Record<string, unknown>) => {
    if (data.type === "appos:erase-step" && (data.step === "others" || data.step === "origin")) mark?.((step = data.step));
  };
  mark?.("load");
  await hiddenBootFrame(url, (post) => post({ type: "appos:erase", id: app.bundleId }), ["appos:erased"], { timeoutMs: 60_000, onOther }).done.catch(
    (e: unknown) => {
      throw (e as { code?: unknown } | null)?.code === "no-sandbox" ? Object.assign(e as Error, { step }) : e;
    },
  );
}

/**
 * Where an erase is, for its timing (remove-app.ts): stopping the app's frames and finding its origin, the erase page
 * loading, its old and companion origins going, the origin itself, then what the shell kept for it.
 */
export type EraseMark = "stop" | "load" | "others" | "origin" | "kept";

/**
 * Erases an app origin's data, and forgets what the sandbox held and what the shell kept for it, for live-files.ts.
 * `mark`: called as each step starts.
 */
export async function eraseAppData(app: Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId">, mark?: (step: EraseMark) => void): Promise<void> {
  await eraseOrigin(app, mark);
  mark?.("kept");
  await forgetKept(app.id);
  await updateApp(app.id, { sandbox: undefined });
}

/** True when the origin belongs to this app alone, so what it holds is ours. */
function isPrivateOrigin(origin: string, key: string) {
  return new URL(origin).hostname.split(".")[0] === key;
}

/** How an open reached the app. */
type OpenPath =
  | "direct" // iframe pointed straight at the app; no boot page
  | "boot-cached" // boot page, bundle already in the sandbox
  | "boot-transfer" // boot page, bundle sent over postMessage
  | "boot-range"; // boot page, signed bundle read from its URL (streamed when cold, by range for gaps)

export interface OpenTiming {
  ms: number;
  path: OpenPath;
}

interface LaunchHandlers {
  onError: (message: string, code?: string) => void;
  /** The app's own document has loaded; safe to show the frame. */
  onAppLoaded: (timing: OpenTiming) => void;
  /** The frame must be hidden again (a direct open fell back to booting). */
  onHide: () => void;
  /**
   * The app's page moved (load, pushState, hash change). `step`: a step the shell takes into its own history, with the
   * page's history state, once the shell owns the page's history (appos:own-history). `owned`: whether the page says
   * the shell owns it now (undefined from an older sandbox).
   */
  onLocation?: (path: string, step: { push: boolean; state: unknown; owned?: boolean }) => void;
  /** The app asked for a fresh launch (appos.restart()): a new frame, with the grants as they are now. */
  onRestart?: () => void;
  /** The sandbox verified the app's signature and identity. */
  onIdentity?: (identity: VerifiedSummary) => void;
  /**
   * What the app's backend calls found about the person's access to the file this frame runs: signed out, the
   * sign-in not readable just now, not a member of its LiveWorker, or (null) an answer that clears what the last one
   * found. A refusal from another LiveWorker than the file's says nothing about the file.
   */
  onAccess?: (problem: AccessProblem | null) => void;
}

/** sign-in-required: signed out, and the app's server (its route handlers) answered so: it runs only signed in. */
export type AccessProblem = "signed-out" | "sign-in-required" | "unreachable" | "not-member";

interface LaunchOptions {
  /**
   * The frame is covered while it loads, not hidden, so it paints (AppView's panes): it shows once its page has painted
   * and released its holds (appos.delayShow()). Otherwise at its page's load, as a hidden frame doesn't paint.
   */
  paints?: boolean;
  /** A first Store install can already have boot.html loading in this iframe. */
  early?: StoreBoot;
  /** Land on this path instead of the primary document. */
  startPath?: string;
  /** Remember what the sandbox holds (installed apps only). Default true. */
  persist?: boolean;
  /** The live file (file) this frame runs; the SDK reads it (appos.liveFile()). */
  liveFile?: LiveFile;
  /** The frame is a page another app shows (src/lib/embeds.ts): who, the selection there, and where its height goes. */
  embed?: EmbedOf;
  /** Keeps the hosting tab awake while background work (AI stream, voice capture, prompts/pickers) runs. */
  hold?: () => () => void;
}

/** Show the frame anyway if the app never reports back. */
const REVEAL_TIMEOUT_MS = 8000;
/** After its page's load, how long the frame waits for the page's first paint (appos:painted) before it shows anyway. */
const PAINT_WAIT_MS = 1500;
/** After its page's load, how long holds the page took (appos.delayShow()) keep the frame from showing at most. */
const HOLD_MAX_MS = 5000;
/** Grace window after iframe removal so cross-process `pagehide` writes (`appos:backend`, `appos:live-file`) finish before ports close. */
const PAGEHIDE_FLUSH_MS = 1500;

let openStart: number | undefined;

/** Call when the user asks to open an app; the open is timed from here. */
export function markOpenStart(startTime = performance.now()) {
  openStart = startTime;
  performance.mark("appos:open-start", { startTime });
}

function takeOpenStart() {
  const start = openStart ?? performance.now();
  openStart = undefined;
  return start;
}

/**
 * How appOS shows another app's page in `app`'s frame (embeds.ts): an app installed here, launched in a frame of its
 * own with its grants, on the app's file the person opened last here (none: the page runs without one; never a new
 * one). A file (appos.embedFile) is the cloud's file at its address, for the person here (embed-file.ts), in the app
 * that opens it, as opening the address gets that app (ShareOpen's appForLink); it runs on this device's live file for
 * it, else on one made for this frame alone, kept nowhere: shown in another app, it isn't opened, so it isn't in Recent.
 * A page that didn't show goes to `app`'s log.
 */
function embedShell(app: InstalledApp, hold?: () => () => void): EmbedShell<InstalledApp> {
  const frameIn = async (box: HTMLDivElement, target: InstalledApp, embed: EmbedOf, on: { loaded(on: boolean): void; fail(why: string): void }, opts: { startPath?: string; liveFile?: LiveFile }) => {
    const grants = await grantsOf(target.bundleId);
    const frame = document.createElement("iframe");
    frame.referrerPolicy = "no-referrer";
    frame.title = target.name;
    // Without the clipboard: a shown page can't ask for it, and nothing restarts it.
    frame.allow = frameAllowFor(target.permissions, { ...grants, clipboard: undefined }, target.apis);
    box.append(frame);
    return launch(frame, target, { onError: on.fail, onAppLoaded: () => on.loaded(true), onHide: () => on.loaded(false) }, { ...opts, embed, hold });
  };
  return {
    async find(did) {
      const listed = (await listApps()).find((a) => a.bundleId === did);
      return (listed && (await appForLaunch(listed.id))) ?? null;
    },
    async mount(box, target, path, embed, on) {
      return frameIn(box, target, embed, on, { startPath: path, liveFile: (await liveFilesOf(target.id))[0] });
    },
    async openFile(box, address, embed, on) {
      const file = await fileToEmbed(address, {
        origin: location.origin,
        resolve: resolvePath,
        app: async (did, hash) => {
          const { appForLink } = await import("../pages/ShareOpen");
          const got = await appForLink(did, hash, address);
          return (await appForLaunch(got.id)) ?? null;
        },
      });
      if ("refused" in file) {
        on.refuse(file.refused);
        return () => {};
      }
      const target = file.app;
      const kept = (await liveFilesOf(target.id)).find((g) => g.actor === file.actor);
      const liveFile: LiveFile = kept ?? { id: crypto.randomUUID(), app: target.id, did: target.bundleId, kind: "cloud", actor: file.actor, from: "file", createdAt: Date.now() };
      return frameIn(box, target, embed, on, { liveFile });
    },
    report: (text) => pushLog(app.id, { level: "error", text, time: Date.now() }),
  };
}

/**
 * Opens the app in `iframe`.
 *
 * If the app's private sandbox origin already holds this exact bundle, the
 * iframe goes straight to the app's URL and the service worker serves it.
 * Otherwise it loads the boot page, which skips the bundle transfer when the
 * stored hash matches. Either way the frame stays hidden until the app shows:
 * at its first paint after DOMContentLoaded (with `paints`, a pane), else once
 * its document has loaded. Returns a cleanup function.
 */
export function launch(
  iframe: HTMLIFrameElement,
  app: InstalledApp,
  { onError: shown, onAppLoaded, onHide, onLocation, onRestart, onIdentity, onAccess }: LaunchHandlers,
  { startPath, persist = true, liveFile, embed, early, paints = false, hold }: LaunchOptions = {},
): () => void {
  // Every way this frame can't open the app is a refusal the person didn't choose: shown, and filed under the app.
  const onError = (message: string, code?: string) => {
    reportOpenRefusal(app, code, message, liveFile?.actor);
    shown(message, code);
  };
  // Set once the app is placed (src/lib/origins.ts): an app still on an old label is put on its origin first, where it
  // starts fresh. Until then no message is the app's.
  let origin = "";
  const start = takeOpenStart();
  let disposed = false;
  const abort = new AbortController();
  let path: OpenPath = "boot-cached";
  let revealed = false;
  let hash = app.hash;
  // The build this frame runs is gone from its host (its feed keeps only its newest builds): the app moves to the
  // feed's newest whatever its update setting (an app set to ask or off kept a build that no longer exists, so there is
  // nothing left to ask: its setting holds for the next update), with every check an update makes (updates.ts
  // updateNow), and its frame relaunches there. One move per build: a build moved to that is gone too, or a feed with
  // nothing newer, shows the error instead of booting again. True once it moved.
  const moves = new Map<string | undefined, Promise<boolean>>();
  const moveOn = () => {
    const from = app.bundleHash;
    let move = moves.get(from);
    if (!move) {
      move = isHosted(app) && !app.followsUrl ? updateNow(app.id).then(async (r) => r.status === "updated" && (await getApp(app.id))?.bundleHash !== from, () => false) : Promise.resolve(false);
      moves.set(from, move);
    }
    return move;
  };
  // Data ports (`appos:backend`, `appos:live-file`) drain briefly on unmount so cross-process `pagehide` flushes complete;
  // capability ports (`appos:ai`, `appos:voice`) stop immediately.
  const dataPorts: (() => void)[] = [];
  // A call leaves the set when it ends (`ended`), so a tab kept open doesn't keep every past call.
  const capPorts = new Set<() => void>();
  const capPort = (serve: (ended: () => void) => () => void) => {
    const stop = serve(() => capPorts.delete(stop));
    capPorts.add(stop);
  };
  const stopCapPorts = () => {
    const all = [...capPorts];
    capPorts.clear();
    for (const close of all) close();
  };
  // What the backend calls last found about the person's access (onAccess).
  let problem: AccessProblem | null = null;
  const found = (next: AccessProblem | null) => {
    if (next === problem) return;
    problem = next;
    onAccess?.(next);
  };
  // The person's role in each LiveWorker this frame's calls reached, as the last answer said (null: not on it). The
  // first role heard is no change; a role after none (granted) is, and so is none after anything.
  const roles = new Map<string, Role | null>();
  const heard = (liveWorker: string, heardRole: Role | null) => {
    // A file another app shows hears itself a viewer at most, as the cloud caps its calls (embed.role).
    const role = heardRole && embed?.role ? "viewer" : heardRole;
    const was = roles.get(liveWorker);
    roles.set(liveWorker, role);
    if (role !== was && (role === null || was !== undefined)) iframe.contentWindow?.postMessage({ type: "appos:access", actor: liveWorker, role }, origin);
  };
  let latest: Promise<InstalledApp> | undefined;
  const currentApp = () => (latest ??= getApp(app.id).then((a) => a ?? app));
  const offApps = onAppsChanged(() => (latest = undefined));

  // While the shell checks the build a boot page says it opened (handleBootLoaded): a reveal waits for it.
  let checking = false;
  let revealWhenChecked = false;
  const reveal = () => {
    if (revealed || disposed) return;
    if (checking) {
      revealWhenChecked = true;
      return;
    }
    revealed = true;
    clearTimeout(timer);
    clearTimeout(wait);
    const ms = Math.round(performance.now() - start);
    performance.measure("appos:open", { start, end: performance.now() });
    appVisible(app.bundleId);
    console.info(`[appos] ${app.name} ready in ${ms} ms (${path})`);
    onAppLoaded({ ms, path });
  };
  let timer = setTimeout(reveal, REVEAL_TIMEOUT_MS);
  // With `paints`, the app's page shows once it has painted after DOMContentLoaded (appos:painted, inject.ts) and every
  // hold it took (appos.delayShow()) is released, without waiting on slow subresources at window.load. A page with no
  // paint to report shows PAINT_WAIT_MS after its load; holds last HOLD_MAX_MS from it. A frame out of sight (an
  // inactive tab) doesn't paint, and shows by those waits.
  let appLoaded = false;
  let painted = false;
  let held = false;
  const holds = new Set<string>();
  let wait: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    if (!paints) {
      if (appLoaded) reveal();
      return;
    }
    if (!holds.size && (painted || (appLoaded && held))) reveal();
  };
  /** The build checked out: a reveal it held back happens now. */
  const checked = () => {
    checking = false;
    if (revealWhenChecked) {
      revealWhenChecked = false;
      reveal();
    } else settle();
  };
  /** The frame goes back to loading (a reboot): hidden again if it showed, and the next page's paint and holds count. */
  const hide = () => {
    checking = revealWhenChecked = false;
    appLoaded = painted = held = false;
    holds.clear();
    clearTimeout(wait);
    if (!revealed) return;
    revealed = false;
    onHide();
    timer = setTimeout(reveal, REVEAL_TIMEOUT_MS);
  };
  const onAppLoad = () => {
    appLoaded = true;
    settle();
    if (revealed) return;
    const at = performance.now();
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (!holds.size) return reveal();
      wait = setTimeout(reveal, HOLD_MAX_MS - (performance.now() - at));
    }, PAINT_WAIT_MS);
  };

  let verifyKeys = false;
  interface ColdSeed {
    done?: { start: number; bytes: ArrayBuffer }[];
    abort: AbortController;
  }
  let coldSeed: ColdSeed | undefined;
  // Every boot starts hidden: a reboot (a gone build, revoked keys, a direct open with nothing stored) hides a frame
  // that showed.
  const boot = (recheck = false, bootUrl?: string) => {
    hide();
    verifyKeys = recheck;
    coldSeed?.abort.abort();
    coldSeed = undefined;
    frame.clear();
    path = "boot-cached";
    // On a cold hosted open with no existing Store seed, stream the bundle's startup bytes (and inject local React via
    // supplyReact) on the shell's preconnected CDN socket in parallel with boot.html.
    if (app.bundleUrl && !app.sandbox && !hasSeed(app.bundleHash)) {
      const entry: ColdSeed = { abort: new AbortController() };
      void prefetchColdSeed(app.bundleUrl, entry.abort.signal).then((parts) => {
        entry.done = parts;
      });
      coldSeed = entry;
    }
    if (bootUrl) {
      frame.openBoot(bootUrl);
      return;
    }
    // With the app's key from the salt in its fragment when the app runs on its salted origin (src/lib/origins.ts).
    void bootTarget(app).then(
      ({ url }) => {
        if (disposed) return;
        frame.openBoot(url);
      },
      (error: unknown) => onError(error instanceof Error ? error.message : String(error)),
    );
  };

  // The pages of other apps this frame shows (src/lib/embeds.ts), from its first appos:embed; none for a shown page.
  let embeds: ReturnType<typeof serveEmbeds> | undefined;
  // A shown page hears the selection of the app that shows it as it changes.
  const offSelection = embed?.selection.subscribe(() => frame.post({ type: "appos:selection", selection: embed.selection.get() }));

  /** The boot page's appos:ready: what it should load. */
  let bootGen = 0;
  /** The boot page's BOOT_VERSION, and whether a stale one's refusal was opened again already (handleBootError). */
  let bootVersion = BOOT_VERSION;
  let staleRetried = false;
  const answerReady = async (gen: number) => {
    hash ??= await sha256Hex(app.bundle);
    if (disposed || gen !== bootGen) return;
    if (app.remote) {
      // An app from a URL: the boot page checks the origin is its URL's.
      frame.post({ type: "appos:remote", url: app.remote.url, start: app.remote.start, path: startPath });
    } else if (app.bundleUrl) {
      // An app its host serves (src/lib/hosted.ts): the boot page reads its head (streamed when cold), checks it like an install,
      // and the service worker serves the rest. Pinned to its build (`hash`) unless it follows its URL.
      path = "boot-range";
      const pin = !app.followsUrl && app.bundleHash ? { hash: app.bundleHash } : {};
      // What the shell read as it added the app (or finished streaming while boot.html loaded): the sandbox starts from it.
      let seed = await takeSeed(app.bundleHash);
      if (disposed || gen !== bootGen) return;
      // The shell's stream is used only if it has finished: else boot.html reads the startup bytes itself, at once.
      // Waiting for the stream cost a slow connection up to its whole length (review 776).
      if (coldSeed) {
        seed ??= coldSeed.done;
        coldSeed.abort.abort();
        coldSeed = undefined;
      }
      frame.post(
        {
          type: "appos:load-range",
          url: app.bundleUrl,
          did: app.bundleId,
          ...pin,
          ...(seed && { seed }),
          path: startPath,
          ...(verifyKeys ? { recheck: true } : {}),
          trust: sandboxTrust(app),
        },
        seed?.map((p) => p.bytes) ?? [],
      );
    } else {
      // `bundleHash` pins the build: `hash` is only the label the origin keeps it under, which the app's code can write.
      const bundleHash = await appHash(app);
      if (disposed || gen !== bootGen) return;
      frame.post({ type: "appos:open", hash, bundleHash, path: startPath, ...(verifyKeys ? { recheck: true } : {}), trust: sandboxTrust(app) });
    }
  };

  let stopChecking: (() => void) | undefined;
  const observe = (trust: Trust | undefined, build: string | undefined) => {
    stopChecking?.();
    stopChecking = watchKeys(trust, (next, revoked) => {
      app = { ...app, trust: next };
      const checkedAt = trust?.identity?.verifiedAt;
      if (persist) void updateApp(app.id, { trust: next, ...(revoked && { sandbox: undefined }) }, {
        when: (saved) => saved.hash === build && saved.bundleId === app.bundleId && saved.trust?.identity?.verifiedAt === checkedAt,
      });
      trust = next;
      if (!revoked) return;
      frame.clear("about:blank");
      stopCapPorts();
      for (const close of dataPorts.splice(0)) close();
      boot(true);
    });
  };

  /**
   * The boot page's appos:loaded. Its origin is the app's, whose code can answer in its place (AUI-888): another window
   * of the app's origin can script a fresh boot page, and the origin's records are the app's to write. So the shell
   * keeps nothing the answer says: the build must be the one the shell holds (or, for a bundle that follows its URL,
   * the one the shell reads there itself), and the identity is the shell's own read of the DID (confirmTrust). An
   * answer naming another build is a failed boot: the frame goes.
   */
  const handleBootLoaded = (data: BootLoadedData) => {
    bootGen++;
    verifyKeys = false;
    const loadedApp = app;
    const kept = app.trust;
    // The build the shell asked for: its own hash of what it holds (answerReady), or the one its host was read as.
    const expected = hash ?? app.hash;
    // Not shown until the build checks out (reveal waits on it; no message of the app's ends it). A boot begun since
    // answers for itself.
    const gen = bootGen;
    checking = true;
    void (async () => {
      const bundleHash = loadedApp.remote ? loadedApp.hash : await appHash(loadedApp).catch(() => undefined);
      const url = loadedApp.followsUrl ? loadedApp.bundleUrl : undefined;
      const check = await checkLoadedBuild(data, { hash: expected, bundleHash }, url ? {
        did: loadedApp.bundleId,
        // Its keys as its DID lists them now, so the publisher's new key goes through.
        read: async () => {
          const read = await readHosted(url, loadedApp.bundleId);
          return { ...read, rangeHash: `range:${hex(await sha256(read.head.block))}` };
        },
      } : undefined).catch((error: unknown) => ({ status: "unconfirmed" as const, error }));
      if (disposed || gen !== bootGen) return;
      if (check.status === "mismatch") return refuseBuild();
      checked();
      // Couldn't read the app's URL to confirm a move: it runs, and its records stay on the build they pin, which the
      // next open checks again.
      if (check.status === "unconfirmed") {
        // Watched for revoked keys all the same, by the trust it has.
        observe(app.trust, expected);
        pushLog(app.id, { level: "warn", text: `${app.name} couldn't be checked against ${url ? new URL(url).host : "its URL"}: it opens as loaded, and is checked again next time.`, time: Date.now() });
        return;
      }
      if (check.read && persist) await saveHosted(check.read, loadedApp.source ?? { kind: "url", value: url! }, { followsUrl: true });
      const trust = await confirmTrust(loadedApp.bundleId, (await getApp(loadedApp.id))?.trust ?? kept, asTrust(data.trust));
      if (disposed) return;
      const identity = trust?.identity ? (identitySummary(trust.identity) as VerifiedSummary) : undefined;
      if (identity) onIdentity?.(identity);
      if (trust) app = { ...app, trust };
      observe(trust, check.hash);
      if (!persist || !data.primaryPath) return;
      await updateApp(loadedApp.id, {
        hash: check.hash,
        problem: undefined,
        sandbox: {
          origin,
          hash: check.hash,
          primaryPath: data.primaryPath,
          identity,
          ...(check.bundleHash ? { bundleHash: check.bundleHash } : {}),
        },
        ...(trust ? { trust } : {}),
      });
    })();
  };

  /** The boot page opened another build than the shell runs: the frame goes, as for a boot that failed. */
  const refuseBuild = () => {
    checking = false;
    frame.clear("about:blank");
    stopCapPorts();
    for (const close of dataPorts.splice(0)) close();
    const problem = `${app.name}'s sandbox opened another build than the one installed. Open it again to reinstall it.`;
    pushLog(app.id, { level: "error", text: problem, time: Date.now() });
    if (persist) void updateApp(app.id, { problem, sandbox: undefined });
    onError(problem, "mismatch");
    reveal();
  };

  const handleBootError = async (data: BootErrorData) => {
    bootGen++;
    // A boot page older than this shell's sandbox (the origin's service worker served it from its cache) may refuse a
    // build it can't read. That worker fetches the current page as it serves the old one: open it once more on that.
    if (bootVersion < BOOT_VERSION && !staleRetried) {
      staleRetried = true;
      setTimeout(() => !disposed && boot(), 1000);
      return;
    }
    let moved = false;
    const code = data.code;
    // Gone from its host, or below the floor its publisher's DID document sets now (boot.ts keepFloor): its newest build.
    // One that doesn't move shows AppView's TooOld, whose Update asks again.
    if (code === "gone" || code === "below-floor") {
      // Off the boot page first: the relaunch on the new build sets the same URL, which wouldn't load it again.
      frame.clear("about:blank");
      moved = await moveOn();
    }
    if (disposed) return;
    // Moved: no error, the frame stays on its loading state and boots the new build (a shell that relaunches on the
    // change, like AppView, may get there first and dispose this).
    const next = moved ? await getApp(app.id) : undefined;
    if (disposed) return;
    if (next) {
      app = next;
      hash = next.hash;
      boot();
      return;
    }
    // Only text: whatever else a message carries never reaches the page as it is.
    let problem = data.message || "Unknown error";
    // An app read from its URL that couldn't be read (no code: not a bad bundle) and that this device has no copy
    // of yet: say so plainly, offline above all.
    if (app.bundleUrl && code === undefined) {
      const host = new URL(app.bundleUrl).host;
      problem = navigator.onLine
        ? `${app.name} loads from ${host}, which didn't answer (${problem}). Try again in a moment.`
        : `You're offline. ${app.name} loads from ${host}, and opens offline only once it has run on this device.`;
    }
    pushLog(app.id, { level: "error", text: problem, time: Date.now() });
    // App info shows what's kept: for an app that can no longer open, the words the person gets, not the check's.
    const shownProblem = noLongerOpens(code) ? `${app.name} can no longer open.` : code === "below-floor" ? `This version of ${app.name} is too old to open.` : problem;
    if (persist) void updateApp(app.id, { problem: shownProblem, sandbox: undefined });
    onError(problem, code);
    reveal();
  };

  /**
   * When the person last clicked or typed in this app, as the shell sees it, a few times a second, for an app that may
   * sign in. A sign-in's redirect may come later than the click's few seconds: the host's start is a round trip, and its
   * token may wait for the Allow sheet, whose tap moves the focus away. It counts within TAP_MS, once.
   */
  let tappedAt = 0;
  const tapWatch = declares(app.apis, "sign-in") ? setInterval(() => clickedIn(iframe) && (tappedAt = Date.now()), 250) : undefined;
  const onMessage = async (type: string, data: Record<string, unknown>, event: MessageEvent, post: (msg: unknown, transfer?: Transferable[]) => void): Promise<void> => {
    if (SDK_REQUESTS.has(type)) {
      // The @assistant-ui/appos SDK in the frame (packages/appos). Answers go
      // to this app's own origin only.
      const msg = event.data as { type: string; id?: unknown } & Record<string, unknown>;
      const reply = (body: Record<string, unknown>) =>
        post({ type: `${msg.type}:reply`, id: typeof msg.id === "string" ? msg.id : "", ...body });
      // The Share sheet, like Settings, opens only from the person's click or key press in the app.
      if (msg.type === "appos:share-sheet" && !clickedIn(iframe)) {
        pushLog(app.id, { level: "warn", text: `appos.share() was refused: ${NEEDS_SHARE_GESTURE}`, time: Date.now() });
        reply({ error: "needs-user-gesture", message: NEEDS_SHARE_GESTURE });
        return;
      }
      const releaseHold = msg.type === "appos:hello" && msg.preflight === true ? undefined : hold?.();
      void cloudRequest(app, liveFile, msg, embed, currentApp)
        .then(reply, (e: unknown) =>
          reply({
            ...(e instanceof CloudError ? e.details : {}),
            error: (e as { code?: string })?.code ?? "error",
            message: e instanceof Error ? e.message : String(e),
          }),
        )
        .finally(() => releaseHold?.());
      return;
    }
    switch (type) {
      case "appos:painted":
        painted = true;
        settle();
        break;
      case "appos:hold":
        if (!revealed && typeof data.hold === "string") {
          holds.add(data.hold);
          held = true;
        }
        break;
      case "appos:release":
        if (typeof data.hold === "string" && holds.delete(data.hold)) settle();
        break;
      case "appos:gone":
        // From the app's page (inject.ts): a file of its build is gone. An app may say it falsely; it could already ask
        // for its newest build (appos:check-update), which is all this does.
        void moveOn();
        break;
      case "appos:log": {
        const entry = logFromMessage(data as Parameters<typeof logFromMessage>[0]);
        if (entry) pushLog(app.id, entry);
        break;
      }
      case "appos:location":
        if (typeof data.path === "string")
          onLocation?.(data.path, {
            push: data.push === true,
            state: data.state ?? null,
            owned: typeof data.owned === "boolean" ? data.owned : undefined,
          });
        break;
      case "appos:backend": {
        // The backend handle: a port the frame made. Its requests carry the
        // token only from here on (src/lib/backend.ts).
        const port = event.ports[0];
        const id = (event.data as { id?: unknown }).id;
        if (!port) break;
        if (app.remote) {
          port.close();
          post({
            type: "appos:backend:reply",
            id: typeof id === "string" ? id : "",
            error: "no-cloud",
            message: "Apps from a URL have no appOS cloud backend.",
          });
          break;
        }
        dataPorts.push(
          serveBackend(
            port,
            async () => {
              const a = await currentApp();
              return backendApp(a);
            },
            // The app's server made a model call the cloud refused: ask, or offer Settings or a higher limit.
            async (refused) => {
              const a = await currentApp();
              // The account has no yes for it (a Reset on another device, say): read it again, then ask.
              if (refused === "ask") void refreshAccountGrants().then(() => requestPermission(a, "ai"));
              if (refused === "no-key") askToSetUpAi(a);
              if (refused === "over-limit") askToRaiseLimit(a);
            },
            (access) => {
              // The person's role in a LiveWorker, as each answer from it says, or none once one finds them not on
              // it (revoked, or they left elsewhere): the page hears each change (appos.onAccess).
              if (access.liveWorker && (access.role || access.state === "not-member")) heard(access.liveWorker, access.role ?? null);
              // And the shell says what's wrong over the frame (AppView): signed out, the wrong account, no answer.
              // Only about the file's own LiveWorkers (an app that only lists files signed out says nothing); any
              // answer clears signed out and unreachable, and only one from the file's clears not a member.
              // The app's server (route handlers) isn't the file: it sets and clears only its own sign-in-required,
              // never the file's access (not a member, unreachable), which only the file's own calls decide.
              if (access.server) {
                if (access.state === "signed-out") found("sign-in-required");
                else if (access.state === "ok" && problem === "sign-in-required") found(null);
                return;
              }
              const own = !!access.liveWorker && [liveFile?.actor, ...(liveFile?.actors ?? [])].includes(access.liveWorker);
              if (access.state !== "ok") {
                if (own) found(access.state);
              } else if (problem !== "not-member" || own) found(null);
            },
            // The app asked to change who a file is shared with: the Share sheet opens for the person instead, through
            // appos.share()'s own gate (the person's click in this frame, one of this app's files), never around it.
            (liveWorker) => {
              if (!clickedIn(iframe)) {
                pushLog(app.id, { level: "warn", text: `The Share sheet didn't open: ${NEEDS_SHARE_GESTURE}`, time: Date.now() });
                return;
              }
              void cloudRequest(app, liveFile, { type: "appos:share-sheet", actor: liveWorker }, embed, currentApp).catch((e: unknown) =>
                pushLog(app.id, { level: "warn", text: `The Share sheet didn't open: ${e instanceof Error ? e.message : String(e)}`, time: Date.now() }),
              );
            },
            embed?.role,
          ),
        );
        post({ type: "appos:backend:reply", id: typeof id === "string" ? id : "" });
        break;
      }
      case "appos:live-file": {
        // The live file this frame runs (src/livefile/serve.ts): the shell
        // holds the socket and the key; the frame gets the file's messages.
        const port = event.ports[0];
        const id = (event.data as { id?: unknown }).id;
        const reply = (body: Record<string, unknown>) =>
          post({ type: "appos:live-file:reply", id: typeof id === "string" ? id : "", ...body });
        // A file another app shows (embed.role) holds no key: it is read-only, and a link's key writes.
        const g = liveFile && !app.remote && !embed?.role ? await getLiveFile(liveFile.id) : undefined;
        if (!port || !g?.live) {
          port?.close();
          reply({ error: "not-live", message: "This file is not a live file." });
          break;
        }
        dataPorts.push(serveLiveFile(port, g.live));
        reply({ url: liveFileUrl(location.origin, g.live.id, g.live.key) });
        break;
      }
      case "appos:ai": {
        // A shell capability (src/lib/capabilities): a port per call. The
        // permission check, and its prompt, run on the first request.
        const port = event.ports[0];
        if (!port) break;
        const a = await currentApp();
        if (disposed) {
          port.close();
          break;
        }
        capPort((ended) =>
          serveAi(port, a.bundleId, {
            allowed: () => {
              mustDeclare(a, "ai", (m) => new CapabilityError("not-declared", m));
              return requestPermission(a, "ai");
            },
            onNotConfigured: () => askToSetUpAi(a),
            onOverLimit: () => askToRaiseLimit(a),
            hold,
            ended,
          }),
        );
        break;
      }
      case "appos:voice": {
        const port = event.ports[0];
        if (!port) break;
        const [a, { serveVoice }] = await Promise.all([currentApp(), import("./capabilities/voice")]);
        if (disposed) {
          port.close();
          break;
        }
        capPort((ended) =>
          serveVoice(
            port,
            a.bundleId,
            async () => {
              mustDeclare(a, "microphone", (m) => new CapabilityError("not-declared", m));
              return requestPermission(a, "microphone");
            },
            hold,
            ended,
          ),
        );
        break;
      }
      case "appos:connections": {
        // Connections (apps/examples/gallery/docs/01-spec/10-connections.md): the cloud makes each call with the person's token or key, under
        // what the app's signed manifest declares; the frame never sees one. { op, ... } in, the answer or
        // { error } out:
        //   fetch { id, request }   the connection's { answer }. For a provider ("github", "atproto") the permission
        //                           prompt runs on the first call, and Connect when there is none.
        //   list                    { connections }: what fetch takes now
        //   add { url, label?, liveWorker? }   appOS's own dialog; { connection: { id } }, or "denied"
        //   remove { id }           one this app added; { removed }
        const msg = event.data as { id?: unknown; op?: unknown; connection?: unknown; request?: unknown; url?: unknown; label?: unknown; liveWorker?: unknown };
        const reply = (body: Record<string, unknown>) => post({ type: `${data.type}:reply`, id: typeof msg.id === "string" ? msg.id : "", ...body });
        const a = await currentApp();
        const declared = a.remote ? undefined : a.connections;
        const { op, connection: id } = msg;
        const provider = op === "fetch" && isProvider(id) ? id : undefined;
        const words = provider && PROVIDERS[provider];
        const releaseHold = hold?.();
        try {
          if (provider ? !declared?.[provider] : !declared) {
            throw new ConnectionError("not-declared", provider ? PROVIDER_REFUSALS[provider]["not-declared"] : "This app doesn't declare appos.connections in its manifest, so appOS keeps no connections for it.");
          }
          if ((await loadAccount()).status !== "signed-in") throw new ConnectionError("not-connected", words ? `Sign in to appOS and connect ${words.name} in Settings.` : "Sign in to appOS first.");
          if (op === "list") {
            reply({ connections: await connectionList(a.bundleId, declared) });
          } else if (op === "add") {
            if (!declared!.custom) throw new ConnectionError("not-declared", "This app doesn't declare appos.connections.custom in its manifest.");
            // A dialog, and before it the cloud's probe of the address the app chose: counted as a shell action.
            if (!mayAdd(app.id)) throw new ConnectionError("rate-limited", ADD_PAUSED);
            if (!mayAct(app.id)) throw new ConnectionError("rate-limited", RATE_LIMITED);
            if (typeof msg.url !== "string") throw new ConnectionError("bad-request", "add({ url }): the server's https address.");
            // For a file's LiveWorker to use it: the file this frame runs, or the one of this app's files the page names.
            const liveWorker = typeof msg.liveWorker === "string" ? msg.liveWorker : liveFile?.actor;
            const file = liveWorker ? (await loadOwnFiles(a)).find((o) => o.file.liveWorker === liveWorker) : undefined;
            if (liveWorker && !file) throw new ConnectionError("no-file", "That isn't one of this app's files you can open.");
            const added = await requestConnection(a, { url: msg.url, ...(typeof msg.label === "string" ? { label: msg.label } : {}), ...(liveWorker ? { liveWorker } : {}) }, file?.file.title || a.name, () => mayAdd(app.id));
            if (added === null) throw new ConnectionError("rate-limited", ADD_PAUSED);
            if (!added) {
              addCancelled(app.id);
              throw new ConnectionError("denied", "The connection wasn't added.");
            }
            reply({ connection: added });
          } else if (op === "remove") {
            reply({ removed: typeof msg.connection === "string" && (await removeConnection(msg.connection, a.bundleId)) });
          } else if (op === "fetch" && typeof id === "string") {
            if (provider === "google") throw new ConnectionError("no-caller", PROVIDER_REFUSALS.google["no-caller"]);
            if (provider && words) {
              // Nothing to allow until it is connected: Connect first, the app's prompt after.
              let p = await loadCloudProvider(provider);
              if (!p?.connected) p = await loadCloudProvider(provider, true);
              if (p && !p.configured) throw new ConnectionError("not-configured", PROVIDER_REFUSALS[provider]["not-configured"]);
              if (!p?.connected) throw new ConnectionError("not-connected", PROVIDER_REFUSALS[provider]["not-connected"]);
              const denied = new ConnectionError("denied", PROVIDER_REFUSALS[provider].denied);
              // A yes is for the scopes its prompt named (GitHub's write, the Atmosphere's kinds of records): an app
              // that now declares more is asked again, with the prompt that names them.
              const policy = p.apps[a.bundleId];
              if (!policy?.allowed || !declared![provider]!.scopes.every((s) => policy.scopes.includes(s))) {
                if (policy && !policy.allowed) throw denied;
                if (!(await requestPermission(a, provider, !!policy))) throw denied;
              }
            }
            reply({ answer: await connectionCall(a.bundleId, declared, id, msg.request) });
          } else {
            throw new ConnectionError("bad-request", "Unknown connections request.");
          }
        } catch (e) {
          const err = e instanceof ConnectionError ? e : new ConnectionError("unavailable", e instanceof Error ? e.message : String(e));
          if (provider && (err.code === "not-connected" || err.code === "reconnect")) askToConnect(a, provider, (await loadAccount()).status !== "signed-in");
          reply({ error: err.code, message: err.message });
        } finally {
          releaseHold?.();
        }
        break;
      }
      case "appos:permission": {
        // { cap, request }: the grant now, or (request) after asking.
        const msg = event.data as { id?: unknown; cap?: unknown; request?: unknown };
        const reply = (body: Record<string, unknown>) =>
          post({ type: "appos:permission:reply", id: typeof msg.id === "string" ? msg.id : "", ...body });
        // Notifications are appOS's to ask about (as the app opens, or from its notice in the avatar's menu): the frame
        // can neither ask nor read them.
        if (!isCapability(msg.cap) || msg.cap === "notifications") {
          reply({ error: "bad-request", message: "Unknown capability." });
          break;
        }
        const a = await currentApp();
        // "ai" and "microphone" only for an app that lists them in appos.apis (or has none): a call to one it doesn't
        // list fails, as the API itself does.
        if (!mayAsk(a.apis, msg.cap)) {
          reply({ error: "not-declared", message: notDeclared(msg.cap as Api) });
          break;
        }
        // A provider only for an app whose signed manifest declares it, signed in to appOS.
        const noProvider = isProvider(msg.cap) && (!a.connections?.[msg.cap] || a.remote || (await loadAccount()).status !== "signed-in");
        // The clipboard only for an app whose manifest declares it, in a frame appOS can relaunch for it.
        const noClipboard = msg.cap === "clipboard" && (!a.permissions?.includes("clipboard-read") || !onRestart);
        // The local network only for an app whose manifest declares it, also asked about as it opens (AppView).
        const noNetwork = msg.cap === "local-network" && (!a.permissions?.includes("local-network") || !onRestart);
        const releaseHold = msg.request ? hold?.() : undefined;
        try {
          const state = noProvider || noClipboard || noNetwork
            ? "denied"
            : msg.request
              ? (await requestPermission(a, msg.cap)) ? "granted" : "denied"
              : ((await grantsOf(a.bundleId))[msg.cap] ?? "prompt");
          reply({ state });
        } finally {
          releaseHold?.();
        }
        break;
      }
      case "appos:restart":
        // No reply: the frame goes. Where nothing relaunches it (a page another app shows), the app hears so.
        if (onRestart) onRestart();
        else {
          const { id } = event.data as { id?: unknown };
          post({ type: "appos:restart:reply", id: typeof id === "string" ? id : "", error: "unavailable", message: "This frame can't be restarted." });
        }
        break;
      case "appos:error-report":
        // An error the app's page reports, filed with the host
        // of the file it has open, or the cloud's log (src/lib/error-filing.ts).
        fileAppErrorReport(app, liveFile?.actor, (data as { report?: unknown }).report);
        break;
      case "appos:perf-report":
        // The page's slow frames and web vitals (sandbox/src/slow-spots.ts), filed under this frame's app, as its errors.
        fileAppPerfReport(app, (data as { report?: unknown }).report);
        break;
      case "appos:embed":
      case "appos:embed-end":
      case "appos:selection":
        // Another app's page shown in this one, and what is selected here (src/lib/embeds.ts). One level only.
        if (embed || app.remote) break;
        (embeds ??= serveEmbeds(iframe, { did: app.bundleId, name: app.name }, post, embedShell(app, hold))).handle(data as Record<string, unknown>);
        break;
      case "appos:embed-size": {
        // A shown page's height (its body's), for the slot the app that shows it keeps.
        const height = (data as { height?: unknown }).height;
        if (embed && typeof height === "number" && Number.isFinite(height)) embed.onSize(Math.round(Math.min(100_000, Math.max(0, height))));
        break;
      }
      case "appos:keep":
        // What the app's page keeps on this device, kept here too (src/lib/kept.ts): WebKit keeps the storage of an
        // app's origin, another site than the shell's, only while Safari or the app runs. No reply.
        void keep(app.id, event.data as Record<string, unknown>);
        break;
      case "appos:keep-ask": {
        // What this shell kept for the app: its strings, or the values of the keys named. Refused when this device's
        // storage can't keep anything, so the page keeps nothing with the shell.
        const msg = event.data as { id?: unknown; keys?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        askKept(app.id, msg).then(
          (values) => post({ type: "appos:keep-ask:reply", id, values }),
          () => post({ type: "appos:keep-ask:reply", id, error: "unavailable", message: "This device's storage can't keep it." }),
        );
        break;
      }
      case "appos:keep-key": {
        // The page's device key (src/lib/kept.ts keepKey), for this app and the person signed in here: never used,
        // exported or sent anywhere by the shell. No reply.
        const msg = event.data as { key?: unknown };
        void keyOwner().then((user) => (user === null ? undefined : keepKey(app.id, user, msg)));
        break;
      }
      case "appos:keep-key-ask": {
        // That key, to this frame only (post answers the app's own origin), or null; refused while the sign-in
        // can't be read or storage can't be reached, so the page keeps its own and tells the shell nothing.
        const msg = event.data as { id?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        keyOwner()
          .then((user) => (user === null ? Promise.reject(new Error("The sign-in can't be read.")) : askKey(app.id, user)))
          .then(
            (key) => post({ type: "appos:keep-key-ask:reply", id, key }),
            () => post({ type: "appos:keep-key-ask:reply", id, error: "unavailable", message: "This device's storage can't keep it." }),
          );
        break;
      }
      case "appos:sign-in-redirect": {
        // liveWorker.oauth's signIn (host-owned sign-in, workers/cloud/oauth-signin.ts): the whole tab goes to the file's
        // host's /dbcr/<the app's DID>/start, and nowhere else (no relay). From
        // the person's tap in the app only, with the shell's part (src/lib/dbcr.ts): its client metadata, its
        // /dbcr/callback, and a state naming this window, which opens again there.
        const msg = event.data as { id?: unknown; url?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        if (!declares(app.apis, "sign-in")) {
          post({ type: "appos:sign-in-redirect:reply", id, error: "not-declared", message: notDeclared("sign-in") });
          break;
        }
        if (!clickedIn(iframe) && Date.now() - tappedAt > TAP_MS) {
          post({ type: "appos:sign-in-redirect:reply", id, error: "needs-user-gesture", message: NEEDS_REDIRECT_GESTURE });
          break;
        }
        tappedAt = 0;
        if (!mayAct(app.id)) {
          post({ type: "appos:sign-in-redirect:reply", id, error: "rate-limited", message: RATE_LIMITED });
          break;
        }
        // The file's host's start of a sign-in for this app, which goes on to the provider without the shell seeing where.
        const url = hostSignIn(msg.url, app.bundleId, liveFile?.actor, location.origin);
        if (!url) {
          post({ type: "appos:sign-in-redirect:reply", id, error: "bad-request", message: "A sign-in starts only at the file's own host, at /dbcr/<the app's DID>/start." });
          break;
        }
        // appOS's own question, in the shell's own dialog (PermissionPrompts), naming the app and the file the sign-in is
        // for, on its host, as the connection dialog names it. Continue's own click takes the tab there.
        const forFile = async () => {
          if (!liveFile) return undefined;
          const name = (await getLiveFile(liveFile.id))?.title || liveFile.title || app.name;
          const host = liveFile.actor ? parseLiveWorkerId(liveFile.actor)?.host : DEVICE;
          return host ? { name, host: host === DEVICE ? "this device" : hostLabel(host) } : undefined;
        };
        void forFile().catch(() => undefined).then((file) => askToLeave({
          appName: app.name,
          icon: app.icon,
          appKey: app.key,
          publisher: authorLine(app),
          ...(file ? { file } : {}),
          go: () => {
            // Back to this very address: the app's window on the same file.
            addShellPart(url, location.href);
            post({ type: "appos:sign-in-redirect:reply", id });
            location.assign(url.href);
          },
        })).then((went) => {
          if (!went) post({ type: "appos:sign-in-redirect:reply", id, error: "declined", message: "The person stayed." });
        });
        break;
      }
      case "appos:open-settings": {
        const msg = event.data as { id?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        if (!clickedIn(iframe)) {
          pushLog(app.id, { level: "warn", text: `appos.openSettings() was refused: ${NEEDS_GESTURE}`, time: Date.now() });
          post({ type: "appos:open-settings:reply", id, error: "needs-user-gesture", message: NEEDS_GESTURE });
          break;
        }
        if (!mayAct(app.id)) {
          post({ type: "appos:open-settings:reply", id, error: "rate-limited", message: RATE_LIMITED });
          break;
        }
        openSettings();
        post({ type: "appos:open-settings:reply", id });
        break;
      }
    }
  };
  const handlers: SandboxFrameOptions = {
    // The shell's theme: a choice is the frame's; System, the device's, as color-scheme.ts takes "system".
    colorScheme: theme(),
    onBootReady: (_post, version) => {
      bootVersion = version;
      const gen = ++bootGen;
      void answerReady(gen);
    },
    onNeedBundle: (post) => {
      path = "boot-transfer";
      // Copy, so the stored bundle is not detached by the transfer.
      const bundle = app.bundle.slice(0);
      post({ type: "appos:load", bundle, path: startPath, trust: sandboxTrust(app) }, [bundle]);
    },
    onBootLoaded: handleBootLoaded,
    onBootError: (data) => void handleBootError(data),
    onEmpty: () => {
      // The direct URL found nothing stored; boot the long way (boot hides the empty page again if it showed).
      if (persist) void updateApp(app.id, { sandbox: undefined });
      boot();
    },
    onDocumentLoad: () => embeds?.reset(),
    onAppLoad,
    mayAct: () => mayAct(app.id),
    rateLimited: RATE_LIMITED,
    onMessage: (type, data, event, post) => void onMessage(type, data, event, post),
  };
  const frame = early?.frame ?? createSandboxFrame(iframe, handlers);
  // A frame booted early (store-boot.ts) started on "system".
  frame.setColorScheme(theme());
  const offTheme = onThemeChanged(() => frame.setColorScheme(theme()));

  const open = (placed: InstalledApp, initialBootUrl?: string) => {
    if (disposed) return;
    app = placed;
    if (NO_APP_HOST) return void handleBootError({ code: "unavailable", message: NO_APP_HOST });
    origin = sandboxOrigin(runsOn(app));
    const sameOrigin = frame.origin === origin;
    frame.setOrigin(origin);
    const known = app.sandbox;
    const fresh = !!app.remote || canOpenCached(app.bundleId, app.trust?.identity);
    if (!fresh && app.trust?.identity && !navigator.onLine) {
      void handleBootError({ code: "publisher-unavailable", message: PUBLISHER_REQUIRED });
      return;
    }
    if (!app.remote) {
      const warmActors = !startPath?.includes("appos-actor=")
        ? liveFile?.actor
          ? [liveFile.actor]
          : (liveFile?.actors ?? [])
        : [];
      warmBackend(backendApp(app), warmActors);
    }
    if (
      fresh &&
      known?.bundleHash &&
      known.origin === origin &&
      known.hash === app.hash &&
      isPrivateOrigin(origin, runsOn(app))
    ) {
      path = "direct";
      // The service worker opens the page only if it serves the build the boot page last checked (sw.ts quickOpen), and
      // answers a page the bundle doesn't hold with its primary document, as the boot page's landing. No salt here: the
      // service worker serves the app the boot page bound this origin to, and the app never sees it.
      frame.openDirect(directOpenUrl(origin, known.bundleHash, startPath ?? known.primaryPath, app.trust?.identity?.keys));
      observe(app.trust, known.hash);
      if (app.followsUrl && app.bundleUrl && persist) {
        // Offline-first stale-while-revalidate: open immediately from cache, then check the URL's head in the background
        // so a newer build is picked up on the next open.
        const id = app.id;
        void checkHostedHead(app.bundleUrl, { did: app.bundleId, rangeHash: known.hash }, { signal: abort.signal }).then((res) => {
          if (!disposed && res.status === "changed") void updateApp(id, { sandbox: undefined });
        });
      }
    } else if (!early?.attach(handlers, sameOrigin)) {
      boot(false, initialBootUrl);
    }
  };
  // Placed first, as every boot of an installed app is (origins.ts bootTarget): after the cut, an app on an old label
  // opens on its new origin.
  void bootTarget(app).then(
    ({ app: placed, url }) => open(placed, url),
    (error: unknown) => !disposed && onError(error instanceof Error ? error.message : String(error)),
  );

  if (persist) holdBuild(app.id, abort.signal);
  const unmark = markRunning(app.id);
  const mine = appFrames.get(app.id) ?? new Set<HTMLIFrameElement>();
  appFrames.set(app.id, mine.add(iframe));
  return () => {
    disposed = true;
    mine.delete(iframe);
    if (!mine.size && appFrames.get(app.id) === mine) appFrames.delete(app.id);
    coldSeed?.abort.abort();
    coldSeed = undefined;
    abort.abort();
    stopChecking?.();
    unmark();
    offApps();
    offSelection?.();
    embeds?.dispose();
    clearInterval(tapWatch);
    stopCapPorts();
    clearTimeout(timer);
    clearTimeout(wait);
    offTheme();
    frame.dispose();
    const flushing = dataPorts.splice(0);
    if (flushing.length) {
      setTimeout(() => {
        for (const close of flushing) close();
      }, PAGEHIDE_FLUSH_MS);
    }
  };
}

/**
 * The LiveWorker an app's own call goes to, as its page names it (`to`, @assistant-ui/appos's callTarget): a file id, or
 * "server" for the app's server, on this shell's own host (undefined here). A page that names none (an older client)
 * means its own file. The shell frames a broker only for a host it already knows: its own, the frame's own file's, or
 * one the person saved; any other id is refused ("bad-target"), so a page can't make the shell frame a host of its choosing.
 */
export function callActor(to: unknown, own: string | undefined): string | undefined {
  if (to === undefined) return own;
  if (to === "server") return undefined;
  const p = typeof to === "string" ? parseLiveWorkerId(to) : undefined;
  if (!p) throw new CloudError("bad-target", "Name a file or the app's server.");
  if (p.host === CLOUD || p.host === parseLiveWorkerId(own)?.host || liveWorkerHost(p.host)) return to as string;
  throw new CloudError("bad-target", "This appOS doesn't know that file's host.");
}
