import { drawn, LEAVE_FOCUS, NOT_DRAWN } from "./picture";
import { getApp, noteShown } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { appManifest } from "../../apps/bundles/manifest";
import { CloudError } from "../../platform/cloud/request";
import { cleanText } from "../../../../../packages/protocol/src/shown-name";
import { getLiveFile, liveFilesOf, type LiveFile } from "../../files/livefile/records";
import { liveFileTitle } from "../../files/livefile/names";
import { openApp } from "../../files/opening/open-app";
import { sandboxed, sandboxFile } from "../../files/picker/picker";
import { liveFileToOpen, listedApp } from "../../files/library";
import { openedOther, OTHER } from "../../apps/catalog/other-apps";
import { isBrowseApp } from "../../apps/catalog/public-apps";
import { startWork } from "../../shell/tabs/work";
import type { Front } from "../../agents/assistant/assistant";
import { pushLog } from "./logs";
import { appForLaunch, matchBackend } from "../../apps/updates/open";
import { firstPress, pressedInAlto } from "../permissions/first-open";
import { keepOnBuild, type Hold } from "./frame-build";
import { newTryFile, triedInCloud } from "../../files/trying/try-files";
import { alreadyOffered } from "../../apps/install/offered";
import { PRODUCT_NAME } from "../../name";
import { frameAllowFor } from "../permissions/permissions";
import type { EmbedOf, EmbedShell } from "../../../../../packages/shell/src/embeds";
import { opensScreens } from "./app-screen-hosts";
import { placeGoneIn } from "../../apps/updates/place-gone";
import { fileToEmbed } from "./embed-file";
import { told } from "./messages/sdk-handler";
import { launch, type LaunchHandlers, type AccessProblem, type LaunchOptions } from "./sandbox";
import { fileShown } from "../../files/opening/open-file";
import { liveWorkerLink } from "../../files/sharing/links";
import { openPage } from "../../../../../packages/shell/src/external-link";
import { keepsFilesOnHosts } from "../../files/create";
import { brokerHelloFor } from "../dbat/remote";
import { onShellHost } from "../../../../../packages/protocol/src/file-host";
import { beginsInPage } from "../../files/drafts/guest-files";
import { findFile } from "../../files/listing/tree";
import { resolvePath } from "../../files/listing/cloud-tree";

/**
 * How a frame outside a tab's pane is doing: shown or not, or not opening and why. `placeGone`: it went with the caret or
 * the menu the person had in it, and a page of the app `name` comes next.
 */
type InBox = { loaded(on: boolean): void; fail(why: string): void; placeGone?(name: string): void };

/**
 * `app` in a frame of its own in `box`, with its grants, kept on its build: a page another app shows (`embed`), or with
 * none a file to use, which a permission it is given starts again (`restart`).
 */
function frameIn(
  box: HTMLElement,
  app: InstalledApp,
  embed: EmbedOf | undefined,
  on: InBox & { restart?(): void; key?(): void },
  { hold, ...opts }: Pick<LaunchOptions, "startPath" | "liveFile" | "hold" | "front" | "persist" | "picture" | "untouched">,
) {
  const { picture } = opts;
  const screen = import.meta.env.VITE_APP_SCREENS === "1" ? embed?.screen : undefined;
  const current = screen && ((a: InstalledApp) => (!!screen.file || !!screen.handled || !a.brought) && !a.remote && screen.current({ ...a, screens: appManifest(a).screens }));
  const onAccess = picture || opts.front ? (_: AccessProblem | null, unread: boolean) => unread && on.fail("Alto can't open this file here.") : undefined;
  const handlers: LaunchHandlers = {
    onError: on.fail,
    onAppLoaded: () => on.loaded(true),
    onHide: () => on.loaded(false),
    onRestart: on.restart,
    onAssistantKey: on.key,
    onAccess,
  };
  return keepOnBuild(app, (target, grants, counted) => {
    const frame = document.createElement("iframe");
    frame.referrerPolicy = "no-referrer";
    frame.title = picture && opts.liveFile ? liveFileTitle(opts.liveFile, target) : screen ? cleanText(target.name, 40) ?? "This app" : target.name;
    if (picture || embed?.role === "viewer") frame.tabIndex = -1;
    frame.allow = picture ? LEAVE_FOCUS : frameAllowFor(target.permissions, embed ? { ...grants, clipboard: undefined } : grants, target.apis);
    if (!picture && embed?.role === "viewer") frame.allow += `; ${LEAVE_FOCUS}`;
    box.append(frame);
    const liveFile = opts.liveFile && { ...opts.liveFile, did: target.bundleId };
    try {
      return { frame, stop: launch(frame, target, handlers, { ...opts, liveFile, embed, hold: picture ? undefined : counted }) };
    } catch (error) {
      frame.remove();
      throw error;
    }
  }, { hold, current, changed: screen?.changed, gone: handlers.onHide, placeGone: on.placeGone, shows: !!picture, failed: (error) => on.fail(told(error).message) });
}

