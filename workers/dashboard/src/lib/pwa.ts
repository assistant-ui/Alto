// appOS as an installed app: the dashboard's service worker (workers/dashboard/src/sw.js,
// production builds only), its updates (applied at once when nothing is in use, else when the page is next hidden),
// and the install affordances (beforeinstallprompt on Chromium, a Share-sheet hint on iOS Safari).
import { useSyncExternalStore } from "react";
import { appsInUse } from "./tabs";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface PwaState {
  /** A new version is installed and waiting for a reload. */
  updateReady: boolean;
  /** Chromium's install prompt, saved for the "Install appOS" button. */
  canInstall: boolean;
}

let state: PwaState = { updateReady: false, canInstall: false };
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
    window.addEventListener(type, () => (lastInput = Date.now()), { capture: true, passive: true });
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
let opening = false;

/** Stop issuing optional downloads while a Store install uses the connection. */
export function prioritizeApp(busy: boolean) {
  if (!busy && !opening) return;
  opening = busy;
  const type = busy ? "APP_OPENING" : "APP_VISIBLE";
  registration?.installing?.postMessage({ type });
  registration?.active?.postMessage({ type });
}

async function register() {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  registration = reg;
  const fill = () => reg.active?.postMessage({ type: "CACHE_LAZY" });
  void navigator.serviceWorker.ready.then(() => {
    if (opening) prioritizeApp(true);
    fill();
  });
  window.addEventListener("online", fill);
  // Only a worker that replaces a running one is an update; the first
  // install just takes over. "Running" is another worker: WebKit can report
  // a first install as "installed" after its clients.claim() already made it
  // the controller, and taking that for an update reloaded the page.
  let watched: ServiceWorker | null = null;
  const watch = (sw: ServiceWorker | null) => {
    if (!sw || sw === watched) return;
    watched = sw;
    if (opening) sw.postMessage({ type: "APP_OPENING" });
    const check = () => {
      const running = navigator.serviceWorker.controller;
      if (sw.state === "installed" && running && running !== sw) {
        waiting = sw;
        set({ updateReady: true });
        // A tab left open keeps no old appOS: the update applies at once when nothing is in use, else when the page is
        // next hidden, with "Update available · Reload" meanwhile. Open apps come back (tabs are kept) and relaunch.
        applyWhenQuiet();
      }
    };
    check();
    sw.addEventListener("statechange", check);
  };
  watch(reg.waiting);
  watch(reg.installing);
  reg.addEventListener("updatefound", () => watch(reg.installing));
  // Check for a new deploy when appOS comes back to the front, and hourly.
  const update = () => void reg.update().catch(() => {});
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") update();
  });
  setInterval(update, 60 * 60 * 1000);
}

/** How long after a click or key press here a reload still counts as cutting into what the person is doing. */
const INPUT_QUIET_MS = 5000;
let lastInput = 0;
let deferred = false;

/**
 * Applies the waiting version unless a reload would land on someone mid-action: an app open or opening, or a click or
 * key press in the last few seconds. Then it waits for the page to be hidden (another tab, app or the screen off).
 */
function applyWhenQuiet() {
  if (!opening && !appsInUse() && Date.now() - lastInput > INPUT_QUIET_MS) return applyUpdate();
  if (deferred) return;
  deferred = true;
  const hidden = () => {
    if (document.visibilityState !== "hidden") return;
    document.removeEventListener("visibilitychange", hidden);
    applyUpdate();
  };
  document.addEventListener("visibilitychange", hidden);
}

/** Activates the waiting version and reloads into it. */
let applying = false;
export function applyUpdate() {
  // Another tab may have activated it already: this page then only needs the reload.
  if (!waiting || navigator.serviceWorker.controller === waiting) return location.reload();
  if (!applying) navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
  applying = true;
  waiting.postMessage({ type: "SKIP_WAITING" });
}

/** Shows Chromium's install dialog. */
export async function promptInstall() {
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

/** Safari on iPhone or iPad, the only iOS browser with Add to Home Screen
 * for web apps (others put it elsewhere, or not at all). */
export function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}

const IOS_HINT_KEY = "appos:ios-install-hint";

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

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}

/** Bundle files opened with appOS (file_handlers in the manifest, Chromium
 * installed apps): hands them to `install`, the drop-to-install path. */
export function consumeLaunchQueue(install: (files: File[]) => void) {
  const queue = (window as Window & {
    launchQueue?: { setConsumer(consumer: (params: LaunchParams) => void): void };
  }).launchQueue;
  queue?.setConsumer(async (params) => {
    if (!params.files?.length) return;
    install(await Promise.all(params.files.map((h) => h.getFile())));
  });
}
