import { frameBoot } from "./frame-boot";
import type { Hold } from "./frame-build";
import { tellFront } from "./frame-front";
import { frameVisibility } from "./frame-visibility";
import { drawsWith, keyboardIn, leavesKeyboard, NOT_DRAWN, NOT_IN_PICTURE, PICTURE_FLAGS } from "./picture";
import { openSettings } from "../../shell/settings/open";
import { getApp, onAppsChanged, updateApp } from "../../apps/records/store";
import type { InstalledApp, VerifiedSummary } from "../../apps/records/model";
import { authorLine } from "../../apps/catalog/publisher";
import { appHash } from "../../apps/bundles/bytes";
import { backendApp } from "../backend/app";
import { serveBackend } from "../backend/port";
import { CloudError } from "../../platform/cloud/request";
import { loadAccount, onSignIn } from "../../account/session";
import { isFirstContent, type FirstContent } from "../../../../../packages/protocol/src/perf-reports";
import { fileHost } from "../../../../../packages/protocol/src/file-host.ts";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { liveWorkerHost } from "../live-workers/hosts";
import { fileAppErrorReport, fileAppPerfReport, fileShellCount } from "../../platform/telemetry/error-filing";
import { getLiveFile, type LiveFile } from "../../files/livefile/records";
import { saveTab } from "../../files/drafts/drafts";
import { noHosts, keepsFilesOnHosts } from "../../files/picker/picker";
import { PERMISSIONS } from "../../files/permissions-key";
import { isExploreApp } from "../../apps/catalog/public-apps";
import { onStoreShown, toldTo } from "../../apps/catalog/store-shown";
import { assistantNow, closeChat, openChat, toggleChat, type Front } from "../../agents/assistant/assistant";
import { appDids } from "../../agents/sessions/agent-start";
import { liveFileUrl } from "../../files/livefile/protocol";
import { serveLiveFile } from "../../files/livefile/serve";
import { logFromMessage, markRunning, pushLog } from "./logs";
import { matchBackend, noteOpen } from "../../apps/updates/open";
import { whenQuiet } from "../../apps/updates/build-moves";
import { externalUrl, openPage } from "../../../../../packages/shell/src/external-link";
import { linkedPage } from "../../shell/shell-paths";
import { firstPress, framePresses, type Press, pressedIn, pressedInAlto, TELLS_PRESS, unpressed, waitsForPress } from "../permissions/first-open";
import { askDropChats, askLink, askMineChats, askReadChats, askStart } from "../permissions/press-question";
import { say } from "../../shell/panels/say";
import { appVisible, forgetPage } from "../../shell/pwa";
import { askToRaiseLimit, askToSetUpAi, refreshAccountGrants, requestPermission } from "../permissions/permissions";
import { declares, notDeclared } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { mayAct, RATE_LIMITED, isShellAction, type SheetGate } from "../../shell/shell-actions";
import { askInstead } from "../capabilities/ai-instead";
import { onThemeChanged, theme } from "../../shell/theme";
import { reloadUnlessSecretGoes, type FramePost } from "../../../../../packages/shell/src/sandbox-frame";
import type { StoreBoot } from "../../apps/install/store-boot";
import type { BlankError } from "../../../../sandbox/src/blank";
import { ask as askKept, askKey, keep, keepKey } from "../../platform/storage/kept";
import { SDK_REQUESTS, sdkRequest, READ_ONLY } from "./messages/sdk-requests";
import { Signs, signWords } from "./sign-words";
import type { unstable_serveEmbeds, EmbedOf } from "../../../../../packages/shell/src/embeds";
import { opensScreens } from "./app-screen-hosts";
import { addShellPart, askToLeave } from "../dbat/dbcr";
import { hostSignIn } from "./sign-in-start";
import { appUrl, cleanAppPath } from "../../shell/tabs/navigation/location";
import { takeOpenStart } from "../../shell/tabs/opening";
import { getTabs } from "../../shell/tabs/tabs";
import { beginTry, trackFrame } from "./erase";
import { TRYING } from "../backend/requests";
import { frameShows } from "../dbat/shown";
import { openShare } from "../../files/sharing/open-share";
import { ownFile, told, cloudRequest } from "./messages/sdk-handler";
import { framePorts } from "./messages/ports";
import { frameCapabilities } from "./messages/capabilities";
import { frameAccess } from "./messages/access";
import { OWN_ASSISTANT, isAltoApp } from "../../../../../packages/app-bundle/src/app-roles";
import { frameWatches } from "./messages/watches";
import { frameOffers, type AppOffer } from "../../agents/assistant/offers";
import { DEVICE, hostLabel } from "../../files/location";
import { beginsInPage } from "../../files/drafts/guest-files";
import { makeBegun, moveToHost } from "../../files/move-to-host";
import { signInPage } from "../../account/identity/access";
import { tellAgreed } from "../backend/cloud";
import { uploadedBuild } from "../backend/builds";
import { firstPartyDids } from "../../../app-moves";