/** The live file `find` names, opened in `box` as its tab runs it, with the person's role: Browse's file to use or app to try, and the assistant's home file. */
async function openToUse(box: HTMLElement, find: () => Promise<LiveFile | undefined>, on: InBox & { key?(): void }, opts: Pick<LaunchOptions, "hold" | "front">): Promise<() => void> {
  let ended = false;
  let stop = () => {};
  const run = async () => {
    const liveFile = await find();
    const target = liveFile && (await appForLaunch(liveFile.app));
    if (!target) throw new CloudError("no-file", "That file is gone.");
    const restart = () => {
      stop();
      on.loaded(false);
      run().catch((e: unknown) => on.fail(told(e).message));
    };
    const end = await frameIn(box, target, undefined, { ...on, restart }, { ...opts, liveFile });
    if (ended) end();
    else stop = end;
  };
  await run();
  return () => {
    ended = true;
    stop();
  };
}

/** The assistant's panel: the app's home file in `box`, found or made as opening the app does, hearing `front`. `on.file`: its live file; `on.key`: the assistant's key was pressed in it. Answers what takes it away. */
export async function showAssistant(box: HTMLElement, appId: string, front: Front, on: InBox & { file(id: string): void; key(): void }): Promise<() => void> {
  const id = await openApp(appId);
  if (!id) throw new CloudError("cancelled", "Nothing was opened.");
  on.file(id);
  return openToUse(box, () => getLiveFile(id), on, { hold: startWork, front });
}

/** A copy of the app `key` names (listedApp), here or not yet added (openedOther), to try, in `box`, on a file that is nobody's (sandboxFile): in Library, and in the panel beside Explore. Answers what takes it away. */
export async function tryApp(box: HTMLElement, key: string, on: InBox, hold: LaunchOptions["hold"]): Promise<() => void> {
  const tried = key.startsWith(OTHER) ? await openedOther(key) : await listedApp(key);
  if (sandboxed(tried)) return openToUse(box, async () => sandboxFile(tried), on, { hold });
  if (!triedInCloud(tried)) throw new CloudError("unsupported", `${tried.name} has no copy to try.`);
  // They pressed Try a copy: as good as a press in it.
  await pressedInAlto(tried.id);
  const { file, end } = await newTryFile(tried);
  try {
    const stop = await openToUse(box, async () => file, on, { hold });
    return () => {
      stop();
      end();
    };
  } catch (e) {
    end();
    throw e;
  }
}

