import { Component, StrictMode, Suspense, lazy, use, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { Layout } from "./layout";
import { AppRoute } from "./pages/app-view";
import { Dashboard } from "./pages/dashboard";
import { startUpdateChecks } from "./apps/updates/updates";
import { startOverForNextPerson } from "./account/identity/next-person";
import { startPwa } from "./lib/pwa";
import { pinViewport } from "./platform/browser/viewport";
import { watchInputMode } from "./platform/browser/input-mode";
import { watchTranslation } from "./platform/browser/translated";
import { startHosts } from "./runtime/live-workers/saved-hosts";
import { warmSandbox } from "./runtime/sandbox/origin";
import { warmLast } from "./lib/last-opened";
import { splitAddress } from "./shell/tabs/navigation/addresses";
import { tryFiles } from "./lib/try-list";
import { resumeRemovals } from "./lib/remove-app";
import { db, storageBlocked } from "./lib/db";
import { isStaleChunk } from "./lib/chunk-retry";
import { notice } from "./lib/stale-chunks";
import { listApps } from "./apps/records/store";
import { watchBrought } from "./lib/brought";
import { keepDecisions } from "./lib/decisions";
import { tellUnsaved } from "./runtime/permissions/unsaved";
import { listLiveFiles } from "./files/livefile/records";
import { startHomeSync } from "./shell/home/home-sync";
import { noteEarly } from "./lib/person-here";
import { accountNow, loadAccount, onPerson } from "./account/session";
import { finishSignOut, watchSignOut } from "./account/sign-in/sign-out";
import { readGuestDrafts } from "./files/drafts/guest-files";
import { resumeHandoff } from "./account/sign-in/sign-in";
import { signOutNoted } from "./account/sign-in/signing-out";
import { tellArrived } from "./lib/arrived";
import { showHome } from "./shell/home/first-picture";
import { backFromSignIn } from "./account/sign-in/sign-in-problem";
import { syncAi } from "./lib/ai-account";
import { fileShellError, tellEntryTries, watchShellErrors } from "./lib/error-filing";
import { ensureShellStyles } from "./shell/shell-styles";
import { errorText } from "./components/error-boundary";
import { onAnyPrompt, refuseAll } from "./lib/prompt-kinds";
import { LINGER_MS, goWithoutFrames, leaveFrame } from "./runtime/sandbox/leave-frame";
import { quietApps } from "./runtime/sandbox/sandbox";
import { reportMessage } from "./platform/telemetry/error-reports";
import { dbcrReturn } from "./lib/dbcr";
import "./tailwind.css";
import { appMessage } from "./components/looks";
import { STORE_PATH } from "./shell/tabs/tab-ids";
import { ownPage } from "./mini/apps";

// The dev server's shell says so in the browser's tab.
if (import.meta.env.DEV) document.title += " dev";

/** DBCR's way back (src/lib/dbcr.ts): the window the sign-in's state names, reopened once (StrictMode renders twice). */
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
    // A file that didn't load is filed by stale-chunks.ts.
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

// Not in the page of an app by itself (mini/main.tsx): what that loads later may share a file with this one.
if (!ownPage()) start();

function start() {
  // Back from a sign-in, the #fragment the redirect dropped (a link's key, #k=…) comes back before any page reads it.
  // One that failed is said, with Sign in.
  backFromSignIn();
  // An installed app back from signing in through Safari, which iOS started over here, goes back to paste its code (handoff.ts).
  resumeHandoff();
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
  // The browser keeps nothing for Alto: it opens all the same (startup.ts has the stand-in for localStorage), and says so.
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
  root.render(
    <StrictMode>
      <Whole>
        <BrowserRouter>
          <Suspense fallback={null}>
            <Routes>
              {/* A new first segment goes into shell/shell-paths.ts SHELL_PAGES too, or the worker answers it 404. */}
              {/* Sign-ins' ways back and the consent pages stay on an origin the shell moved from (worker.ts STAYS): list a new one there. */}
              {/* Alto's consent page for agents: no shell around it either. */}
              <Route path="oauth/authorize" element={<Authorize />} />
              <Route path="oauth/device" element={<Authorize device />} />
              {/* An Alto admin confirms a change of who somebody's file or key is shared with, and makes the passkey they do it with. "admin" is a reserved handle. */}
              <Route path="admin/share/:id" element={<AdminShare />} />
              <Route path="admin/passkey" element={<AdminPasskey />} />
              {/* Where a custom connection's server sends its sign-in window back (src/account/connections/connections-account.ts): no shell around it. */}
              <Route path="settings/connections" element={<ConnectionSignIn />} />
              {/* An app by itself has a page of its own (src/mini/main.tsx): a way back that leads there from here loads it. */}
              <Route path="app/*" element={<OwnPage />} />
              {/* Where a host's DBCR sends the tab back after an app's sign-in (src/lib/dbcr.ts). */}
              <Route path="dbcr/callback" element={<DbcrCallback />} />
              <Route element={<Layout />}>
                {/* Home. */}
                <Route index element={<Dashboard />} />
                {/* Every app there is (src/pages/apps.tsx). */}
                <Route path="apps" element={<Apps />} />
                {/* The App Store's tab, until Dec 24, 2026. */}
                <Route path="apps/store" element={<Navigate to={STORE_PATH} replace />} />
                {/* An open file, then the page its app is on (src/shell/tabs/navigation/location.ts). */}
                <Route path="apps/:id/*" element={<AppRoute />} />
                <Route path="a/:did/:id" element={<ShareOpen />} />
                <Route path="a/:did" element={<ShareOpen />} />
                <Route path="f/:id" element={<FileOpen />} />
                {/* Agents: agent sessions (src/pages/agents.tsx). "agents" is a reserved handle. */}
                <Route path="agents" element={<Agents />} />
                <Route path="agents/:id" element={<Agents />} />
                <Route path="agents/hosts/:host" element={<Agents />} />
                {/* Where Library was: Browse has all of it (src/pages/browse-open.tsx). Reserved still, for the links there are. */}
                <Route path="library/at/:host/:folder?" element={<BrowseOpen />} />
                {/* The unpublished apps are in the store, for who may see them. */}
                <Route path="library/unpublished" element={<Navigate to={STORE_PATH} replace />} />
                {/* The repository's apps, which run on the dev server. */}
                <Route path="library/repository" element={<Navigate to="/dev/run" replace />} />
                <Route path="library/:tab?" element={<BrowseOpen />} />
                {/* The files the person deleted (src/pages/trash.tsx). Reserved too. */}
                <Route path="trash" element={<Trash />} />
                {/* What changed in Alto, day by day, for everyone (src/pages/whats-new.tsx). Reserved too. */}
                <Route path="whats-new" element={<WhatsNew />} />
                {/* What there is for Alto, for everyone, the docs, Alto for Mac, and the privacy policy and the terms (src/pages/explore.tsx). Reserved handles, as "agents" is. */}
                <Route path="explore" element={<StoreOpen />} />
                <Route path="mac" element={<Explore />} />
                <Route path="privacy" element={<Explore />} />
                <Route path="terms" element={<Explore />} />
                <Route path="docs/:slug?" element={<Explore />} />
                {/* Chat: the person's assistant in a tab, and /chat/<thread> one conversation of it (src/pages/chat-open.tsx). Reserved, as "agents" is. */}
                <Route path="chat/:thread?" element={<ChatOpen />} />
                {/* Where Chat was: Developer's home, and /dev/chat. The drafts Developer listed are in Browse, the unpublished apps in Explore. */}
                <Route path="dev" element={<Navigate to="/chat" replace />} />
                <Route path="dev/chat/:thread?" element={<ChatMoved />} />
                {/* The assistant's skills were a page of Developer. */}
                <Route path="dev/connectors" element={<Navigate to="/" replace />} />
                {/* An app alto dev serves on this computer, from the link it prints (src/pages/dev-run.tsx). */}
                <Route path="dev/run" element={<DevRun />} />
                {/* An app open to work on: a draft, or an installed app to look at. */}
                <Route path="dev/:id" element={<Dev />} />
                {/* Settings' addresses: Home, with the dialog open over it (Layout's paneAt). Sign-ins come back to them. */}
                <Route path="settings" element={<Dashboard />} />
                <Route path="settings/github" element={<Dashboard />} />
                <Route path="settings/atproto" element={<Dashboard />} />
                <Route path="accounts" element={<Dashboard />} />
                {/* A person's page, /<handle> (src/pages/person.tsx), and a file's address: /<owner's handle>/<folders>/<name> (src/pages/path-open.tsx). Handles never name a route above. */}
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

  // The entry and its imports ran. The inline startup check can leave this page alone.
  window.altoStarted = true;
  // Whatever the shell draws in Home's place, the page's own doesn't stay over it.
  setTimeout(showHome, 5_000);
  // Welcome is over it, in the page of a first visit: its video plays in Alto's own player.
  if (document.getElementById("welcome")) void import("./shell/home/welcome-film").catch(() => {});

  requestAnimationFrame(() => {
    startUpdateChecks();
    startOverForNextPerson();
    void startHosts();
    void noteEarly().catch(() => {}).then(startHomeSync);
    watchSignOut();
    finishSignOut();
    // What somebody before them wrote to agents here goes, however their sign-in ended.
    onPerson((user) => void import("./agents/sessions/agent-commands").then((m) => m.forgetWords(user)).catch(() => {}));
    onPerson((user) => void import("./files/drafts/local-drafts").then((m) => m.draftsOfOthersGone(user)).catch(() => {}));
    // Signed in: each app's AI grant and limit made here reach the account, and a copy of its AI key goes from this device.
    void loadAccount().then((a) => {
      if (a.status === "signed-in") void syncAi();
      // Drafts made without an account that are gone by now leave this device's lists. Nothing waits for it.
      else if (a.status === "signed-out") setTimeout(() => void readGuestDrafts().catch(() => {}), 3_000);
    });
    void tellArrived().catch(() => {});
    // What an app was tried on, left by a window that went without closing it.
    if (tryFiles().length) void import("./lib/try-files").then((m) => m.sweepTryFiles()).catch(() => {});
    // This device's notifications: only for who is signed in here, and closed once their notice is gone.
    void import("./lib/push").then((m) => m.startPush()).catch(() => {});
  });
}
