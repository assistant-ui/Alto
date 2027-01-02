// An app of Alto's by itself, at /app/<name>/ (apps.ts): its name, its icon and its page, and none of Alto's window. It
// is there to open quickly, so what it starts with is what one app needs: who is signed in, the app's record on this
// device and its frame (runtime/sandbox/sandbox.ts launch, the one Alto's own tabs run it by, with the same checks and questions). The
// rest comes when it is wanted: the menu, Alto's questions and dialogs (chrome.tsx), and how a file or the app itself is found the
// first time (find.ts). The build holds it to a budget (scripts/build/mini.ts).
import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import "./mini.css";
import { type Account, accountNow, appToken, isUnread, leftByPress, loadAccount, onSignIn, personOfPage, signOutUnderWay, UNREAD_WORDS, useAccount } from "../account/session";
import { early } from "../account/early";
import { startOverForNextPerson } from "../account/identity/next-person";
import { finishSignOut, watchSignOut } from "../account/sign-in/sign-out";
import { onSigningOut, signingOutFor, signOutNoted } from "../account/sign-in/signing-out";
import { backInTab } from "../account/back";
import { tellArrived } from "../account/sign-in/arrived";
import { watchEarlyRenewal } from "../account/early-renewal";
import { personHere } from "../account/person-here";
import { fileShellError, tellEntryTries, watchShellErrors } from "../platform/telemetry/error-filing";
import { reportMessage } from "../../../../packages/protocol/src/error-reports";
import { pinViewport } from "../platform/browser/viewport";
import { serviceWorkers } from "../../../sandbox/src/service-worker";
import { startHosts, fileOnLocalNetwork } from "../runtime/live-workers/saved-hosts";
import { DbatBroker } from "../runtime/dbat/shell";
import { warmSandbox } from "../runtime/sandbox/origin";
import { type AccessProblem, launch } from "../runtime/sandbox/sandbox";
import { leaveFrame } from "../runtime/sandbox/leave-frame";
import { focusFrame } from "../runtime/sandbox/frame-focus";
import { frameAllowFor, withFileNetwork } from "../runtime/permissions/permissions";
import { grantsToOpen, markOpened, readPaneRecord } from "../files/opening/pane-record";
import { liveFileTitle } from "../files/livefile/names";
import { getLiveFile, onLiveFilesChanged, type LiveFile } from "../files/livefile/records";
import { appForHostFile } from "../apps/updates/other-builds";
import { appForOpen, matchBackend } from "../apps/updates/open";
import { startUpdateChecks } from "../apps/updates/schedule";
import { getApp, onAppsChanged } from "../apps/records/store";
import { missed, useRetry } from "../files/opening/use-retry";
import { isStaleChunk } from "../platform/browser/chunk-retry";
import { offerCurrent, PartError, partError } from "../platform/browser/stale-chunks";
import type { InstalledApp } from "../apps/records/model";
import { whenQuiet } from "../apps/updates/build-moves";
import { holds } from "../apps/updates/release-app-tabs";
import { startWork, workInFlight } from "../shell/tabs/work";
import { failed } from "../shell/panels/say";
import { cleanAppPath } from "../shell/tabs/navigation/location";
import { miniAt, miniRoot, ownPage, readAddress, writeAddress } from "./apps";
import { keepsCopy, opensHere } from "./opens";
import { keepLast, lastFile } from "./last";
import { askServerNext, signInHere } from "./kept-page";
import { chromeMissed, chromeWanted, onChromeWanted, OPEN_HERE, wantMenu, watchWanted } from "./wanted";

const app = miniAt(location.pathname)!;

/** The file that is open, and the page of the app it starts at. */
interface Open {
  id: string;
  page?: string;
}
/** What is in the app's place: one of them, so a message never stays over a file that was opened since. */
/** `part`: Alto's own code for it didn't load, which only a new page can mend. `unread`: found while Alto couldn't say who is signed in. Once it can, it is looked for again; an open file stays. */
type View = { open: Open } | { problem: string; part?: true; unread?: true } | { none: true; unread?: true };

