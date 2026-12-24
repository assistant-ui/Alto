// The first open of an app from a link or an address: until the person presses in it, it gets what a web page gets,
// and no more. The one place that says so.
//
// An app whose record a link made (InstalledApp.fromLink "new") runs and shows, on this device, but whatever makes a
// file, runs its server with its network, puts a question to the person or shows another app inside it waits, silently,
// for their first press in its frame (sandbox.ts launch, backend.ts serveBackend). The press is kept on the record
// ("pressed"), so it is asked of nobody again. An app the person added themselves (the App Store, an install question,
// their own files, a build made here) has no mark, and waits for nothing.
//
// Who the person is waits for more than a press: their name, picture and handle reach an app's backend only after
// their yes for that app, which the cloud keeps (workers/cloud/people.ts). Adding the app is one, told from here
// (backend.ts tellAgreed).
import { getApp, onAppsChanged, updateApp, type InstalledApp } from "./apps";
import { CLOUD, parseLiveWorkerId } from "./live-workers/model";

export const unpressed = (app: Pick<InstalledApp, "fromLink"> | undefined): boolean => app?.fromLink === "new";

/** The person adds the app themselves, whatever brought it here first: no mark, as for any app they add. */
export async function addedByPerson(appId: string): Promise<void> {
  if ((await getApp(appId))?.fromLink) await updateApp(appId, { fromLink: undefined });
}

/** The person pressed in Alto for the app: opened it from Alto's own pages, joined one of its files or accepted an invite to one. As good as a press in it. */
export const pressedInAlto = (appId: string): Promise<void> => updateApp(appId, { fromLink: "pressed" }, { when: unpressed });

/** When the person last clicked or typed in the shell's own page: that press is the shell's, though the browser counts it for every frame. */
let shellInput = -Infinity;
if (typeof window !== "undefined") {
  const heard = () => (shellInput = performance.now());
  for (const type of ["pointerdown", "pointerup", "touchend", "keydown"]) window.addEventListener(type, heard, { capture: true, passive: true });
}
/** How long a browser counts a press at most (transient activation), and a little more. */
const ACTIVATION_MS = 5_500;
const LOOK_MS = 150;

/** Whether `iframe` is the one frame of the page the person can see, so a press in a frame was in it. */
const alone = (iframe: HTMLIFrameElement) =>
  [...document.querySelectorAll("iframe")].filter((f) => f.offsetWidth > 0 && f.offsetHeight > 0 && !f.closest("[inert]") && f.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false).every((f) => f === iframe);

/**
 * Whether the person's last press was in `iframe`: the page has transient activation, no press of the shell's own can
 * be what gave it, and the frame has the focus. A frame can take the focus by itself, never the activation. On a touch
 * screen Safari gives a tapped frame no focus: with none in any frame, the press was in the only one there is to see.
 */
export function pressedIn(iframe: HTMLIFrameElement): boolean {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return (activation?.isActive ?? true) && performance.now() - shellInput > ACTIVATION_MS && (document.activeElement === iframe || (document.activeElement?.tagName !== "IFRAME" && alone(iframe)));
}

/** Settles at the person's next press in `iframe`: one from before this was asked doesn't count. Rejects with `signal`'s reason. */
export function nextPress(iframe: HTMLIFrameElement, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let fresh = false;
    const end = () => (clearInterval(timer), signal.removeEventListener("abort", gone));
    const gone = () => (end(), reject(signal.reason));
    const timer = setInterval(() => {
      if (!pressedIn(iframe)) fresh = true;
      else if (fresh) (end(), resolve());
    }, LOOK_MS);
    if (signal.aborted) gone();
    else signal.addEventListener("abort", gone);
  });
}

/**
 * Settles at the person's first press in `iframe`, which runs `app`, or in the app anywhere else (another tab, another
 * window), and keeps it. Rejects with `signal`'s reason.
 */
export function firstPress(iframe: HTMLIFrameElement, app: Pick<InstalledApp, "id">, signal: AbortSignal): Promise<void> {
  // Kept first: what waited reads the record.
  const here = nextPress(iframe, signal).then(() => updateApp(app.id, { fromLink: "pressed" }, { when: unpressed, notify: true }).catch(() => {}));
  const elsewhere = new Promise<void>((resolve) => {
    const look = () =>
      void getApp(app.id).then((now) => {
        if (now && !unpressed(now)) resolve();
      });
    const off = onAppsChanged(look);
    signal.addEventListener("abort", off);
    // Pressed since the caller read the record.
    look();
  });
  return Promise.race([here, elsewhere]);
}

/** The requests of an unpressed app's page that don't wait: it starts, reads its own files and signs its own calls. */
const PASSIVE = new Set([
  "alto:hello",
  "alto:removed-done",
  "alto:move-file",
  "alto:files-list",
  "alto:files-recent",
  "alto:check-update",
  "alto:dbat-broker",
  "alto:agents-unwatch",
  // Only from a press as it is, so none waits for one.
  "alto:sign-in",
  "alto:share-sheet",
  "alto:agents-show",
  "alto:drafts-open",
]);

/**
 * Whether a page's request waits for the first press. Its build is told at once, but for its server's calls when it
 * lists hosts; where its token comes from too, but for another host than this Alto's, whose token names the person as
 * that host knows them. `file`: the frame's own, which a request that names none means.
 */
export function waitsForPress(app: Pick<InstalledApp, "network">, msg: { type: string; to?: unknown }, file: string | undefined): boolean {
  const to = msg.to === undefined ? file : msg.to;
  if (msg.type === "alto:dbat-broker" && (parseLiveWorkerId(to)?.host ?? CLOUD) !== CLOUD) return true;
  if (msg.type === "alto:dbat-build") return msg.to === "server" && !!app.network?.length;
  return !PASSIVE.has(msg.type);
}
