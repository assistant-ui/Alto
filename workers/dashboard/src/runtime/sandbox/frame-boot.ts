import { isStaleChunk } from "../../platform/browser/chunk-retry";
import type { LaunchHandlers, LaunchOptions, OpenTiming } from "./sandbox";
import type { frameVisibility } from "./frame-visibility";
import { getApp, updateApp } from "../../apps/records/store";
import { sandboxTrust, type InstalledApp, type VerifiedSummary } from "../../apps/records/model";
import { asTrust, canOpenCached, PUBLISHER_REQUIRED, type Trust } from "../../../../../packages/app-bundle/src/swbn/identity";
import { backendApp } from "../backend/app";
import { saveHosted } from "../../apps/install/install-hosted";
import { checkLoadedBuild } from "./loaded-build";
import { hex, sha256, sha256Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { fileShellError, noLongerOpens, reportOpenRefusal } from "../../platform/telemetry/error-filing";
import { pushLog } from "./logs";
import { updateNow } from "../../apps/updates/now";
import { identitySummary } from "../../../../../packages/app-bundle/src/swbn/verify";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl, READY_TIMEOUT_MS, watchBoot, type BootErrorData, type BootLoadedData, type SandboxFrameOptions } from "../../../../../packages/shell/src/sandbox-frame";
import { bootTarget, runsOn } from "./origins";
import { sandboxOrigin, NO_APP_HOST } from "./origin";
import { warmBackend } from "../backend/warm-info";
import { appHash, isHosted } from "../../apps/bundles/bytes";
import { readHosted, takeRead } from "../../apps/bundles/hosted";

/** True when the origin belongs to this app alone, so what it holds is ours. */
function isPrivateOrigin(origin: string, key: string) {
  return new URL(origin).hostname.split(".")[0] === key;
}

/** Moves to a newer build in progress, by app, build and whether the move is quiet. */
const movesGoing = new Map<string, Promise<boolean>>();

const installing = new Map<string, Promise<void>>();

/** The shell owns the lock, so an app navigating away from its boot page cannot leave the next frame waiting. */
async function firstCopy(key: string, signal: AbortSignal, start: () => Promise<void>) {
  if (navigator.locks) {
    let entered = false;
    try {
      return await navigator.locks.request(key, { signal }, () => {
        entered = true;
        return start();
      });
    } catch (error) {
      if (entered || signal.aborted) throw error;
    }
  }
  const previous = installing.get(key);
  const current = Promise.resolve(previous).catch(() => {}).then(() => {
    if (!signal.aborted) return start();
  });
  installing.set(key, current);
  try {
    await current;
  } finally {
    if (installing.get(key) === current) installing.delete(key);
  }
}

const INSTALL_TIMEOUT_MS = 120_000;
/** The boot page says alto:ready before its load event. How much later that word may reach this page. */
const READY_LATE_MS = 3000;

