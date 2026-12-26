import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router";
import { Layout } from "./Layout";
import { AppRoute } from "./pages/AppView";
import { Dashboard } from "./pages/Dashboard";
import { startUpdateChecks } from "./lib/updates";
import { startPwa } from "./lib/pwa";
import { pinViewport } from "./lib/viewport";
import { watchInputMode } from "./lib/input-mode";
import { startHosts } from "./lib/live-workers/saved-hosts";
import { warmSandbox } from "./lib/sandbox";
import { resumeRemovals } from "./lib/remove-app";
import { db, storageBlocked } from "./lib/db";
import { notice } from "./lib/stale-chunks";
import { listApps } from "./lib/apps";
import { watchBrought } from "./lib/brought";
import { CHAT_ENTRY } from "./lib/public-apps";
import { keepDecisions } from "./lib/decisions";
import { tellUnsaved } from "./lib/unsaved";
import { listLiveFiles } from "./lib/live-files";
import { startHomeSync } from "./lib/home-sync";
import { finishSignOut, loadAccount, onPerson } from "./lib/cloud";
import { restoreReturnHash, resumeHandoff } from "./lib/sign-in";
import { syncAi } from "./lib/ai-account";
import { fileShellError, watchShellErrors } from "./lib/error-filing";
import { ensureShellStyles } from "./lib/shell-styles";
import { ErrorBoundary, errorText } from "./components/ErrorBoundary";
import { dbcrReturn } from "./lib/dbcr";
import "./tailwind.css";
import { appMessage } from "./components/looks";
import { STORE_PATH } from "./lib/tab-ids";

// The dev server's shell says so in the browser's tab.
if (import.meta.env.DEV) document.title += " dev";

/** DBCR's way back (src/lib/dbcr.ts): the window the sign-in's state names, reopened once (StrictMode renders twice). */
const dbcrTargets = new Map<string, string>();
function DbcrCallback() {
  const search = window.location.search;
  if (!dbcrTargets.has(search)) dbcrTargets.set(search, dbcrReturn(search));
  return <Navigate to={dbcrTargets.get(search)!} replace />;
}

const PathOpen = lazy(() => import("./pages/PathOpen").then((m) => ({ default: m.PathOpen })));
const FileOpen = lazy(() => import("./pages/FileOpen").then((m) => ({ default: m.FileOpen })));
const Dev = lazy(() => import("./pages/Dev").then((m) => ({ default: m.Dev })));
const ChatOpen = lazy(() => import("./pages/ChatOpen").then((m) => ({ default: m.ChatOpen })));
const DevRun = lazy(() => import("./pages/DevRun").then((m) => ({ default: m.DevRun })));
const ConnectionSignIn = lazy(() => import("./pages/ConnectionSignIn").then((m) => ({ default: m.ConnectionSignIn })));
const ShareOpen = lazy(() => import("./pages/ShareOpen").then((m) => ({ default: m.ShareOpen })));
const Authorize = lazy(() => import("./pages/Authorize").then((m) => ({ default: m.Authorize })));
/** /dev/chat/<thread>, at the address it has now. */
function ChatMoved() {
  const { thread } = useParams();
  return <Navigate to={thread ? `/chat/${thread}` : "/chat"} replace />;
}
const Agents = lazy(() => import("./pages/Agents").then((m) => ({ default: m.Agents })));
const Explore = lazy(() => import("./pages/Explore").then((m) => ({ default: m.Explore })));
const StoreOpen = lazy(() => import("./pages/StoreOpen").then((m) => ({ default: m.StoreOpen })));
const Library = lazy(() => import("./pages/Library").then((m) => ({ default: m.Library })));
const Trash = lazy(() => import("./pages/Trash").then((m) => ({ default: m.Trash })));

start();