/** Whether `was`, who was here last, is the one signed in now: what a frame started for them waits for. With nobody to ask (no network), it is them, as everywhere in Alto, unless another tab knows better by then. */
const samePerson = (was: string): Promise<boolean> =>
  loadAccount().then((now) => (now.status === "signed-in" ? now.user.id === was : now.status === "unavailable" && !!now.unreachable && personHere() === was && !signOutNoted()));

/**
 * The address this tab last wrote for a file, as its app moved (onLocation), and for whom. It names their file by its id
 * on this device, which means nothing to whoever is here next: before theirs is looked for it goes from the address, where
 * it still stands (after a sign-out and the next sign-in, in this tab). Only what this page wrote: a link somebody opens
 * stays, and says itself why it doesn't open.
 */
const WROTE = "alto:mini-wrote";
const here = () => `${location.pathname}${location.search}${location.hash}`;
function noteWrote(user: string | undefined): void {
  try {
    if (user) sessionStorage.setItem(WROTE, JSON.stringify({ user, at: here() }));
  } catch {
    // Storage off: the address stays as it is for the next person, where the file doesn't open for them.
  }
}
function clearOthers(user: string): void {
  try {
    const it = JSON.parse(sessionStorage.getItem(WROTE) ?? "null") as { user?: unknown; at?: unknown } | null;
    if (!it || it.user === user) return;
    sessionStorage.removeItem(WROTE);
    if (it.at === here()) history.replaceState(history.state, "", miniRoot(app));
  } catch {
    // Nothing kept that can be read.
  }
}

/**
 * From when the page fetches what nobody waits for: a moment after the app shows, or, where none does, after a while.
 * Before, it would take the line from the app, which is still loading on a slow one.
 */
let appShown = () => {};
const quiet = new Promise<void>((done) => {
  appShown = () => setTimeout(done, 2000);
  setTimeout(done, 10_000);
});

/** A sign-out begun in any tab, as this page hears of it (start). */
const notedHeard = new Set<() => void>();
const onNoted = (fn: () => void) => (notedHeard.add(fn), () => void notedHeard.delete(fn));