/** What Browse puts before a file's key, in place of an address, for the file to use and not only see. `opensHere` in alto.files.all() says this shell has it. */
const USE = "use:";
/** And before a file's key, for the file only to see, whatever its app says of other apps showing its files. `previews` in alto.files.all() says this shell has it. */
const SEE = "see:";
/** And before a file's key, for the file as SEE has it but as a picture of itself, for one of many small ones: a page drawn small, which no press reaches. `pictures` in alto.files.all() says this shell has it. */
const PICTURE = "pic:";
/** The same, behind Browse's page, which is clear there: what it has on a card is over the picture. `picturesUnder` in alto.files.all() says this shell has it. */
const UNDER = "under:";
/** How many of those Browse shows at once, besides its other pages (its own PICTURES says the same: one more is refused), and how wide each one's page is before it is drawn as wide as its slot (px). */
const PICTURES = 24;
const PICTURE_WIDTH = 480;
/** How many of them start at once: each is an app starting, and the page under them stays quick. */
const PICTURES_STARTING = 8;
/** And before an app's key, for a copy of the app to try, on a file that is nobody's (sandboxFile). `sandbox` on an app in alto.files.all() says this shell has it. */
const TRY = "try:";

/** `actor` as a frame shows it: this device's record of it, else one kept nowhere, so it isn't in Recent. */
async function shownFile(app: InstalledApp, actor: string): Promise<LiveFile> {
  const kept = (await liveFilesOf(app.id)).find((g) => g.actor === actor);
  return kept ?? { id: crypto.randomUUID(), app: app.id, did: app.bundleId, kind: "cloud", actor, from: "file", createdAt: Date.now() };
}

/**
 * How Alto shows another app's page in `app`'s frame: an app installed here, launched in a frame of its
 * own with its grants, on the app's file the person opened last here (none: the page runs without one; never a new
 * one). A file (alto.embedFile) is the cloud's file at its address, for the person here, in the app
 * that opens it, as opening the address gets that app (ShareOpen's appForLink); it runs on this device's live file for
 * it, else on one made for this frame alone, kept nowhere: shown in another app, it isn't opened, so it isn't in Recent.
 * Browse alone opens one to use (USE), the file as its own tab runs it, with the person's role, to see (SEE), as Home shows one, small (PICTURE), also behind its own page (UNDER), or an app to try (TRY). Browse is Alto's own, by
 * its DID, as Home is, so it asks the file's app nothing and can't be the app whose trick a click is.
 * A page that didn't show goes to `app`'s log.
 */
