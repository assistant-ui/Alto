// An app of Alto's by itself, at /app/<name>/ (apps.ts): its name, its icon and its page, and none of Alto's window. It
// is there to open quickly, so what it starts with is what one app needs: who is signed in, the app's record on this
// device and its frame (runtime/sandbox/sandbox.ts launch, the one Alto's own tabs run it by, with the same checks and questions). The
// rest comes when it is wanted: the menu, Alto's questions and dialogs (chrome.tsx), and how a file or the app itself is found the
// first time (find.ts). The build holds it to a budget (scripts/build/mini.ts).
import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import "./mini.css";
import { type Account, appToken, loadAccount, onSignIn, useAccount } from "../account/session";
import { early } from "../account/early";
import { startOverForNextPerson } from "../account/identity/next-person";
import { finishSignOut, watchSignOut } from "../account/sign-in/sign-out";
import { signOutNoted } from "../account/sign-in/signing-out";
import { resumeHandoff } from "../account/sign-in/sign-in";
import { backFromSignIn } from "../account/sign-in/sign-in-problem";
import { tellArrived } from "../lib/arrived";
import { personHere } from "../lib/person-here";
import { fileShellError, tellEntryTries, watchShellErrors } from "../lib/error-filing";
import { reportMessage } from "../platform/telemetry/error-reports";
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
import { appForHostFile, appForOpen, matchBackend, startUpdateChecks } from "../apps/updates/updates";
import { getApp, onAppsChanged } from "../apps/records/store";
import type { InstalledApp } from "../apps/records/model";
import { whenQuiet } from "../apps/updates/build-moves";
import { holds } from "../apps/updates/release-app-tabs";
import { startWork, workInFlight } from "../lib/work";
import { failed } from "../lib/say";
import { cleanAppPath } from "../shell/tabs/navigation/location";
import { miniAt, miniOf, ownPage, readAddress, writeAddress } from "./apps";
import { keepLast, lastFile } from "./last";
import { askServerNext, signInHere } from "./kept-page";
import { chromeWanted, onChromeWanted, OPEN_HERE, wantMenu, watchWanted } from "./wanted";

const app = miniAt(location.pathname)!;

/** The file that is open, and the page of the app it starts at. */
interface Open {
  id: string;
  page?: string;
}

/** Whether `was`, who was here last, is the one signed in now: what a frame started for them waits for. With nobody to ask (no network), it is them, as everywhere in Alto, unless another tab knows better by then. */
const samePerson = (was: string): Promise<boolean> =>
  loadAccount().then((now) => (now.status === "signed-in" ? now.user.id === was : now.status === "unavailable" && !!now.unreachable && personHere() === was && !signOutNoted()));

/** `whose`: who was here last, for whom the page starts on `first` before it is read who is signed in, and `known`, whether that is them (samePerson): both once, as the page starts. A frame begun after somebody was read needs it no more: they are the owner then. */
function Mini({ first, whose, known }: { first?: Open; whose?: string; known?: Promise<boolean> }) {
  const account = useAccount();
  const [open, setOpen] = useState(first);
  const [problem, setProblem] = useState<string>();
  const [turn, setTurn] = useState(0);
  const [title, setTitle] = useState<string>();
  /** They have no file of it on this device yet. */
  const [none, setNone] = useState(false);
  const somebody = account.status === "signed-in" ? account.user.id : undefined;
  // Whose the open file is. As somebody else turns out to be here, however late (a network that came back), it goes in this very
  // render, before anything of it is drawn again, and what is theirs is looked for.
  const [owner, setOwner] = useState(whose);
  if (somebody && somebody !== owner) {
    setOwner(somebody);
    if (owner) {
      setOpen(undefined);
      setTitle(undefined);
      setNone(false);
      setProblem(undefined);
    }
  }
  // No file known for them here: found, or made where the app makes its own. Its code comes only then.
  useEffect(() => {
    if (open || !somebody) return;
    let gone = false;
    setProblem(undefined);
    void import("./find")
      .then((m) => m.findFile(app, readAddress(app, location), turn > 0))
      .then((found) => !gone && (found ? setOpen(found) : setNone(true)))
      .catch((e: unknown) => {
        if (gone) return;
        // What find.ts says itself of a link (NotOpened) is no fault to file.
        if (!(e as { said?: true }).said) fileShellError("open-failed", reportMessage(e));
        setProblem(e instanceof Error ? e.message : String(e));
      });
    return () => void (gone = true);
  }, [open, somebody, turn]);
  useEffect(() => {
    const other = (e: Event) => setOpen({ id: (e as CustomEvent<string>).detail });
    window.addEventListener(OPEN_HERE, other);
    return () => window.removeEventListener(OPEN_HERE, other);
  }, []);
  useEffect(() => void (document.title = title && title !== app.name ? `${title} · ${app.name}` : app.name), [title]);
  const signedOut = account.status === "signed-out" || (account.status === "unavailable" && !account.unreachable);
  return (
    <div className="mini">
      <header className="mini-bar">
        <Name title={title} />
      </header>
      <main className="mini-page">
        {signedOut ? (
          <Says title={app.name} text={`Sign in to use ${app.name}. It keeps your files in your account.`} act="Sign in" onAct={signInHere} />
        ) : problem ? (
          <Says title={`${app.name} can't open`} text={problem} act="Try again" onAct={() => setTurn((n) => n + 1)} other="Open Alto" onOther={openAlto} />
        ) : none && !open ? (
          <Says title={app.name} text="Open one of your files, or start a new one." act="New" onAct={() => void import("./find").then((m) => m.newFile(app)).then((id) => id && setOpen({ id })).catch(failed)} other="Your files" onOther={() => wantMenu(true)} />
        ) : (
          open && <Frame key={`${owner} ${open.id}`} open={open} account={account} owner={owner} known={!somebody && owner === whose ? known : undefined} onTitle={setTitle} onGone={() => (keepLast(app, owner, undefined), setOpen(undefined))} onOther={() => setOpen(undefined)} />
        )}
      </main>
      <DbatBroker />
      <Chrome open={open?.id} />
    </div>
  );
}

