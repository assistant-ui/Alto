import { firstPicture } from "../route-scripts";
import { shownExtension } from "alto-ui/file-kinds";
import { setFileAddress } from "./navigation/addresses";
import { fileAppErrorReport, fileShellError, noLongerOpens, reportOpenRefusal } from "../../platform/telemetry/error-filing";
import { reportMessage } from "../../../../../packages/protocol/src/error-reports";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { asQueued, isDevBuild, type InstalledApp, type VerifiedSummary } from "../../apps/records/model";
import { getApp, onAppsChanged } from "../../apps/records/store";
import { launch, type AccessProblem, type OpenTiming } from "../../runtime/sandbox/sandbox";
import { openSettings } from "../settings/open";
import { runsOn } from "../../runtime/sandbox/origins";
import { focusFrame, opening } from "../../runtime/sandbox/frame-focus";
import { leaveFrame } from "../../runtime/sandbox/leave-frame";
import { followEntry } from "../../files/browser/drive-entry";
import { homeInstead } from "../../files/opening/open-app";
import { missed, useOpeningRetry } from "../../files/opening/retry";
import { grantsToOpen, readPaneRecord } from "../../files/opening/pane-record";
import { ownJar, signIn } from "../../account/sign-in/sign-in";
import { isIos } from "../pwa";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { STORAGE_BLOCKED } from "../../../../../packages/protocol/src/storage-blocked";
import {
  closeTab,
  getTabPath,
  holdAwake,
  isHeld,
  onRelaunch,
  returnStartPath,
  setTabBadge,
  setTabInfo,
  setTabOffer,
  setTabSelection,
  takeStartPath,
} from "./tabs";
import { isUnsaved, lastWord, whenQuiet, whileUnsaved, type Unsaved, type Waits } from "../../apps/updates/build-moves";
import { holds } from "../../apps/updates/release-app-tabs";
import { takesUpdates } from "../../apps/updates/feed";
import { appForHostFile } from "../../apps/updates/other-builds";
import { appForOpen, matchBackend } from "../../apps/updates/open";
import { takeStoreBoot } from "../../apps/install/store-boot";
import { listDevApps } from "../../developer/dev-store";
import type { BlankError } from "../../../../sandbox/src/blank";
import { isExploreApp } from "../../apps/catalog/public-apps";
import { STORE_WAIT_MS, giveUpStore, storeRole } from "../../apps/catalog/store-role";
import { tabFrames } from "./close-ask";
import { openingPath, ready } from "./opening";
import { contentShown, frameGone, going, refused, resumeOpen, shown as tellShown, type OpenStages } from "../../platform/telemetry/timing-watch";
import { PageSkeleton } from "../../components/skeleton-reveal";
import { getLiveFile, listLiveFiles, notifyLiveFilesChanged, onLiveFilesChanged, updateLiveFile, type LiveFile } from "../../files/livefile/records";
import { dropCloudTreeCache } from "../../files/listing/cloud-cache";
import { isBlank, untouched } from "../../files/livefile/blank";
import { dropBlank } from "../../files/livefile/drop-blank";
import { liveFileTitle } from "../../files/livefile/names";
import { become } from "../../apps/start/become";
import { STORE_PATH, startId } from "./tab-ids";
import { askInsteadOnOpen } from "../../runtime/capabilities/ai-instead";
import { declaredBy, forgetAiNotNow, frameAllowFor, grantsOf, onPermissionsChanged, requestPermission, withFileNetwork, type Grants } from "../../runtime/permissions/permissions";
import { fileOnLocalNetwork } from "../../runtime/live-workers/saved-hosts";
import { tabNavigation } from "./navigation/navigation";
import { LazyPart } from "../../components/error-boundary";
import { ForkButton } from "../../apps/fork/fork-button";
import { Button, ghostButton } from "../../components/button";
import { accountNeeded } from "../../files/picker/picker";
import { PlaceGoneNotice, usePlaceGone } from "../../apps/updates/place-gone-notice";
import { background } from "../../platform/browser/stale-chunks";
import { OpenedBar } from "../../apps/catalog/opened-bar";
import { SaveBar } from "../../files/drafts/save-bar";
import { saveTab } from "../../files/drafts/drafts";
import { useBrought } from "../../apps/records/brought";
import { appLoading, appMessage, activeLook, appFrame, appPane, frameNotice } from "../../components/looks";
import { GuestDraft } from "../../files/drafts/guest-draft";
import { StaysHere } from "../../files/stays-here";
import { newFile } from "../../files/create";
import { failed } from "../panels/say";
import { useCloudSignIn } from "../../account/identity/host-accounts";
import { sandboxOrigin } from "../../runtime/sandbox/origin";
import { launchLinks } from "../../files/sharing/open-share";
import { loadAccount, useAccount } from "../../account/session";
import { AppName } from "../../components/file-name";
import { tabInfoOf } from "./tab-info";
import { OpenInSafari, StoreInstead, UnsavedNotice, UpdateNotice } from "./pane-notices";
import { NoLongerOpens, Gone, TooOld } from "../../apps/updates/cannot-open";
import { FileShut, AccessBar } from "../../files/opening/access-notices";