export async function embedShell(app: InstalledApp, hold?: Hold): Promise<EmbedShell<InstalledApp>> {
  /** What `show` starts in `box`, which says it when the person's place in it is gone. */
  const shownIn = async <On extends Omit<InBox, "placeGone">>(box: HTMLElement, show: (on: On & InBox) => Promise<() => void>, on: On) => {
    const place = placeGoneIn(box);
    const stop = await show({ ...on, placeGone: place.gone });
    return () => {
      place.end();
      stop();
    };
  };
  const shell: EmbedShell<InstalledApp> = {
    ...(isBrowseApp(app.bundleId) && { pictures: { is: (address: string) => address.startsWith(PICTURE) || address.startsWith(UNDER), under: (address: string) => address.startsWith(UNDER), most: PICTURES } }),
    async find(did) {
      // By its DID, or one it moved from or is to move to: the page names the app as it knew it.
      const listed = (await (await import("../../apps/moves/did-moves")).movedApp(did)).app;
      return (listed && (await appForLaunch(listed.id))) ?? null;
    },
    async mount(box, target, path, embed, on) {
      const screen = import.meta.env.VITE_APP_SCREENS === "1" && embed.screen;
      if (!screen) void noteShown(app.id, target.bundleId).catch(() => {});
      // An answered card runs on no file. Without one the cloud refuses a screen every call.
      const [liveFile] = screen && screen.handled ? [] : screen && screen.file ? [await shownFile(target, screen.file)] : await liveFilesOf(target.id);
      if (screen && !screen.current()) return () => {};
      // A file on a newer build takes no call from a view or locked screen of this one (screenRefusal). The app here follows,
      // and the slot opens the screen again. Nothing is typed in one of these, as it may be in an unlocked one.
      const loaded = (shows: boolean) => {
        on.loaded(shows);
        if (shows && screen && embed.role === "viewer" && liveFile?.actor) void matchBackend(target, liveFile.actor).catch(() => {});
      };
      return shownIn(box, (on) => frameIn(box, target, embed, on, { startPath: path, liveFile, hold }), { ...on, loaded });
    },
    async openFile(box, address, embed, on) {
      if (isBrowseApp(app.bundleId) && address.startsWith(USE)) {
        const id = await liveFileToOpen(address.slice(USE.length));
        return shownIn(box, (on) => openToUse(box, async () => (id === undefined ? undefined : getLiveFile(id)), on, { hold }), on);
      }
      if (isBrowseApp(app.bundleId) && address.startsWith(SEE)) {
        const f = await findFile(address.slice(SEE.length));
        if (!f) throw new CloudError("no-file", "That file is gone.");
        // Its app's icon stays, which Browse has under it.
        if (!drawn(f.app.bundleId)) return () => {};
        const { appId, liveFile } = await fileShown(f);
        // The cloud holds a file of its own to reading. One on this device alone is its app's to write, so a press never reaches it.
        box.inert = !liveFile.actor;
        return showFileIn(box, appId, liveFile, on, { reads: true });
      }
      if (isBrowseApp(app.bundleId) && address.startsWith(PICTURE)) return pictureIn(box, address.slice(PICTURE.length), on);
      if (isBrowseApp(app.bundleId) && address.startsWith(UNDER)) {
        // The whole card, as a start page's.
        const stop = pictureIn(box, address.slice(UNDER.length), on);
        Object.assign(box.style, { borderRadius: "var(--radius-widget)", background: "var(--kit-surface)" });
        return stop;
      }
      if (isBrowseApp(app.bundleId) && address.startsWith(TRY)) {
        return shownIn(box, (on) => tryApp(box, address.slice(TRY.length), on, hold), on);
      }
      const file = await fileToEmbed(address, {
        origin: location.origin,
        resolve: resolvePath,
        app: async (at) => {
          const { appForLink } = await import("../../pages/share-open");
          const got = await appForLink(at.app, at.hash, address, alreadyOffered(at), true);
          return (await appForLaunch(got.id)) ?? null;
        },
      });
      if ("refused" in file) {
        on.refuse(file.refused);
        return () => {};
      }
      const target = file.app;
      void noteShown(app.id, target.bundleId).catch(() => {});
      const liveFile = await shownFile(target, file.actor);
      const tab = {
        open: () => openPage(liveWorkerLink(target.bundleId, file.actor)),
        whenStarted: (signal: AbortSignal) => firstPress(undefined, target, signal),
        async title() {
          const { fileAtHost } = await import("../../files/opening/host-file");
          const at = await fileAtHost(file.actor);
          return "file" in at ? at.file.title : undefined;
        },
      };
      const viewer = { ...embed, onNeedsStart: (why: string) => on.needsStart(why, tab) };
      return shownIn(box, (on) => frameIn(box, target, viewer, on, { liveFile, hold }), { ...on, loaded: (show) => on.loaded(show, tab) });
    },
    report: (text) => pushLog(app.id, { level: "error", text, time: Date.now() }),
  };
  if (import.meta.env.VITE_APP_SCREENS === "1" && opensScreens(app)) shell.slot = (await import("./app-screens")).dataSlot(shell);
  return shell;
}

