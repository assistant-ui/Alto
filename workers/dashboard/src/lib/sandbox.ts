import { getApp, listApps, onAppsChanged, sandboxTrust, sha256Hex, updateApp, type InstalledApp, type VerifiedSummary } from "./apps";
import { asTrust, canOpenCached, PUBLISHER_REQUIRED, type Trust } from "./swbn/identity";
import { backendApp, serveBackend, warmBackend } from "./backend";
import { appHash, hasSeed, isHosted, moveToCloudBuild, prefetchColdSeed, takeSeed } from "./hosted";
import {
  CloudError,
  createLiveText,
  driveChange,
  fetchCloudBundle,
  latestCloudBundle,
  loadAccount,
  shareLink,
  signIn,
} from "./cloud";
import { parseLiveWorkerId, type Role } from "./live-workers/model";
import { fileAppErrorReport } from "./error-filing";
import { getLiveFile, liveFilesOf, takeRemoved, updateLiveFile, type LiveFile } from "./live-files";
import { newFromDialog, openHomeFile } from "./files";
import { listOwn, loadOwnFiles, ownAt, recentOwn } from "./app-files";
import { createFile, pickFiles } from "./picker";
import { allFiles, closeOpenWebOf, filesChange, liveFileToOpen, mayListFiles } from "./files-app";
import { requestOpenWeb } from "./open-web";
import { requestInstall } from "./app-install";
import { openApp } from "./files";
import { requestStorage } from "./storage";
import { MAX_FILE_BYTES, byteLength, liveFileUrl } from "../livefile/protocol";
import { serveLiveFile } from "../livefile/serve";
import { compareReleases, type Release } from "./swbn/release";
import { logFromMessage, markRunning, pushLog } from "./logs";
import { appForLaunch, holdBuild, installVerifiedUpdate, updateNow } from "./updates";
import { prioritizeApp } from "./pwa";
import { forwardPinch, pinchInPage, readInnerPinch } from "../canvas/pinch";
import { askToConnect, askToRaiseLimit, askToSetUpAi, frameAllowFor, grantsOf, isCapability, requestPermission } from "./permissions";
import { pushPolicies } from "./ai-account";
import { ConnectionError, connectionCall, connectionList, loadCloudProvider, policiesSettled, pushPolicy, removeConnection, requestConnection } from "./connections-account";
import { connectionsOf } from "./swbn/manifest";
import { serveAi } from "./capabilities/ai";
import { identitySummary } from "./swbn/verify";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl, hiddenBootFrame, SANDBOX_FLAGS, warmSandboxOrigin, type BootErrorData, type BootLoadedData, type SandboxFrameOptions } from "./sandbox-frame";
import type { StoreBoot } from "./store-boot";
import { ask as askKept, askKey, forgetKept, keep, keepKey } from "./kept";
import { bootTarget, KEEP_LABEL, runsOn } from "./origins";
import { serveEmbeds, type EmbedOf, type EmbedShell } from "./embeds";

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
/** Asks the shell's router to open Settings (Layout listens). */
export const OPEN_SETTINGS = "appos:open-settings";
/** Asks the shell to show a file's Share sheet: detail { appId, LiveWorker } (Layout listens). */
export const OPEN_SHARE = "appos:open-share";

/** What an app's call through a provider's connection is told when appOS won't make it. */
const PROVIDER_WORDS = {
  github: {
    name: "GitHub",
    undeclared: "This app doesn't declare appos.github in its manifest, so appOS makes no GitHub calls for it.",
    unset: "GitHub isn't set up on this appOS yet.",
    off: "GitHub is turned off for this app. Turn it on in appOS Settings.",
  },
  atproto: {
    name: "your Atmosphere account",
    undeclared: "This app doesn't declare appos.connections.atproto in its manifest, so appOS publishes nothing for it.",
    unset: "Atmosphere accounts aren't set up on this appOS yet.",
    off: "The Atmosphere account is turned off for this app. Turn it on in appOS Settings.",
  },
};

const isNewer = (latest: Release, current: InstalledApp) =>
  compareReleases(latest, { version: current.version ?? "0", build: current.build }) > 0;