/** An open file's backend is asked which build it runs (matchBackend) this long after its app shows, and this often while the person sees it. */
const MATCH_AFTER_MS = 3000;

const MATCH_EVERY_MS = 10 * 60 * 1000;

/** A closed update notice comes back after this long, while the update still waits. */
const NOTICE_AGAIN_MS = 24 * 60 * 60 * 1000;

/** How long something a page wrote may stay unsaved, with the app waiting to move on it, before the tab says so. */
const UNSAVED_MS = 3 * 60 * 1000;

/** One open tab's content: an app's frame, or an app's start page.
 * `active`: shown. `side`: shown in the side window (src/shell/windows/windows.ts), beside the active tab. `behind`: a file opening (src/shell/tabs/opening.ts), its
 * pane laid out and painting under what shows. `reopens`: how often it was opened again before its frame went (AppHost). */
export type PaneProps = { id: string; active: boolean; side?: boolean; behind?: boolean; reopens?: number };

export function AppPane({ id, active, side, behind, reopens }: PaneProps) {
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  /** The app's newer build, applied by this tab or another while this frame runs `app`: the frame moves to it at a quiet moment (build-moves.ts). */
  const [next, setNext] = useState<InstalledApp>();
  /** What the frame waits for before it moves; "closed" once the person closed the notice (at `closedAt`). */
  const [waits, setWaits] = useState<Waits | "closed">();
  const closedAt = useRef(0);
  /** The frame goes for another, with the person's caret or an open menu in it: whether the new page puts one back, and what is said if not (place-gone-notice.tsx). */
  const place = usePlaceGone(() => frame.current, active);
  /** Tells the reads of the app's record which build the frame runs now. */
  const moved = useRef<(a: InstalledApp) => void>(undefined);
  /** When the open file's backend was last asked which build it runs. */
  const matchedAt = useRef(0);
  /** The installed app as the open found it: its name and icon while a queued update activates. */
  const [installed, setInstalled] = useState<InstalledApp | undefined>(undefined);
  const [liveFile, setLiveFile] = useState<LiveFile | undefined>(undefined);
  /** The person's own home file, which takes this tab: what began in it before they signed in is untouched (homeInstead). */
  const [own, setOwn] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [generation, setGeneration] = useState(0);
  const { wait, done, notice, waiting } = useOpeningRetry(id, active, errorCode === "publisher-unavailable" && installed && <ForkButton app={installed} />);
  /** Counts the times the file was opened anew, from its record on, as the line was gone. */
  const [attempt, setAttempt] = useState(0);
  /** The app is to move to another DID, and the frame keeps text not known to be saved (release-app-tabs.ts): said once that has lasted UNSAVED_MS, until it is saved. */
  const [sayUnsaved, setSayUnsaved] = useState<Unsaved | "closed">();
  /** Its frame is away while the app moves to another DID (release-app-tabs.ts). */
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [timing, setTiming] = useState<OpenTiming | null>(null);
  const stages = useRef<OpenStages>({});
  const [identity, setIdentity] = useState<VerifiedSummary | null>(null);
  const [access, setAccess] = useState<AccessProblem | null>(null);
  /** Starts an app a link brought, for a press in Alto (launch). */
  const startApp = useRef<() => Promise<void>>(undefined);
  /** The file never opened here, for `access`: FileShut stands over whatever its app draws instead. */
  const [unread, setUnread] = useState(false);
  // Taken off the file, or it went to its owner's Trash, while it was open here (frameAccess).
  const [lost, setLost] = useState(false);
  /** The cloud lists it to the person again since. */
  const [back, setBack] = useState(false);
  /** Whether it shows anything (LaunchHandlers onDrawn). */
  const [drawn, setDrawn] = useState<boolean>();
  /** The app threw and shows nothing: where it can be edited on this device, with the error. */
  const [blank, setBlank] = useState<{ error?: BlankError } | null>(null);
  const store = storeRole.use();
  const account = useAccount();
  const { signInLabel } = useCloudSignIn();
  // Signed in since, from another tab: an app that had no file starts over, and asks for one again.
  const retry = access === "needs-account" && account.status === "signed-in";
  useEffect(() => {
    if (retry) setGeneration((g) => g + 1);
  }, [retry]);
  const navigate = useNavigate();
  const location = useLocation();
  const frame = useRef<HTMLIFrameElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  // Each launch's frame asks the person nothing until its pane shows: not while it loads behind what shows (a hover
  // or press warming it up) or as a tab in the background. `seen` settles once it shows.
  const seen = useRef<{ promise: Promise<void>; settle: () => void }>(undefined);
  const showing = active && !behind;
  const isShowing = useRef(showing);
  isShowing.current = showing;
  useEffect(() => {
    if (showing) seen.current?.settle();
  }, [showing]);
  const routed = active && !side;
  const restartAt = useRef<string | undefined>(undefined);
  const route = useRef({ active, side, navigate });
  route.current = { active, side, navigate };
  const [navigation] = useState(() => tabNavigation(id, location.key, () => route.current, () => !fileless.current));
  /** It runs no file yet (blank.ts). */
  const fileless = useRef(false);
  fileless.current = !!app && !!liveFile && isBlank(app, liveFile);
  // The mic, the clipboard and the local network go into the frame only once the app has the grant (frameAllowFor in
  // src/runtime/permissions/permissions.ts); alto.voice needs no delegation. The app asks for the clipboard when it needs it; an app
  // that declares the local network is asked about as it opens, before it launches, and not again once dismissed (requestPermission).
  // The frame launches once they're read: its allow counts only when it navigates. Grants belong to the signer (`did`),
  // so the frame launches only with the grants of the bundle it runs: an update signed by another key reads (and asks)
  // them afresh, and its frame never gets the old signer's.
  const [held, setHeld] = useState<{ did: string; grants: Grants }>();
  // The file is on a host on the person's own network: the frame gets the local network (withFileNetwork).
  const [fileNetwork, setFileNetwork] = useState(false);
  const bundleDid = app?.bundleId;
  const grants = held && held.did === bundleDid ? held.grants : undefined;
  const grantsRead = grants !== undefined;
  const heldDid = held?.did;
  // The person opened the app, or brought its pane back into view (a recent app's pane stays mounted, hidden): an AI or
  // Connect notice they closed may show again. An app's own restart keeps this pane, and its visibility.
  const inSight = active;
  useEffect(() => {
    if (!inSight || !bundleDid || !app) return;
    forgetAiNotNow(bundleDid);
    void background(askInsteadOnOpen(app));
    // Per signer and each time it comes into view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inSight, bundleDid]);
  // An app that lists "notifications" in alto.apis is asked, as it comes into view, whether its notices may reach the
  // person's devices (src/runtime/capabilities/push.ts): signed in only, and only while there's no answer (requestPermission). It runs
  // meanwhile.
  // One only opened, not added, sends none, so it isn't asked about.
  const brought = useBrought(id);
  const notifies = !!app && !app.brought && !!app.apis?.includes("notifications");
  useEffect(() => {
    if (inSight && notifies && app) void background(requestPermission(app, "notifications"));
    // Per signer and each time it comes into view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inSight, notifies, bundleDid]);
  useEffect(() => {
    if (!app || !bundleDid) return;
    let cancelled = false;
    const read = () => void grantsOf(bundleDid).then((g) => !cancelled && setHeld({ did: bundleDid, grants: g }));
    // The open read this signer's grants already; another signer (an update) is asked about the local network here.
    if (heldDid !== bundleDid)
      void (declaredBy(app, "local-network") ? requestPermission(app, "local-network") : Promise.resolve()).then(read);
    const off = onPermissionsChanged((changed) => {
      if (changed === undefined || changed === bundleDid) read();
    });
    return () => {
      cancelled = true;
      off();
    };
    // Runs per signer: a new hash under the same key keeps its grants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundleDid]);

  useEffect(() => {
    let cancelled = false;
    let appId: string | undefined;
    let current: InstalledApp | undefined;
    const keep = (a: InstalledApp | undefined) => {
      const same = current && a && current.hash === a.hash && current.runsOn === a.runsOn;
      // Another build of the app this frame runs waits for a quiet moment. A push from this machine doesn't: its maker
      // waits to see it. Nor does an app that moved to another origin, whose old one is going.
      if (current && a && !same && current.runsOn === a.runsOn && current.bundleId === a.bundleId && !isDevBuild(a))
        // The same build read again keeps its wait, and its notice closed.
        return setNext((was) => (was?.hash === a.hash ? was : a));
      setNext(undefined);
      if (same) return;
      current = a;
      setApp(a ?? null);
    };
    moved.current = (a) => (current = a);
    // Automatic updates are staged in the background. Only an activation or explicit install changes the hash, in every
    // tab at once: each hears of it (onAppsChanged), and one that slept reads it as it comes back.
    let opened = false;
    let changed = false;
    const reread = () => void (appId && getApp(appId).then((a) => !cancelled && keep(a)));
    /** No file of this id was here for the person as it was read: it may be theirs once it is read who is signed in (records.ts shownHere). */
    let none = false;
    const read = (reading = performance.now()) => void readPaneRecord(id)
      .then(async ({ liveFile: g, installed: raw, grants: initialGrants }) => {
        if (cancelled) return;
        const record = performance.now();
        none = !g;
        if (!g) {
          done();
          return keep(undefined);
        }
        appId = g.app;
        // Asked before its app starts, so that an empty page doesn't show first.
        const home = raw && (await homeInstead(raw, g));
        if (cancelled) return;
        if (home) {
          done();
          return setOwn(home);
        }
        // A host's file of an app with no update feed: the build the host names first (appForHostFile).
        const base = raw && g.kind === "cloud" && g.actor && !g.actors ? await appForHostFile(raw, g.actor) : raw;
        if (cancelled) return;
        if (base?.updates?.pending) {
          setLiveFile(g);
          setInstalled(asQueued(base));
        }
        const readyApp = base ? await appForOpen(g.app, base) : undefined;
        if (cancelled) return;
        const finalGrants = readyApp ? await grantsToOpen(readyApp, base!, initialGrants) : initialGrants;
        if (cancelled) return;
        const onNetwork = await fileOnLocalNetwork(g.actor);
        if (cancelled) return;
        stages.current = { reading, record, prepared: performance.now() };
        setFileNetwork(onNetwork);
        setLiveFile(g);
        if (base) setInstalled(base);
        if (readyApp) setHeld({ did: readyApp.bundleId, grants: finalGrants });
        if (!readyApp) done();
        keep(readyApp);
        opened = true;
        if (changed) reread();
      })
      .catch((e: Error) => {
        if (cancelled) return;
        if (missed(e)) {
          setErrorCode(e.code);
          return wait(() => setAttempt((n) => n + 1), e.message);
        }
        done();
        setError(e.message);
        // Read or update failed before the frame launched: a refusal too (launch files its own). Before the file named
        // its app, or with the app unreadable, it is the shell's own.
        const shell = () => fileShellError("open-failed", reportMessage(e));
        if (!appId) return shell();
        getApp(appId).then((a) => (a ? reportOpenRefusal(a, (e as { code?: unknown }).code, e.message, id) : shell()), shell);
      });
    read();
    const woke = () => document.visibilityState === "visible" && opened && reread();
    document.addEventListener("visibilitychange", woke);
    // An update, push or promote can replace the bundle while the app is open.
    const offApps = onAppsChanged(() => {
      if (opened) reread();
      else changed = true;
    });
    // A renamed live file shows its new title. One that wasn't here for the person before opens now.
    const offLiveFiles = onLiveFilesChanged(() => void getLiveFile(id).then((g) => {
      if (cancelled || !g) return;
      if (!none) return setLiveFile(g);
      none = false;
      read();
    }));
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", woke);
      offApps();
      offLiveFiles();
    };
  }, [id, attempt, wait, done]);

  /** Runs the app's build `a` in a new frame, on the page the app is on. */
  const moveTo = (a: InstalledApp) => {
    moved.current?.(a);
    restartAt.current = navigation.path();
    setNext(undefined);
    setApp(a);
  };
  /** The app's frame, and those of other apps' pages it shows over it (embeds.ts), which go with it. */
  const frames = () => [...(slot.current?.querySelectorAll<HTMLIFrameElement>(":scope > iframe, .app-embeds > .loaded > iframe") ?? [])];
  /** Update, pressed: the app gets a moment to save, and goes whatever it says. */
  const update = (a: InstalledApp) => {
    close();
    void lastWord(frames()).then(() => moveTo(a));
  };
  const close = () => {
    closedAt.current = Date.now();
    setWaits("closed");
  };
  // Opened again on the frame it had: the launch check of any open, which applies an update that is ready. The frame
  // moves to it as to any newer build, once nothing in it waits. A check that fails is App info's to say.
  const reopenedAt = useRef<number>(undefined);
  useEffect(() => {
    if (!reopens || !app) return;
    reopenedAt.current = Date.now();
    void appForOpen(app.id).catch(() => {});
    // Once per reopen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reopens]);
  // The newer build: at once in a frame that shows nothing yet (or an error), else once nothing in it waits.
  useEffect(() => {
    setWaits(undefined);
    if (!next) return;
    if (!loaded || error) return moveTo(next);
    return whenQuiet({
      frames,
      working: () => isHeld(id),
      looked: () => isShowing.current && document.visibilityState === "visible",
      reopened: () => reopenedAt.current,
      move: (placed) => {
        if (placed) place.gone(next.name);
        moveTo(next);
      },
      // Closed, the notice is back a day later: an app may say "not now" for as long as it likes.
      waits: (why) => setWaits((was) => (was === "closed" && Date.now() - closedAt.current < NOTICE_AGAIN_MS ? was : why)),
      // Which app's text the page's agent can't tell is saved, or which app says "not now" (alto.onRestart): the app and
      // a fixed code, nothing of the text.
      held: (why) =>
        app && fileAppErrorReport(app, liveFile?.actor, { code: "update-held", message: why === "app" ? "The app has said it isn't saved for 10 minutes, and an update waits." : "Text not known to be saved has kept an update waiting for 10 minutes." }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, next, loaded, error]);

  // Signed in since, from another tab, or no host had said it in time: the home file is asked for while the app runs, each time its pane comes in front.
  const since = showing && account.status === "signed-in" && !!app && !!liveFile && untouched(liveFile);
  useEffect(() => {
    if (!since) return;
    let over = false;
    void homeInstead(app!, liveFile!, true).then((home) => !over && home && setOwn(home)).catch(() => {});
    return () => void (over = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [since]);
  // In front alone: an open under way still goes to this tab (opening.ts).
  useEffect(() => {
    if (!own || !showing) return;
    const give = () => {
      become(id, own, navigate, true);
      void dropBlank(id, own).catch(() => {});
    };
    if (!app) return give();
    return whenQuiet({
      frames,
      working: () => isHeld(id),
      looked: () => isShowing.current && document.visibilityState === "visible",
      move: () => void getLiveFile(id).then((g) => g && untouched(g) && give()),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, own, showing]);

  // The app moves to another DID (release-app-tabs.ts): the frame goes, at a moment nothing in it waits, and comes back on the page
  // it was on, as the app then is.
  const runsApp = app?.id;
  const nameNow = useRef("");
  nameNow.current = app?.name ?? "";
  useEffect(() => {
    if (!runsApp) return;
    const use = {
      frames,
      working: () => isHeld(id),
      looked: () => isShowing.current && document.visibilityState === "visible",
    };
    // A move asks only every few minutes: from the first time text holds it, the frame is asked here till it is saved.
    let stop: (() => void) | undefined;
    const saved = () => {
      stop?.();
      stop = undefined;
      setSayUnsaved(undefined);
    };
    const release = holds({
      appId: runsApp,
      running: () => !!frame.current?.isConnected,
      use,
      held: (why) => {
        if (isUnsaved(why)) stop ??= whileUnsaved({ ...use, after: UNSAVED_MS, say: (now) => setSayUnsaved((was) => (was === "closed" ? was : now)), end: saved });
      },
      pause: (placed) => {
        if (placed) place.gone(nameNow.current);
        restartAt.current = navigation.path();
        // Now, not as React gets to it: what someone does in the meantime would go with it.
        frame.current?.remove();
        setLoaded(false);
        setPaused(true);
      },
      resume: () => setPaused(false),
    });
    return () => {
      release();
      saved();
    };
  }, [id, runsApp]);

  // The file's backend may move to a newer build while the page is open: the page follows (matchBackend).
  const backend = liveFile?.kind === "cloud" ? liveFile.actor : undefined;
  useEffect(() => {
    if (!app || !backend || !showing || !loaded || error) return;
    const ask = () => {
      if (document.visibilityState !== "visible" || Date.now() - matchedAt.current < MATCH_EVERY_MS) return;
      matchedAt.current = Date.now();
      void matchBackend(app, backend).catch(() => {});
    };
    const first = setTimeout(ask, MATCH_AFTER_MS);
    const timer = setInterval(ask, MATCH_EVERY_MS / 10);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [app, backend, showing, loaded, error]);

  useEffect(() => {
    if (!app || !slot.current || !grantsRead || paused) return;
    const allow = withFileNetwork(frameAllowFor(app.permissions, grants, app.apis), fileNetwork);
    const early = takeStoreBoot(slot.current, app, allow);
    const iframe = early?.iframe ?? document.createElement("iframe");
    iframe.className = appFrame;
    iframe.title = app.name;
    iframe.referrerPolicy = "no-referrer";
    iframe.allow = allow;
    if (!early) slot.current.append(iframe);
    frame.current = iframe;
    setError(null);
    setErrorCode(undefined);
    setLoaded(false);
    setTiming(null);
    setIdentity(null);
    setAccess(null);
    setUnread(false);
    setBack(false);
    setDrawn(undefined);
    setBlank(null);
    let blankNow: BlankError | null = null;
    // A share link's landing, else the page the open it is for asked for (it may still be behind what shows), else the
    // page the URL names (a reload, a copied link), else the page this tab was last on
    // before hibernating or reloading. After alto.restart(), the page the app was on.
    const linked = restartAt.current === undefined ? takeStartPath(id) : undefined;
    const startPath =
      restartAt.current ??
      linked ??
      openingPath(id) ??
      navigation.routePath() ??
      getTabPath(id);
    restartAt.current = undefined;
    const origin = sandboxOrigin(runsOn(app));
    let ran = false;
    let readingInfo = false;
    const seenNow = () => {
      let settle = () => {};
      const promise = new Promise<void>((r) => (settle = r));
      seen.current = { promise, settle };
      if (isShowing.current) settle();
      return promise;
    };
    const { reading, record, prepared } = stages.current;
    const opening: OpenStages = { reading, record, prepared, launch: performance.now(), hasFile: !!liveFile };
    stages.current = opening;
    const stop = launch(
      iframe,
      app,
      {
        onInfoWait: (again) => {
          readingInfo = !!again;
          if (again) wait(again, "The file didn't answer.");
          else done(false);
        },
        onInterrupted: (message, code) => {
          readingInfo = false;
          // The file is opened again from its record on: what was learned of the app since counts.
          if (!linked && !ran) restartAt.current = startPath;
          setLoaded(false);
          setErrorCode(code);
          // Its frame goes with it: nothing of this launch shows, or ends the wait.
          setApp(undefined);
          wait(() => setAttempt((n) => n + 1), message);
        },
        onError: (message, code) => {
          done();
          setError(message);
          setErrorCode(code);
        },
        onContent: (content) => {
          if (!readingInfo) done();
          contentShown(opening, content);
        },
        onAppLoaded: (t) => {
          if (!readingInfo) done(false);
          ran = true;
          opening.path = t.path;
          setTiming(t);
          setLoaded(true);
        },
        onHide: () => setLoaded(false),
        onIdentity: setIdentity,
        onAccess: (problem, unread, start, lost) => {
          startApp.current = start;
          setAccess(problem);
          setUnread(unread);
          setLost(lost);
          setBack(false);
          // It goes from the lists of files too, once the cloud's is read again.
          if (!lost) return;
          dropCloudTreeCache();
          notifyLiveFilesChanged();
        },
        onLocation: navigation.attach(iframe, origin),
        onBadge: (count) => setTabBadge(id, count),
        onDrawn: setDrawn,
        onBlank: (error) => {
          blankNow = error;
          setBlank(error && {});
          if (!error) return;
          void listDevApps().then(
            (devs) => blankNow === error && devs.some((d) => d.promotedAppId === app.id) && setBlank({ error }),
            () => {},
          );
        },
        onSelection: (selection) => setTabSelection(id, selection),
        onOffer: (offer) => setTabOffer(id, offer),
        // The new frame's allow is read as it loads: the grants first, as they are now.
        // The build too, as it is now: its origin no longer opens the one before.
        onRestart: () =>
          void Promise.all([grantsOf(app.bundleId), getApp(app.id)]).then(([now, newest]) => {
            setHeld({ did: app.bundleId, grants: now });
            if (newest && newest.hash !== app.hash) return moveTo(newest);
            restartAt.current = navigation.path();
            setGeneration((g) => g + 1);
          }),
      },
      { startPath, liveFile, early, paints: true, covers: true, hold: (kind) => holdAwake(id, kind), looked: () => isShowing.current && document.visibilityState === "visible", seen: seenNow() },
    );
    return () => {
      // The frame goes first: its pagehide handler flushes pending writes while launch() drains its data ports.
      void leaveFrame(iframe);
      frameGone(opening);
      frame.current = null;
      navigation.detach();
      stop();
      if (readingInfo) done(false);
      // Closed before the app ran (a share link reopening its tab): the next launch lands on the link instead. Only a
      // link's path goes back; one from the URL or the tab's memory is read again by the next launch.
      if (linked && !ran) returnStartPath(id, linked);
    };
    // A generation bump starts a launch. A changed grant waits for the next launch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, generation, grantsRead, paused]);

  // Someone else's file is there for the person again: it opens. What an app still shows of it stays until they say so (AccessBar).
  const unlisted = !!liveFile?.unlisted;
  const wasUnlisted = useRef(unlisted);
  useEffect(() => {
    if (wasUnlisted.current && !unlisted && access) {
      if (unread) setGeneration((g) => g + 1);
      else setBack(true);
    }
    wasUnlisted.current = unlisted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlisted]);

  /** A message is over the frame's page, which holds nothing of the person's. */
  const covered = !!notice || unread || access === "needs-account" || access === "needs-start";
  // A link opened this file (tabs.ts relaunchTab).
  const runs = useRef(false);
  runs.current = loaded && !error && !access && !waiting;
  // What is asked before the person closes this tab (close-ask.ts): a page they wrote in, never one still on its way. Also while
  // the person is signed out of its file, say: what they wrote since is in the page alone.
  const written = useRef(false);
  written.current = loaded && !error && !covered;
  useEffect(() => tabFrames(id, () => (written.current ? frames() : [])), [id]);
  useEffect(
    () =>
      onRelaunch((tab) => {
        if (tab !== id) return;
        if (runs.current) takeStartPath(id);
        else {
          // The link goes before the page an interrupted opening was to come back to.
          restartAt.current = undefined;
          // And opens from the file's record on, as any try does.
          done(false);
          setApp(undefined);
          setAttempt((n) => n + 1);
        }
      }),
    [id, done],
  );

  useEffect(() => {
    frame.current?.classList.toggle("loaded", loaded && !error);
  }, [loaded, error]);

  // The person's store doesn't open, or stays empty. Explore gives way to the shell's own page by itself; a store the
  // person picked says so (StoreInstead), and they choose.
  const isStore = !!app && store?.app?.id === app.id;
  const stopped = !!error || drawn === false;
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    setEmpty(false);
    if (waiting || !isStore || !routed || (drawn && !error)) return;
    const own = isExploreApp(bundleDid);
    if (stopped && !own) return;
    const timer = setTimeout(() => (own ? giveUpStore() : setEmpty(true)), stopped ? 0 : STORE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isStore, routed, drawn, error, stopped, bundleDid, generation, waiting]);
  const instead = () => {
    giveUpStore();
    closeTab(id);
    navigate(STORE_PATH, { replace: true });
  };

  // Under a message the frame takes no key or focus.
  useEffect(() => {
    if (frame.current) frame.current.inert = covered;
  }, [covered, generation, loaded]);

  // Opening behind what shows (src/shell/tabs/opening.ts): the open goes on once the app has painted, or has something to say, or
  // gives its tab to another file. A frame kept (a sleeping tab's lingering one, chosen again) is ready already: its new open is told so at once.
  const settled = (loaded && !waiting) || !!error || app === null || !!own;
  useEffect(() => {
    if (settled) return ready(id);
  }, [id, settled, behind]);

  // How long the open took (platform/telemetry/timing-watch.ts): till the app shows, fails, or asks the person to sign in or
  // press Open first, as the pane says it below. A draft that is gone ("guest-gone") failed, though signed out too.
  const readyAt = useRef(0);
  useEffect(() => {
    if (loaded) readyAt.current = performance.now();
  }, [loaded]);
  const asks = access === "needs-start" ? "press" : access === "needs-account" || (access === "signed-out" && !liveFile?.guest) ? "sign-in" : undefined;
  const opensAs = app?.bundleId;
  useEffect(() => {
    if (!routed) return;
    if (loaded || error || app === null || covered) firstPicture("file");
    if (error || app === null) refused(id);
    else if (covered) refused(id, asks);
    else if (loaded && opensAs) tellShown(id, { did: opensAs, ready: readyAt.current, stages: stages.current });
    else going(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, routed, loaded, error, covered, asks, opensAs, app === null]);

  // The app the route shows takes the keyboard once it's there (frame-focus.ts).
  useEffect(() => {
    if (routed) opening();
  }, [routed]);
  useEffect(() => {
    // One they come back to, or open from the side, gets it as ever.
    if (!routed) return place.away();
    const shown = frame.current;
    if (loaded && !error && !covered && shown) place.give(() => focusFrame(shown));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routed, loaded, error, covered]);

  // A grant change applies on the next navigation without restarting a running app.
  useEffect(() => {
    if (app && frame.current && grants) frame.current.allow = withFileNetwork(frameAllowFor(app.permissions, grants, app.apis), fileNetwork);
  }, [app, grants, fileNetwork]);

  useEffect(() => {
    navigation.follow();
  }, [active, side, app, location, navigate, navigation]);

  // After follow: a page sent to a step has heard by that who owns its history, and doesn't say once more where it was.
  useEffect(() => {
    if (app && loaded) navigation.ownHistory();
  }, [active, app, loaded, navigation]);

  // What the header tab shows: name, icon and tooltip. While a queued update activates, the installed
  // app's, by that update's name and icon.
  const shown = app ?? installed;
  const verified = identity ?? shown?.sandbox?.identity;
  // A cloud file's tab shows its own name and address (src/shell/tabs/navigation/addresses.ts), once the cloud says them.
  const actor = liveFile?.actor;
  const extension = shown?.extension;
  useEffect(() => {
    if (!actor || parseLiveWorkerId(actor)?.host !== CLOUD) return;
    /** Its name when last read: only another one than that is news. */
    let last: string | undefined;
    const entry = followEntry(actor, () => {
      const before = getLiveFile(id);
      return (file) => {
        // Come or gone since the files were last listed: they are listed again.
        void getLiveFile(id).then((g) => g?.theirs && !!g.unlisted === !!file && notifyLiveFilesChanged());
        if (!file) return;
        const { title: name, path } = file;
        // A file goes by its owner's name for it, now and after they rename it anywhere, in its tab and wherever else it shows.
        // One of the person's own that was named here since the listing was asked for keeps that newer name.
        if (name) {
          const news = name !== last;
          last = name;
          void Promise.all([getLiveFile(id), before]).then(([g, was]) => {
            const theirs = file.role !== "owner";
            const title = theirs || !g?.title || (news && g.title === was?.title) ? name : g.title;
            if (g && (g.title !== title || !!g.theirs !== theirs)) void updateLiveFile(id, { title, theirs });
          });
        }
        if (!path) return;
        const ext = shownExtension({ ext: extension }, path);
        const shownPath = ext && !path.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${path}.${ext}` : path;
        setFileAddress(id, { path, shown: shownPath });
        navigation.renamed();
      };
    });
    return entry.stop;
  }, [id, actor, extension, navigation]);
  useEffect(() => {
    if (!shown) return;
    let gone = false;
    // Again as the files change: whether this one is a file or the app goes by the others (isAppItself).
    const say = () => void listLiveFiles().then((all) => gone || setTabInfo(id, tabInfoOf(shown, liveFile, all, { verified, timing, error })), () => {});
    say();
    const off = onLiveFilesChanged(say);
    return () => {
      gone = true;
      off();
    };
  }, [id, shown, liveFile, timing, verified, error]);

  return (
    <div
      className={`${appPane}${active ? ` ${activeLook}` : ""}${side ? " side" : ""}${behind ? " behind [.app-host_&]:visible [.app-host_&]:-z-2 [.app-host_&]:pointer-events-none" : ""}`}
      data-app-id={id}
      inert={!active}
    >
      {brought && !brought.brought!.quiet && <OpenedBar app={brought} verifiedId={identity?.id} />}
      {/* A draft made without an account says so itself (GuestDraft). */}
      {app && liveFile && !liveFile.guest && !liveFile.unmade && !error && !access && (
        // It goes alone: the draft goes on under it, and its notice saves in its place, as the key does.
        <LazyPart name="save-bar" of={id} title={`The Save bar of ${liveFileTitle(liveFile, app)}`} again={{ label: "Save", run: () => void saveTab(id) }} resetOn={active} shows={active}>
          <SaveBar id={id} />
        </LazyPart>
      )}
      {app === null ? (
        <div className={appMessage}>
          <p>This file is no longer here.</p>
          <Link className={ghostButton} to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
      ) : error && app && (errorCode === "below-floor" || errorCode === "verify") ? (
        <TooOld app={app} actor={liveFile?.actor} detail={error} floor={errorCode === "below-floor"} onUpdated={() => setGeneration((g) => g + 1)} />
      ) : error && app && errorCode === "gone" && takesUpdates(app) ? (
        <Gone app={app} onUpdated={() => setGeneration((g) => g + 1)} />
      ) : error && app && noLongerOpens(errorCode) ? (
        <NoLongerOpens app={app} detail={error} />
      ) : error ? (
        <div className={appMessage} role="alert">
          <h2>{app?.name ?? "This app"} can't open</h2>
          {errorCode === "service-worker-unavailable" && isIos() && window.location.protocol === "https:" ? <OpenInSafari id={id} live={liveFile?.live} /> : <p>{error}</p>}
          {/* Its publisher can't be reached to check it: the person may make the build that is here their own. */}
          {errorCode === "publisher-unavailable" && app && <ForkButton app={app} />}
          {/* The browser's setting: once they have allowed it, the same press opens the app. */}
          {errorCode === STORAGE_BLOCKED && <Button onClick={() => setGeneration((g) => g + 1)}>Try again</Button>}
          {isStore && <StoreInstead onPress={instead} />}
        </div>
      ) : access === "needs-account" && app ? (
        // Its start page after, which stays for a file-based app; any other goes on to its own file.
        <div className={appMessage} role="status">
          <h2><AppName name={app.name} did={app.bundleId} /></h2>
          <p>{accountNeeded(app)}</p>
          <Button onClick={() => {
            // The start page has this tab from now on, as they may come back without an account too.
            const blank = !!liveFile && isBlank(app, liveFile);
            if (blank) become(id, startId(app.id), navigate, true);
            // First: the page goes with the sign-in, and what it hasn't written with it.
            const gone = blank ? dropBlank(id).catch(() => {}) : undefined;
            const go = () => signIn(`/apps/${startId(app.id)}`);
            // Safari's installed app opens the sign-in from the tap alone.
            if (!gone || ownJar()) return go();
            void Promise.race([gone, new Promise((late) => setTimeout(late, 1000))]).then(go);
          }}>{signInLabel}</Button>
        </div>
      ) : access === "needs-start" && app ? (
        <div className={appMessage} role="status">
          <h2><AppName name={app.name} did={app.bundleId} /></h2>
          <p>It came from a link. Open it to pick its file or make one.</p>
          <Button onClick={() => {
            resumeOpen(id);
            void startApp.current?.();
          }}>Open</Button>
        </div>
      ) : access && unread && app ? (
        <FileShut problem={liveFile?.guest && access !== "not-member" ? "guest-gone" : access} app={app.name} lost={liveFile?.theirs && account.status === "signed-in" && liveFile.of === account.user.id ? liveFileTitle(liveFile, app) : undefined} onHome={() => navigate("/")} account={account} onNew={() => void newFile(app).then((made) => (closeTab(id), navigate(`/apps/${made}`)), failed)} onSignIn={() => signIn(launchLinks.get(id) ?? `/apps/${id}`)} onSwitch={() => openSettings("accounts")} />
      ) : notice ? notice : loaded && blank && !access ? (
        <div className={appMessage} role="status">
          <h2>{app && <AppName name={app.name} did={app.bundleId} />}</h2>
          <p>This app ran into an error and didn't show anything.</p>
          {blank.error && (
            <p className="font-mono text-xs">
              {blank.error.message}
              {blank.error.at && <><br />{blank.error.at}</>}
            </p>
          )}
          <Button onClick={() => setGeneration((g) => g + 1)}>Reload</Button>
        </div>
      ) : (
        !loaded && (
          // Over the frame until the app has painted: a page's skeleton (PageSkeleton), never words. It fades in late,
          // so an open that would show it only for a moment doesn't flash it.
          <div className={`${appMessage} ${appLoading}`} role="status" aria-label={`Opening ${shown?.name ?? "app"}`}>
            <PageSkeleton />
          </div>
        )
      )}
      {app && access && access !== "needs-account" && access !== "needs-start" && !unread && (
        <AccessBar
          problem={access}
          lost={lost}
          onAgain={back ? () => setGeneration((g) => g + 1) : undefined}
          onHome={() => navigate("/")}
          account={account}
          file={liveFile ? liveFileTitle(liveFile, app) : app.name}
          onSignIn={() => signIn(launchLinks.get(id) ?? `/apps/${id}`)}
          onSwitch={() => openSettings("accounts")}
          onRetry={() => void loadAccount(true).then(() => setGeneration((g) => g + 1))}
        />
      )}
      <div ref={slot} style={{ display: "contents" }} />
      {app && empty && !error && (
        <div className={frameNotice} role="status">
          <span>{app.name} shows nothing yet.</span>
          <StoreInstead onPress={instead} />
        </div>
      )}
      {app && liveFile && (liveFile.guest || liveFile.unmade) && !unread && <GuestDraft id={id} app={app} liveFile={liveFile} shown={active && loaded && !error} />}
      {app && liveFile?.kind === "local" && !unread && <StaysHere id={id} />}
      {app && !next && sayUnsaved && sayUnsaved !== "closed" && <UnsavedNotice name={app.name} why={sayUnsaved} onClose={() => setSayUnsaved("closed")} />}
      {place.name && loaded && !error && <PlaceGoneNotice name={place.name} onClose={place.back} />}
      {app && next && waits && waits !== "offline" && waits !== "closed" && <UpdateNotice name={app.name} waits={waits} onUpdate={() => update(next)} onClose={close} />}
    </div>
  );
}