/**
 * Whose an app's device key is here (keepKey): the person signed in to Alto, "" on a shell with no one
 * signed in; null while the sign-in can't be read (the page then keeps its own and tells the shell nothing).
 */
async function keyOwner(): Promise<string | null> {
  const a = await loadAccount();
  if (a.status === "signed-in") return a.user.id;
  return a.status === "loading" || (a.status === "unavailable" && a.unreachable) ? null : "";
}

/** What Explore asks Alto to show (store-shown.ts). */
const STORE_SHOWS = new Set(["alto:store-show", "alto:store-menu", "alto:store-page"]);
const NEEDS_GESTURE = "Settings opens only from the person's click or key press in the app, within a few seconds of it.";
const LINKS_QUIET = "Alto already asks the person about a link, or they said no twice in a row: it asks again a minute after that.";
const NEEDS_OPEN_GESTURE = "A web page opens only from the person's click or key press in the app, within a few seconds of it.";
const NEEDS_REDIRECT_GESTURE = "A sign-in takes the tab only from the person's click or key press in the app.";
/** How long after the person's click in the app its sign-in may still take the tab (sandbox's tappedAt). */
const TAP_MS = 2 * 60_000;

const NEEDS_SHARE_GESTURE = SDK_REQUESTS["alto:share-sheet"].needsClick;

/** How high a page is printed at most, in CSS pixels: about 900 sheets. Chromium and Safari's engine print that whole in some ten seconds, and twice as much in half a minute. */
const PRINTED_PX = 1_000_000;
/** Alto's Sheets and Slides print as they are on the screen (alto:page-size): their own paper layout isn't built. */
const PRINTS_AS_SHOWN = new Set(["did:web:alto-os.com:apps:sheets", "did:web:alto-os.com:apps:slides"].flatMap(firstPartyDids));

/**
 * Whether the person just clicked or typed in `iframe`: this page has transient user activation (a click or key press
 * in a frame gives it to every frame above, for a few seconds) and the focus is in that frame, not elsewhere in the
 * shell; on a touch screen Safari moves no focus, and pressedIn tells. A browser without
 * navigator.userActivation goes by the focus alone.
 *
 * Good enough for what the person then sees and can refuse. A press in the shell counts too, once the frame has the
 * focus, and a frame can take that itself: what must follow a press in this very app goes by
 * framePresses.
 */
function clickedIn(iframe: HTMLIFrameElement): boolean {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return ((activation?.isActive ?? true) && document.activeElement === iframe) || pressedIn(iframe);
}

/**
 * Alto's address of `file` on the page of `app` that `url` names, for a new tab, where the app's own origin has no app
 * (inject.ts). Undefined where there is none: no file (an app's start page), a copy to try, or a page of the sandbox's own.
 */
