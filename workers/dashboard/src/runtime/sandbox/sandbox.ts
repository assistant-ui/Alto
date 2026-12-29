import { frameVisibility } from "./frame-visibility";
import { drawsWith, leavesKeyboard, NOT_IN_PICTURE, PICTURE_FLAGS } from "./picture";
import { openSettings } from "../../shell/settings/open";
import { getApp, onAppsChanged, updateApp } from "../../apps/records/store";
import { sandboxTrust, type InstalledApp, type VerifiedSummary } from "../../apps/records/model";
import { authorLine } from "../../lib/publisher";
import { asTrust, canOpenCached, PUBLISHER_REQUIRED, type Trust } from "../../../../../packages/app-bundle/src/swbn/identity";
import { backendApp } from "../backend/app";
import { serveBackend } from "../backend/port";
import { saveHosted } from "../../apps/install/install-hosted";
import { checkLoadedBuild } from "./loaded-build";
import { hex, sha256, sha256Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { CloudError } from "../../platform/cloud/request";
import { loadAccount, onSignIn } from "../../account/session";
import { fileHost } from "../../../../../packages/sdk/src/dbat.ts";
import { CLOUD, parseLiveWorkerId } from "../../lib/live-workers/model";
import { liveWorkerHost } from "../live-workers/hosts";
import { fileAppErrorReport, fileAppPerfReport, fileShellCount, fileShellError, noLongerOpens, reportOpenRefusal } from "../../lib/error-filing";
import { getLiveFile, type LiveFile } from "../../files/livefile/records";
import { keepsFilesOnHosts } from "../../files/create";
import { saveTab } from "../../files/drafts/drafts";
import { noHosts } from "../../files/picker/picker";
import { PERMISSIONS } from "../../files/library";
import { isExploreApp } from "../../lib/public-apps";
import { onStoreShown, toldTo } from "../../lib/store-shown";
import { assistantNow, closeChat, openChat, toggleChat, type Front } from "../../agents/assistant/assistant";
import { appDids } from "../../agents/sessions/agent-start";
import { liveFileUrl } from "../../files/livefile/protocol";
import { serveLiveFile } from "../../files/livefile/serve";
import { logFromMessage, markRunning, pushLog } from "../../lib/logs";
import { noteOpen, updateNow } from "../../apps/updates/updates";
import { whenQuiet } from "../../apps/updates/build-moves";
import { externalUrl, openPage } from "../../lib/external-link";
import { linkedPage } from "../../shell/shell-paths";
import { firstPress, framePresses, mayBePressed, type Press, pressedIn, pressedInAlto, TELLS_PRESS, unpressed, waitsForPress } from "../../lib/first-open";
import { askDropChats, askLink, askMineChats, askReadChats, askStart } from "../../lib/press-question";
import { say } from "../../lib/say";
import { appVisible } from "../../lib/pwa";
import { askToRaiseLimit, askToSetUpAi, refreshAccountGrants, requestPermission } from "../permissions/permissions";
import { declares, notDeclared } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { mayAct, RATE_LIMITED, isShellAction } from "../../shell/shell-actions";
import { askInstead } from "../../lib/ai-instead";
import { identitySummary } from "../../../../../packages/app-bundle/src/swbn/verify";
import { onThemeChanged, theme } from "../../lib/theme";
import { checkHostedHead, watchKeys, createSandboxFrame, confirmTrust, directOpenUrl, type BootErrorData, type BootLoadedData, type FramePost, type SandboxFrameOptions } from "./sandbox-frame";
import type { StoreBoot } from "../../lib/store-boot";
import type { BlankError } from "../../../../sandbox/src/blank";
import { ask as askKept, askKey, keep, keepKey } from "../../platform/storage/kept";
import { bootTarget, runsOn } from "../../lib/origins";
import { SDK_REQUESTS, READ_ONLY } from "./messages/sdk-requests";
import { Signs, signWords } from "./sign-words";
import { serveEmbeds, type EmbeddedSelection, type EmbedOf } from "./embeds";
import { addShellPart, askToLeave } from "../../lib/dbcr";
import { hostSignIn } from "./sign-in-start";
import { takeOpenStart } from "../../lib/opening";
import { sandboxOrigin, NO_APP_HOST } from "./origin";
import { trackFrame } from "./erase";
import { openShare } from "../../files/sharing/open-share";
import { ownFile, told, cloudRequest } from "./messages/sdk-handler";
import { inlineFrames } from "./inline-frames";
import { framePorts } from "./messages/ports";
import { frameCapabilities } from "./messages/capabilities";
import { frameAccess } from "./messages/access";
import { OWN_ASSISTANT } from "../../../../../packages/app-bundle/src/app-roles";
import { frameWatches } from "./messages/watches";
import { frameOffers, type AppOffer } from "../../agents/assistant/offers";
import { DEVICE, hostLabel } from "../../files/location";
import { beginsInPage } from "../../files/drafts/guest-files";
import { makeBegun, moveToHost } from "../../files/move-to-host";
import { signInPage } from "../../account/identity/access";
import { tellAgreed } from "../backend/cloud";
import { uploadedBuild } from "../backend/builds";
import { warmBackend } from "../backend/warm-info";
import { appHash, isHosted } from "../../apps/bundles/bytes";
import { readHosted, takeRead } from "../../apps/bundles/hosted";

/**
 * Whose an app's device key is here (kept.ts keepKey): the person signed in to Alto, "" on a shell with no one
 * signed in; null while the sign-in can't be read (the page then keeps its own and tells the shell nothing).
 */
async function keyOwner(): Promise<string | null> {
  const a = await loadAccount();
  if (a.status === "signed-in") return a.user.id;
  return a.status === "loading" || (a.status === "unavailable" && a.unreachable) ? null : "";
}

const NEEDS_GESTURE = "Settings opens only from the person's click or key press in the app, within a few seconds of it.";
const LINKS_QUIET = "Alto already asks the person about a link, or they said no twice in a row: it asks again a minute after that.";
const NEEDS_OPEN_GESTURE = "A web page opens only from the person's click or key press in the app, within a few seconds of it.";
const NEEDS_SIGN_IN_GESTURE = "Alto's sign-in opens only from the person's click or key press in the app, within a few seconds of it.";
const NEEDS_REDIRECT_GESTURE = "A sign-in takes the tab only from the person's click or key press in the app.";
/** How long after the person's click in the app its sign-in may still take the tab (sandbox's tappedAt). */
const TAP_MS = 2 * 60_000;

const NEEDS_SHARE_GESTURE = "The Share sheet opens only from the person's click or key press in the app, within a few seconds of it.";
const NEEDS_DRAFT_GESTURE = "alto.drafts.open shows a draft only from the person's click or key press in the app, within a few seconds of it.";
const NEEDS_SHOW_GESTURE = "alto.agents.show opens Agents only from the person's click or key press in the app, within a few seconds of it.";

/**
 * Whether the person just clicked or typed in `iframe`: this page has transient user activation (a click or key press
 * in a frame gives it to every frame above, for a few seconds) and the focus is in that frame, not elsewhere in the
 * shell; on a touch screen Safari moves no focus, and first-open.ts pressedIn tells. A browser without
 * navigator.userActivation goes by the focus alone.
 *
 * Good enough for what the person then sees and can refuse. A press in the shell counts too, once the frame has the
 * focus, and a frame can take that itself: what must follow a press in this very app goes by first-open.ts
 * framePresses.
 */
function clickedIn(iframe: HTMLIFrameElement): boolean {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return ((activation?.isActive ?? true) && document.activeElement === iframe) || pressedIn(iframe);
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

export type LocationHandler = (path: string, step: { push: boolean; state: unknown; owned?: boolean; leaving: boolean; from?: [number, number]; by?: number }) => boolean | void;

export interface LaunchHandlers {
  onError: (message: string, code?: string) => void;
  /** The app's own document has loaded; safe to show the frame. */
  onAppLoaded: (timing: OpenTiming) => void;
  /** The frame must be hidden again (a direct open fell back to booting). */
  onHide: () => void;
  /**
   * The app's page moved (load, pushState, hash change). `step`: a step the shell takes into its own history, with the
   * page's history state, once the shell owns the page's history (alto:own-history). `owned`: whether the page says
   * the shell owns it now (undefined from an older sandbox). `leaving`: it goes to `path`, another page of the app's,
   * which reports next. `from`: how far the page it left was scrolled. `by`: the app's own history.go(by).
   * True when a step was added for it.
   */
  onLocation?: LocationHandler;
  /** The count the app wants on its tab (alto.setBadge), a whole number, 0 or more; 0 as each launch or reboot starts. */
  onBadge?: (count: number) => void;
  /** The app asked for a fresh launch (alto.restart()): a new frame, with the grants as they are now. */
  onRestart?: () => void;
  /** The sandbox verified the app's signature and identity. */
  onIdentity?: (identity: VerifiedSummary) => void;
  /**
   * What the app's backend calls found about the person's access to the file this frame runs: signed out, the
   * sign-in not readable just now, not a member of its LiveWorker, or (null) an answer that clears what the last one
   * found. A refusal from another LiveWorker than the file's says nothing about the file. `unread`: the file never
   * opened here, and won't as things are, so whatever the app draws isn't it. `start`: starts an app a link brought, for the person's press in Alto (needs-start).
   */
  onAccess?: (problem: AccessProblem | null, unread: boolean, start: () => Promise<void>) => void;
  /**
   * The frame is shown outside a tab (Developer's preview): a file of its own the app opens or makes
   * (alto.files.open(address), newLiveFile(), openLiveFile()) comes here, by its live file's id, not to a tab.
   */
  onOpenFile?: (id: string) => void;
  /** What the app says is selected in it (alto.setSelection); null for nothing, and once its page goes. */
  onSelection?: (selection: EmbeddedSelection | null) => void;
  /** What the app offers the person's assistant (alto.experimental.assistant); null for nothing, and once its page goes. Only a tab's frame has it: nobody hears another's. */
  onOffer?: (offer: AppOffer | null) => void;
  /**
   * The app has painted something; Explore, only once its list is drawn (it asks for the person's rows then), and false
   * when it stopped at an error of its own, with nothing left to see.
   */
  onDrawn?: (drawn: boolean) => void;
  /**
   * The app threw and its page stayed empty (workers/sandbox/src/blank.ts): the error, or null once the page shows
   * something after all. Never while the shell still owes the app an answer: it may be waiting for that.
   */
  onBlank?: (error: BlankError | null) => void;
  /** The frame is the assistant's, in its panel: its key was pressed there, which closes the panel. */
  onAssistantKey?: () => void;
}

/**
 * sign-in-required: signed out, and the app's server (its route handlers) answered so: it runs only signed in.
 * needs-account: signed out, and the app asked for a file, which it keeps in accounts alone (files/create.ts keepsFilesOnHosts).
 * needs-start: a link brought the app, and it asked for a file before the person's first press (first-open.ts).
 * missing: the file was deleted or never was there; no-answer: its host didn't answer. Both only of a file not read yet.
 */
export type AccessProblem = "signed-out" | "sign-in-required" | "unreachable" | "no-answer" | "not-member" | "missing" | "needs-account" | "needs-start";
/** What an app asks for a file with: alto.files.open() and create(), and alto.newLiveFile(). */
const WANTS_FILE = new Set(["alto:files-open", "alto:files-new", "alto:new-grain"]);

export interface LaunchOptions {
  /**
   * The frame is covered while it loads, not hidden, so it paints (AppView's panes): it shows once its page has painted
   * and released its holds (alto.delayShow()). Otherwise at its page's load, as a hidden frame doesn't paint.
   */
  paints?: boolean;
  /** A first Store install can already have boot.html loading in this iframe. */
  early?: StoreBoot;
  /** Land on this path instead of the primary document. */
  startPath?: string;
  /** The frame counts as an opening of the app, and what the sandbox holds is remembered (installed apps only). Default true. */
  persist?: boolean;
  /** Whoever opens it draws what needs-account and needs-start say over the frame, with their button. Without it neither is found while the app waits for its first press, and a browser that isn't sure of one keeps asking (askStarted). A file request refused as signed out finds needs-account either way. */
  covers?: boolean;
  /** The live file (file) this frame runs; the SDK reads it (alto.liveFile()). */
  liveFile?: LiveFile;
  /** The frame is a page another app shows (src/runtime/sandbox/embeds.ts): who, the selection there, and where its height goes. */
  embed?: EmbedOf;
  /** The frame only draws (picture.ts): whatever else its app asks for isn't there. The copy the boot page checked is kept all the same. */
  picture?: boolean;
  /** Nor does it keep the keyboard. */
  untouched?: boolean;
  /** The frame is the assistant's, in its panel: what it hears of what is in front (assistant.ts). No other frame has it. */
  front?: Front;
  /** Keeps the hosting tab awake while background work (AI stream, voice capture, prompts/pickers) runs. */
  hold?: () => () => void;
  /** Whether the person can see the frame now. Default: whenever the window shows. */
  looked?: () => boolean;
  /**
   * Settles once the person sees the frame: a frame that loads behind what shows (a hover or a press warming it up,
   * src/lib/opening.ts, or a tab launched in the background) puts no question to them till then (permission prompts,
   * and shell actions, shell-actions.ts: tabs, pickers, dialogs, sign-in, Alto's delete and fork questions), so pointing at an app never asks anything. Such a call waits;
   * one a grant already answers doesn't, but AI, the microphone and connections, which wait even where they are allowed. A frame stopped unseen ends the waits: each is refused ("closed"), so its
   * awake hold goes too. Default: seen.
   */
  seen?: Promise<void>;
  /**
   * The frame starts before it is known who is signed in, as whoever was here last: true once that is settled and it is them.
   * Until then the app gets nothing at all: no answer, so no file, no token and no kept word of theirs, only its own code.
   * False: it never does, and whoever launched it takes the frame away.
   */
  known?: Promise<boolean>;
}

/** What a frame may say before it is `known` whose it is: that it painted, which gives it nothing. */
const BEFORE_KNOWN = new Set(["alto:painted", "alto:hold", "alto:release"]);

const { embedShell, showAssistant, tryApp, showFileIn } = inlineFrames(launch);
export { showAssistant, tryApp, showFileIn };

/** How often an app's badge changes on its tab at most (alto.setBadge). */
const BADGE_MS = 250;

/** The moves to a gone build's newest going on now (launch's moveOn), by app and build. */
const movesGoing = new Map<string, Promise<boolean>>();

/** Each running launch's way to hear and answer its app no more, but for its open files, where the app's last words go. */
const quiets = new Set<() => void>();
/** Alto stopped (main.tsx): no app's page gets anything from it any more, and what one had going, the microphone or an answer of AI, ends. */
export const quietApps = (): void => quiets.forEach((quiet) => quiet());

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
  { onError: shown, onAppLoaded, onHide, onLocation, onBadge, onRestart, onIdentity, onAccess, onOpenFile, onSelection, onOffer, onDrawn, onBlank, onAssistantKey }: LaunchHandlers,
  { startPath, persist = true, covers = false, liveFile, embed, picture = false, untouched = false, front, early, paints = false, hold, looked = () => document.visibilityState === "visible", seen: shows = Promise.resolve(), known }: LaunchOptions = {},
): () => void {
  // Settles once the person sees the frame (LaunchOptions.seen); stopped unseen, it is refused, ending every wait on it.
  let unseen = (_: Error) => {};
  const seen = new Promise<void>((resolve, reject) => {
    unseen = reject;
    void shows.then(resolve);
  });
  seen.catch(() => {});
  /** Until it is known whose the frame is (LaunchOptions.known); each message waits in its turn. */
  let awaited = known?.catch(() => false);
  void awaited?.then((theirs) => theirs && (awaited = undefined));
  /** Whether what the boot page checked is kept, so the app's next frame opens at once: a picture's too, though it isn't an opening of the app (`persist`). */
  const keeps = persist || picture;
  const abort = new AbortController();
  // An app a link brought waits for the person's first press in it for whatever needs one (first-open.ts).
  const waiting = unpressed(app);
  /** The person's presses in this app. */
  const presses = framePresses(iframe);
  /** Ends the wait on the person's yes to Alto, also where it can't be kept. */
  let saidYes = () => {};
  const pressed = waiting ? Promise.race([firstPress(presses, app, abort.signal), new Promise<void>((done) => (saidYes = done))]) : Promise.resolve();
  pressed.catch(() => {});
  /**
   * The one way to wait for that press. In a browser that doesn't say where a press was, one here may not be sure (another
   * app is in sight too): then Alto asks, so that no wait is without an end the person can see. After a no, a press asks
   * again a minute later at the earliest.
   */
  const started = (): Promise<void> => {
    if (waiting && !TELLS_PRESS && !settled && !disposed) unsure ??= setInterval(askStarted, 500);
    return pressed;
  };
  let unsure: ReturnType<typeof setInterval> | undefined;
  let quietUntil = 0;
  let settled = false;
  /** When the frame's page last told of a press (alto:pressed). It may make that up, so it leads to a question at most. */
  let toldAt = -Infinity;
  void pressed.then(() => ((settled = true), clearInterval(unsure)), () => {});
  /** The person said in Alto that the app may start: over its page (AppView) or to Alto's question. It starts also where that can't be kept. */
  const startNow = async () => {
    await pressedInAlto(app.id, true).catch(() => say(`${app.name} started, but Alto couldn't keep that on this device. It asks again the next time you open it.`, true));
    saidYes();
  };
  const askStarted = () => {
    // It is said over the page already (covers), and no press reaches it there.
    if (picture || access.problem === "needs-start" || access.problem === "needs-account") return;
    if (performance.now() < quietUntil || !(pressedIn(iframe) || mayBePressed(toldAt))) return;
    quietUntil = Infinity;
    void presses.settled()
      .then(() => showing(async () => {
        // Pressed here for sure, started elsewhere or closed meanwhile.
        const now = await getApp(app.id);
        if (disposed || settled || presses.latest() || !unpressed(now) || !(await askStart(app.id))) return;
        await startNow();
      }))
      .catch(() => {})
      .finally(() => (quietUntil = performance.now() + 60_000));
  };
  let stopMove: (() => void) | undefined;
  // A press in a file someone shared with the person is their yes to its app knowing who they are, as Join is: a sure
  // one, so with none it isn't told.
  const file = app.fromLink && !embed && parseLiveWorkerId(liveFile?.actor)?.host === CLOUD ? liveFile!.actor : undefined;
  if (file) void presses.next(abort.signal).then(() => currentApp()).then((a) => tellAgreed(backendApp(a), file)).catch(() => {});
  // Its hosts are allowed from then on, for a page that was told its build before.
  if (waiting && app.network?.length) void pressed.then(() => currentApp()).then((a) => uploadedBuild(backendApp(a))).catch(() => {});
  // A file on this device it began on moves to the person's host after that, as a first open's does before the page
  // loads. The frame starts again on it, so only where nobody sees: once its pane or the window is out of sight and
  // nothing in it waits to be saved. Else the next open moves it (alto:hello), or Share, which needs it there. One that
  // began in its page is made in it, with no new start (files/move-to-host.ts makeBegun).
  const local = !embed && app.movesIn && liveFile?.kind === "local" && !liveFile.live && !(liveFile.unmade && beginsInPage(app)) ? liveFile.id : undefined;
  const moveIn = async (): Promise<string | undefined> => {
    if (!local || !onRestart || disposed) return undefined;
    const [a, file] = await Promise.all([currentApp(), getLiveFile(local)]);
    const actor = file?.kind === "local" ? await moveToHost(a, local) : file?.actor;
    if (actor && !disposed) onRestart();
    return actor;
  };
  if (waiting && local) {
    void pressed.then(() => {
      if (!disposed) stopMove = whenQuiet({ frames: () => [iframe], working: () => ports.busy() || looked(), looked, move: () => void moveIn().catch(() => {}) });
    }, () => {});
  }
  /**
   * Runs `act`, which puts something of the shell's before the person (a dialog, a sheet, a tab, its words) for this
   * app: once they see the frame, and within the app's limit (shell-actions.ts). Every message that does so goes through
   * here, or, where it needs the person's press in the frame, through refusal below: nothing else asks mayAct.
   */
  const showing = async <T>(act: () => T | Promise<T>): Promise<T> => {
    await seen;
    if (!mayAct(app.id)) throw new CloudError("rate-limited", RATE_LIMITED);
    return act();
  };
  /** Why what the app asks for isn't opened now: no press of the person's in its frame (`needs` says so), or over its limit. Synchronous, so the press still counts for the browser. */
  const refusal = (pressed: boolean, needs: string): { error: string; message: string } | undefined =>
    !pressed ? { error: "needs-user-gesture", message: needs } : !mayAct(app.id) ? { error: "rate-limited", message: RATE_LIMITED } : undefined;
  /** Whether the person sees the frame, once they do; false when it stopped before. */
  const shownYet = () => seen.then(() => true, () => false);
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
  let path: OpenPath = "boot-cached";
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
      // Frames of one app that find its build gone at once (two of its files) share one move: a second ask would be
      // within updateNow's wait, answer none, and fail its frame.
      const key = `${app.id} ${from}`;
      move = movesGoing.get(key);
      if (!move) {
        move = isHosted(app) && !app.followsUrl ? updateNow(app.id).then(async (r) => r.status === "updated" && (await getApp(app.id))?.bundleHash !== from, () => false) : Promise.resolve(false);
        movesGoing.set(key, move);
        void move.finally(() => movesGoing.delete(key));
      }
      moves.set(from, move);
    }
    return move;
  };
  const ports = framePorts();
  const access = frameAccess({ liveFile, embed, onAccess, onRestart, startNow, post: (message) => frame.post(message), signal: abort.signal });
  // Until its first press an app a link brought gets no file, and most draw nothing before they have one: a blank page gives
  // the person nothing to press, so Alto says over it what it waits for. `making`: it makes the file itself, with no dialog.
  const wantsFile = async (making = false) => {
    if (!covers || !waiting || settled || liveFile?.actor || liveFile?.actors || liveFile?.live) return;
    const none = await noHosts();
    if (!settled && !disposed) access.found(none && (making || keepsFilesOnHosts(app)) ? "needs-account" : "needs-start");
  };
  void pressed.then(() => access.problem === "needs-start" && access.found(null), () => {});
  // What the app keeps here for the person alone follows (alto-ui/own-kept), in no SDK type. A frame that has no address
  // yet hears nothing: its app asks who it is as it opens.
  const offSignIn = onSignIn((now) => awaited || frame.post({ type: `alto:${now}` }));
  let latest: Promise<InstalledApp> | undefined;
  const currentApp = () => (latest ??= getApp(app.id).then((a) => a ?? app));
  const capabilities = frameCapabilities({ appId: app.id, liveFile, started, currentApp, seen, shownYet, showing, hold, canRestart: !!onRestart, ports });
  const offApps = onAppsChanged(() => (latest = undefined));
  /** Keeps what this frame's open found of its app, and reads the app again: Alto's questions say who it is by (publisher.ts), as checked now. */
  const saveApp = async (...write: Parameters<typeof updateApp>) => {
    await updateApp(...write);
    latest = undefined;
  };

  // The app's badge: its last count within BADGE_MS goes on, so an app that sets it in a loop redraws nothing more often.
  let badge = 0;
  let badgeTimer: ReturnType<typeof setTimeout> | undefined;
  const clearBadge = () => {
    clearTimeout(badgeTimer);
    badgeTimer = undefined;
    onBadge?.(0);
  };
  clearBadge();
  const visibility = frameVisibility(paints, () => {
    const ms = Math.round(performance.now() - start);
    performance.measure("alto:open", { start, end: performance.now() });
    appVisible(app.bundleId);
    console.info(`[alto] ${app.name} ready in ${ms} ms (${path})`);
    onAppLoaded({ ms, path });
  }, onHide, onBlank);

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
      frame.openBoot(bootUrl);
      return;
    }
    // Resolves the app's placed origin and copy key for salted origins (src/lib/origins.ts).
    void bootTarget(app).then(
      ({ url, key }) => {
        if (disposed) return;
        bootKey = key;
        frame.openBoot(url);
      },
      (error: unknown) => onError(error instanceof Error ? error.message : String(error)),
    );
  };

  // The pages of other apps this frame shows (src/runtime/sandbox/embeds.ts), from its first alto:embed; none for a shown page.
  let embeds: ReturnType<typeof serveEmbeds> | undefined;
  const offers = onOffer && !embed && !picture && !app.remote
    ? frameOffers({
        app: currentApp,
        file: liveFile,
        started,
        post: (message) => frame.post(message),
        tell: onOffer,
        // As the assistant's key (below): only a press in this very app opens it.
        open: () => void presses.settled().then(() => (presses.now() ? showing(openChat) : undefined)).catch(() => {}),
      })
    : undefined;
  const watches = frameWatches(front, embed, liveFile, (message) => frame.post(message), abort.signal);
  /** The app went back or forward by itself (alto:location `by`), with no press since its last step. */
  let wentAlone = false;
  /** The boot page's alto:ready: what it should load. */
  let bootGen = 0;
  const answerReady = async (gen: number) => {
    hash ??= await sha256Hex(app.bundle);
    if (disposed || gen !== bootGen) return;
    if (app.remote) {
      // An app from a URL: the boot page checks the origin is its URL's.
      frame.post({ type: "alto:remote", url: app.remote.url, start: app.remote.start, path: startPath });
    } else if (app.bundleUrl) {
      // An app its host serves (src/apps/bundles/hosted.ts): the boot page reads its head (streamed when cold), checks it like an install,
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
      if (disposed || gen !== bootGen) return;
      frame.post({ type: "alto:open", hash, bundleHash, ...keyed(), path: startPath, ...(verifyKeys ? { recheck: true } : {}), trust: sandboxTrust(app) });
    }
  };

  let stopChecking: (() => void) | undefined;
  const observe = (trust: Trust | undefined, build: string | undefined) => {
    stopChecking?.();
    stopChecking = watchKeys(trust, (next, revoked) => {
      app = { ...app, trust: next };
      const checkedAt = trust?.identity?.verifiedAt;
      if (keeps) void saveApp(app.id, { trust: next, ...(revoked && { sandbox: undefined }) }, {
        when: (saved) => saved.hash === build && saved.bundleId === app.bundleId && saved.trust?.identity?.verifiedAt === checkedAt,
      });
      trust = next;
      if (!revoked) return;
      frame.clear("about:blank");
      ports.reset();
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
      if (disposed || gen !== bootGen) return;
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
      if (disposed) return;
      const identity = trust?.identity ? (identitySummary(trust.identity) as VerifiedSummary) : undefined;
      if (identity) onIdentity?.(identity);
      if (trust) app = { ...app, trust };
      observe(trust, check.hash);
      if (!keeps || !data.primaryPath) return;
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
    })();
  };

  /** The boot page opened another build than the shell runs: the frame goes, as for a boot that failed. */
  const refuseBuild = () => {
    clearBadge();
    frame.clear("about:blank");
    ports.reset();
    const problem = `${app.name} opened a different build from the one installed. Open it again to reinstall it.`;
    pushLog(app.id, { level: "error", text: problem, time: Date.now() });
    if (persist) void updateApp(app.id, { problem, sandbox: undefined }, { when: (saved) => saved.hash === app.hash });
    onError(problem, "mismatch");
    visibility.failed();
  };

  const handleBootError = async (data: BootErrorData) => {
    bootGen++;
    // A stale boot page's refusal never gets here: the frame opens it once more (sandbox-frame.ts staleBootPage).
    let moved = false;
    const code = data.code;
    // Gone from its host, or below the floor its publisher's DID document sets now (workers/sandbox/src/floor.ts keepFloor): its newest build.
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
    // An app read from its URL that couldn't be read (no code: boot.ts fail) and that this device has no copy
    // of yet: say so plainly, offline above all.
    if (app.bundleUrl && code === undefined) {
      const host = new URL(app.bundleUrl).host;
      problem = navigator.onLine
        ? `${app.name} loads from ${host}, which can't be read right now. Try again in a moment. (${problem})`
        : `You're offline. ${app.name} loads from ${host}, and opens offline only once it has run on this device.`;
    }
    pushLog(app.id, { level: "error", text: problem, time: Date.now() });
    // App info shows what's kept: for an app that can no longer open, the words the person gets, not the check's.
    const shownProblem = noLongerOpens(code) ? `${app.name} can no longer open.` : code === "below-floor" ? `This version of ${app.name} is too old to open.` : problem;
    if (persist) void updateApp(app.id, { problem: shownProblem, sandbox: undefined }, { when: (saved) => saved.hash === app.hash });
    onError(problem, code);
    visibility.failed();
  };

  /**
   * When the person last clicked or typed in this app, as the shell sees it, a few times a second, for an app that may
   * sign in. A sign-in's redirect may come later than the click's few seconds: the host's start is a round trip, and its
   * token may wait for the Allow sheet, whose tap moves the focus away. It counts within TAP_MS, once.
   */
  let tappedAt = 0;
  let keyCounted = false;
  /** The page told of a press since it last had another app's info shown beside it (alto:store-show). */
  let maySwap = false;
  /**
   * Counts, once a launch, whether the app's page sends the browser's word with its keys (inject.ts): one served by an
   * older service worker doesn't. For when Alto may ask for that word.
   */
  const countKey = (event: MessageEvent) => {
    if (!TELLS_PRESS || keyCounted) return;
    keyCounted = true;
    fileShellCount((event as MessageEvent & { userActivation?: unknown }).userActivation ? "app-key/told" : "app-key/old", 1);
  };
  /** Until when no link is asked about: while "Open this link?" is up, and for a minute after the second no in a row. */
  let linksQuiet = 0;
  let linkNos = 0;
  /** Chat's calls about the person's old conversations (old-chats.ts), in this launch. */
  let chatsCall: ReturnType<typeof import("../../lib/old-chats").oldChats> | undefined;
  const tapWatch = declares(app.apis, "sign-in") ? setInterval(() => clickedIn(iframe) && (tappedAt = Date.now()), 250) : undefined;
  /** What may be signed of their words in it (sign-words.ts). */
  const signs = declares(app.apis, "agents") && !embed ? new Signs() : undefined;

  const answerSdk = async (event: MessageEvent, post: FramePost): Promise<void> => {
    // The @alto-os/sdk SDK in the frame (packages/sdk). Answers go
    // to this app's own origin only.
    const msg = event.data as { type: string; id?: unknown } & Record<string, unknown>;
    const reply = (body: Record<string, unknown>) =>
      post({ type: `${msg.type}:reply`, id: typeof msg.id === "string" ? msg.id : "", ...body });
    if (msg.type === "alto:store-rows" && isExploreApp(app.bundleId)) {
      onDrawn?.(true);
      // A page that just loaded beside a panel that is open.
      heardShown = undefined;
      if (!embed) tellShown();
    }
    // The Share sheet, like Settings, opens only from the person's click or key press in the app.
    if (msg.type === "alto:share-sheet" && !clickedIn(iframe)) {
      pushLog(app.id, { level: "warn", text: `alto.share() was refused: ${NEEDS_SHARE_GESTURE}`, time: Date.now() });
      reply({ error: "needs-user-gesture", message: NEEDS_SHARE_GESTURE });
      return;
    }
    // So does the sign-in, which takes the whole tab.
    if (msg.type === "alto:sign-in" && !clickedIn(iframe)) {
      reply({ error: "needs-user-gesture", message: NEEDS_SIGN_IN_GESTURE });
      return;
    }
    // So does an agent session's page in Agents, which takes the person away from the app.
    if (msg.type === "alto:agents-show" && !clickedIn(iframe)) {
      reply({ error: "needs-user-gesture", message: NEEDS_SHOW_GESTURE });
      return;
    }
    // And an app's info beside Explore, one for each press.
    const panel = maySwap;
    if (msg.type === "alto:store-show") maySwap = false;
    if (msg.type === "alto:store-show" && (embed || !panel || !clickedIn(iframe))) return reply({ error: "needs-user-gesture", message: "Alto shows an app's info only from the person's press." });
    // The person's words, signed for the file they are in: the one the app names, of its own, else the one it runs.
    if (msg.type === "alto:sign") {
      if (embed) return reply({ error: "read-only", message: READ_ONLY });
      if (!signs) return reply({ error: "not-declared", message: notDeclared("agents") });
      const file = typeof msg.file === "string" ? msg.file : (liveFile?.actor ?? "");
      if (!file || !(await ownFile(app.id, liveFile, file))) return reply({ error: "no-file", message: "That isn't one of this app's files." });
      await presses.settled();
      return signWords({ event: msg.event, to: msg.to, data: msg.data }, file, () => signs.take(presses.latest())).then(reply, (e: unknown) => reply(told(e)));
    }
    // Chat's alone, on the person's own home file: in one shared with them it would be giving their conversations away.
    if (msg.type === "alto:old-chats") {
      // Whatever goes wrong is told: Chat waits for the answer, as a question to the person may stand long.
      try {
        const { mayTakeChats, oldChats } = await import("../../lib/old-chats");
        const home = mayTakeChats(app.bundleId) && liveFile ? await getLiveFile(liveFile.id) : undefined;
        if (embed || !home?.home) return reply({ error: "forbidden", message: "Only Chat takes Alto's conversations along." });
        const asked = (question: () => Promise<boolean>) => showing(question).catch(() => false);
        const who = await loadAccount();
        // Its file says whose Chat it is: a page of the person before gets nothing of the one who is signed in now.
        if (who.status !== "signed-in" || (home.of && home.of !== who.user.id)) return reply({ here: [], count: 0 });
        chatsCall ??= oldChats(app.bundleId, who.user.id, presses, { read: () => asked(() => askReadChats(app)), mine: () => asked(() => askMineChats(app)), drop: (titles) => asked(() => askDropChats(app, titles)) });
        return reply(await chatsCall(msg));
      } catch (e) {
        return reply(told(e));
      }
    }
    // And a draft's page. A new one shows by itself as it is made (app-drafts.ts).
    if (msg.type === "alto:drafts-open" && !clickedIn(iframe)) {
      reply({ error: "needs-user-gesture", message: NEEDS_DRAFT_GESTURE });
      return;
    }
    // The person's press it comes from, told as it arrives: the shell's word, over any of the page's. One press opens one
    // app (Press.spend); without one, or for another app, Alto asks first (app-install.ts).
    let press: Press | undefined;
    if (msg.type === "alto:install") {
      const likely = clickedIn(iframe);
      await presses.settled();
      press = presses.now();
      if (likely && !TELLS_PRESS) fileShellCount(`install-press/${navigator.userAgent.includes("Firefox/") ? "firefox" : "safari"}-${press ? "heard" : "unsure"}`, 1);
      // A bundle opens at once. By its DID (the person's store), only Alto's reading says whether an app opens or is asked about: a likely press is enough to ask.
      (msg as { pressed?: boolean }).pressed = (msg as { did?: unknown }).did === undefined ? !!press?.spend() : !!press || likely;
    }
    // A spend limit set in Browse: the shell's word again, over any of the page's. Where the browser doesn't say, a likely press will do.
    if (msg.type === "alto:files-open-in" && typeof msg.key === "string" && msg.key.startsWith(`${PERMISSIONS}limit=`)) {
      const likely = !TELLS_PRESS && clickedIn(iframe);
      await presses.settled();
      (msg as { pressed?: boolean }).pressed = !!presses.now() || likely;
    }
    if (waitsForPress(app, msg, liveFile?.actor)) {
      if (WANTS_FILE.has(String(msg.type))) void wantsFile();
      try {
        await started();
      } catch {
        return;
      }
    }
    const releaseHold = msg.type === "alto:hello" && msg.preflight === true ? undefined : hold?.();
    const answer = async (): Promise<Record<string, unknown>> => {
      // Sharing a file still on this device moves it first, for a person who has a host for it: Alto's sheet shares it
      // from there, over its page starting again. Without one, the sheet says
      // what sharing takes, and a link of its own (alto:share-file) is made only for someone signed in.
      const shares = (msg.type === "alto:share-sheet" && !msg.actor) || msg.type === "alto:share-file";
      const actor = shares ? await moveIn() : undefined;
      if (!actor) return cloudRequest(app, liveFile, msg, embed, currentApp, onOpenFile, watches.agents, looked, press, picture);
      await openShare(app, actor, liveFile && (liveFile.title || app.name));
      if (msg.type === "alto:share-file") throw new CloudError("moved", "This file is in your files now: share it in Alto's Share sheet.");
      return {};
    };
    void (isShellAction(msg) ? showing(answer) : answer())
      .then((body) => {
        reply(body);
        // The app asked for its newest build (alto.checkForUpdate) and it is in: this frame goes to it at once.
        if (msg.type === "alto:check-update" && body.status === "updated") onRestart?.();
      }, (e: unknown) => {
        // It asked for a file and there is no account to have one in: the shell says so, with Sign in. Over the frame only
        // when it runs none; a file the person is reading (a shared one) stays in sight, under the bar.
        if (e instanceof CloudError && e.code === "signed-out" && WANTS_FILE.has(String(msg.type))) {
          if (liveFile?.actor || liveFile?.actors || liveFile?.live) access.found("signed-out");
          else if (keepsFilesOnHosts(app)) access.found("needs-account");
        }
        reply({
          ...(e instanceof CloudError ? e.details : {}),
          ...told(e),
        });
      })
      .finally(() => releaseHold?.());
  };

  const connectBackend = (event: MessageEvent, post: FramePost) => {
    // The backend handle: a port the frame made. Its requests carry the
    // token only from here on (src/runtime/backend/port.ts).
    const port = event.ports[0];
    const id = (event.data as { id?: unknown }).id;
    if (!port) return;
    if (app.remote) {
      port.close();
      post({
        type: "alto:backend:reply",
        id: typeof id === "string" ? id : "",
        error: "no-cloud",
        message: "Apps from a URL have no Alto cloud backend.",
      });
      return;
    }
    ports.data(
      serveBackend(port, {
        current: async () => backendApp(await currentApp()),
        // The app's server made a model call the cloud refused: ask, or offer Settings or a higher limit.
        onAiRefused: async (refused) => {
          if (picture || !(await shownYet())) return;
          const a = await currentApp();
          // The account has no yes for it (a Reset on another device, say): read it again, then ask.
          if (refused === "ask") void refreshAccountGrants().then(() => requestPermission(a, "ai"));
          if (refused === "no-key") askToSetUpAi(a);
          if (refused === "over-limit") askToRaiseLimit(a);
          if (refused === "other-provider") void askInstead(a);
        },
        onAccess: access.answered,
        // The app asked to change who a file is shared with: the Share sheet opens for the person instead, through
        // alto.share()'s own gate (the person's click in this frame, one of this app's files), never around it.
        onShareCall: (liveWorker) => {
          if (picture || !clickedIn(iframe)) {
            pushLog(app.id, { level: "warn", text: `The Share sheet didn't open: ${NEEDS_SHARE_GESTURE}`, time: Date.now() });
            return;
          }
          void showing(() => cloudRequest(app, liveFile, { type: "alto:share-sheet", actor: liveWorker }, embed, currentApp)).catch((e: unknown) =>
            pushLog(app.id, { level: "warn", text: `The Share sheet didn't open: ${e instanceof Error ? e.message : String(e)}`, time: Date.now() }),
          );
        },
        cap: embed?.role,
        started: (making) => {
          if (making) void wantsFile(true);
          return started();
        },
        // The app says that the file it runs changed, which began in its page (hello's `unmade`): that file is made,
        // and no other.
        begun: embed || !liveFile || liveFile.kind !== "local"
          ? undefined
          : async () => {
              const a = await currentApp();
              if (!beginsInPage(a)) return undefined;
              await started();
              const actor = await makeBegun(a, liveFile.id);
              Object.assign(liveFile, { kind: "cloud", actor, guest: (await getLiveFile(liveFile.id))?.guest });
              return actor;
            },
      }),
    );
    post({ type: "alto:backend:reply", id: typeof id === "string" ? id : "" });
  };

  const onMessage = async (type: string, data: Record<string, unknown>, event: MessageEvent, post: FramePost): Promise<void> => {
    if (awaited && !BEFORE_KNOWN.has(type) && !(await awaited)) return;
    if (picture && !drawsWith(type, data, event.ports, post)) return;
    presses.hear(event);
    post = visibility.track(data.id, post);
    if (type === "alto:pressed") {
      toldAt = performance.now();
      maySwap = true;
    }
    // Alto's agent on each page (inject.ts) says it before anything of the app's runs.
    if (type === "alto:hello" && data.preflight === true) (capabilities.newPage(), offers?.newPage());
    if (SDK_REQUESTS.has(type)) return answerSdk(event, post);
    switch (type) {
      case "alto:painted":
        visibility.painted(isExploreApp(app.bundleId) ? undefined : onDrawn);
        break;
      case "alto:store-stopped":
        if (isExploreApp(app.bundleId)) onDrawn?.(false);
        break;
      case "alto:save-key":
        // From the app's page (inject.ts): ⌘S or Ctrl+S that the app did nothing with. An app may say it falsely: with no
        // press in its frame (it loads out of sight, or another tab is shown) it is dropped.
        if (embed || !liveFile || !clickedIn(iframe)) break;
        countKey(event);
        void showing(() => saveTab(liveFile.id)).then(
          () => document.activeElement === document.body && iframe.focus(),
          () => {},
        );
        break;
      case "alto:assistant-context":
        return watches.context();
      case "alto:ai-gateway":
        return watches.gateway(app);
      case "alto:said":
        return watches.conversation(app, data);
      case "alto:chats":
        return watches.history(app, data);
      case "alto:installed":
        return watches.installed(app, data);
      case "alto:assistant-key":
        // From the app's page (inject.ts): ⌘. or Ctrl+. that the app did nothing with. An app may say it falsely: with
        // no press in its frame it is dropped, as the save key is, and the assistant itself never opens its panel with
        // it, from there or from a tab of its own. In the panel it closes it.
        // Open, the panel says which app and file are in front. So where the browser says where a press was, only one in this
        // app opens it; any other, and one from a page with an older inject.ts, only closes it. Safari and Firefox don't
        // say: there a likely press opens it, or the key would do nothing for the seconds that the press on an app's icon counts.
        if (embed || !clickedIn(iframe)) break;
        countKey(event);
        if (assistantNow()?.did === app.bundleId) onAssistantKey?.();
        else if (assistantNow()) void showing(!TELLS_PRESS || (event as MessageEvent & { userActivation?: { isActive: boolean } | null }).userActivation?.isActive ? toggleChat : closeChat).catch(() => {});
        break;
      case "alto:hold":
        visibility.hold(data.hold);
        break;
      case "alto:release":
        visibility.release(data.hold);
        break;
      case "alto:gone":
        // From the app's page (inject.ts): a file of its build is gone. An app may say it falsely; it could already ask
        // for its newest build (alto:check-update), which is all this does.
        void moveOn();
        break;
      case "alto:log": {
        const entry = logFromMessage(data as Parameters<typeof logFromMessage>[0]);
        if (entry) pushLog(app.id, entry);
        break;
      }
      case "alto:location":
        // The app's own Back or Forward follows a press in it. Without one it gets a single one till its next step (a
        // save that took long), or an app could pull back whoever goes Back out of it. What it says of itself counts for
        // nothing here: only a press, or a step that was added.
        if (clickedIn(iframe)) wentAlone = false;
        else if (data.by !== undefined) {
          if (wentAlone) break;
          wentAlone = true;
        }
        if (
          typeof data.path === "string" &&
          onLocation?.(data.path, {
            push: data.push === true,
            state: data.state ?? null,
            owned: typeof data.owned === "boolean" ? data.owned : undefined,
            leaving: data.leaving === true,
            by: Number.isSafeInteger(data.by) ? (data.by as number) : undefined,
            from: Array.isArray(data.from) && data.from.length === 2 && data.from.every(Number.isFinite) ? (data.from as [number, number]) : undefined,
          })
        )
          wentAlone = false;
        break;
      case "alto:badge":
        // Only a whole number, 0 or more, and only for this frame's own tab: whatever else it sends is dropped.
        if (!Number.isSafeInteger(data.count) || (data.count as number) < 0) break;
        badge = data.count as number;
        badgeTimer ??= setTimeout(() => {
          badgeTimer = undefined;
          onBadge?.(badge);
        }, BADGE_MS);
        break;
      case "alto:backend":
        return connectBackend(event, post);
      case "alto:live-file": {
        // The live file this frame runs (src/files/livefile/serve.ts): the shell
        // holds the socket and the key; the frame gets the file's messages.
        const port = event.ports[0];
        const id = (event.data as { id?: unknown }).id;
        const reply = (body: Record<string, unknown>) =>
          post({ type: "alto:live-file:reply", id: typeof id === "string" ? id : "", ...body });
        // A file only shown (embed.role) is read-only, and a link's key writes: its frame hears the file, and gets no key.
        const readOnly = !!embed?.role;
        if (!port) {
          reply({ error: "not-live", message: "This file is not a live file." });
          return;
        }
        return ports.connect(port, () => liveFile && !app.remote ? getLiveFile(liveFile.id) : undefined, (g) => {
          if (!g?.live) {
            port.close();
            reply({ error: "not-live", message: "This file is not a live file." });
            return;
          }
          ports.data(serveLiveFile(port, g.live, readOnly));
          reply({ url: liveFileUrl(location.origin, g.live.id, readOnly ? undefined : g.live.key) });
        });
      }
      case "alto:ai":
        return capabilities.ai(event.ports[0]);
      case "alto:voice":
        return capabilities.voice(event.ports[0]);
      case "alto:experimental-assistant":
        return front || app.bundleId === OWN_ASSISTANT ? watches.offered(app, data, presses.settled().then(() => presses.latest())) : offers?.hear(data);
      case "alto:experimental-hosts":
        if (embed || app.remote) return post({ type, line: data.line, closed: { code: "forbidden", message: READ_ONLY }, ended: true });
        return capabilities.hosts(data, post, presses.settled().then(() => presses.latest()));
      case "alto:connections":
        return capabilities.connections(data, event, post);
      case "alto:permission":
        return capabilities.permission(event, post);
      case "alto:restart":
        // No reply: the frame goes. Where nothing relaunches it (a page another app shows), the app hears so.
        if (onRestart) onRestart();
        else {
          const { id } = event.data as { id?: unknown };
          post({ type: "alto:restart:reply", id: typeof id === "string" ? id : "", error: "unavailable", message: "This frame can't be restarted." });
        }
        break;
      case "alto:error-report":
        // An error the app's page reports, filed with the host
        // of the file it has open, or the cloud's log (src/lib/error-filing.ts).
        fileAppErrorReport(app, liveFile?.actor, (data as { report?: unknown }).report);
        break;
      case "alto:blank":
        visibility.report(data.error);
        break;
      case "alto:perf-report":
        // The page's slow frames and web vitals (sandbox/src/slow-spots.ts), filed under this frame's app, as its errors.
        fileAppPerfReport(app, (data as { report?: unknown }).report);
        break;
      case "alto:embed":
      case "alto:embed-end":
      case "alto:selection":
        // Another app's page shown in this one, and what is selected here (src/runtime/sandbox/embeds.ts). One level only.
        // Which apps the person has, and which files they may open, show in what it answers.
        if (embed || app.remote) break;
        await started();
        if (disposed) break;
        if (!embeds) {
          const { selected } = (embeds = serveEmbeds(iframe, { did: app.bundleId, name: app.name }, post, embedShell(app, hold)));
          selected.subscribe(() => onSelection?.(selected.get()));
        }
        embeds.handle(data as Record<string, unknown>);
        break;
      case "alto:embed-size": {
        // A shown page's height (its body's), for the slot the app that shows it keeps.
        const height = (data as { height?: unknown }).height;
        if (embed && typeof height === "number" && Number.isFinite(height)) embed.onSize(Math.round(Math.min(100_000, Math.max(0, height))));
        break;
      }
      case "alto:keep":
        // What the app's page keeps on this device, kept here too (src/platform/storage/kept.ts): WebKit keeps the storage of an
        // app's origin, another site than the shell's, only while Safari or the app runs. No reply.
        void keep(app.id, event.data as Record<string, unknown>);
        break;
      case "alto:keep-ask": {
        // What this shell kept for the app: its strings, or the values of the keys named. Refused when this device's
        // storage can't keep anything, so the page keeps nothing with the shell.
        const msg = event.data as { id?: unknown; keys?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        askKept(app.id, msg).then(
          (values) => post({ type: "alto:keep-ask:reply", id, values }),
          () => post({ type: "alto:keep-ask:reply", id, error: "unavailable", message: "This device's storage can't keep it." }),
        );
        break;
      }
      case "alto:keep-key": {
        // The page's device key (src/platform/storage/kept.ts keepKey), for this app and the person signed in here: never used,
        // exported or sent anywhere by the shell. No reply.
        const msg = event.data as { key?: unknown };
        void keyOwner().then((user) => (user === null ? undefined : keepKey(app.id, user, msg)));
        break;
      }
      case "alto:keep-key-ask": {
        // That key, to this frame only (post answers the app's own origin), or null; refused while the sign-in
        // can't be read or storage can't be reached, so the page keeps its own and tells the shell nothing.
        const msg = event.data as { id?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        keyOwner()
          .then((user) => (user === null ? Promise.reject(new Error("The sign-in can't be read.")) : askKey(app.id, user)))
          .then(
            (key) => post({ type: "alto:keep-key-ask:reply", id, key }),
            () => post({ type: "alto:keep-key-ask:reply", id, error: "unavailable", message: "This device's storage can't keep it." }),
          );
        break;
      }
      case "alto:sign-in-redirect": {
        // liveWorker.oauth's signIn (host-owned sign-in, workers/cloud/identity/oauth/sign-in.ts): the whole tab goes to the file's
        // host's /dbcr/<the app's DID, or one it had>/start, and nowhere else (no relay). From
        // the person's tap in the app only, with the shell's part (src/lib/dbcr.ts): its client metadata, its
        // /dbcr/callback, and a state naming this window, which opens again there.
        const msg = event.data as { id?: unknown; url?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        if (!declares(app.apis, "sign-in")) {
          post({ type: "alto:sign-in-redirect:reply", id, error: "not-declared", message: notDeclared("sign-in") });
          break;
        }
        const refused = refusal(clickedIn(iframe) || Date.now() - tappedAt <= TAP_MS, NEEDS_REDIRECT_GESTURE);
        tappedAt = 0;
        if (refused) {
          post({ type: "alto:sign-in-redirect:reply", id, ...refused });
          break;
        }
        // The file's host's start of a sign-in for this app, which goes on to the provider: a cloud file's says which host (signInPage), for the question.
        // Only this Alto's own host or one the person saved: a link can name a file on any.
        const at = parseLiveWorkerId(liveFile?.actor)?.host;
        const url = !at || at === CLOUD || liveWorkerHost(at) ? hostSignIn(msg.url, appDids(app), liveFile?.actor, location.origin) : undefined;
        if (!url) {
          post({ type: "alto:sign-in-redirect:reply", id, error: "bad-request", message: "A sign-in starts only at the file's own host, at /dbcr/<the app's DID>/start." });
          break;
        }
        // Alto's own question, in the shell's own dialog (PermissionPrompts), naming the app and the file the sign-in is
        // for, on its host, as the connection dialog names it. Continue's own click takes the tab there.
        const forFile = async () => {
          if (!liveFile) return undefined;
          const name = (await getLiveFile(liveFile.id))?.title || liveFile.title || app.name;
          const host = liveFile.actor ? parseLiveWorkerId(liveFile.actor)?.host : DEVICE;
          return host ? { name, host: host === DEVICE ? "this device" : hostLabel(host) } : undefined;
        };
        // Unseen and closed, it asks nothing: the frame that wanted the answer is gone.
        const page = fileHost(liveFile?.actor, location.origin) === location.origin ? signInPage(app.bundleId, url.searchParams.get("flow") ?? "") : Promise.resolve(undefined);
        page.catch(() => {});
        void seen.then(() => Promise.all([forFile().catch(() => undefined), page])).then(([file, to]) => askToLeave({
          did: app.bundleId,
          appName: app.name,
          icon: app.icon,
          appKey: app.key,
          publisher: authorLine(app),
          ...(file ? { file } : {}),
          ...(to ? { to } : {}),
          go: () => {
            // Back to this very address: the app's window on the same file.
            addShellPart(url, location.href);
            post({ type: "alto:sign-in-redirect:reply", id });
            location.assign(url.href);
          },
        })).then((went) => {
          if (!went) post({ type: "alto:sign-in-redirect:reply", id, error: "declined", message: "The person stayed." });
        }, () => post({ type: "alto:sign-in-redirect:reply", id, error: "unavailable", message: "Couldn't start that sign-in. Try again." }));
        break;
      }
      case "alto:open-settings": {
        const msg = event.data as { id?: unknown };
        const id = typeof msg.id === "string" ? msg.id : "";
        const refused = refusal(clickedIn(iframe), NEEDS_GESTURE);
        if (refused) {
          pushLog(app.id, { level: "warn", text: `alto.openSettings() was refused: ${refused.message}`, time: Date.now() });
          post({ type: "alto:open-settings:reply", id, ...refused });
          break;
        }
        openSettings();
        post({ type: "alto:open-settings:reply", id });
        break;
      }
    }
  };
  const handlers: SandboxFrameOptions = {
    // The shell's theme: a choice is the frame's; System, the device's, as color-scheme.ts takes "system".
    colorScheme: theme(),
    onBootReady: () => {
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
      // The direct URL found nothing stored; boot the long way (boot hides the empty page again if it showed).
      if (keeps) void updateApp(app.id, { sandbox: undefined });
      boot();
    },
    onStuck: (error, reason) => {
      fileShellError(reason === "missing" ? "not-kept" : `not-opened/${reason}`, "An app was started again and again, and didn't open");
      void handleBootError(error);
    },
    onDocumentLoad: () => {
      embeds?.reset();
      // Another page of the app's: what the last one said of itself is over, and this one says its own.
      visibility.documentLoaded();
    },
    onAppLoad: visibility.loaded,
    ...(picture && { flags: PICTURE_FLAGS }),
    refuseOpen: () => {
      if (picture) return NOT_IN_PICTURE;
      if (awaited) return refusal(false, NEEDS_OPEN_GESTURE);
      if (presses.here()) return refusal(true, NEEDS_OPEN_GESTURE);
      const likely = !TELLS_PRESS && (clickedIn(iframe) || mayBePressed(toldAt));
      return likely && performance.now() < linksQuiet ? { error: "rate-limited", message: LINKS_QUIET } : refusal(likely, NEEDS_OPEN_GESTURE);
    },
    // At once from a press that is surely here, as the browser opens a page only then. Else Alto asks, and its Open is the press.
    openExternal: (value) => {
      // Alto's own pages too, where a link may go: a file or an app someone shared in a message.
      const url = externalUrl(value) ?? linkedPage(value);
      // The person pressed, and nothing would show for it.
      if (!url) say("Alto can't open this link", true);
      else if (presses.here()) openPage(url);
      else {
        linksQuiet = Infinity;
        void seen
          .then(() => !disposed && askLink(app, url, () => openPage(url)))
          .then((yes) => (linkNos = yes ? 0 : linkNos + 1), () => {})
          .finally(() => (linksQuiet = linkNos < 2 ? 0 : performance.now() + 60_000));
      }
      return !!url;
    },
    // What still waits for a press as the frame goes ends with it.
    onMessage: (type, data, event, post) => void onMessage(type, data, event, post).catch((e: unknown) => disposed || Promise.reject(e)),
  };
  const frame = early?.frame ?? createSandboxFrame(iframe, handlers);
  // A frame booted early (store-boot.ts) started on "system".
  frame.setColorScheme(theme());
  // Explore hears whose info is open beside it.
  let heardShown: string | undefined;
  const tellShown = () => {
    if (heardShown !== (heardShown = toldTo(liveFile?.id))) frame.post({ type: "alto:store-shown", did: heardShown });
  };
  const offShown = isExploreApp(app.bundleId) && !embed ? onStoreShown(tellShown) : undefined;
  const offTheme = onThemeChanged(() => frame.setColorScheme(theme()));

  const open = (placed: InstalledApp, initialBootUrl?: string, initialKey?: string) => {
    if (disposed) return;
    app = placed;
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
  // opens on its new origin. An app this Alto is moving to another DID opens once that's done, as it then is
  // (did-moves.ts afterMove).
  void import("../../lib/did-moves")
    .then(({ afterMove }) => afterMove(app, getApp))
    .then((current) => bootTarget(current))
    .then(
    ({ app: placed, url, key }) => open(placed, url, key),
    (error: unknown) => !disposed && onError(error instanceof Error ? error.message : String(error)),
  );

  if (persist) noteOpen(app.id, abort.signal);
  const unmark = markRunning(app.id);
  const offKeyboard = untouched ? leavesKeyboard(iframe) : undefined;
  const untrack = trackFrame(app.id, iframe);
  const quiet = () => {
    ports.stopCalls();
    frame.dispose();
  };
  quiets.add(quiet);
  return () => {
    disposed = true;
    quiets.delete(quiet);
    visibility.dispose();
    access.dispose();
    offSignIn();
    unseen(new CloudError("closed", "The app closed before it showed."));
    untrack();
    abort.abort();
    stopMove?.();
    stopChecking?.();
    unmark();
    offKeyboard?.();
    offApps();
    watches.dispose();
    offers?.newPage();
    embeds?.dispose();
    clearInterval(tapWatch);
    presses.stop();
    clearInterval(unsure);
    clearTimeout(badgeTimer);
    ports.stopCalls();
    offTheme();
    offShown?.();
    frame.dispose();
    ports.flushWrites();
  };
}