/** The app's name, or its file's: the one button there is, which opens the menu. */
function Name({ title }: { title?: string }) {
  const wanted = useSyncExternalStore(onChromeWanted, chromeWanted);
  return (
    <button type="button" id="mini-name" className="mini-name" aria-haspopup="menu" aria-expanded={wanted.menu} onClick={() => wantMenu(true)}>
      <img src={`/icons/app-${app.path}-192.png`} alt="" />
      <span>{title ?? app.name}</span>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2 3.5 5 6.5 8 3.5" />
      </svg>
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
      <button type="button" onClick={onAct}>
        {act}
      </button>
      {other && (
        <button type="button" onClick={onOther}>
          {other}
        </button>
      )}
    </div>
  );
}

/** Alto's menus, questions and dialogs, from the first time one is wanted. */
function Chrome({ open }: { open?: string }) {
  const { any } = useSyncExternalStore(onChromeWanted, chromeWanted);
  const [Part, setPart] = useState<typeof import("./chrome").Chrome>();
  useEffect(() => {
    if (any && !Part) void import("./chrome").then((m) => setPart(() => m.Chrome), () => wantMenu(false));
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

/** The open file, in its app. As a tab's pane runs it (pages/app-view.tsx), for one that is always in front. */
function Frame({ open, account, owner, known, onTitle, onGone, onOther }: { open: Open; account: Account; owner?: string; known?: Promise<boolean>; onTitle: (title: string | undefined) => void; onGone: () => void; onOther: () => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string>();
  const [access, setAccess] = useState<{ problem: AccessProblem; unread: boolean; start: () => Promise<void> } | null>(null);
  /** Each launch: another build, the app's own restart, Try again. */
  const [turn, setTurn] = useState(0);
  const page = useRef(open.page);
  useEffect(() => {
    let over = false;
    let stop = () => {};
    setShown(false);
    setError(undefined);
    setAccess(null);
    void (async () => {
      const { liveFile, installed, grants: read } = await readPaneRecord(open.id);
      if (over) return;
      // Only this app's own files open here, whatever the address or what was kept names: the name and icon on the window are this app's.
      if (!liveFile || !installed || miniOf(installed.bundleId) !== app) return onGone();
      const base = liveFile.kind === "cloud" && liveFile.actor && !liveFile.actors ? await appForHostFile(installed, liveFile.actor) : installed;
      const ready = await appForOpen(liveFile.app, base);
      if (!ready || over) return;
      // What starts is `ready`: it stays this app's whatever build that turned out to be.
      if (miniOf(ready.bundleId) !== app) return onGone();
      const [grants, network] = await Promise.all([grantsToOpen(ready, base, read), fileOnLocalNetwork(liveFile.actor)]);
      if (!over) stop = run(ready, liveFile, withFileNetwork(frameAllowFor(ready.permissions, grants, ready.apis), network));
    })().catch((e: unknown) => {
      if (over) return;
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
      const again = () => !over && setTurn((n) => n + 1);
      let quiet: (() => void) | undefined;
      let match: ReturnType<typeof setTimeout> | undefined;
      const title = () => void getLiveFile(liveFile.id).then((g) => !over && g && onTitle(app.did === ready.bundleId && !ready.extension ? undefined : liveFileTitle(g, ready)));
      const end = launch(
        iframe,
        ready,
        {
          onError: (message) => setError(message),
          onAppLoaded: () =>
            void Promise.resolve(known ?? true).then((theirs) => {
              if (!theirs || over) return;
              iframe.inert = false;
              performance.mark("alto:mini-shown");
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
          },
          onRestart: again,
          onOpenFile: (id) => void import("./find").then((m) => m.openFile(app, id)),
        },
        { startPath: page.current, liveFile, paints: true, covers: true, hold: startWork, known },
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
        end();
      };
    }
    return () => {
      over = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.id, turn]);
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
      ) : null}
    </>
  );
}

function start() {
  backFromSignIn();
  resumeHandoff();
  watchShellErrors();
  tellEntryTries();
  pinViewport();
  warmSandbox();
  watchWanted();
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
    watchSignOut();
    finishSignOut();
    onSignIn((now) => now === "signing-out" && askServerNext());
    // The server looks at the sign-in, as it would before a page: this one may be the browser's own copy.
    void tellArrived().catch(() => {});
  });
  // Once the app is there, or can't be: what nobody waits for.
  const later = () => {
    startUpdateChecks();
    if (import.meta.env.PROD) void serviceWorkers()?.register("/sw.js", { scope: "/" }).then((r) => r.active?.postMessage({ type: "CACHE_LAZY" }), () => {});
  };
  setTimeout(later, 3000);
}

// The build may put this file with others that Alto's window loads: only the page of an app by itself starts it (apps.ts ownPage).
if (ownPage()) start();
