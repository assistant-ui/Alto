// Alto as an installed app: the dashboard's service worker (workers/dashboard/src/sw.js,
// production builds only), its updates (applied once every tab agrees: at once when nothing is in use or running,
// else when the page is hidden and its work done),
// and the install affordances (beforeinstallprompt on Chromium, a Share-sheet hint on iOS Safari).
import { useSyncExternalStore } from "react";
import { fileShellError } from "./error-filing";
import { errorMessage } from "./error-reports";
import { appsInUse } from "./tabs";
import { onActivity, workInFlight } from "./work";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface PwaState {
  /** A new version is installed and waiting for a reload. */
  updateReady: boolean;
  /** The person put its bar in the header away (UpdateBar): until a newer one. */
  updateDismissed: boolean;
  /** Chromium's install prompt, saved for the "Install Alto" button. */
  canInstall: boolean;
}

let state: PwaState = { updateReady: false, updateDismissed: false, canInstall: false };
const listeners = new Set<() => void>();
function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
export function usePwa(): PwaState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
}

let waiting: ServiceWorker | null = null;
let installEvent: BeforeInstallPromptEvent | null = null;

/** Registers the service worker (production only) and listens for installs. */
export function startPwa() {
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, () => ((lastInput = Date.now()), withdraw()), { capture: true, passive: true });
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as BeforeInstallPromptEvent;
    set({ canInstall: true });
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    set({ canInstall: false });
  });
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  holdShell();
  // Wait for first paint before registering. The worker schedules the lazy downloads separately.
  const schedule = () => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
    if (idle) idle(() => void register(), { timeout: 2000 });
    else setTimeout(() => void register(), 1000);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}

let registration: ServiceWorkerRegistration | undefined;
let opening: { did: string; timer: ReturnType<typeof setTimeout> } | undefined;

function signalOpening() {
  const type = opening ? "APP_OPENING" : "APP_VISIBLE";
  registration?.installing?.postMessage({ type });
  registration?.active?.postMessage({ type });
}

/** A late completion or picker timeout must not resume downloads over a newer Store open. */
export function prioritizeApp(did: string) {
  // Match the worker's limit if the install never gets as far as a visible app.
  clearTimeout(opening?.timer);
  const install = { did, timer: setTimeout(() => appVisible(did), 10_000) };
  opening = install;
  withdraw();
  signalOpening();
  return () => {
    if (opening === install) appVisible(did);
  };
}

export function appVisible(did: string) {
  if (opening?.did !== did) return;
  clearTimeout(opening.timer);
  opening = undefined;
  signalOpening();
}

async function register() {
  // Refused where the browser blocks workers, and failed when sw.js didn't load: Alto runs without it, and the next
  // load tries again.
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e: unknown) => {
    if (navigator.onLine) fileShellError("service-worker", errorMessage(e));
  });
  if (!reg) return;
  registration = reg;
  const fill = () => reg.active?.postMessage({ type: "CACHE_LAZY" });
  void navigator.serviceWorker.ready.then(() => {
    if (opening) signalOpening();
    fill();
  });
  window.addEventListener("online", fill);
  // A worker is an update only if this page doesn't already run its version (runsThisPage): not the first install,
  // nor a deploy this page was loaded after (a hard reload, or any load: navigations are network-first).
  let watched: ServiceWorker | null = null;
  const watch = (sw: ServiceWorker | null) => {
    if (!sw || sw === watched) return;
    watched = sw;
    if (opening) sw.postMessage({ type: "APP_OPENING" });
    // A newer version on its way: this page holds it back again until it agrees, even if it let a version go before.
    if (sw.state === "installing") {
      withdraw();
      holdShell();
    }
    const check = async () => {
      if (sw.state !== "installed" || sw === navigator.serviceWorker.controller) return;
      const runs = await runsThisPage(sw);
      // A late answer about a worker a newer one has since replaced decides nothing.
      if (sw !== watched || sw.state !== "installed") return;
      if (runs) return current(sw);
      pending(sw);
      // A tab left open keeps no old Alto: the update applies at once when nothing is in use, else when the page is
      // next hidden, with Update in the header meanwhile. Open apps come back (tabs are kept) and relaunch.
      applyWhenQuiet();
    };
    void check();
    sw.addEventListener("statechange", () => void check());
  };
  // A worker taking over this page (controllerchange): claimed() decides by what the page runs.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const sw = navigator.serviceWorker.controller;
    if (sw) void claimed(sw);
  });
  watch(reg.waiting);
  watch(reg.installing);
  reg.addEventListener("updatefound", () => watch(reg.installing));
  // Check for a new deploy when Alto comes back to the front, and hourly.
  const update = () => void reg.update().catch(() => {});
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") update();
  });
  setInterval(update, 60 * 60 * 1000);
}

/** How long after a click or key press here a reload still counts as cutting into what the person is doing. */
const INPUT_QUIET_MS = 5000;
let lastInput = 0;
let watchingVisibility = false;