/** Installs the cloud's build `hash` of this app (verified like any update). */
async function updateFromCloud(appId: string, did: string, name: string, hash: string): Promise<Record<string, unknown>> {
  const app = await getApp(appId);
  // The app moves to the cloud's copy, read by range there: nothing is downloaded, and a bundle stored here goes (its
  // data stays). Downloaded only for a build signed without a file list.
  const hosted = app ? await moveToCloudBuild(app, hash) : undefined;
  if (hosted) return hosted;
  const result = await installVerifiedUpdate(appId, await fetchCloudBundle(did, hash));
  if (result.status !== "updated") {
    throw new CloudError("update-failed", result.status === "failed" ? result.error : `${name} did not update.`);
  }
  return { version: result.version, ...(result.build !== undefined ? { build: result.build } : {}) };
}

/**
 * Requests that act on the shell where the person sees it: a tab, a dialog, a prompt, a page or a sign-in. An app gets
 * SHELL_ACTIONS_MAX of them in any SHELL_ACTION_WINDOW_MS, across all its frames; more are refused ("rate-limited"),
 * so an app can't bury the person in them. appos:open-settings and appos:open-external (sandbox-frame.ts) count too;
 * reads, quiet requests and the Files app's own (files-open-in, files-do) don't.
 */
const SHELL_ACTIONS = new Set([
  "appos:new-grain",
  "appos:open-grain",
  "appos:files-open",
  "appos:files-new",
  "appos:files-open-address",
  "appos:open-web",
  "appos:install",
  "appos:storage",
  "appos:share-sheet",
  "appos:sign-in",
]);
const SHELL_ACTIONS_MAX = 5;
const SHELL_ACTION_WINDOW_MS = 10_000;
const shellActionTimes = new Map<string, number[]>();

/** Counts one of the app's shell actions: false (refuse it) when it has had SHELL_ACTIONS_MAX in the window. */
function mayAct(appId: string, now = Date.now()): boolean {
  const recent = (shellActionTimes.get(appId) ?? []).filter((t) => now - t < SHELL_ACTION_WINDOW_MS);
  const ok = recent.length < SHELL_ACTIONS_MAX;
  if (ok) recent.push(now);
  shellActionTimes.set(appId, recent);
  return ok;
}

const RATE_LIMITED = `Too many requests to appOS at once: at most ${SHELL_ACTIONS_MAX} every ${SHELL_ACTION_WINDOW_MS / 1000} seconds.`;