let starting = 0;
const firsts = new Set<string>();
const toStart: { box: HTMLElement; cold?: string; go(): void }[] = [];
/** How far `box` is above or below what is in sight of the page it is on (px): 0 in sight. */
const farOf = (box: HTMLElement) => {
  const [at, page] = [box.getBoundingClientRect(), box.parentElement!.getBoundingClientRect()];
  return Math.max(0, page.top - at.bottom, at.top - page.bottom);
};
/** The one nearest to what the person looks at is next. */
const startNext = () => {
  while (starting < PICTURES_STARTING && toStart.length) {
    const far = toStart.map((next) => next.cold && firsts.has(next.cold) ? Infinity : farOf(next.box));
    if (!far.some(Number.isFinite)) return;
    toStart.splice(far.indexOf(Math.min(...far)), 1)[0]!.go();
  }
};
/** Runs `start`, for the picture in `box`, in its turn, after this. `done`, once it has started or isn't wanted any more, lets the next one start. */
function inTurn(box: HTMLElement, start: () => void, cold?: string): { done(shown?: boolean): void } {
  let state: "waiting" | "starting" | "done" = "waiting";
  const next = {
    box,
    cold,
    go() {
      if (next.cold) firsts.add(next.cold);
      state = "starting";
      starting++;
      start();
    },
  };
  toStart.push(next);
  queueMicrotask(startNext);
  return {
    done(shown = false) {
      if (state === "done") return;
      if (state === "starting") {
        starting--;
        if (next.cold) {
          firsts.delete(next.cold);
          if (shown) for (const queued of toStart) if (queued.cold === next.cold) queued.cold = undefined;
        }
      } else toStart.splice(toStart.indexOf(next), 1);
      state = "done";
      startNext();
    },
  };
}

/** How long a picture goes on out of front, so that a look at another tab doesn't start them all again. */
const LEFT_MS = 3000;
/** How long a picture that stopped is back in sight before it starts again: one scrolled past doesn't. */
const STILL_MS = 300;