/** A reload now would land on someone mid-action: an app open or opening, or a click or key press just now. */
const inUse = () => !!opening || appsInUse() || Date.now() - lastInput < INPUT_QUIET_MS;
/** A reload now would cut off work still running: an app's AI call, voice or dialog, or a bundle upload (work.ts). */
const working = workInFlight;

/**
 * Agrees to the waiting version at once when nothing is in use or running, and else each time the page is hidden
 * (another tab, app or the screen off) once its work has finished. Coming back to the page or any input takes the
 * agreement back while other tabs still hold the update.
 */
function applyWhenQuiet() {
  if (asked || (!inUse() && !working())) agree();
  // Already hidden: no visibilitychange comes to wait on.
  else if (document.visibilityState === "hidden") whenIdle();
  watchQuiet();
}

function watchQuiet() {
  if (watchingVisibility) return;
  watchingVisibility = true;
  document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? withdraw() : whenIdle()));
  // Activity after this tab agreed (an app frame waking or opening, work starting: work.ts) takes the agreement back;
  // hidden, it agrees again once its work is done.
  onActivity(() => {
    withdraw();
    whenIdle();
  });
}

/** The new version's worker controls this page now: from here on, nothing needs the lock and every move is a reload. */
let moved = false;

/**
 * The new version took over this page. A tab that agrees now (decided from its state at this moment) reloads into it.
 * One in use, whether it activated the update, took its agreement back, or never saw the update arrive, stays as it
 * is with Update in the header, and reloads on Update or once it is hidden and its work done (agree).
 */
async function claimed(sw: ServiceWorker) {
  const reload = (agreed || activating) && !inUseNow();
  activating = false;
  agreed = false;
  clearTimeout(retry);
  releaseActivation();
  // Already its version (the first install, or a page loaded after the deploy): nothing to move to.
  if (await runsThisPage(sw)) return pending(null);
  moved = true;
  // Decided again after the worker answered: an app opened or work started meanwhile keeps the page, with Update.
  if (reload && !inUseNow()) return location.reload();
  pending(sw);
  watchQuiet();
  if (document.visibilityState === "hidden") whenIdle();
}

function whenIdle() {
  if (!waiting || document.visibilityState !== "hidden") return;
  if (working()) return void setTimeout(whenIdle, 1000);
  agree();
}

// The new version's worker deletes the old version's caches as it activates, and a tab still running the old version
// loads its lazy files from them. So a tab holds "appos-shell" shared while it runs and hasn't agreed, and the update
// activates only when no tab holds it. An agreeing tab never queues for the lock, where a tab taking its agreement
// back would wait behind it: it only takes it whole if no one holds it now (ifAvailable), checks it still agrees, and
// then posts SKIP_WAITING; else it tries again in a second. Each agreeing tab then reloads into the new version.
// Without Web Locks, a tab agrees for itself alone.
const SHELL_LOCK = "appos-shell"; // cross-tab: tabs on the previous build hold it, so its "appos" stays
let shellHeld = false;
let releaseShell = () => {};
/** Resolves once this tab's shared hold has gone. */
let shellGone: Promise<unknown> = Promise.resolve();
function holdShell() {
  if (shellHeld || !navigator.locks) return;
  shellHeld = true;
  const held = new Promise<void>((resolve) => (releaseShell = resolve));
  shellGone = navigator.locks.request(SHELL_LOCK, { mode: "shared" }, () => held);
}

let agreed = false;
let activating = false;
let retry: ReturnType<typeof setTimeout> | undefined;

function agree() {
  if (moved) return location.reload();
  if (!waiting || agreed || activating) return;
  agreed = true;
  if (!navigator.locks) return void ((activating = true), activate());
  shellHeld = false;
  releaseShell();
  void shellGone.then(tryActivate);
}

function tryActivate() {
  clearTimeout(retry);
  if (!agreed || activating) return;
  void navigator.locks.request(SHELL_LOCK, { ifAvailable: true }, (lock) => {
    if (!lock) {
      if (agreed) retry = setTimeout(tryActivate, 1000);
      return;
    }
    if (!agreed) return;
    // Decided from the state now: an app that woke with no event to say so takes the agreement back here.
    if (inUseNow()) return void withdraw();
    activating = true;
    activate();
    // Held until the new version takes over this page (claimed).
    return new Promise<void>((resolve) => (releaseActivation = resolve));
  });
}
let releaseActivation = () => {};

/** Update pressed, for the pending version: asked for here, so this tab's own use doesn't hold it back. */
let asked = false;
let askedAt = 0;
/** How long Update waits for its update to activate before reloading anyway, into the newest page from the network. */
const RELOAD_WAIT_MS = 1000;
/** Still agreeing at the moment of activation: hidden, or visible and quiet; with no work in flight either way. */
const inUseNow = () => !asked && (working() || (document.visibilityState === "visible" && inUse()));

/** Takes the agreement back, unless the update is already activating: this tab holds "appos-shell" again. */
function withdraw() {
  if (!agreed || activating || asked) return;
  agreed = false;
  clearTimeout(retry);
  holdShell();
}