function start() {
  // Back from a sign-in, the #fragment the redirect dropped (a link's key, #k=…) comes back before any page reads it.
  restoreReturnHash();
  // An installed app back from signing in through Safari, which iOS started over here, goes back to paste its code (handoff.ts).
  resumeHandoff();
  watchBrought();
  watchShellErrors();
  ensureShellStyles(fileShellError);
  pinViewport();
  watchInputMode();
  startPwa();
  warmSandbox();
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

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary
        fallback={(error) => (
          <div className={appMessage} role="alert">
            <h2>Alto stopped</h2>
            <p>{errorText(error)}</p>
            <button onClick={() => location.reload()}>Reload</button>
          </div>
        )}
      >
        <BrowserRouter>
          <Suspense fallback={null}>
            <Routes>
              {/* A new first segment goes into lib/shell-paths.ts SHELL_PAGES too, or the worker answers it 404. */}
              {/* Sign-ins' ways back and the consent pages stay on an origin the shell moved from (worker.ts STAYS): list a new one there. */}
              {/* Alto's consent page for agents: no shell around it either. */}
              <Route path="oauth/authorize" element={<Authorize />} />
              <Route path="oauth/device" element={<Authorize device />} />
              {/* Where a custom connection's server sends its sign-in window back (src/lib/connections-account.ts): no shell around it. */}
              <Route path="settings/connections" element={<ConnectionSignIn />} />
              {/* Where a host's DBCR sends the tab back after an app's sign-in (src/lib/dbcr.ts). */}
              <Route path="dbcr/callback" element={<DbcrCallback />} />
              <Route element={<Layout />}>
                {/* Home. */}
                <Route index element={<Dashboard />} />
                {/* An open file, then the page its app is on (src/lib/app-url.ts). */}
                {/* The App Store's tab, until Dec 24, 2026. */}
                <Route path="apps/store" element={<Navigate to={STORE_PATH} replace />} />
                <Route path="apps/:id/*" element={<AppRoute />} />
                <Route path="a/:did/:id" element={<ShareOpen />} />
                <Route path="a/:did" element={<ShareOpen />} />
                <Route path="f/:id" element={<FileOpen />} />
                {/* Agents: agent sessions (src/pages/Agents.tsx). "agents" is a reserved handle. */}
                <Route path="agents" element={<Agents />} />
                <Route path="agents/:id" element={<Agents />} />
                <Route path="agents/hosts/:host" element={<Agents />} />
                {/* All the person's apps and files (src/pages/Library.tsx). Reserved, as "agents" is. */}
                <Route path="library/at/:host/:folder?" element={<Library />} />
                {/* The unpublished apps are in the store, for who may see them. */}
                <Route path="library/unpublished" element={<Navigate to={STORE_PATH} replace />} />
                <Route path="library/:tab?" element={<Library />} />
                {/* The files the person deleted (src/pages/Trash.tsx). Reserved too. */}
                <Route path="trash" element={<Trash />} />
                {/* What there is for Alto, for everyone, the docs, Alto for Mac, and the privacy policy and the terms (src/pages/Explore.tsx). Reserved handles, as "agents" is. */}
                <Route path="explore" element={<StoreOpen />} />
                <Route path="mac" element={<Explore />} />
                <Route path="privacy" element={<Explore />} />
                <Route path="terms" element={<Explore />} />
                <Route path="docs/:slug?" element={<Explore />} />
                {/* Chat: the person's assistant in a tab (src/pages/ChatOpen.tsx), or while that app is switched off, Alto's own chat, and /chat/<thread> one already begun (src/pages/Dev.tsx). The same page as a draft's, so the assistant stays as it is across them. Reserved, as "agents" is. */}
                <Route path="chat/:thread?" element={CHAT_ENTRY ? <ChatOpen /> : <Dev />} />
                {/* Where Chat was: Developer's home, and /dev/chat. The drafts Developer listed are in Library, the unpublished apps in Explore. */}
                <Route path="dev" element={<Navigate to="/chat" replace />} />
                <Route path="dev/chat/:thread?" element={<ChatMoved />} />
                {/* The assistant's skills were a page of Developer: they are in Library. */}
                <Route path="dev/connectors" element={<Navigate to="/library/skills" replace />} />
                {/* An app alto dev serves on this computer, from the link it prints (src/pages/DevRun.tsx). */}
                <Route path="dev/run" element={<DevRun />} />
                {/* An app open to work on: a draft, or an installed app to look at. */}
                <Route path="dev/:id" element={<Dev />} />
                {/* Settings' addresses: Home, with the dialog open over it (Layout's paneAt). Sign-ins come back to them. */}
                <Route path="settings" element={<Dashboard />} />
                <Route path="settings/github" element={<Dashboard />} />
                <Route path="settings/atproto" element={<Dashboard />} />
                <Route path="accounts" element={<Dashboard />} />
                {/* A file's address: /<owner's handle>/<folders>/<name> (src/pages/PathOpen.tsx). Handles never name a route above. */}
                <Route path=":handle/*" element={<PathOpen />} />
                {/* Only a path that :handle/* doesn't take (one starting //) lands here; PathOpen says of any other non-address that nothing is there. */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ErrorBoundary>
    </StrictMode>,
  );

  // The entry and its imports ran. The inline startup check can leave this page alone.
  window.altoStarted = true;

  requestAnimationFrame(() => {
    startUpdateChecks();
    void startHosts();
    startHomeSync();
    finishSignOut();
    // What somebody before them wrote to agents here goes, however their sign-in ended.
    onPerson((user) => void import("./lib/agent-commands").then((m) => m.forgetWords(user)).catch(() => {}));
    // Signed in: this device's AI key and each app's AI grant and limit reach the account.
    void loadAccount().then((a) => {
      if (a.status === "signed-in") void syncAi();
    });
    // This device's notifications: only for who is signed in here, and closed once their notice is gone.
    void import("./lib/push").then((m) => m.startPush()).catch(() => {});
  });
}