function frameInstall(signal: AbortSignal, keeps: boolean, { open, onSilent, onError }: {
  open(app: InstalledApp, url: string, key?: string): boolean | void;
  onSilent(): void;
  onError(message: string): void;
}) {
  let installed: (() => void) | undefined;
  let stopSilent: (() => void) | undefined;
  let readyLimit: ReturnType<typeof setTimeout> | undefined;
  const stopReadyWatch = () => {
    clearTimeout(readyLimit);
    stopSilent?.();
    stopSilent = undefined;
  };
  const start = async ({ app: placed, url, key, origin }: Awaited<ReturnType<typeof bootTarget<InstalledApp>>>) => {
    const build = placed.bundleHash ?? placed.hash;
    if (signal.aborted) return;
    if (!keeps || placed.remote || placed.sandbox || !build || !isPrivateOrigin(origin, runsOn(placed))) return void open(placed, url, key);
    const lock = `alto:install:${JSON.stringify([origin, placed.id, placed.bundleId, build])}`;
    const wait = new AbortController();
    const stop = () => wait.abort();
    signal.addEventListener("abort", stop, { once: true });
    const stopWaiting = watchBoot(INSTALL_TIMEOUT_MS, stop);
    let started = false;
    const install = async () => {
      stopSilent = watchBoot(READY_TIMEOUT_MS, () => {
        stop();
        if (started && !signal.aborted) onSilent();
      });
      const done = new Promise<void>((resolve) => {
        installed = resolve;
        wait.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      const saved = await Promise.race([getApp(placed.id).catch(() => undefined), done]);
      if (wait.signal.aborted || signal.aborted) return;
      started = true;
      // Reuse only the persisted copy and trust for the same build. The usual direct-open checks still decide.
      const same = saved?.sandbox && saved.bundleId === placed.bundleId && saved.hash === placed.hash && saved.bundleHash === placed.bundleHash && runsOn(saved) === runsOn(placed);
      const current = same ? { ...placed, sandbox: saved.sandbox, trust: saved.trust } : placed;
      if (!open(current, url, key)) await done;
    };
    let boot: Promise<void> | undefined;
    try {
      await firstCopy(lock, wait.signal, async () => {
        if (wait.signal.aborted) return;
        // A hidden page can take its time to boot, but another tab needn't wait for it.
        boot = install();
        let limit: ReturnType<typeof setTimeout>;
        const release = new Promise<void>((resolve) => {
          readyLimit = setTimeout(resolve, READY_TIMEOUT_MS);
          limit = setTimeout(resolve, INSTALL_TIMEOUT_MS);
        });
        await Promise.race([boot, release]).finally(() => clearTimeout(limit));
      });
      await boot;
    } catch (error) {
      if (!wait.signal.aborted) throw error;
    } finally {
      installed = undefined;
      stopReadyWatch();
      stopWaiting();
      signal.removeEventListener("abort", stop);
    }
    if (!started && !signal.aborted) onError("The app didn't finish installing. Open it again.");
  };
  return {
    start,
    ready: stopReadyWatch,
    get finish() { return installed; },
  };
}

export function frameBoot(
  iframe: HTMLIFrameElement,
  app: InstalledApp,
  options: Pick<LaunchOptions, "startPath" | "liveFile" | "early"> & Pick<LaunchHandlers, "onIdentity" | "onError" | "onInterrupted"> & {
    persist: boolean;
    picture: boolean;
    viewer: boolean;
    signal: AbortSignal;
    visibility: ReturnType<typeof frameVisibility>;
    clearBadge(): void;
    resetPorts(): void;
    saveApp: typeof updateApp;
    onApp(next: InstalledApp): void;
  },
  page: Pick<SandboxFrameOptions, "colorScheme" | "renews" | "flags" | "onDocumentLoad" | "onAppLoad" | "onPageLeft" | "refuseOpen" | "openExternal" | "onMessage">,
) {
  const { startPath, persist, picture, liveFile, early, signal, visibility, clearBadge, resetPorts, saveApp, onApp, onIdentity, onError: shown } = options;
  const replaceApp = (next: InstalledApp) => {
    app = next;
    onApp(next);
  };
  /** The app as its record is now; a copy to try stays one. */
  const asTried = (now: InstalledApp): InstalledApp => (app.tried ? { ...now, tried: true, sandbox: undefined } : now);
  /** Whether what the boot page checked is kept, so the app's next frame opens at once: a picture's too, though it isn't an opening of the app (`persist`). */
  const keeps = persist || picture;
  // Every way this frame can't open the app is a refusal the person didn't choose: shown, and filed under the app.
  const onError = (message: string, code?: string) => {
    install.finish?.();
    reportOpenRefusal(app, code, message, liveFile?.actor);
    shown(message, code);
  };
  // Set once the app is placed: an app still on an old label is put on its origin first, where it
  // starts fresh. Until then no message is the app's.
  let origin = "";
  let path: OpenTiming["path"] = "boot-cached";
  let hash = app.hash;
  // The build this frame runs is gone from its host (its feed keeps only its newest builds): the app moves to the
  // feed's newest whatever its update setting (an app set to ask or off kept a build that no longer exists, so there is
  // nothing left to ask: its setting holds for the next update), with every check an update makes
  // (updateNow), and its frame relaunches there. One move per build: a build moved to that is gone too, or a feed with
  // nothing newer, shows the error instead of booting again. True once it moved.
  const moves = new Map<string | undefined, Promise<boolean>>();
  const moveOn = () => {
    const from = app.bundleHash;
    let move = moves.get(from);
    if (!move) {
      // Frames share a move of the same kind. A quiet move and one that may ask take turns on the same build.
      const build = `${app.id} ${from}`;
      const key = `${build} ${options.viewer}`;
      move = movesGoing.get(key);
      if (!move) {
        const other = movesGoing.get(`${build} ${!options.viewer}`);
        const changed = async () => {
          const next = await getApp(app.id);
          return !!next && next.bundleHash !== from;
        };
        move = (async () => {
          if (!isHosted(app) || app.followsUrl) return false;
          if (other) {
            await other;
            if (await changed()) return true;
          }
          const result = await updateNow(app.id, { quiet: options.viewer });
          return result.status === "updated" && changed();
        })().catch(() => false);
        movesGoing.set(key, move);
        void move.finally(() => movesGoing.delete(key));
      }
      moves.set(from, move);
    }
    return move;
  };

  const pageSilent = () => {
    if (signal.aborted) return;
    if (options.onInterrupted) return options.onInterrupted("The app's page didn't answer.");
    frame.clear("about:blank");
    void handleBootError({ code: "unavailable", message: "The app's boot page didn't answer. Open it again." });
  };
  /** The frame was sent to the boot page, which hasn't said it is there. */
  let awaited = false;
  let late: ReturnType<typeof setTimeout> | undefined;
  const openBoot = (url: string) => {
    clearTimeout(late);
    awaited = true;
    frame.openBoot(url);
  };

  let verifyKeys = false;
  let bootKey: string | undefined;
  const keyed = () => (bootKey ? { key: bootKey } : {});
  // Every boot starts hidden: a reboot (a gone build, revoked keys, a direct open with nothing stored) hides a frame
  // that showed.
  const boot = (recheck = false, bootUrl?: string) => {
    clearBadge();
    visibility.reset();
    verifyKeys = recheck;
    frame.clear();
    path = "boot-cached";
    if (bootUrl) {
      openBoot(bootUrl);
      return;
    }
    // Resolves the app's placed origin and copy key for salted origins.
    void bootTarget(app).then(
      ({ url, key }) => {
        if (signal.aborted) return;
        bootKey = key;
        openBoot(url);
      },
      (error: unknown) => onError(error instanceof Error ? error.message : String(error)),
    );
  };

  /** The boot page's alto:ready: what it should load. */
  let bootGen = 0;
  const answerReady = async (gen: number) => {
    hash ??= await sha256Hex(app.bundle);
    if (signal.aborted || gen !== bootGen) return;
    if (app.remote) {
      // An app from a URL: the boot page checks the origin is its URL's.
      frame.post({ type: "alto:remote", url: app.remote.url, start: app.remote.start, path: startPath });
    } else if (app.bundleUrl) {
      // An app its host serves: the boot page reads its head (streamed when cold), checks it like an install,
      // and the service worker streams and serves the rest. Pinned to its build (`hash`) unless it follows its URL.
      path = "boot-range";
      const pin = !app.followsUrl && app.bundleHash ? { hash: app.bundleHash } : {};
      frame.post({
        type: "alto:load-range",
        url: app.bundleUrl,
        did: app.bundleId,
        ...pin,
        ...(pin.hash && { parts: takeRead(pin.hash) }),
        ...keyed(),
        path: startPath,
        ...(verifyKeys ? { recheck: true } : {}),
        trust: sandboxTrust(app),
      });
    } else {
      // `bundleHash` pins the build: `hash` is only the label the origin keeps it under, which the app's code can write.
      const bundleHash = await appHash(app);
      if (signal.aborted || gen !== bootGen) return;
      frame.post({ type: "alto:open", hash, bundleHash, ...keyed(), path: startPath, ...(verifyKeys ? { recheck: true } : {}), trust: sandboxTrust(app) });
    }
  };

  let stopChecking: (() => void) | undefined;
  const observe = (trust: Trust | undefined, build: string | undefined) => {
    stopChecking?.();
    stopChecking = watchKeys(trust, (next, revoked) => {
      replaceApp({ ...app, trust: next });
      const checkedAt = trust?.identity?.verifiedAt;
      if (keeps) void saveApp(app.id, { trust: next, ...(revoked && { sandbox: undefined }) }, {
        when: (saved) => saved.hash === build && saved.bundleId === app.bundleId && saved.trust?.identity?.verifiedAt === checkedAt,
      });
      trust = next;
      if (!revoked) return;
      frame.clear("about:blank");
      resetPorts();
      boot(true);
    });
  };

  /**
   * The boot page's alto:loaded. Its origin is the app's, whose code can answer in its place (AUI-888): another window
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
    visibility.checking();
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
      if (signal.aborted || gen !== bootGen) return;
      if (check.status === "mismatch") return refuseBuild();
      visibility.checked();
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
      if (signal.aborted) return;
      const identity = trust?.identity ? (identitySummary(trust.identity) as VerifiedSummary) : undefined;
      if (identity) onIdentity?.(identity);
      if (trust) replaceApp({ ...app, trust });
      observe(trust, check.hash);
      // A moved build's record and its checked copy are saved together: a picture, which doesn't move the record, saves neither.
      if (!keeps || !data.primaryPath || (check.read && !persist)) return;
      await saveApp(loadedApp.id, {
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
        // Another tab may have updated the app since this frame began to load.
      }, { when: (saved) => saved.hash === loadedApp.hash || saved.hash === check.hash });
    })().finally(install.finish);
  };

  /** The boot page opened another build than the shell runs: the frame goes, as for a boot that failed. */
  const refuseBuild = () => {
    clearBadge();
    frame.clear("about:blank");
    resetPorts();
    const problem = `${app.name} opened a different build from the one installed. Open it again to reinstall it.`;
    pushLog(app.id, { level: "error", text: problem, time: Date.now() });
    if (persist) void updateApp(app.id, { problem, sandbox: undefined }, { when: (saved) => saved.hash === app.hash });
    onError(problem, "mismatch");
    visibility.failed();
  };

  const handleBootError = async (data: BootErrorData) => {
    install.finish?.();
    bootGen++;
    // A stale boot page's refusal never gets here: the frame opens it once more (staleBootPage).
    let moved = false;
    const code = data.code;
    // Gone from its host, or below the floor its publisher's DID document sets now (keepFloor): its newest build.
    // One that doesn't move shows AppView's TooOld, whose Update asks again.
    if (code === "gone" || code === "below-floor") {
      // Off the boot page first: the relaunch on the new build sets the same URL, which wouldn't load it again.
      frame.clear("about:blank");
      moved = await moveOn();
    }
    if (signal.aborted) return;
    // Moved: no error, the frame stays on its loading state and boots the new build (a shell that relaunches on the
    // change, like AppView, may get there first and dispose this).
    const next = moved ? await getApp(app.id) : undefined;
    if (signal.aborted) return;
    if (next) {
      replaceApp(asTried(next));
      hash = next.hash;
      boot();
      return;
    }
    // Only text: whatever else a message carries never reaches the page as it is.
    let problem = data.message || "Unknown error";
    // An app read from its URL that couldn't be read (no code: the boot page's fail) and that this device has no copy
    // of yet: say so plainly, offline above all.
    if (app.bundleUrl && code === undefined) {
      const host = new URL(app.bundleUrl).host;
      problem = navigator.onLine
        ? `${app.name} loads from ${host}, which can't be read right now. Try again in a moment. (${problem})`
        : `You're offline. ${app.name} loads from ${host}, and opens offline only once it has run on this device.`;
    }
    // No answer on the way, from Alto's side or the app's host (boot.ts gives an outage no code): no word about the app.
    if (options.onInterrupted && ((app.bundleUrl && code === undefined) || code === "network-not-checked" || code === "unreachable" || code === "publisher-unavailable"))
      return options.onInterrupted(problem, code);
    pushLog(app.id, { level: "error", text: problem, time: Date.now() });
    // App info shows what's kept: for an app that can no longer open, the words the person gets, not the check's.
    const shownProblem = noLongerOpens(code) ? `${app.name} can no longer open.` : code === "below-floor" ? `This version of ${app.name} is too old to open.` : problem;
    if (persist) void updateApp(app.id, { problem: shownProblem, sandbox: undefined }, { when: (saved) => saved.hash === app.hash });
    onError(problem, code);
    visibility.failed();
  };

  const handlers: SandboxFrameOptions = {
    ...page,
    onDocumentLoad: () => {
      page.onDocumentLoad?.();
      // Something else loaded in its place: the browser's own page for a line that is gone.
      clearTimeout(late);
      if (awaited && options.onInterrupted) late = setTimeout(pageSilent, READY_LATE_MS);
    },
    onBootReady: () => {
      awaited = false;
      clearTimeout(late);
      install.ready();
      const gen = ++bootGen;
      void answerReady(gen);
    },
    onNeedBundle: (post) => {
      path = "boot-transfer";
      // Copy, so the stored bundle is not detached by the transfer.
      const bundle = app.bundle.slice(0);
      post({ type: "alto:load", bundle, ...keyed(), path: startPath, trust: sandboxTrust(app) }, [bundle]);
    },
    onBootLoaded: handleBootLoaded,
    onBootError: (data) => void handleBootError(data),
    onEmpty: () => {
      // The direct URL found nothing stored, or the browser came back to the boot page; boot the long way (boot hides that
      // page again if it showed).
      if (keeps) void updateApp(app.id, { sandbox: undefined });
      boot();
    },
    onStuck: (error, reason) => {
      fileShellError(reason === "missing" ? "not-kept" : `not-opened/${reason}`, "An app was started again and again, and didn't open");
      void handleBootError(error);
    },
  };
  const frame = early?.frame ?? createSandboxFrame(iframe, handlers);

  /** True on a direct open. Otherwise the boot page reports when the copy is ready. */
  const open = (placed: InstalledApp, initialBootUrl: string, initialKey?: string) => {
    if (signal.aborted) return;
    replaceApp(placed);
    bootKey = initialKey;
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
      const warmActors = !startPath?.includes("alto-actor=")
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
      // A checked copy of another build than the record's: the boot checks it, and moves the record whole.
      (!app.bundleHash || known.bundleHash === app.bundleHash) &&
      isPrivateOrigin(origin, runsOn(app))
    ) {
      early?.attach(handlers, false);
      path = "direct";
      // The service worker opens the page only if it serves the build the boot page last checked (quickOpen), and
      // answers a page the bundle doesn't hold with its primary document, as the boot page's landing. No salt here: the
      // service worker serves the app the boot page bound this origin to, and the app never sees it.
      frame.openDirect(directOpenUrl(origin, known.bundleHash, startPath ?? known.primaryPath, app.trust?.identity?.keys));
      observe(app.trust, known.hash);
      if (app.followsUrl && app.bundleUrl && persist) {
        // Offline-first stale-while-revalidate: open immediately from cache, then check the URL's head in the background
        // so a newer build is picked up on the next open.
        const id = app.id;
        void checkHostedHead(app.bundleUrl, { did: app.bundleId, rangeHash: known.hash }, { signal }).then((res) => {
          if (!signal.aborted && res.status === "changed") void updateApp(id, { sandbox: undefined });
        });
      }
      return true;
    }
    if (!early?.attach(handlers, sameOrigin)) boot(false, initialBootUrl);
  };
  const install = frameInstall(signal, keeps, {
    open,
    onError,
    onSilent: pageSilent,
  });
  const start = () => {
    // Placed first, as every boot of an installed app is (bootTarget): after the cut, an app on an old label
    // opens on its new origin. An app this Alto is moving to another DID opens once that's done, as it then is
    // (afterMove).
    void import("../../apps/moves/did-moves")
      .then(({ afterMove }) => afterMove(app, getApp))
      .then((current) => bootTarget(asTried(current)))
      .then(install.start)
      .catch((error: unknown) => {
        if (signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        if (options.onInterrupted && isStaleChunk(error)) options.onInterrupted(message);
        else onError(message);
      });
  };
  return {
    frame,
    start,
    moveOn,
    get path() { return path; },
    dispose() {
      clearTimeout(late);
      stopChecking?.();
    },
  };
}