/** `whose`: who was here last, for whom the page starts on `first` before it is read who is signed in, and `known`, whether that is them (samePerson): both once, as the page starts. A frame begun after somebody was read needs it no more: they are the owner then. */
function Mini({ first, whose, known }: { first?: Open; whose?: string; known?: Promise<boolean> }) {
  const account = useAccount();
  // What is in the app's place: a file, why none opens, or that they have none here yet. Nothing: it is being looked for.
  const [view, setView] = useState<View | undefined>(first && { open: first });
  const [turn, setTurn] = useState(0);
  const [title, setTitle] = useState<string>();
  const open = view && "open" in view ? view.open : undefined;
  const somebody = account.status === "signed-in" ? account.user.id : undefined;
  // Whose the open file is. As somebody else turns out to be here, however late (a network that came back), it goes in this very
  // render, before anything of it is drawn again, and what is theirs is looked for.
  const [owner, setOwner] = useState(whose);
  if (somebody && somebody !== owner) {
    setOwner(somebody);
    if (owner) {
      setView(undefined);
      setTitle(undefined);
    }
  }
  // Without network nobody can be read as signed out, and a sign-out begun in another tab reaches this page only as its
  // note (signing-out.ts): from then on nothing of theirs shows here, a page from a kept copy least of all.
  const noted = useSyncExternalStore(onNoted, () => signOutNoted()?.user);
  /** Alto can't be reached to say who is signed in. */
  const away = isUnread(account);
  // For whom a file is looked for: who is signed in, or, with nobody to ask, who was here last, as this device remembers it
  // (personHere; the frame starts for them then, `known`): what this device has of the address is found without network
  // too, and what it hasn't says so.
  const seeker = somebody ?? (away && noted === undefined ? (personHere() ?? undefined) : undefined);
  // What was found, or not, with nobody to ask says nothing once somebody is read: it is looked for again.
  if (somebody && view && !("open" in view) && view.unread) setView(undefined);
  // No file known for them here: found, or made where the app makes its own. Its code comes only then.
  const looking = !view;
  const { wait, done, notice } = useRetry(seeker ?? "");
  useEffect(() => {
    if (!looking || !seeker) return done();
    let gone = false;
    clearOthers(seeker);
    void import("./find")
      .then((m) => m.findFile(app, readAddress(app, location), turn > 0))
      .then((found) => !gone && setView(found ? { open: found } : { none: true, ...(!somebody && { unread: true }) }))
      .catch(async (e: unknown) => {
        // Alto's own code for it didn't come: the line too, unless the site answers for the file.
        const part = e instanceof PartError ? e : await partError(e);
        if (gone) return;
        const again = () => setTurn((n) => n + 1);
        if (!part && isStaleChunk(e)) return wait(again, "Part of Alto didn't load.");
        if (missed(e) || (e as { silent?: boolean }).silent) return wait(again, (e as Error).message);
        // What find.ts says itself of a link (NotOpened) is no fault to file, and a part that didn't load is filed as one.
        if (!part && !(e as { said?: true }).said) fileShellError("open-failed", reportMessage(e));
        setView({ problem: part ? part.message : e instanceof Error ? e.message : String(e), ...(part && { part: true }), ...(!somebody && { unread: true }) });
      });
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [looking, seeker, turn, wait, done]);
  useEffect(() => {
    const other = (e: Event) => setView({ open: { id: (e as CustomEvent<string>).detail } });
    window.addEventListener(OPEN_HERE, other);
    return () => window.removeEventListener(OPEN_HERE, other);
  }, []);
  // Their sign-in ended by itself: the file stays under what is said, as they may have written since, and goes on once they are back. Somebody
  // else's sign-out takes nothing from them.
  const ended = !!open && !!owner && owner === personOfPage() && !seeker && account.status !== "loading" && !signingOutFor(owner) && !leftByPress();
  const signedOut = account.status === "signed-out" || (account.status === "unavailable" && (!account.unreachable || noted !== undefined));
  const shut = signedOut || (away && !seeker);
  // The file's name is its person's: with nobody read as signed in, the browser's tab names none.
  useEffect(() => void (document.title = shut ? "Alto" : title && title !== app.name ? `${title} · ${app.name}` : app.name), [title, shut]);
  return (
    <div className="mini">
      <main className="mini-page">
        <Mark />
        {/* One place for it, or it would start anew as they come back. */}
        {open && (ended || !shut) && (
          <div style={{ display: "contents" }} inert={ended}>
            <Frame key={`${owner} ${open.id}`} open={open} account={account} owner={owner} known={!somebody && owner === whose ? known : undefined} onTitle={setTitle} onGone={() => (keepLast(app, owner, undefined), setView(undefined))} onOther={() => setView(undefined)} />
          </div>
        )}
        {signedOut ? (
          <Says title={app.name} text={`Sign in to use ${app.name}. It keeps your files in your account.`} act="Sign in" onAct={signInHere} />
        ) : away && !seeker ? (
          <Says title={app.name} text={UNREAD_WORDS} act="Try again" onAct={() => void loadAccount(true)} />
        ) : view && "problem" in view ? (
          <Says title={`${app.name} can't open`} text={view.problem} act={view.part ? "Reload" : "Try again"} onAct={view.part ? () => location.reload() : () => (setTurn((n) => n + 1), setView(undefined))} other="Open Alto" onOther={openAlto} />
        ) : view && "none" in view ? (
          <Says title={app.name} text="Open one of your files, or start a new one." act="New" onAct={() => void import("./find").then((m) => m.newFile(app)).then((id) => id && setView({ open: { id } })).catch(failed)} other="Your files" onOther={() => wantMenu(true)} />
        ) : !view && notice ? (
          <Waits {...notice} />
        ) : undefined}
      </main>
      <DbatBroker />
      <Chrome open={open?.id} />
    </div>
  );
}

/** How much of the start of the app's top row the mark is over: its 32px and the 6px between a bar's pills (alto.markSpace()). */
const MARK_SPACE = 38;

/**
 * The one thing of Alto's on the page: the app's mark, over the start of the app's own top row, which keeps clear of it
 * (LaunchOptions.markSpace). It opens the menu. The kit's own mark of an app (controls.css .pill-app).
 */
function Mark() {
  const wanted = useSyncExternalStore(onChromeWanted, chromeWanted);
  return (
    <button type="button" id="mini-name" className="pill pill-app mini-mark" aria-label={`${app.name}'s menu`} aria-haspopup="menu" aria-expanded={wanted.menu} data-open={wanted.menu || undefined} onClick={() => wantMenu(true)}>
      <img src={`/icons/app-${app.path}.svg`} alt="" />
    </button>
  );
}

/** Alto's own window may do more about an app that is too old, gone, or no longer opens, and about a file the address names that doesn't open here: there it opens in whatever app it is of. */
const openAlto = () => {
  const { file } = readAddress(app, location);
  window.open(file ? `/apps/${encodeURIComponent(file)}` : "/", "_blank", "noopener");
};

/** Said in the app's place. */
function Says({ title, text, act, onAct, other, onOther }: { title: string; text: string; act: string; onAct: () => void; other?: string; onOther?: () => void }) {
  return (
    <div className="mini-says" role="status">
      <h1>{title}</h1>
      <p>{text}</p>
      <button type="button" className="solid-btn" onClick={onAct}>
        {act}
      </button>
      {other && (
        <button type="button" className="muted-btn" onClick={onOther}>
          {other}
        </button>
      )}
    </div>
  );
}

/** What is said while an opening that got no answer is tried again (useRetry). */
const Waits = ({ failed, text, retry }: { failed: boolean; text: string; retry: () => void }) => (
  <Says title={failed ? `${app.name} can't open yet` : app.name} text={text} act="Try again" onAct={retry} {...(failed && { other: "Open Alto", onOther: openAlto })} />
);

/** Alto's menus, questions and dialogs, from the first time one is wanted. */
function Chrome({ open }: { open?: string }) {
  const { any } = useSyncExternalStore(onChromeWanted, chromeWanted);
  const [Part, setPart] = useState<typeof import("./chrome").Chrome>();
  useEffect(() => {
    if (any && !Part) void import("./chrome").then((m) => setPart(() => m.Chrome), (e: unknown) => (chromeMissed(), void offerCurrent(e)));
  }, [any, Part]);
  return Part ? <Part app={app} open={open} /> : null;
}

const ACCESS: Record<Exclude<AccessProblem, "needs-start">, string> = {
  "signed-out": "You're signed out.",
  "sign-in-required": "Sign in to use it.",
  "needs-account": "Sign in to use it.",
  "not-member": "This file isn't shared with the account you're signed in with.",
  missing: "This file isn't here any more.",
  "no-answer": "Alto can't reach this file right now.",
  unreachable: "Alto can't reach your account right now. It keeps trying.",
};

/** The open file, in its app. As a tab's pane runs it (AppPane), for one that is always in front. */
function Frame({ open, account, owner, known, onTitle, onGone, onOther }: { open: Open; account: Account; owner?: string; known?: Promise<boolean>; onTitle: (title: string | undefined) => void; onGone: () => void; onOther: () => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string>();
  const [access, setAccess] = useState<{ problem: AccessProblem; unread: boolean; start: () => Promise<void> } | null>(null);
  /** Each launch: another build, the app's own restart, Try again. */
  const [turn, setTurn] = useState(0);
  /** Its frame is gone as the line was: nothing of that launch shows, or ends the wait for the next. */
  const [cut, setCut] = useState(false);
  const { wait, done, notice } = useRetry(open.id);
  const frame = useRef<HTMLIFrameElement>(null);
  const page = useRef(open.page);
  useEffect(() => {
    if (cut) return;
    let over = false;
    let stop = () => {};
    setShown(false);
    setError(undefined);
    setAccess(null);
    void (async () => {
      const { liveFile, installed, grants: read } = await readPaneRecord(open.id);
      if (over) return;
      // Every frame starts here, so here is asked whether this file opens in an app by itself at all (opens.ts), whatever named it: the address, what was kept as last, the menu.
      if (!liveFile || !installed || !opensHere(app, installed, liveFile)) return onGone();
      const base = liveFile.kind === "cloud" && liveFile.actor && !liveFile.actors ? await appForHostFile(installed, liveFile.actor) : installed;
      const ready = await appForOpen(liveFile.app, base);
      if (!ready || over) return;
      // What starts is `ready`: it stays this app's whatever build that turned out to be.
      if (!opensHere(app, ready, liveFile)) return onGone();
      const [grants, network] = await Promise.all([grantsToOpen(ready, base, read), fileOnLocalNetwork(liveFile.actor)]);
      if (!over) stop = run(ready, liveFile, withFileNetwork(frameAllowFor(ready.permissions, grants, ready.apis), network));
    })().catch((e: unknown) => {
      if (over) return;
      if (missed(e)) return wait(() => setTurn((n) => n + 1), e.message);
      done();
      fileShellError("open-failed", reportMessage(e));
      setError(e instanceof Error ? e.message : String(e));
    });

    function run(ready: InstalledApp, liveFile: LiveFile, allow: string): () => void {
      const iframe = document.createElement("iframe");
      iframe.title = app.name;
      iframe.referrerPolicy = "no-referrer";
      iframe.allow = allow;
      // No key and no press reaches it under its cover.
      iframe.inert = true;
      slot.current!.append(iframe);
      frame.current = iframe;
      let readingInfo = false;
      const again = () => !over && setTurn((n) => n + 1);
      let quiet: (() => void) | undefined;
      let match: ReturnType<typeof setTimeout> | undefined;
      const title = () => void getLiveFile(liveFile.id).then((g) => !over && g && onTitle(app.did === ready.bundleId && !ready.extension ? undefined : liveFileTitle(g, ready)));
      const end = launch(
        iframe,
        ready,
        {
          onError: (message) => {
            if (over) return;
            done();
            setError(message);
          },
          onInterrupted: (message) => {
            if (over) return;
            // Nothing more is heard of this launch, though its frame goes a moment later.
            over = true;
            readingInfo = false;
            setShown(false);
            setCut(true);
            wait(() => (setCut(false), setTurn((n) => n + 1)), message);
          },
          onInfoWait: (again) => {
            if (over) return;
            readingInfo = !!again;
            if (again) wait(again, "The file didn't answer.");
            else done(false);
          },
          onContent: () => !readingInfo && done(),
          onAppLoaded: () =>
            void Promise.resolve(known ?? true).then((theirs) => {
              if (!theirs || over) return;
              if (!readingInfo) done(false);
              iframe.inert = false;
              performance.mark("alto:mini-shown");
              appShown();
              setShown(true);
              focusFrame(iframe);
              // From here on whoever is signed in is known, and what follows is theirs.
              title();
              void markOpened(liveFile.id);
              keepLast(app, owner, liveFile.id);
              if (liveFile.actor) match = setTimeout(() => void matchBackend(ready, liveFile.actor!).catch(() => {}), 3000);
            }),
          onHide: () => ((iframe.inert = true), setShown(false)),
          onAccess: (problem, unread, start) => setAccess(problem && { problem, unread, start }),
          onLocation: (path) => {
            const now = cleanAppPath(path);
            if (now === undefined || over) return;
            page.current = now;
            // The browser steps through the frame's own pages by itself; the address only says where that is.
            history.replaceState(history.state, "", writeAddress(app, ready.home ? undefined : liveFile.id, now));
            noteWrote(owner);
          },
          onRestart: again,
          onOpenFile: (id) => void import("./find").then((m) => m.openFile(app, id)).catch(failed),
        },
        { startPath: page.current, liveFile, paints: true, covers: true, hold: startWork, known, markSpace: MARK_SPACE, keptCopy: () => keepsCopy(liveFile) },
      );
      // Not them after all: the frame goes, with nothing said to it, and this page starts as it would for anybody.
      void known?.then((theirs) => !theirs && !over && onOther());
      // Another build, once nothing in the app waits; and the app's move to another DID (release-app-tabs.ts).
      const moved = onAppsChanged(() =>
        void getApp(ready.id).then((now) => {
          if (over || !now || (now.hash === ready.hash && now.runsOn === ready.runsOn)) return;
          quiet ??= whenQuiet({ frames: () => [iframe], working: workInFlight, looked: () => document.visibilityState === "visible", move: again });
        }),
      );
      const released = holds({
        appId: ready.id,
        running: () => iframe.isConnected,
        use: { frames: () => [iframe], working: workInFlight, looked: () => document.visibilityState === "visible" },
        pause: () => iframe.remove(),
        resume: again,
      });
      const renamed = onLiveFilesChanged(title);
      return () => {
        clearTimeout(match);
        quiet?.();
        moved();
        released();
        renamed();
        void leaveFrame(iframe);
        frame.current = null;
        end();
        if (readingInfo) done(false);
      };
    }
    return () => {
      over = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.id, turn, cut]);
  // No key and no press reaches it under what is said over it.
  const waits = !!notice;
  useEffect(() => {
    const iframe = frame.current;
    if (!iframe || !shown) return;
    if (waits) iframe.inert = true;
    else if (iframe.inert) {
      iframe.inert = false;
      focusFrame(iframe);
    }
  }, [waits, shown]);
  const asks = access?.problem === "signed-out" || access?.problem === "sign-in-required" || access?.problem === "needs-account";
  return (
    <>
      <div ref={slot} style={{ display: "contents" }} />
      {!shown && <div className="mini-cover" />}
      {error ? (
        <Says title={`${app.name} can't open`} text={error} act="Try again" onAct={() => setTurn((n) => n + 1)} other="Open Alto" onOther={openAlto} />
      ) : access?.problem === "needs-start" ? (
        <Says title={app.name} text="Open it to go on." act="Open" onAct={() => void access.start()} />
      ) : access && (access.unread || !shown || asks) && account.status !== "loading" ? (
        <Says title={app.name} text={ACCESS[access.problem]} act={asks ? "Sign in" : "Try again"} onAct={asks ? signInHere : () => void loadAccount(true).then(() => setTurn((n) => n + 1))} />
      ) : notice ? (
        <Waits {...notice} />
      ) : null}
    </>
  );
}

function start() {
  // Whether the server itself answered for this document: no worker did (the first visit, or a forced reload). Asked before
  // anything registers one.
  const served = !serviceWorkers()?.controller;
  backInTab();
  watchShellErrors();
  tellEntryTries();
  pinViewport();
  warmSandbox();
  watchWanted();
  onSigningOut(() => notedHeard.forEach((fn) => fn()));
  const at = readAddress(app, location);
  const was = lastFile(app);
  const id = at.file ?? was;
  const whose = early();
  // What the app's first calls go with, asked for beside who is signed in: it is minted for whoever that is, and stays here.
  if (whose) void appToken(app.did).catch(() => {});
  createRoot(document.getElementById("root")!).render(<Mini first={whose && id ? { id, page: at.page } : undefined} whose={whose} known={whose ? samePerson(whose) : undefined} />);
  window.altoStarted = true;
  requestAnimationFrame(() => {
    startOverForNextPerson();
    void startHosts();
    watchSignOut(quiet);
    finishSignOut();
    onSignIn((now) => now === "signing-out" && askServerNext());
    // The server looks at the sign-in, as it would before a page: this one may be the browser's own copy.
    void tellArrived().catch(() => {});
    watchEarlyRenewal();
  });
  // Once the app is there, or can't be: what nobody waits for.
  const later = () => {
    startUpdateChecks();
    const workers = import.meta.env.PROD ? serviceWorkers() : undefined;
    if (!workers) return;
    void workers.register("/sw.js", { scope: "/" }).catch(() => {});
    // Once the worker is there, on the first visit too: it fetches what the page loads later, and hears that the server
    // gave this page to somebody signed in (sw.js OWN_PAGE), so the next open needs no network. Only of a document the
    // server answered (`served`): one from the worker's own copy never vouches for itself, or the server could not take
    // the page away again. Not while nobody is signed in, or they sign out: the server answers for the next page then
    // (kept-page.ts).
    void workers.ready.then((r) => {
      r.active?.postMessage({ type: "CACHE_LAZY" });
      if (served && accountNow().status === "signed-in" && !signOutUnderWay() && !signOutNoted()) r.active?.postMessage({ type: "OWN_PAGE", page: miniRoot(app) });
    }, () => {});
  };
  void quiet.then(later);
}

// The build may put this file with others that Alto's window loads: only the page of an app by itself starts it (apps.ts ownPage).
if (ownPage()) start();