function pageAddress(app: InstalledApp, file: LiveFile | undefined, url: URL): string | undefined {
  const page = cleanAppPath(url.pathname + url.search + url.hash);
  if (!file || file.tried || page === undefined) return undefined;
  // One that isn't a tab here may be kept nowhere (a file another app shows): its LiveWorker's id opens it all the same.
  const id = file.actor && !getTabs().includes(file.id) ? encodeURIComponent(file.actor) : file.id;
  // A file's address alone is the file on the page it was last on. A slash after its id is the app's first page.
  return location.origin + (page === "/" ? `/apps/${id}/` : appUrl(id, page));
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

/** The step the app asked for, or no step when the shell refuses it. */
export type StepReply = (move?: object) => void;
export type LocationHandler = (path: string, step: { push: boolean; replaced: boolean; state?: unknown; owned?: unknown; loaded?: unknown; returned?: number; navigated: boolean; leaving: boolean; from?: [number, number]; by?: number; reply?: StepReply }) => boolean | void;

export interface LaunchHandlers {
  onError: (message: string, code?: string) => void;
  /** The app's boot page never came, or got nothing of the app: who opens the file again. With `undefined` that is an error. */
  onInterrupted: ((message: string, code?: string) => void) | undefined;
  /** The app's first read of its file got no answer: `again` asks once more. Without it, it was answered, or nobody waits for it any more. With `undefined` the app hears that nothing answered. */
  onInfoWait: ((again?: () => void) => void) | undefined;
  /** The app's own document has loaded; safe to show the frame. */
  onAppLoaded: (timing: OpenTiming) => void;
  onContent?: (content: FirstContent) => void;
  /** The frame must be hidden again (a direct open fell back to booting). */
  onHide: () => void;
  /**
   * The app's page moved (load, pushState, hash change). `push`: a step the shell takes into its own history, with the
   * page's history state, once the shell owns the page's history (alto:own-history). Until then the page doesn't tell its
   * state, unless it comes after one whose history the shell owned. `replaced`: the page is in place of the last one, on the same entry of the app's (an older sandbox doesn't say so).
   * `owned`: whether the page says
   * the shell owns it now, and `loaded`: whether this is the page's first report (both undefined from an older sandbox,
   * and as the page sent them). `returned`: when it began to load, for a Back or Forward of the browser's. `navigated`: a link, a form or location made this load, so it is no reload (an older sandbox doesn't say). `leaving`: it goes to `path`, another page of the app's, which reports next. `from`: how
   * far the page it left was scrolled. `by`: the app's own history.go(by). True when a step was added or a `by` started.
   * When a `by` starts, the tab answers `reply` as the step arrives. Otherwise the shell answers it here.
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
  /** `lost`: not on the file any more, or its owner put it in Trash, and it had opened here for this same account (frameAccess). */
  onAccess?: (problem: AccessProblem | null, unread: boolean, start: () => Promise<void>, lost: boolean) => void;
  /**
   * The frame is shown outside a tab (Developer's preview): a file of its own the app opens or makes
   * (alto.files.open(address), newLiveFile(), openLiveFile()) comes here, by its live file's id, not to a tab.
   */
  onOpenFile?: (id: string) => void;
  /** What the app says is selected in it (alto.setSelection); null for nothing, and once its page goes. */
  onSelection?: (selection: ReturnType<EmbedOf["selection"]["get"]>) => void;
  /** What the app offers the person's assistant (alto.experimental.assistant); null for nothing, and once its page goes. Only a tab's frame has it: nobody hears another's. */
  onOffer?: (offer: AppOffer | null) => void;
  /**
   * The app has painted something; Explore, only once its list is drawn (it asks for the person's rows then), and false
   * when it stopped at an error of its own, with nothing left to see.
   */
  onDrawn?: (drawn: boolean) => void;
  /**
   * The app threw and its page stayed empty: the error, or null once the page shows
   * something after all. Never while the shell still owes the app an answer: it may be waiting for that.
   */
  onBlank?: (error: BlankError | null) => void;
  /** The frame is the assistant's, in its panel: its key was pressed there, which closes the panel. */
  onAssistantKey?: () => void;
}

/**
 * sign-in-required: signed out, and the app's server (its route handlers) answered so: it runs only signed in.
 * needs-account: signed out, and the app asked for a file, which it keeps in accounts alone (keepsFilesOnHosts).
 * needs-start: a link brought the app, and it asked for a file before the person's first press.
 * missing: the file was deleted or never was there, only of a file not read yet or someone else's; no-answer: its host didn't answer, only of one not read yet.
 */
export type AccessProblem = "signed-out" | "sign-in-required" | "unreachable" | "no-answer" | "not-member" | "missing" | "needs-account" | "needs-start";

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
  /** The frame is a page another app shows: who, the selection there, and where its height goes. */
  embed?: EmbedOf;
  /** The frame only draws: whatever else its app asks for isn't there. The copy the boot page checked is kept all the same. */
  picture?: boolean;
  /** Nor does it keep the keyboard. */
  untouched?: boolean;
  /** The frame is the assistant's, in its panel: what it hears of what is in front. No other frame has it. */
  front?: Front;
  /** Keeps the hosting tab awake while background work (AI stream, voice capture, prompts/pickers) runs. */
  hold?: Hold;
  /** Whether the person can see the frame now. Default: whenever the window shows. */
  looked?: () => boolean;
  /**
   * Settles once the person sees the frame: a frame that loads behind what shows (a hover or a press warming it up,
   * or a tab launched in the background) puts no question to them till then (permission prompts,
   * and shell actions: tabs, pickers, dialogs, sign-in, Alto's delete and fork questions), so pointing at an app never asks anything. Such a call waits;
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
  /** CSS px of the start of the app's top row that whoever shows the frame draws over (an app by itself: its mark). The app hears it in its hello (alto.markSpace()). */
  markSpace?: number;
  /**
   * Under what the app may keep a copy of what the file shows on this device, and show that while the file can't be reached:
   * asked as each hello is answered, and said in it (the file's `kept`, in no SDK type; an app's own kept copy reads it:
   * apps/pages/src/kept-copy.ts). The app's storage is the same for everybody on this browser and can't tell who is here
   * without network; whoever shows the frame can, and answers for it with a key that is this person's and this file's
   * alone. Default, and undefined: no copy.
   */
  keptCopy?: () => Promise<string | undefined>;
}

/** What a frame may say before it is `known` whose it is: that it painted, which gives it nothing. */
const BEFORE_KNOWN = new Set(["alto:painted", "alto:hold", "alto:release"]);

/** How often an app's badge changes on its tab at most (alto.setBadge). */
const BADGE_MS = 250;
/** A view or locked screen whose file runs another build: how long until the next look for it. */
const LOOK_AGAIN_MS = 60_000;

/** Each running launch's way to hear and answer its app no more, but for its open files, where the app's last words go. */
const quiets = new Set<() => void>();
/** Alto stopped: no app's page gets anything from it any more, and what one had going, the microphone or an answer of AI, ends. */
export const quietApps = (): void => quiets.forEach((quiet) => quiet());