/**
 * Whether `sw` runs this page's version: every built file the page has loaded (index.html's links, and the lazy chunks
 * and styles added since) is one of its build's (sw.js RUNS_ON). A worker that doesn't answer counts as another
 * version.
 */
function runsThisPage(sw: ServiceWorker): Promise<boolean> {
  const paths = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>("script[src], link[href]")]
    .map((el) => new URL(el instanceof HTMLScriptElement ? el.src : el.href, location.href))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith("/assets/"))
    .map((url) => url.pathname);
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => resolve(false), 3000);
    port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data === true);
    };
    sw.postMessage({ type: "RUNS_ON", paths }, [port2]);
  });
}

/**
 * This page already runs `sw`'s version: it holds nothing back, shows no update, and starts that version if no tab
 * holds it back (claimed() then finds nothing to move to).
 */
function current(sw: ServiceWorker) {
  pending(null);
  shellHeld = false;
  releaseShell();
  void shellGone.then(() =>
    navigator.locks?.request(SHELL_LOCK, { ifAvailable: true }, (lock) => {
      if (!lock) return;
      sw.postMessage({ type: "SKIP_WAITING" });
      return new Promise<void>((resolve) => (releaseActivation = resolve));
    }),
  );
}

/**
 * The version this page would move to, and Update in the header with it: set together, always here. A change of version drops
 * any agreement or activation aimed at the one before (a worker a newer one replaced, or none now) and lets its lock
 * go; for a new version, this page holds it back again until it agrees.
 */
function pending(sw: ServiceWorker | null) {
  if (sw !== waiting) {
    agreed = false;
    activating = false;
    // An Update pressed in the last second means "update me": it carries over to this newer version. One pressed
    // before that was for the old version only.
    asked = Date.now() - askedAt < RELOAD_WAIT_MS;
    clearTimeout(retry);
    releaseActivation();
    if (sw) holdShell();
    set({ updateDismissed: false });
  }
  waiting = sw;
  set({ updateReady: !!sw });
}

function activate() {
  waiting?.postMessage({ type: "SKIP_WAITING" });
}

/**
 * Update, or the account menu's Reload to update: this tab agrees, and if another tab still runs the old version and keeps the new one
 * waiting, this one reloads anyway, into the newest page from the network, still under the old worker.
 */
export function applyUpdate() {
  if (!waiting) return location.reload();
  asked = true;
  askedAt = Date.now();
  agree();
  setTimeout(() => activating || location.reload(), RELOAD_WAIT_MS);
}

/** Puts Update away in the header until a newer version. This one still applies as it would: hidden, or at the next load. */
export const dismissUpdate = () => set({ updateDismissed: true });

/** Shows Chromium's install dialog. */
async function promptInstall() {
  const e = installEvent;
  if (!e) return;
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === "accepted") {
    installEvent = null;
    set({ canInstall: false });
  }
}

/** Running as an installed app (Home Screen on iOS, or a desktop window). */
export function isStandalone(): boolean {
  return (
    matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iOS or iPadOS (iPadOS says Macintosh, with touch), in any browser. */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Safari on iPhone or iPad, the only iOS browser with Add to Home Screen
 * for web apps (others put it elsewhere, or not at all). */
export function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  return isIos() && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}

const IOS_HINT_KEY = "alto:ios-install-hint";

/** The iOS Add to Home Screen hint shows once, in Safari, when not installed. */
export function shouldShowIosHint(): boolean {
  if (!isIosSafari() || isStandalone()) return false;
  try {
    return localStorage.getItem(IOS_HINT_KEY) === null;
  } catch {
    return false;
  }
}

export function dismissIosHint() {
  try {
    localStorage.setItem(IOS_HINT_KEY, "seen");
  } catch {
    // Private mode: it shows again next time, which is fine.
  }
}

/** Shows the iOS hint again (components/PwaPrompts.tsx). */
export const SHOW_IOS_HINT = "alto:show-ios-hint";

const showIosHint = () => void window.dispatchEvent(new Event(SHOW_IOS_HINT));
const promptNow = () => void promptInstall();
/** Installs Alto as an app of its own: Chromium's install dialog, or on an iPhone the hint that says how. Undefined where it can't be installed, or already is. */
export function useInstall(): (() => void) | undefined {
  const { canInstall } = usePwa();
  return canInstall ? promptNow : isIosSafari() && !isStandalone() ? showIosHint : undefined;
}

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}

/** Bundle files opened with Alto (file_handlers in the manifest, Chromium
 * installed apps): hands them to `open`. */
export function consumeLaunchQueue(open: (files: File[]) => void) {
  const queue = (window as Window & {
    launchQueue?: { setConsumer(consumer: (params: LaunchParams) => void): void };
  }).launchQueue;
  queue?.setConsumer(async (params) => {
    if (!params.files?.length) return;
    open(await Promise.all(params.files.map((h) => h.getFile())));
  });
}
