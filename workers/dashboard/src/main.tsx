import { Component, Fragment, StrictMode, Suspense, lazy, use, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { Layout } from "./layout";
import { OpeningDoc } from "../explore/first-doc";
import { download, loadReader, useDownload } from "../explore/reader-load";
import { SkeletonWait } from "./components/skeleton-reveal";
import { AppRoute } from "./shell/tabs/app-route";
import { startUpdateChecks } from "./apps/updates/schedule";
import { startOverForNextPerson } from "./account/identity/next-person";
import { quiet } from "./shell/route-scripts";
import { startPwa } from "./shell/pwa";
import { firstReady, wasHere } from "./shell/start";
import { pinViewport } from "./platform/browser/viewport";
import { watchInputMode } from "./platform/browser/input-mode";
import { watchTranslation } from "./platform/browser/translated";
import { startHosts } from "./runtime/live-workers/saved-hosts";
import { warmSandbox } from "./runtime/sandbox/origin";
import { warmLast } from "./files/opening/last-opened";
import { splitAddress } from "./shell/tabs/navigation/addresses";
import { tryFiles } from "./files/trying/try-list";
import { resumeRemovals } from "./apps/records/remove-app";
import { db, storageBlocked } from "./platform/storage/db";
import { isStaleChunk } from "./platform/browser/chunk-retry";
import { notice, waited } from "./platform/browser/stale-chunks";
import { listApps } from "./apps/records/store";
import { watchBrought } from "./apps/records/brought";
import { keepDecisions } from "./runtime/permissions/decisions";
import { tellUnsaved } from "./runtime/permissions/unsaved";
import { beginAgain } from "./files/livefile/hosts";
import { listLiveFiles } from "./files/livefile/records";
import { failed as sayFailed } from "./shell/panels/say";
import { startHomeSync } from "./shell/home/home-sync";
import { noteEarly } from "./account/person-here";
import { accountNow, loadAccount, onPerson } from "./account/session";
import { finishSignOut, watchSignOut } from "./account/sign-in/sign-out";
import { readGuestDrafts } from "./files/drafts/guest-files";
import { signOutNoted } from "./account/sign-in/signing-out";
import { whoseUnsentStays } from "./account/sign-in/ended";
import { tellArrived } from "./account/sign-in/arrived";
import { watchEarlyRenewal } from "./account/early-renewal";
import { showHome } from "./shell/home/first-picture";
import { syncAi } from "./runtime/capabilities/ai-account";
import { fileShellError, tellEntryTries, watchShellErrors } from "./platform/telemetry/error-filing";
import { ensureShellStyles } from "./shell/shell-styles";
import { errorText } from "./components/error-boundary";
import { onAnyPrompt, refuseAll } from "./runtime/permissions/prompt-kinds";
import { LINGER_MS, goWithoutFrames, leaveFrame } from "./runtime/sandbox/leave-frame";
import { quietApps } from "./runtime/sandbox/sandbox";
import { reportMessage } from "../../../packages/protocol/src/error-reports";
import { dbcrReturn } from "./runtime/dbat/dbcr";
import "alto-ui/first-press";
import "./tailwind.css";
import { appMessage, pageWait } from "./components/looks";
import type { PageName } from "../../../packages/protocol/src/shell-pages";
import { STORE_PATH } from "./shell/tabs/tab-ids";
import { ownPage } from "./mini/apps";
import { KEY_PATH } from "./account/key-ask";
import { backInTab } from "./account/back";
import { draftsGone, draftsAtSignIn } from "./account/sign-in/sign-in";

// The dev server's shell says so in the browser's tab.
if (import.meta.env.DEV) document.title += " dev";

/** DBCR's way back: the window the sign-in's state names, reopened once (StrictMode renders twice). */
const dbcrTargets = new Map<string, string>();
function DbcrCallback() {
  const search = window.location.search;
  if (!dbcrTargets.has(search)) dbcrTargets.set(search, dbcrReturn(search));
  return <Navigate to={dbcrTargets.get(search)!} replace />;
}

/** /app/<name>/, come to from inside this page. Loaded at that address and still this page, it isn't there for them. */
const cameTo = location.pathname;
function OwnPage() {
  const { pathname } = useLocation();
  const there = pathname !== cameTo;
  useLayoutEffect(() => {
    if (there) location.reload();
  }, [there]);
  return there ? null : <Navigate to="/" replace />;
}

const Dashboard = lazy(() => import("./pages/dashboard").then((m) => ({ default: m.Dashboard })));
const PathOpen = lazy(() => import("./pages/path-open").then((m) => ({ default: m.PathOpen })));
const FileOpen = lazy(() => import("./pages/file-open").then((m) => ({ default: m.FileOpen })));
const Dev = lazy(() => import("./pages/dev").then((m) => ({ default: m.Dev })));
const ChatOpen = lazy(() => import("./pages/chat-open").then((m) => ({ default: m.ChatOpen })));
const DevRun = lazy(() => import("./pages/dev-run").then((m) => ({ default: m.DevRun })));
const ConnectionSignIn = lazy(() => import("./pages/connection-sign-in").then((m) => ({ default: m.ConnectionSignIn })));
const ShareOpen = lazy(() => import("./pages/share-open").then((m) => ({ default: m.ShareOpen })));
const AdminShare = lazy(() => import("./pages/admin-share").then((m) => ({ default: m.AdminShare })));
const AdminPasskey = lazy(() => import("./pages/admin-share").then((m) => ({ default: m.AdminPasskey })));
const Authorize = lazy(() => import("./pages/authorize").then((m) => ({ default: m.Authorize })));
/** /dev/chat/<thread>, at the address it has now. */
function ChatMoved() {
  const { thread } = useParams();
  return <Navigate to={thread ? `/chat/${thread}` : "/chat"} replace />;
}
const Apps = lazy(() => import("./pages/apps").then((m) => ({ default: m.Apps })));
const Agents = lazy(() => import("./pages/agents").then((m) => ({ default: m.Agents })));
const Explore = lazy(() => import("./pages/explore").then((m) => ({ default: m.Explore })));
const StoreOpen = lazy(() => import("./pages/store-open").then((m) => ({ default: m.StoreOpen })));
const BrowseOpen = lazy(() => import("./pages/browse-open").then((m) => ({ default: m.BrowseOpen })));
const Trash = lazy(() => import("./pages/trash").then((m) => ({ default: m.Trash })));
const WhatsNew = lazy(() => import("./pages/whats-new").then((m) => ({ default: m.WhatsNew })));

// The article is already on screen. Load the controls and the page together without
// making the reader wait for the shell's next Suspense reveal.
function Docs() {
  const [code] = useState(() => {
    loadReader();
    return download(import("./pages/explore-page"));
  });
  const Page = useDownload(code)?.ExplorePage;
  if (Page) return <Page />;
  return (
    <OpeningDoc>
      <SkeletonWait label="Opening the page" className={pageWait} />
    </OpeningDoc>
  );
}

/** A link's page, begun again for each link: one pasted over another of the same file changes only what follows the # (its key). */
function EachLink({ children }: { children: ReactNode }) {
  const { pathname, search, hash } = useLocation();
  return <Fragment key={pathname + search + hash}>{children}</Fragment>;
}

type Paths = Record<string, ReactElement>;
/**
 * Each page's routes, by what follows its name in the address ("" is the page itself): `bare` with no shell around them,
 * `layout` inside it. Sign-ins' ways back and the consent pages stay on an origin the shell moved from (the Worker's STAYS): list a new one there.
 */
const ROUTES: Record<PageName, { bare: Paths; layout?: Paths } | { bare?: Paths; layout: Paths }> = {
  a: { layout: { ":did/:id": <EachLink><ShareOpen /></EachLink>, ":did": <EachLink><ShareOpen /></EachLink> } },
  f: { layout: { ":id": <EachLink><FileOpen /></EachLink> } },
  apps: {
    layout: {
      // Every app there is.
      "": <Apps />,
      // The App Store's tab, until Dec 24, 2026.
      store: <Navigate to={STORE_PATH} replace />,
      // An open file, then the page its app is on.
      ":id/*": <AppRoute />,
    },
  },
  // Agents: agent sessions.
  agents: { layout: { "": <Agents />, ":id": <Agents />, "hosts/:host": <Agents /> } },
  library: {
    layout: {
      // Where Library was: Browse has all of it. Reserved still, for the links there are.
      "at/:host/:folder?": <BrowseOpen />,
      // The unpublished apps are in the store, for who may see them.
      unpublished: <Navigate to={STORE_PATH} replace />,
      // The repository's apps, which run on the dev server.
      repository: <Navigate to="/dev/run" replace />,
      ":tab?": <BrowseOpen />,
    },
  },
  // The files the person deleted.
  trash: { layout: { "": <Trash /> } },
  // What there is for Alto, for everyone, the docs, Alto for Mac, and the privacy policy and the terms.
  explore: { layout: { "": <StoreOpen /> } },
  privacy: { layout: { "": <Explore /> } },
  terms: { layout: { "": <Explore /> } },
  docs: { layout: { ":slug?": <Docs /> } },
  mac: { layout: { "": <Explore /> } },
  // What changed in Alto, day by day, for everyone.
  "whats-new": { layout: { "": <WhatsNew /> } },
  // Chat: the person's assistant in a tab, and /chat/<thread> one conversation of it.
  chat: { layout: { ":thread?": <ChatOpen /> } },
  dev: {
    layout: {
      // Where Chat was: Developer's home, and /dev/chat. The drafts Developer listed are in Browse, the unpublished apps in Explore.
      "": <Navigate to="/chat" replace />,
      "chat/:thread?": <ChatMoved />,
      // The assistant's skills were a page of Developer.
      connectors: <Navigate to="/" replace />,
      // An app alto dev serves on this computer, from the link it prints.
      run: <DevRun />,
      // An app open to work on: a draft, or an installed app to look at.
      ":id": <Dev />,
    },
  },
  settings: {
    // Where a custom connection's server sends its sign-in window back: no shell around it.
    bare: { connections: <ConnectionSignIn /> },
    // Settings' addresses: Home, with the dialog open over it (Layout's paneAt). Sign-ins come back to them.
    layout: { "": <Dashboard />, github: <Dashboard />, atproto: <Dashboard /> },
  },
  accounts: { layout: { "": <Dashboard /> } },
  // Alto's consent page for agents: no shell around it either.
  oauth: { bare: { authorize: <Authorize />, device: <Authorize device /> } },
  // Where a host's DBCR sends the tab back after an app's sign-in.
  dbcr: { bare: { callback: <DbcrCallback /> } },
  // An Alto admin confirms a change of who somebody's file or key is shared with, and makes the passkey they do it with.
  admin: { bare: { "share/:id": <AdminShare />, passkey: <AdminPasskey /> } },
};
const routesOf = (kind: "bare" | "layout") =>
  Object.entries(ROUTES).flatMap(([page, routes]) =>
    Object.entries(routes[kind] ?? {}).map(([rest, element]) => {
      const path = rest ? `${page}/${rest}` : page;
      return <Route key={path} path={path} element={element} />;
    }),
  );

/**
 * Alto itself failed. What it was goes in two steps, as the last words of a file are lost with a frame that is taken out at once.
 * Out of sight, it stays for LINGER_MS, as a closed tab does: the boundary's answer never comes (Stays), so React keeps what it
 * had. Its apps can only save: Alto answers nothing else of theirs, and nobody's question. Then their frames leave, and all of it
 * is unmounted. What is said of it is a page of its own, which nothing of the one that failed can touch or bring back: it is there
 * until the person reloads.
 *
 * Only a failure that lasts does that: one that is gone at the next try goes by unseen. React would try once more by itself, but
 * not where the boundary waits for an answer. So the answer first comes at once, which has React try again, TRIES times (Stays).
 * Meanwhile React shows the fallback (Stop) in a state update; in a navigation (a transition), or as a lazy page first comes, it
 * keeps the old screen, or an empty one, and would say nothing. One in an effect
 * stops Alto, also a brief one: React doesn't draw that again, and all of Alto made anew would throw the open apps' frames away,
 * where a stop lets them save.
 */
let failed: Failure | undefined;
/**
 * One capture of the boundary's, a new one each time: a lazy page whose file is gone throws the same error at every try. `answers`:
 * what Stays waited for and waits for now; the first `came` of them came. React may ask Stays alone again, as it was, and then
 * goes by the promises it had, in their order (`use`): so the next one is added after them. Without it Stays would end, and React
 * put nothing in Alto's place.
 */
interface Failure {
  error: unknown;
  answers: Promise<void>[];
  came: number;
}
/** So many tries in a row, and it lasts. Whether one between them went well isn't known here, so a few brief failures soon after each other aren't the end. */
const TRIES = 5;
/** A failure this long after a try is another one, with tries of its own. */
const AGAIN_MS = 10_000;
/** How often React may ask Stays alone again, the answer each time a little later. */
const REPEATS = 20;
/** How long React has to take the fallback back, on a slow phone too: a failure that lasts stops Alto well before (Stays). */
const BACK_MS = 5000;
/** The tries that failed in a row; whether there was one since the last failure, and when. */
let tries = 0;
let tried = false;
let triedAt = -Infinity;
/** Files the first failure of a row Alto gets over, once it has; one that lasts is filed as it stops Alto. */
let gotOver: ReturnType<typeof setTimeout> | undefined;
const NEVER = new Promise<never>(() => {});
function Stays({ failure }: { failure: Failure }): null {
  failed = failure;
  const { answers, came } = failure;
  if (!answers.length) {
    if (performance.now() - triedAt > AGAIN_MS) tries = 0;
    else if (tried) tries++;
    tried = false;
    // A file that didn't load is filed apart, as a stale chunk.
    if (!tries && !isStaleChunk(failure.error)) gotOver ??= setTimeout(() => ((gotOver = undefined), fileShellError("recovered", reportMessage(failure.error))), BACK_MS + 1000);
  }
  if (answers.length === came) {
    const lasts = tries >= TRIES || came > REPEATS;
    // Not while React renders.
    if (lasts) setTimeout(() => stop(failure.error));
    answers.push(
      lasts || stopping
        ? NEVER
        : new Promise((answer) =>
            setTimeout(() => {
              if (stopping) return;
              failure.came++;
              tried = true;
              triedAt = performance.now();
              answer();
            }, 10 * came),
          ),
    );
  }
  for (const answer of answers) use(answer);
  return null;
}
/**
 * In the place of what failed, for the moment of the tries: React takes it away again when one goes well. What React hid for it is
 * shown on, before the browser draws, so that neither the screen blinks nor an app loses the keyboard. It tells a boundary of a
 * failure only with its answer, so it is filed as Alto stops.
 */
function Stop() {
  useLayoutEffect(() => {
    if (!stopping) for (const it of document.getElementById("root")!.children) (it as HTMLElement).style.removeProperty("display");
    const timer = setTimeout(() => failed && stop(failed.error), BACK_MS);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
/** All of Alto, until it fails. */
const Whole = ({ children }: { children: ReactNode }) => (
  <Suspense fallback={<Stop />}>
    <Fails>{children}</Fails>
  </Suspense>
);
class Fails extends Component<{ children: ReactNode }, { failure?: Failure }> {
  state: { failure?: Failure } = {};
  static getDerivedStateFromError = (error: unknown): { failure: Failure } => ({ failure: { error, answers: [], came: 0 } });
  render() {
    return this.state.failure ? <Stays failure={this.state.failure} /> : this.props.children;
  }
}
let root: Root;
let stopping = false;
function stop(error: unknown): void {
  if (stopping) return;
  stopping = true;
  clearTimeout(gotOver);
  reportError(error);
  quietApps();
  // The questions first, by their own no; then what else is open over the page, which would keep the person from Reload.
  refuseAll();
  onAnyPrompt(refuseAll);
  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) dialog.close();
  const was = document.getElementById("root")!;
  was.style.display = "none";
  let ending: Promise<void> | undefined;
  const end = () =>
    (ending ??= Promise.all([...was.querySelectorAll("iframe")].map(leaveFrame)).then(() => {
      root.unmount();
      // An app may have taken the keyboard meanwhile.
      page.querySelector("button")?.focus();
    }));
  setTimeout(end, LINGER_MS);
  const page = document.createElement("div");
  document.body.append(page);
  createRoot(page).render(
    <div className={appMessage} role="alert">
      <h2>Alto stopped</h2>
      <p>{errorText(error)}</p>
      <button autoFocus onClick={() => void end().finally(() => goWithoutFrames(() => location.reload()))}>
        Reload
      </button>
    </div>,
  );
}

// The page a key is typed on is alone: nothing of the shell starts beside it, and no app.
if (location.pathname.startsWith(KEY_PATH)) {
  window.altoStarted = true;
  void waited(import("./pages/key")).then(({ KeyPage }) => createRoot(document.getElementById("root")!).render(<KeyPage />));
}
// Not in the page of an app by itself: what that loads later may share a file with this one.
else if (!ownPage()) {
  const drafts = draftsAtSignIn();
  // Before anything reads whose the files are, or asks who signed in. Alto starts all the same where this device doesn't answer.
  if (drafts.length) void Promise.race([draftsGone(drafts).then(beginAgain).catch(sayFailed), new Promise((late) => setTimeout(late, 3_000))]).then(start);
  else start();
}

function start() {
  backInTab();
  watchBrought();
  watchShellErrors();
  tellEntryTries();
  ensureShellStyles(fileShellError);
  pinViewport();
  watchInputMode();
  watchTranslation();
  startPwa();
  warmSandbox();
  warmLast(/^\/chat(?:\/|$)/.test(location.pathname) ? "/chat" : splitAddress(location.pathname).address);
  resumeRemovals();
  void keepDecisions();
  tellUnsaved();
  void db().catch(() => {});
  // The browser keeps nothing for Alto: it opens all the same (the page's startup script has the stand-in for localStorage), and says so.
  void storageBlocked.then((name) => {
    notice("This browser's storage is blocked or failing, so nothing you do in Alto is kept.");
    fileShellError("storage-blocked", name);
  });
  // localStorage alone is blocked: apps and files are kept (IndexedDB), and only filed.
  if (window.altoNoStorage) void db().then(() => fileShellError("storage-blocked", "SecurityError"), () => {});
  if (location.pathname === "/") {
    void listApps().catch(() => {});
    void listLiveFiles().catch(() => {});
  }

  // Somebody signed out, and it isn't known yet that they are: nothing of theirs shows to whoever opened this, until it is.
  if ((signOutNoted()?.by ?? Infinity) <= Date.now()) {
    const root = document.documentElement;
    root.style.visibility = "hidden";
    void Promise.race([loadAccount(), new Promise((r) => setTimeout(r, 5_000))]).then(() => setTimeout(() => (root.style.visibility = ""), signOutNoted() && accountNow().status === "signed-in" ? 5_000 : 0));
  }
  root = createRoot(document.getElementById("root")!);
  const draw = () =>
    root.render(
      <StrictMode>
        <Whole>
          <BrowserRouter>
            <Suspense fallback={null}>
              <Routes>
                {routesOf("bare")}
                {/* An app by itself has a page of its own: a way back that leads there from here loads it. */}
                <Route path="app/*" element={<OwnPage />} />
                <Route element={<Layout />}>
                  {/* Home. */}
                  <Route index element={<Dashboard />} />
                  {routesOf("layout")}
                  {/* A person's page, /<handle>, and a file's address: /<owner's handle>/<folders>/<name>. Handles never name a route above. */}
                  <Route path=":handle/*" element={<PathOpen />} />
                  {/* Only a path that :handle/* doesn't take (one starting //) lands here; PathOpen says of any other non-address that nothing is there. */}
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
        </Whole>
      </StrictMode>,
    );
  if (wasHere()) void firstReady().then(draw);
  else draw();

  // The entry and its imports ran. The inline startup check can leave this page alone.
  window.altoStarted = true;
  // Whatever the shell draws in Home's place, the page's own doesn't stay over it.
  setTimeout(showHome, 5_000);
  // Welcome is over it, in the page of a first visit: its video plays in Alto's own player, and "Continue as guest" opens a board.
  if (document.getElementById("welcome")) {
    void import("./shell/home/welcome-film").catch(() => {});
    void import("./shell/home/welcome-guest").catch(() => {});
  }

  requestAnimationFrame(() => {
    startUpdateChecks();
    startOverForNextPerson();
    void startHosts();
    void noteEarly().catch(() => {}).then(startHomeSync);
    watchSignOut(quiet);
    finishSignOut();
    // Somebody is signed in: what others before them wrote here and didn't send goes, but for those who have a day for it.
    onPerson((user) => void import("./account/sign-in/left-in-apps").then((m) => m.forgetUnsent("signed-in", [user, ...whoseUnsentStays()])).catch(() => {}));
    // Signed in: each app's AI grant and limit made here reach the account, and a copy of its AI key goes from this device.
    void loadAccount().then((a) => {
      if (a.status === "signed-in") void syncAi();
      // Drafts made without an account that are gone by now leave this device's lists. Nothing waits for it.
      else if (a.status === "signed-out") setTimeout(() => void readGuestDrafts().catch(() => {}), 3_000);
    });
    void tellArrived().catch(() => {});
    watchEarlyRenewal();
    // What an app was tried on, left by a window that went without closing it.
    if (tryFiles().length) void import("./files/trying/try-files").then((m) => m.sweepTryFiles()).catch(() => {});
    if (Object.keys(localStorage).some((key) => key.startsWith("alto:tried:"))) void import("./runtime/sandbox/erase").then((m) => m.sweepTried()).catch(() => {});
    // This device's notifications: only for who is signed in here, and closed once their notice is gone.
    void import("./runtime/capabilities/push").then((m) => m.startPush()).catch(() => {});
  });
}