/**
 * Opens the app in `iframe`.
 *
 * If the app's private sandbox origin already holds this exact bundle, the
 * iframe goes straight to the app's URL and the service worker serves it.
 * Otherwise it loads the boot page, which skips the bundle transfer when the
 * stored hash matches. Either way the frame stays hidden until the app shows:
 * once it says that it has painted (with `paints`, a pane), else once
 * its document has loaded. Returns a cleanup function.
 */
export function launch(
  iframe: HTMLIFrameElement,
  app: InstalledApp,
  { onError, onInterrupted, onInfoWait, onAppLoaded, onContent, onHide, onLocation, onBadge, onRestart, onIdentity, onAccess, onOpenFile, onSelection, onOffer, onDrawn, onBlank, onAssistantKey }: LaunchHandlers,
  { startPath, persist = true, covers = false, liveFile, embed, picture = false, untouched = false, front, early, paints = false, hold, looked = () => document.visibilityState === "visible", seen: shows = Promise.resolve(), known, markSpace, keptCopy }: LaunchOptions = {},
): () => void {
  // The one way every copy to try runs: as the app on an origin of its own, with nothing of it in the app's record.
  const tried = !!liveFile?.tried;
  if (tried) {
    app = { ...app, tried: true, sandbox: undefined };
    persist = false;
  }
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
  const abort = new AbortController();
  const viewer = !picture && embed?.role === "viewer";
  const onlyShows = picture || viewer;
  const locked = viewer && embed.screen;
  const screen = locked ? appHash(app).then(hash => ({ hash, type: locked.type, action: locked.action, file: liveFile?.actor })) : undefined;
  let lookedForBuild = 0;
  // An app a link brought waits for the person's first press in it for whatever needs one.
  const waiting = unpressed(app);
  /** The person's presses in this app. */
  const presses = framePresses(iframe);
  /** The press the last answer of a screen used. */
  let answeredOn: Press | undefined;
  /** Ends the wait on the person's yes to Alto, also where it can't be kept. */
  let saidYes = () => {};
  const pressed = waiting ? Promise.race([firstPress(onlyShows ? undefined : presses, app, abort.signal), new Promise<void>((done) => (saidYes = done))]) : Promise.resolve();
  pressed.catch(() => {});
  /**
   * Each wait has an end the person can see. In the app itself Alto asks where the browser can't tell which frame
   * was pressed. In every browser a shown file directs the person to open it in its app and a picture shows its
   * fallback. A press in either leaves starting the app to its own tab.
   */
  const started = (): Promise<void> => {
    if (waiting && !settled && !disposed && (onlyShows || !TELLS_PRESS)) {
      if (onlyShows) {
        const message = "Open this file in its app once, then try again here.";
        visibility.startRefused(picture, () => picture ? onError(NOT_DRAWN) : (embed?.onNeedsStart ?? onError)(message));
        return Promise.reject(new CloudError("read-only", message));
      }
      unsure ??= setInterval(askStarted, 500);
    }
    return pressed;
  };
  let unsure: ReturnType<typeof setInterval> | undefined;
  let quietUntil = 0;
  let settled = false;
  void pressed.then(() => ((settled = true), clearInterval(unsure)), () => {});
  /** The person said in Alto that the app may start: over its page (AppView) or to Alto's question. It starts also where that can't be kept. */
  const startNow = async () => {
    await pressedInAlto(app.id).catch(() => say(`${app.name} started, but Alto couldn't keep that on this device. It asks again the next time you open it.`, true));
    saidYes();
  };
  const askStarted = () => {
    // It is said over the page already (covers), and no press reaches it there.
    if (access.problem === "needs-start" || access.problem === "needs-account") return;
    if (performance.now() < quietUntil || !(pressedIn(iframe) || presses.mayBePressed())) return;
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
  // began in its page is made in it, with no new start (makeBegun).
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
   * app: once they see the frame, and within the app's limit. Every message that does so goes through
   * here, through `gate` (a request that only sometimes asks), or, where it needs the person's press in the frame,
   * through refusal below: nothing else asks mayAct.
   */
  const gate: SheetGate = {
    seen: () => seen,
    count: () => {
      if (!mayAct(app.id)) throw new CloudError("rate-limited", RATE_LIMITED);
    },
  };
  const showing = async <T>(act: () => T | Promise<T>): Promise<T> => {
    await gate.seen();
    gate.count();
    return act();
  };
  /** Why what the app asks for isn't opened now: no press of the person's in its frame (`needs` says so), or over its limit. Synchronous, so the press still counts for the browser. */
  const refusal = (pressed: boolean, needs: string): { error: string; message: string } | undefined =>
    !pressed ? { error: "needs-user-gesture", message: needs } : !mayAct(app.id) ? { error: "rate-limited", message: RATE_LIMITED } : undefined;
  /** Whether the person sees the frame, once they do; false when it stopped before. */
  const shownYet = () => seen.then(() => true, () => false);
  const start = takeOpenStart();
  let disposed = false;
  const ports = framePorts();
  let askedInfo = false;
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
  /** Keeps what this frame's open found of its app, and reads the app again: Alto's questions say who it is by, as checked now. */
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
    const { path } = opening;
    console.info(`[alto] ${app.name} ready in ${ms} ms (${path})`);
    onAppLoaded({ ms, path });
  }, onHide, onBlank);

  // The pages of other apps this frame shows, from its first alto:embed; none for a shown page.
  let embeds: ReturnType<typeof unstable_serveEmbeds> | undefined;
  let documentId = 0;
  let preparing: Promise<typeof embeds> | undefined;
  const prepare = async (post: FramePost, doc: number) => {
    await started();
    if (disposed || doc !== documentId) return;
    const [{ unstable_serveEmbeds }, { embedShell }] = await Promise.all([import("../../../../../packages/shell/src/embeds"), import("./inline-frames")]);
    if (disposed || doc !== documentId) return;
    const shell = await embedShell(app, hold);
    if (disposed || doc !== documentId) return;
    embeds = unstable_serveEmbeds(iframe, { did: app.bundleId, name: app.name }, post, shell);
    const { selected } = embeds;
    selected.subscribe(() => onSelection?.(selected.get()));
    return embeds;
  };
  const offers = onOffer && !embed && !picture && !app.remote
    ? frameOffers({
        app: currentApp,
        file: liveFile,
        started,
        post: (message) => frame.post(message),
        tell: onOffer,
        // As the assistant's key (below): only a press in this very app opens it, or where the browser doesn't say
        // (Safari, Firefox) any press while this app has the focus, which an app of any maker's can take itself: such an app can open or close the panel
        // then, and no more, as a turn in it begins by its own press alone. With the panel open that frame has the focus, so one of Alto's own apps is
        // believed that it was pressed.
        open: (toggle) => void presses.settled().then(() => (presses.now() || (!TELLS_PRESS && (clickedIn(iframe) || (isAltoApp(app.bundleId) && presses.mayBePressed()))) ? showing(toggle ? toggleChat : openChat) : undefined)).catch(() => {}),
        over: abort.signal,
      })
    : undefined;
  const pane = tellFront(iframe, (message) => frame.post(message), abort.signal);
  const watches = frameWatches(front, embed, liveFile, (message) => frame.post(message), abort.signal);
  /** The app went back or forward by itself (alto:location `by`), with no press since its last step. */
  let wentAlone = false;
  /**
   * When the person last clicked or typed in this app, as the shell sees it, a few times a second, for an app that may
   * sign in. A sign-in's redirect may come later than the click's few seconds: the host's start is a round trip, and its
   * token may wait for the Allow sheet, whose tap moves the focus away. It counts within TAP_MS, once.
   */
  let tappedAt = 0;
  let keyCounted = false;
  /** The page told of a press since it last had Alto show something (STORE_SHOWS). */
  let maySwap = false;
  /**
   * Counts, once a launch, whether the app's page sends the browser's word with its keys: one served by an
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
  /** Chat's calls about the person's old conversations, in this launch. */
  let chatsCall: ReturnType<typeof import("../../lib/old-chats").oldChats> | undefined;
  const tapWatch = declares(app.apis, "sign-in") ? setInterval(() => clickedIn(iframe) && (tappedAt = Date.now()), 250) : undefined;
  /** What may be signed of their words in it. */
  const signs = declares(app.apis, "agents") && !embed ? new Signs() : undefined;

  const answerSdk = async (event: MessageEvent, post: FramePost): Promise<void> => {
    // The @alto-os/sdk SDK in the frame. Answers go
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
    const request = sdkRequest(msg.type);
    // The Share sheet, like Settings, opens only from the person's click or key press in the app. So does the sign-in,
    // which takes the whole tab, an agent session's page in Agents, which takes the person away from the app, and a
    // draft's page: a new one shows by itself as it is made.
    if (request?.needsClick && !clickedIn(iframe)) {
      if (msg.type === "alto:share-sheet") pushLog(app.id, { level: "warn", text: `alto.share() was refused: ${NEEDS_SHARE_GESTURE}`, time: Date.now() });
      reply({ error: "needs-user-gesture", message: request.needsClick });
      return;
    }
    // And what Explore has Alto show: an app's info or menu, or a page of Alto's, one for each press.
    if (STORE_SHOWS.has(msg.type)) {
      const pressed = maySwap && !embed && clickedIn(iframe);
      maySwap = false;
      if (!pressed) return reply({ error: "needs-user-gesture", message: "Alto shows this only from the person's press." });
      // Where the frame is, in place of any word of the page's.
      msg.frame = iframe.getBoundingClientRect();
    }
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
    // The person's press it comes from, told as it arrives: the shell's word, over any of the page's. One press opens one
    // app (Press.spend); without one, or for another app, Alto asks first.
    let press: Press | undefined;
    if (msg.type === "alto:install") {
      const likely = clickedIn(iframe);
      // Alto's own Explore adds from Alto's list as the shell's page does, an app for each press its page tells of: two soon after each other are two.
      const told = isExploreApp(app.bundleId) && maySwap && !embed && likely;
      if (told) maySwap = false;
      await presses.settled();
      press = presses.now();
      (msg as { told?: boolean }).told = told;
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
    if (tried && request?.wantsFile) return reply({ error: "trying", message: TRYING });
    if (waitsForPress(app, msg, liveFile?.actor)) {
      if (request?.wantsFile) void wantsFile();
      try {
        await started();
      } catch (e) {
        if (!disposed) reply(told(e));
        return;
      }
    }
    const releaseHold = msg.type === "alto:hello" && msg.preflight === true ? undefined : hold?.();
    const answer = async (): Promise<Record<string, unknown>> => {
      // Sharing a file still on this device moves it first, for a person who has a host for it: Alto's sheet shares it
      // from there, over its page starting again. Without one, the sheet says
      // what sharing takes. A link of its own (alto:share-file) isn't made any more.
      const shares = (msg.type === "alto:share-sheet" && !msg.actor) || msg.type === "alto:share-file";
      const actor = shares ? await moveIn() : undefined;
      if (!actor) {
        const said = await cloudRequest(app, liveFile, msg, gate, embed, currentApp, onOpenFile, watches.agents, looked, press, picture, event.source ? { frame: event.source as Window, origin: event.origin, reloadUnlessSecretGoes: () => reloadUnlessSecretGoes(iframe) } : undefined);
        if (msg.type !== "alto:hello") return said;
        const file = said.grain as Record<string, unknown> | undefined;
        const kept = file && (await keptCopy?.());
        return { ...said, ...(markSpace && { markSpace }), ...(kept && { grain: { ...file, kept } }) };
      }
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
        if (e instanceof CloudError && e.code === "signed-out" && request?.wantsFile) {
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
    // token only from here on.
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
        onAiRefused: onlyShows ? undefined : async (refused) => {
          if (!(await shownYet())) return;
          const a = await currentApp();
          // The account has no yes for it (a Reset on another device, say): read it again, then ask.
          if (refused === "ask") void refreshAccountGrants().then(() => requestPermission(a, "ai"));
          if (refused === "no-key") askToSetUpAi(a);
          if (refused === "over-limit") askToRaiseLimit(a);
          if (refused === "other-provider") void askInstead(a);
        },
        onAccess: access.answered,
        takeOpening(path) {
          if (askedInfo || !onInfoWait || !access.opening || !liveFile?.actor || path !== `/actor/${encodeURIComponent(liveFile.actor)}/_info`) return;
          askedInfo = true;
          return (again) => {
            if (!disposed) onInfoWait(again);
          };
        },
        // The app here looks for the build its file runs, and the slot opens the screen again on it. The page says when, so
        // at most once a minute. Not for an unlocked screen: something may be typed in it.
        onBuildChanged: locked && liveFile?.actor ? () => {
          if (Date.now() - lookedForBuild < LOOK_AGAIN_MS) return;
          lookedForBuild = Date.now();
          void matchBackend(app, liveFile.actor!).catch(() => {});
        } : undefined,
        // The app asked to change who a file is shared with: the Share sheet opens for the person instead, through
        // alto.share()'s own gate (the person's click in this frame, one of this app's files), never around it.
        onShareCall: onlyShows ? undefined : (liveWorker) => {
          if (!clickedIn(iframe)) {
            pushLog(app.id, { level: "warn", text: `The Share sheet didn't open: ${NEEDS_SHARE_GESTURE}`, time: Date.now() });
            return;
          }
          void showing(() => cloudRequest(app, liveFile, { type: "alto:share-sheet", actor: liveWorker }, gate, embed, currentApp)).catch((e: unknown) =>
            pushLog(app.id, { level: "warn", text: `The Share sheet didn't open: ${e instanceof Error ? e.message : String(e)}`, time: Date.now() }),
          );
        },
        cap: embed?.role,
        tried,
        screen,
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
    const doc = documentId;
    if (awaited && !BEFORE_KNOWN.has(type) && (!(await awaited) || disposed || doc !== documentId)) return;
    if (type === "alto:focus" || (type === "alto:pressed" && (viewer || data.key))) keyboardIn(iframe, event);
    // Screens exchange data even when the viewer can otherwise only draw.
    if (import.meta.env.VITE_APP_SCREENS === "1" && embed?.screen) {
      if (type === "alto:data" || type === "alto:screen-press" || type === "alto:answer") {
        if (type === "alto:answer" && (onlyShows || embed.screen.action === "view")) return;
        presses.hear(event);
        // An edit needs a press known to be in this frame, which Safari and Firefox don't always tell: there it can be dropped.
        // A response goes on without one, and says so.
        if (type === "alto:answer" && embed.screen.action !== "respond" && !(TELLS_PRESS ? presses.now() : pressedIn(iframe))) return;
        // A press in the frame, not a press for this answer: the app can have the person press anything. Whoever shows apps it
        // didn't build takes a press of its own before it acts. One press goes with one answer. Safari and Firefox can't tell.
        const press = type === "alto:answer" ? presses.now() : undefined;
        const pressed = TELLS_PRESS ? !!press && press !== answeredOn : "unknown";
        if (press) answeredOn = press;
        return embed.screen.message(data, post, pressed);
      }
    }
    if (onlyShows && !drawsWith(type, data, event.ports, post, picture)) return;
    presses.hear(event);
    if (type === "alto:hello") pane.hello();
    post = visibility.track(data.id, post);
    if (type === "alto:pressed") maySwap = true;
    if (sdkRequest(type)) return answerSdk(event, post);
    if (type === "alto:embed" || type === "alto:embed-end" || type === "alto:selection" || (import.meta.env.VITE_APP_SCREENS === "1" && type === "alto:embed-data" && opensScreens(app))) {
      // One level only. All slot messages wait on the same imports, in order, and belong to one document.
      if (embed || app.remote) return;
      // Its code can fail to load. The next message then tries again.
      const pages = embeds ?? await (preparing ??= prepare(post, doc).catch((error: unknown) => {
        if (doc === documentId) preparing = undefined;
        throw error;
      }));
      if (!disposed && pages === embeds) pages?.handle(data);
      return;
    }
    switch (type) {
      case "alto:content":
        if (isFirstContent(data.content)) onContent?.(data.content);
        break;
      case "alto:painted":
        visibility.painted(isExploreApp(app.bundleId) ? undefined : onDrawn);
        break;
      case "alto:store-stopped":
        if (isExploreApp(app.bundleId)) onDrawn?.(false);
        break;
      case "alto:save-key":
        // From the app's page: ⌘S or Ctrl+S that the app did nothing with. An app may say it falsely: with no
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
      case "alto:ai-key":
        return watches.aiKey(app, data, () => !refusal(clickedIn(iframe), ""));
      case "alto:said":
        return watches.conversation(app, data);
      case "alto:chats":
        return watches.history(app, data);
      case "alto:installed":
        return watches.installed(app, data);
      case "alto:assistant-key":
        // From the app's page: ⌘. or Ctrl+. that the app did nothing with. An app may say it falsely: with
        // no press in its frame it is dropped, as the save key is, and the assistant itself never opens its panel with
        // it, from there or from a tab of its own. In the panel it closes it.
        // Open, the panel says which app and file are in front. So where the browser says where a press was, only one in this
        // app opens it; any other, and one from a page with an older agent of Alto's, only closes it. Safari and Firefox don't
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
        // From the app's page: a file of its build is gone. An app may say it falsely; it could already ask
        // for its newest build (alto:check-update), which is all this does.
        void opening.moveOn();
        break;
      case "alto:log": {
        const entry = logFromMessage(data as Parameters<typeof logFromMessage>[0]);
        if (entry) pushLog(app.id, entry);
        break;
      }
      case "alto:location": {
        const by = Number.isSafeInteger(data.by) ? (data.by as number) : undefined;
        const id = data.id;
        const reply: StepReply | undefined = by && typeof id === "string"
          ? (move) => post(move ? { ...move, id } : { type: "alto:location:reply", id, error: "InvalidStateError" })
          : undefined;
        // The app's own Back or Forward follows a press in it. Without one it gets a single one till its next step (a
        // save that took long), or an app could pull back whoever goes Back out of it. What it says of itself counts for
        // nothing here: only a press, or a step that was added.
        if (clickedIn(iframe)) wentAlone = false;
        else if (data.by !== undefined) {
          if (wentAlone) return reply?.();
          wentAlone = true;
        }
        const moved =
          typeof data.path === "string" &&
          onLocation?.(data.path, {
            push: data.push === true,
            replaced: data.replaced === true,
            state: data.state,
            owned: data.owned,
            loaded: data.loaded,
            returned: Number.isFinite(data.returned) ? (data.returned as number) : undefined,
            navigated: data.navigated === true,
            leaving: data.leaving === true,
            by,
            reply,
            from: Array.isArray(data.from) && data.from.length === 2 && data.from.every(Number.isFinite) ? (data.from as [number, number]) : undefined,
          });
        if (!moved) reply?.();
        else if (!by) wentAlone = false;
        break;
      }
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
        // The live file this frame runs: the shell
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
        return front || app.bundleId === OWN_ASSISTANT ? watches.offered(app, data, presses.settled().then(() => presses.latest()), "begin" in data ? presses.forTurn() : undefined) : offers?.hear(data);
      case "alto:experimental-hosts":
        if (embed || app.remote) return post({ type, line: data.line, closed: { code: "forbidden", message: READ_ONLY }, ended: true });
        return capabilities.hosts(data, post);
      case "alto:connections":
        return capabilities.connections(data, event, post);
      case "alto:permission":
        return capabilities.permission(event, post, watches.aiAnswered);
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
        // of the file it has open, or the cloud's log.
        fileAppErrorReport(app, liveFile?.actor, (data as { report?: unknown }).report);
        break;
      case "alto:blank":
        visibility.report(data.error);
        break;
      case "alto:perf-report":
        // The page's slow frames and web vitals, filed under this frame's app, as its errors. Not a picture's frame held
        // up outside its page: an app's pictures start together on one thread, and each tells of the same wait.
        const { report } = data as { report?: { outside?: unknown } | null };
        if (!picture || !report?.outside) fileAppPerfReport(app, report);
        break;
      case "alto:embed-size": {
        // A shown page's height (its body's), for the slot the app that shows it keeps.
        const height = (data as { height?: unknown }).height;
        if (embed && typeof height === "number" && Number.isFinite(height)) embed.onSize(Math.round(Math.min(100_000, Math.max(0, height))));
        break;
      }
      case "alto:page-size": {
        // The page's height: its frame's height on paper (tailwind.css), kept only while higher than the frame.
        const height = (data as { height?: unknown }).height;
        if (embed || PRINTS_AS_SHOWN.has(app.bundleId) || typeof height !== "number" || !Number.isFinite(height) || height <= 0) break;
        // Past that the paper says that its end is missing.
        iframe.toggleAttribute("data-print-cut", height > PRINTED_PX);
        if (height > iframe.clientHeight) iframe.style.setProperty("--page-height", `${Math.min(PRINTED_PX, height)}px`);
        else iframe.style.removeProperty("--page-height");
        break;
      }
      case "alto:keep":
        // What the app's page keeps on this device, kept here too: WebKit keeps the storage of an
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
        // The page's device key (keepKey), for this app and the person signed in here: never used,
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
        // liveWorker.oauth's signIn (host-owned sign-in): the whole tab goes to the file's
        // host's /dbcr/<the app's DID, or one it had>/start, and nowhere else (no relay). From
        // the person's tap in the app only, with the shell's part: its client metadata, its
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
  const opening = frameBoot(iframe, app, {
    startPath, persist, picture, viewer, liveFile, early,
    signal: abort.signal, visibility, clearBadge, resetPorts: ports.reset, saveApp,
    onApp: (next) => (app = next), onIdentity, onError, onInterrupted,
  }, {
    // The shell's theme: a choice is the frame's; System, the device's, as the shell's color scheme takes "system".
    colorScheme: theme(),
    // A frame under a cover (`paints`) may be empty for a moment.
    renews: paints,
    onDocumentLoad: () => {
      // Another page of the app's: what the last one said of itself is over, and this one says its own.
      visibility.documentLoaded();
    },
    onAppLoad: visibility.loaded,
    // The page before is gone, whether the next is the app's or not (onPageLeft).
    onPageLeft: () => {
      // A new document may have sent its first slots before its load event.
      documentId++;
      iframe.style.removeProperty("--page-height");
      preparing = undefined;
      embeds?.dispose();
      embeds = undefined;
      capabilities.newPage();
      offers?.newPage();
      forgetPage(iframe);
    },
    ...(picture && { flags: PICTURE_FLAGS }),
    refuseOpen: () => {
      if (picture) return NOT_IN_PICTURE;
      if (awaited) return refusal(false, NEEDS_OPEN_GESTURE);
      if (presses.here()) return refusal(true, NEEDS_OPEN_GESTURE);
      const likely = !TELLS_PRESS && (clickedIn(iframe) || presses.mayBePressed());
      return likely && performance.now() < linksQuiet ? { error: "rate-limited", message: LINKS_QUIET } : refusal(likely, NEEDS_OPEN_GESTURE);
    },
    // At once from a press that is surely here, as the browser opens a page only then. Else Alto asks, and its Open is the press.
    openExternal: (value) => {
      // One of the app's own pages opens at Alto's address for it.
      // Alto's own pages too, where a link may go: a file or an app someone shared in a message.
      const at = typeof value === "string" ? URL.parse(value) : null;
      const url = at?.origin === frame.origin ? pageAddress(app, liveFile, at) : (externalUrl(value) ?? linkedPage(value));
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
  });
  const { frame } = opening;
  // A frame booted early started on "system".
  frame.setColorScheme(theme());
  // Explore hears whose info is open beside it.
  let heardShown: string | undefined;
  const tellShown = () => {
    const told = toldTo(liveFile?.id);
    if (heardShown !== (heardShown = JSON.stringify(told))) frame.post({ type: "alto:store-shown", ...told });
  };
  const offShown = isExploreApp(app.bundleId) && !embed ? onStoreShown(tellShown) : undefined;
  const offTheme = onThemeChanged(() => frame.setColorScheme(theme()));

  if (tried) void beginTry(app.bundleId, abort.signal).catch(() => {}).then(() => !disposed && opening.start());
  else opening.start();

  if (persist) noteOpen(app.id, abort.signal);
  const unmark = markRunning(app.id);
  const offKeyboard = untouched || viewer ? leavesKeyboard(iframe) : undefined;
  const untrack = trackFrame(app.id, iframe);
  const unshown = frameShows(iframe, onlyShows, screen);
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
    unshown();
    abort.abort();
    stopMove?.();
    opening.dispose();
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