/** Tells whether the pane `box` is in is in front, in a window that is seen: now, and at each change. Answers what ends that. */
function whileInFront(box: HTMLElement, tell: (front: boolean) => void): () => void {
  let was: boolean | undefined;
  const look = () => {
    // As a page shown inside another app is hidden when it isn't.
    const front = document.visibilityState === "visible" && !box.closest(".app-host:not(.active), .app-pane:not(.active)");
    if (front !== was) tell((was = front));
  };
  const classes = new MutationObserver(look);
  for (const at of [box.closest(".app-host"), box.closest(".app-pane")]) if (at) classes.observe(at, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", look);
  look();
  return () => {
    classes.disconnect();
    document.removeEventListener("visibilitychange", look);
  };
}

/**
 * The file with this key in `box`, small, as Home draws one as a widget. One that can't be shown leaves the slot as it is,
 * with what Browse has there. It runs only while Browse is in front: each is an app with a line to its file, which keeps
 * the file awake. No browser keeps what another site's frame drew, so out of front the slot is as it was before, and in
 * front again a picture starts anew once it is near what is in sight: a screen before it, so it is there when scrolled to.
 */
function pictureIn(box: HTMLElement, key: string, on: { loaded(on: boolean): void; none(): void }): () => void {
  const page = document.createElement("div");
  Object.assign(page.style, { width: `${PICTURE_WIDTH}px`, transformOrigin: "0 0", opacity: "0", transition: "opacity 300ms ease" });
  Object.assign(box.style, { overflow: "hidden", pointerEvents: "none", borderRadius: "10px 10px 0 0" });
  box.inert = true;
  box.append(page);
  const fit = () => {
    const k = box.clientWidth / PICTURE_WIDTH || 1;
    Object.assign(page.style, { height: `${box.clientHeight / k}px`, transform: `scale(${k})` });
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(box);
  fit();

  /** Starts it in its turn. Answers what takes it away. */
  const run = (): (() => void) => {
    let failed = false;
    let gone = false;
    let stop: (() => void) | undefined;
    const say = (shown: boolean) => {
      if (gone) return;
      if (shown) turn.done(true);
      // One that failed can still draw its page, which says why in the app's place.
      if (failed) on.none();
      else on.loaded(shown);
      page.style.opacity = shown && !failed ? "1" : "0";
    };
    const fail = () => ((failed = true), turn.done(), say(false));
    const start = async () => {
      const f = await findFile(key);
      if (gone) return;
      if (!f) return fail();
      const { appId, liveFile } = await fileShown(f);
      if (gone) return;
      const app = await getApp(appId);
      if (gone) return;
      const draw = async () => {
        const off = await showFileIn(page, appId, liveFile, { loaded: say, fail });
        if (gone) off();
        else stop = off;
      };
      if (app?.sandbox || !app) return draw();
      // Only the first cold picture needs a starting place until its app has opened.
      clearTimeout(late);
      turn.done();
      turn = inTurn(box, () => {
        late = setTimeout(() => turn.done(), 8000);
        void draw().catch(fail);
      }, JSON.stringify([appId, app.bundleHash ?? app.hash]));
    };
    // One that says nothing for long doesn't hold up the rest.
    let late: ReturnType<typeof setTimeout> | undefined;
    let turn = inTurn(box, () => {
      late = setTimeout(() => turn.done(), 8000);
      void start().catch(fail);
    });
    return () => {
      say(false);
      gone = true;
      clearTimeout(late);
      turn.done();
      stop?.();
    };
  };

  let end: (() => void) | undefined;
  let front = false;
  let inSight = false;
  /** It ran before: from then on it waits to be still. */
  let ran = false;
  let soon: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(soon);
    if (end && !front)
      soon = setTimeout(() => {
        end?.();
        end = undefined;
      }, LEFT_MS);
    if (end || !front || !inSight) return;
    soon = setTimeout(() => ((ran = true), (end = run())), ran ? STILL_MS : 0);
  };
  const sight = new IntersectionObserver((told) => ((inSight = told.at(-1)!.isIntersecting), changed()), { root: box.parentElement, rootMargin: "100% 0px" });
  sight.observe(box);
  const offFront = whileInFront(box, (now) => ((front = now), changed()));
  return () => {
    clearTimeout(soon);
    offFront();
    sight.disconnect();
    sizes.disconnect();
    end?.();
  };
}

/**
 * A file on Home, itself (a file shown as a widget), or in Browse to see: the file in its own app, in a frame of
 * its own in `box`, run as a file another app shows is (embedShell's openFile): read-only whoever's it is, never moved
 * to a host, and without the clipboard. Both are Alto's own pages, so it asks the file's app nothing: alto.embeddableFiles
 * is an app's say over what other apps show. `liveFile`: this device's live file for it, or one made for this frame
 * alone, kept nowhere, so showing a file doesn't open it; none for an app's own start page (alto.startPage). It only draws. `reads`: the person may press and
 * scroll in it (Info), so `box` is as its caller sets it. `path`: a page of the app's own with no file, as a template's (alto.templates), which the app draws. Answers what takes the frame away.
 */
export async function showFileIn(box: HTMLElement, appId: string, liveFile: LiveFile | undefined, on: { loaded(on: boolean): void; fail(why: string): void }, { reads = false, path }: { reads?: boolean; path?: string } = {}): Promise<() => void> {
  const app = await appForLaunch(appId);
  if (!app) {
    on.fail("Its app is gone.");
    return () => {};
  }
  if (!drawn(app.bundleId)) {
    on.fail(NOT_DRAWN);
    return () => {};
  }
  // A file on this device alone, of an app that keeps its files on hosts, holds nothing to draw: its page would ask for a file.
  if (liveFile?.kind === "local" && !liveFile.actor && !liveFile.actors && !liveFile.live && keepsFilesOnHosts(app) && !(liveFile.unmade && beginsInPage(app))) {
    on.fail(NOT_DRAWN);
    return () => {};
  }
  // A file on another host is drawn only where that host hands this page's frames tokens without asking the person
  // anything: without one its page could only say that it can't reach the file.
  if (liveFile?.actor && !onShellHost(liveFile.actor) && !(await brokerHelloFor(liveFile.actor, true)).dbat) {
    on.fail(NOT_DRAWN);
    return () => {};
  }
  const embed: EmbedOf = { by: { did: `did:web:${location.hostname}`, name: PRODUCT_NAME }, selection: { get: () => null, subscribe: () => () => {} }, onSize: () => {}, role: "viewer" };
  if (reads) return frameIn(box, app, embed, on, { liveFile, startPath: path, persist: false, picture: true });
  // No press is meant for it, nor a key.
  box.inert = true;
  return frameIn(box, app, embed, on, { liveFile, startPath: path, persist: false, picture: true, untouched: true });
}