/** What the appos-client SDK in an app's frame asks its shell. `embed`: the frame is a page another app shows. */
async function cloudRequest(app: InstalledApp, liveFile: LiveFile | undefined, msg: Record<string, unknown>, embed?: EmbedOf): Promise<Record<string, unknown>> {
  if (SHELL_ACTIONS.has(String(msg.type)) && !mayAct(app.id)) throw new CloudError("rate-limited", RATE_LIMITED);
  // The newest copy: an update may have replaced the bundle since launch.
  const current = (await getApp(app.id)) ?? app;
  const did = current.bundleId;
  const here = liveFile?.id ?? app.id;
  // Apps from a URL's server have no bundle, so no build and no cloud backend. An app its host serves has both.
  if (current.remote && msg.type !== "appos:hello" && msg.type !== "appos:new-grain" && msg.type !== "appos:open-grain" && msg.type !== "appos:set-title") {
    throw new CloudError("unavailable", "Apps from a URL have no appOS cloud backend.");
  }
  switch (msg.type) {
    case "appos:hello":
      return {
        did,
        version: current.version ?? "0",
        ...(current.build !== undefined ? { build: current.build } : {}),
        hash: current.remote ? "" : await appHash(current),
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
        removed: await takeRemoved(app.id),
        // A page another app shows (src/lib/embeds.ts): which app, and what is selected there now.
        ...(embed ? { embedded: { app: embed.by }, selection: embed.selection.get() } : {}),
      };
    case "appos:new-grain": {
      // appos.newLiveFile(): the shell's New dialog (host, folder, name) when the app has LiveWorkers and a host to
      // make one on; else a file on this device, as Home's New makes it. Opens in its own tab.
      const id = await newFromDialog(current);
      if (!id) throw new CloudError("cancelled", "No file was made.");
      const made = (await getLiveFile(id))!;
      window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: made.id }));
      // Not `id`: that names the request its reply answers.
      return { file: made.id, kind: made.kind };
    }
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
      // The Files app only: rename, move, delete, share and Trash, and its hosts' folders (src/lib/files-app.ts).
      if (!mayListFiles(did)) throw new CloudError("forbidden", "Only the Files app changes other apps' files.");
      return filesChange(did, msg, {
        erase: eraseAppData,
        share: (appId, liveWorker, title) => window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId, liveWorker, title } })),
        open: (id) => window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id })),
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
      const liveWorker = typeof msg.actor === "string" ? msg.actor : "";
      const key = typeof msg.key === "string" ? msg.key : "";
      if (!parseLiveWorkerId(liveWorker) || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
        throw new CloudError("bad-request", "share-link needs a LiveWorker id and its key.");
      }
      return { url: shareLink(did, liveWorker, await appHash(current), key) };
    }
    case "appos:share-sheet": {
      // appos.openShare(id): the shell's one Share sheet for the file, the same for every app.
      const liveWorker = typeof msg.actor === "string" ? msg.actor : "";
      if (parseLiveWorkerId(liveWorker)?.host !== "cloud") throw new CloudError("bad-request", "Only files in the appOS cloud are shared here.");
      window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId: app.id, liveWorker } }));
      return {};
    }
    case "appos:share-file": {
      // Moves this file to the cloud as a live file: no owner, the link is
      // the key. Already live: its link.
      if (!liveFile) throw new CloudError("no-file", "This app runs no file to share.");
      const now = await getLiveFile(liveFile.id);
      if (!now) throw new CloudError("no-file", "This file is gone.");
      if (now.kind === "cloud") throw new CloudError("bad-request", "Shared live files share with appos.share().");
      if (now.live) return { url: liveFileUrl(location.origin, now.live.id, now.live.key), created: false };
      const data = typeof msg.data === "string" ? msg.data : undefined;
      if (data === undefined) throw new CloudError("bad-request", "share-file needs the file's data as text.");
      if (byteLength(data) > MAX_FILE_BYTES) throw new CloudError("too-big", `Shared files are capped at ${MAX_FILE_BYTES / 1024} KB.`);
      const live = await createLiveText(did, data, await appHash(current));
      await updateLiveFile(now.id, { live });
      return { url: liveFileUrl(location.origin, live.id, live.key), created: true };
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
    case "appos:update-from-cloud": {
      let hash = typeof msg.hash === "string" ? msg.hash : "";
      if (hash === "") {
        // Old SDKs ask without a hash: the newest build the cloud holds.
        const latest = await latestCloudBundle(did);
        if (!latest || !isNewer(latest, current)) {
          throw new CloudError("update-failed", `No newer ${current.name} is available yet.`);
        }
        hash = latest.hash;
      }
      if (!/^[0-9a-f]{128}$/.test(hash)) throw new CloudError("bad-request", "update-from-cloud needs a hash.");
      return updateFromCloud(app.id, did, current.name, hash);
    }
  }
  throw new CloudError("unknown", "Unknown request.");
}

/** `allow-downloads`: an app hands the person a file (a link with `download`), e.g. a file kept in its blob storage. */
export { SANDBOX_FLAGS };

/**
 * The origin an app runs on. Production uses `<key>.<sandbox-domain>`: set
 * VITE_APPOS_SANDBOX_ORIGIN="https://{key}.apps.auiusercontent.com".
 * On localhost each app gets `<key>.localhost:10032`. Elsewhere, such as the
 * tailnet, there is no wildcard host, so every app shares port 10032.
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

/**
 * Warm the sandbox's shared connection on the keep origin, which names no app. Installed apps' origins
 * aren't looked up ahead of an open, since each lookup would tell the sandbox zone's DNS a salted label the person
 * isn't loading (AUI-856).
 */
export function warmSandbox(): void {
  warmSandboxOrigin(sandboxOrigin(KEEP_LABEL));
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
export async function eraseOrigin(app: Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId">): Promise<void> {
  await stopFrames(app.id);
  // The origin the app runs on now, with the salt it was opened with: the sandbox erases only this appOS's copy of the
  // app it names (workers/sandbox/src/boot.ts).
  const { url } = await bootTarget(app);
  // Its companion origin may take 10 s (workers/sandbox/src/companion.ts), a database held open 5 s more.
  await hiddenBootFrame(url, (post) => post({ type: "appos:erase", id: app.bundleId }), ["appos:erased"], { timeoutMs: 30_000 }).done;
}

/** Erases an app origin's data, and forgets what the sandbox held and what the shell kept for it, for live-files.ts. */
export async function eraseAppData(app: Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId">): Promise<void> {
  await eraseOrigin(app);
  await forgetKept(app.id);
  await updateApp(app.id, { sandbox: undefined });
}

/** True when the origin belongs to this app alone, so what it holds is ours. */
function isPrivateOrigin(origin: string, key: string) {
  return new URL(origin).hostname.split(".")[0] === key;
}

/** How an open reached the app. */
export type OpenPath =
  | "direct" // iframe pointed straight at the app; no boot page
  | "boot-cached" // boot page, bundle already in the sandbox
  | "boot-transfer" // boot page, bundle sent over postMessage
  | "boot-range"; // boot page, signed bundle read from its URL (streamed when cold, by range for gaps)

export interface OpenTiming {
  ms: number;
  path: OpenPath;
}

export interface LaunchHandlers {
  /** `code` "keys-changed": relaunch with `takeover` if the user agrees. */
  onError: (message: string, code?: string) => void;
  /** The app's own document has loaded; safe to show the frame. */
  onAppLoaded: (timing: OpenTiming) => void;
  /** The frame must be hidden again (a direct open fell back to booting). */
  onHide: () => void;
  /** The app's page moved (load, pushState, hash change). */
  onLocation?: (path: string) => void;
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

export type AccessProblem = "signed-out" | "unreachable" | "not-member";

export interface LaunchOptions {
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
  /** Accept new signing keys and erase the app's data on its origin. */
  takeover?: boolean;
  /** The live file (file) this frame runs; the SDK reads it (appos.liveFile()). */
  liveFile?: LiveFile;
  /** The frame is a canvas window: its pinches zoom the canvas (src/canvas/pinch.ts). */
  pinchToCanvas?: boolean;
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
 * one). A page that didn't show goes to `app`'s log.
 */
function embedShell(app: InstalledApp, hold?: () => () => void): EmbedShell<InstalledApp> {
  return {
    async find(did) {
      const listed = (await listApps()).find((a) => a.bundleId === did);
      return (listed && (await appForLaunch(listed.id))) ?? null;
    },
    async mount(box, target, path, embed, { loaded, fail }) {
      const [grants, files] = await Promise.all([grantsOf(target.bundleId), liveFilesOf(target.id)]);
      const frame = document.createElement("iframe");
      frame.referrerPolicy = "no-referrer";
      frame.title = target.name;
      // Without the clipboard: a shown page can't ask for it, and nothing restarts it.
      frame.allow = frameAllowFor(target.permissions, { ...grants, clipboard: undefined });
      box.append(frame);
      return launch(frame, target, { onError: fail, onAppLoaded: () => loaded(true), onHide: () => loaded(false) }, { startPath: path, liveFile: files[0], embed, hold });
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
 * stored hash matches. Either way the frame stays hidden until the app's own
 * document has loaded. Returns a cleanup function.
 */
export function launch(
  iframe: HTMLIFrameElement,
  app: InstalledApp,
  { onError, onAppLoaded, onHide, onLocation, onRestart, onIdentity, onAccess }: LaunchHandlers,
  { startPath, persist = true, takeover = false, liveFile, pinchToCanvas = false, embed, early, paints = false, hold }: LaunchOptions = {},
): () => void {
  // Set once the app is placed (src/lib/origins.ts): an app opened for the first time since it got a salted origin
  // moves there, with its data, first. Until then no message is the app's.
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
  const capPorts: (() => void)[] = [];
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
  const heard = (liveWorker: string, role: Role | null) => {
    const was = roles.get(liveWorker);
    roles.set(liveWorker, role);
    if (role !== was && (role === null || was !== undefined)) iframe.contentWindow?.postMessage({ type: "appos:access", actor: liveWorker, role }, origin);
  };
  let latest: Promise<InstalledApp> | undefined;
  const currentApp = () => (latest ??= getApp(app.id).then((a) => a ?? app));
  const offApps = onAppsChanged(() => (latest = undefined));

  const reveal = () => {
    if (revealed || disposed) return;
    revealed = true;
    clearTimeout(timer);
    clearTimeout(wait);
    const ms = Math.round(performance.now() - start);
    performance.measure("appos:open", { start, end: performance.now() });
    prioritizeApp(false);
    console.info(`[appos] ${app.name} ready in ${ms} ms (${path})`);
    onAppLoaded({ ms, path });
  };
  let timer = setTimeout(reveal, REVEAL_TIMEOUT_MS);
  // With `paints`, the app's page shows once it has loaded and painted (appos:painted, inject.ts) and every hold it
  // took (appos.delayShow()) is released: at its load a page that builds itself in script is still blank. A page with
  // no paint to report shows PAINT_WAIT_MS after its load; holds last HOLD_MAX_MS from it. A frame out of sight (an
  // inactive tab) doesn't paint, and shows by those waits.
  let appLoaded = false;
  let painted = false;
  let held = false;
  const holds = new Set<string>();
  let wait: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    if (appLoaded && (!paints || (!holds.size && (painted || held)))) reveal();
  };
  /** The frame goes back to loading (a reboot): hidden again if it showed, and the next page's paint and holds count. */
  const hide = () => {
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
  let coldSeed: { done?: { start: number; bytes: ArrayBuffer }[]; abort: AbortController } | undefined;
  // Every boot starts hidden: a reboot (a gone build, revoked keys, a direct open with nothing stored) hides a frame
  // that showed.
  const boot = (recheck = false) => {
    hide();
    verifyKeys = recheck;
    coldSeed?.abort.abort();
    coldSeed = undefined;
    frame.clear();
    path = "boot-cached";
    // On a cold hosted open with no existing Store seed, stream the bundle's startup bytes in parallel with boot.html.
    // Used on appos:ready only if already settled; otherwise aborted so boot.html starts sw.js immediately in parallel.
    if (app.bundleUrl && !app.sandbox && !hasSeed(app.bundleHash)) {
      const seedAbort = new AbortController();
      const entry: { done?: { start: number; bytes: ArrayBuffer }[]; abort: AbortController } = { abort: seedAbort };
      coldSeed = entry;
      void prefetchColdSeed(app.bundleUrl, seedAbort.signal).then((parts) => {
        if (!seedAbort.signal.aborted && coldSeed === entry) entry.done = parts;
      });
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
  const answerReady = async (gen: number) => {
    // `ack`: this shell answers appos:loaded.
    hash ??= await sha256Hex(app.bundle);
    if (disposed || gen !== bootGen) return;
    if (app.remote) {
      // An app from a URL: the boot page checks the origin is its URL's.
      frame.post({ type: "appos:remote", url: app.remote.url, start: app.remote.start, path: startPath, ack: true });
    } else if (app.bundleUrl) {
      // An app its host serves (src/lib/hosted.ts): the boot page reads its head (streamed when cold), checks it like an install,
      // and the service worker serves the rest. Pinned to its build (`hash`) unless it follows its URL.
      path = "boot-range";
      const pin = !app.followsUrl && app.bundleHash ? { hash: app.bundleHash } : {};
      // What the shell read as it added the app (or finished streaming while boot.html loaded): the sandbox starts from it.
      let seed = takeSeed(app.bundleHash);
      if (coldSeed) {
        const current = coldSeed;
        coldSeed = undefined;
        if (!seed && current.done) seed = current.done;
        else current.abort.abort();
      }
      frame.post(
        {
          type: "appos:load-range",
          url: app.bundleUrl,
          did: app.bundleId,
          ...pin,
          ...(seed && { seed }),
          path: startPath,
          ...(takeover ? { takeover: true } : {}),
          ...(verifyKeys ? { recheck: true } : {}),
          ack: true,
          trust: sandboxTrust(app),
        },
        seed?.map((p) => p.bytes) ?? [],
      );
    } else if (takeover) {
      path = "boot-transfer";
      const bundle = app.bundle.slice(0);
      frame.post({ type: "appos:load", bundle, hash, path: startPath, takeover: true, ack: true, trust: sandboxTrust(app) }, [bundle]);
    } else {
      frame.post({ type: "appos:open", hash, path: startPath, ...(verifyKeys ? { recheck: true } : {}), ack: true, trust: sandboxTrust(app) });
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
      for (const close of [...capPorts.splice(0), ...dataPorts.splice(0)]) close();
      boot(true);
    });
  };

  /**
   * The boot page's appos:loaded. Its origin is the app's, whose code can answer in its place (AUI-888), so the shell
   * keeps only what it confirms itself: the identity its own read of the DID gives (confirmTrust), and the build only
   * when it is the one the shell holds (a bundle that follows its URL excepted: the shell doesn't know its newest).
   */
  const handleBootLoaded = (data: BootLoadedData) => {
    bootGen++;
    verifyKeys = false;
    const loadedApp = app;
    const kept = app.trust;
    // The build the shell asked for: its own hash of what it holds (answerReady), or the one its host was read as.
    const expected = hash ?? app.hash;
    void (async () => {
      const trust = await confirmTrust(loadedApp.bundleId, (await getApp(loadedApp.id))?.trust ?? kept, asTrust(data.trust), takeover);
      if (disposed) return;
      const identity = trust?.identity ? (identitySummary(trust.identity) as VerifiedSummary) : undefined;
      if (identity) onIdentity?.(identity);
      if (trust) app = { ...app, trust };
      observe(trust, data.hash);
      if (!persist || !data.hash || !data.primaryPath) return;
      const follows = !!loadedApp.followsUrl;
      if (!follows && data.hash !== expected) return;
      const bundleHash = follows ? data.bundleHash : loadedApp.remote ? loadedApp.hash : await appHash(loadedApp).catch(() => undefined);
      if (!follows && typeof data.bundleHash === "string" && data.bundleHash !== bundleHash) return;
      await updateApp(loadedApp.id, {
        hash: data.hash,
        problem: undefined,
        // A bundle that follows its URL may have moved to a newer version there.
        ...(follows && typeof data.version === "string"
          ? { version: data.version, build: typeof data.build === "number" ? data.build : undefined }
          : {}),
        sandbox: {
          origin,
          hash: data.hash,
          primaryPath: data.primaryPath,
          identity,
          ...(typeof bundleHash === "string" ? { bundleHash } : {}),
        },
        ...(trust ? { trust } : {}),
      });
    })();
  };

  const handleBootError = async (data: BootErrorData) => {
    bootGen++;
    let moved = false;
    const code = data.code;
    if (code === "gone") {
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
    if (persist) void updateApp(app.id, { problem, sandbox: undefined });
    onError(problem, code);
    reveal();
  };

  const onMessage = async (type: string, data: Record<string, unknown>, event: MessageEvent, post: (msg: unknown, transfer?: Transferable[]) => void) => {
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
        if (typeof data.path === "string") onLocation?.(data.path);
        // A new document's runtime asks nothing; tell it who owns pinch.
        post({ type: "appos:pinch-mode", forward: pinchToCanvas });
        break;
      case "appos:pinch": {
        if (!pinchToCanvas) break;
        const p = readInnerPinch(data);
        if (p) forwardPinch(pinchInPage(iframe, p));
        break;
      }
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
            error: "unavailable",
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
              if (refused === "ask") void requestPermission(a, "ai").then(() => pushPolicies([a.bundleId]));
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
              const own = !!access.liveWorker && [liveFile?.actor, ...(liveFile?.actors ?? [])].includes(access.liveWorker);
              if (access.state !== "ok") {
                if (own) found(access.state);
              } else if (problem !== "not-member" || own) found(null);
            },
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
        const g = liveFile && !app.remote ? await getLiveFile(liveFile.id) : undefined;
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
        capPorts.push(
          serveAi(port, a.bundleId, {
            allowed: () => requestPermission(a, "ai"),
            onNotConfigured: () => askToSetUpAi(a),
            onOverLimit: () => askToRaiseLimit(a),
            hold,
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
        capPorts.push(serveVoice(port, a.bundleId, () => requestPermission(a, "microphone"), undefined, hold));
        break;
      }
      case "appos:github":
      case "appos:connections": {
        // Connections (01-spec/10-connections.md): the cloud makes each call with the person's token or key, under
        // what the app's signed manifest declares; the frame never sees one. { op, ... } in, the answer or
        // { error } out:
        //   fetch { id, request }   the connection's { answer }. For a provider ("github", "atproto") the permission
        //                           prompt runs on the first call, and Connect when there is none.
        //   list                    { connections }: what fetch takes now
        //   add { url, label?, liveWorker? }   appOS's own dialog; { connection: { id } }, or "denied"
        //   remove { id }           one this app added; { removed }
        // "appos:github" { request } is fetch for "github", as apps built before connections send it.
        const msg = event.data as { id?: unknown; op?: unknown; connection?: unknown; request?: unknown; url?: unknown; label?: unknown; liveWorker?: unknown };
        const reply = (body: Record<string, unknown>) => post({ type: `${data.type}:reply`, id: typeof msg.id === "string" ? msg.id : "", ...body });
        const a = await currentApp();
        const declared = a.remote ? undefined : connectionsOf(a);
        const op = data.type === "appos:github" ? "fetch" : msg.op;
        const id = data.type === "appos:github" ? "github" : msg.connection;
        const provider = op === "fetch" && (id === "github" || id === "atproto") ? id : undefined;
        const words = provider && PROVIDER_WORDS[provider];
        const releaseHold = hold?.();
        try {
          if (provider ? !declared?.[provider] : !declared) {
            throw new ConnectionError("not-declared", words ? words.undeclared : "This app doesn't declare appos.connections in its manifest, so appOS keeps no connections for it.");
          }
          if ((await loadAccount()).status !== "signed-in") throw new ConnectionError("not-connected", words ? `Sign in to appOS and connect ${words.name} in Settings.` : "Sign in to appOS first.");
          if (op === "list") {
            reply({ connections: await connectionList(a.bundleId, declared) });
          } else if (op === "add") {
            if (!declared!.custom) throw new ConnectionError("not-declared", "This app doesn't declare appos.connections.custom in its manifest.");
            if (typeof msg.url !== "string") throw new ConnectionError("bad-request", "add({ url }): the server's https address.");
            // For a file's LiveWorker to use it: the file this frame runs, or the one of this app's files the page names.
            const liveWorker = typeof msg.liveWorker === "string" ? msg.liveWorker : liveFile?.actor;
            const file = liveWorker ? (await loadOwnFiles(a)).find((o) => o.file.liveWorker === liveWorker) : undefined;
            if (liveWorker && !file) throw new ConnectionError("no-file", "That isn't one of this app's files you can open.");
            const added = await requestConnection(a, { url: msg.url, ...(typeof msg.label === "string" ? { label: msg.label } : {}), ...(liveWorker ? { liveWorker } : {}) }, file?.file.title || a.name);
            if (!added) throw new ConnectionError("denied", "The connection wasn't added.");
            reply({ connection: added });
          } else if (op === "remove") {
            reply({ removed: typeof msg.connection === "string" && (await removeConnection(msg.connection, a.bundleId)) });
          } else if (op === "fetch" && typeof id === "string") {
            if (provider && words) {
              // Nothing to allow until it is connected: Connect first, the app's prompt after.
              await policiesSettled();
              let p = await loadCloudProvider(provider);
              if (!p?.connected) p = await loadCloudProvider(provider, true);
              if (p && !p.configured) throw new ConnectionError("not-configured", words.unset);
              if (!p?.connected) throw new ConnectionError("not-connected", `Connect ${words.name} in appOS Settings first.`);
              const denied = new ConnectionError("denied", words.off);
              if (provider === "atproto") {
                // Its yes is for the kinds of records the prompt named: an app that now declares more asks again.
                const policy = p.apps[a.bundleId];
                if (!policy?.allowed || !declared!.atproto!.scopes.every((s) => policy.scopes.includes(s))) {
                  if ((policy && !policy.allowed) || !(await requestPermission(a, "atproto", true))) throw denied;
                  await policiesSettled();
                }
              } else if (!(await requestPermission(a, provider))) throw denied;
            }
            let answer;
            try {
              answer = await connectionCall(a.bundleId, declared, id, msg.request);
            } catch (e) {
              // Allowed here, not yet in the account (it was offline): send the grant, then once more.
              if (!(provider === "github" && e instanceof ConnectionError && e.code === "ask")) throw e;
              await pushPolicy("github", a.bundleId, { allowed: true, scopes: declared!.github!.scopes });
              answer = await connectionCall(a.bundleId, declared, id, msg.request);
            }
            reply({ answer });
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
        if (!isCapability(msg.cap)) {
          reply({ error: "bad-request", message: "Unknown capability." });
          break;
        }
        const a = await currentApp();
        // A provider only for an app whose signed manifest declares it, signed in to appOS.
        const noProvider = (msg.cap === "github" || msg.cap === "atproto") && (!connectionsOf(a)?.[msg.cap] || a.remote || (await loadAccount()).status !== "signed-in");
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
      case "appos:badge":
        // appos.setBadge(count): a shell may show it on the app's tile or tab. appOS doesn't yet; it
        // takes it and answers nothing.
        break;
      case "appos:key":
        // A ⌘/Ctrl key the app didn't take (the sandbox's script): a shell may act on it as its own
        // shortcut. appOS has none for it yet; it takes it and answers nothing.
        break;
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
      case "appos:open-settings": {
        const msg = event.data as { id?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        if (!mayAct(app.id)) {
          post({ type: "appos:open-settings:reply", id, error: "rate-limited", message: RATE_LIMITED });
          break;
        }
        window.dispatchEvent(new CustomEvent(OPEN_SETTINGS));
        post({ type: "appos:open-settings:reply", id });
        break;
      }
      case "appos:hello":
      case "appos:new-grain":
      case "appos:open-grain":
      case "appos:files-open":
      case "appos:files-new":
      case "appos:files-list":
      case "appos:files-recent":
      case "appos:files-open-address":
      case "appos:files-all":
      case "appos:files-open-in":
      case "appos:open-web":
      case "appos:install":
      case "appos:storage":
      case "appos:files-close-open-web":
      case "appos:files-do":
      case "appos:set-title":
      case "appos:share-link":
      case "appos:share-sheet":
      case "appos:share-file":
      case "appos:sign-in":
      case "appos:check-update":
      case "appos:update-from-cloud": {
        // The appos-client SDK in the frame (packages/appos-client). Answers go
        // to this app's own origin only.
        const msg = event.data as { type: string; id?: unknown } & Record<string, unknown>;
        const reply = (body: Record<string, unknown>) =>
          post({ type: `${msg.type}:reply`, id: typeof msg.id === "string" ? msg.id : "", ...body });
        const releaseHold = hold?.();
        void cloudRequest(app, liveFile, msg, embed)
          .then(reply, (e: unknown) =>
            reply({
              ...(e instanceof CloudError ? e.details : {}),
              error: (e as { code?: string })?.code ?? "error",
              message: e instanceof Error ? e.message : String(e),
            }),
          )
          .finally(() => releaseHold?.());
        break;
      }
    }
  };
  const handlers: SandboxFrameOptions = {
    colorScheme: "system",
    pinchBlocked: () => pinchToCanvas,
    onBootReady: () => {
      const gen = ++bootGen;
      void answerReady(gen);
    },
    onNeedBundle: (post) => {
      path = "boot-transfer";
      // Copy, so the stored bundle is not detached by the transfer.
      const bundle = app.bundle.slice(0);
      post({ type: "appos:load", bundle, hash, path: startPath, ack: true, trust: sandboxTrust(app) }, [bundle]);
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

  const open = (placed: InstalledApp) => {
    if (disposed) return;
    app = placed;
    origin = sandboxOrigin(runsOn(app));
    const sameOrigin = frame.origin === origin;
    frame.setOrigin(origin);
    const known = app.sandbox;
    const fresh = !!app.remote || canOpenCached(app.bundleId, app.trust?.identity);
    if (!fresh && app.trust?.identity && !navigator.onLine && !takeover) {
      void handleBootError({ code: "publisher-unavailable", message: PUBLISHER_REQUIRED });
      return;
    }
    if (!app.remote) warmBackend(backendApp(app));
    if (
      fresh &&
      !takeover &&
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
      boot();
    }
  };
  // Placed first, as every boot of an installed app is (origins.ts bootTarget): after the cut, an app on an old label
  // opens on its new origin.
  void bootTarget(app).then(
    ({ app: placed }) => open(placed),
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
    for (const close of capPorts.splice(0)) close();
    clearTimeout(timer);
    clearTimeout(wait);
    frame.dispose();
    const flushing = dataPorts.splice(0);
    if (flushing.length) {
      setTimeout(() => {
        for (const close of flushing) close();
      }, PAGEHIDE_FLUSH_MS);
    }
  };
}
