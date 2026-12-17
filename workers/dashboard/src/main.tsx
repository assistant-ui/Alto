import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { Layout } from "./Layout";
import { AppRoute } from "./pages/AppView";
import { Dashboard } from "./pages/Dashboard";
import { startUpdateChecks } from "./lib/updates";
import { fillMissingIcons } from "./lib/hosted";
import { startPwa } from "./lib/pwa";
import { pinViewport } from "./lib/viewport";
import { watchInputMode } from "./lib/input-mode";
import { startHosts } from "./lib/live-workers/saved-hosts";
import { warmSandbox } from "./lib/sandbox";
import { db } from "./lib/db";
import { listApps } from "./lib/apps";
import { listLiveFiles } from "./lib/live-files";
import { loadAccount } from "./lib/cloud";
import { restoreReturnHash } from "./lib/sign-in";
import { syncAi } from "./lib/ai-account";
import { fileShellError, watchShellErrors } from "./lib/error-filing";
import { ensureShellStyles } from "./lib/shell-styles";
import { ErrorBoundary, errorText } from "./components/ErrorBoundary";
import { dbcrReturn } from "./lib/dbcr";
import "./styles.css";

/** DBCR's way back (src/lib/dbcr.ts): the window the sign-in's state names, reopened once (StrictMode renders twice). */
const dbcrTargets = new Map<string, string>();
function DbcrCallback() {
  const search = window.location.search;
  if (!dbcrTargets.has(search)) dbcrTargets.set(search, dbcrReturn(search));
  return <Navigate to={dbcrTargets.get(search)!} replace />;
}

/** Home, with the query and #fragment of a link from when Home was at /home (/home?install=…, ?side=…, ?tab=…). */
function ToHome() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: "/", search, hash }} replace />;
}

const PathOpen = lazy(() => import("./pages/PathOpen").then((m) => ({ default: m.PathOpen })));
const FileOpen = lazy(() => import("./pages/FileOpen").then((m) => ({ default: m.FileOpen })));
const Dev = lazy(() => import("./pages/Dev").then((m) => ({ default: m.Dev })));
const ConnectionSignIn = lazy(() => import("./pages/ConnectionSignIn").then((m) => ({ default: m.ConnectionSignIn })));
const ShareOpen = lazy(() => import("./pages/ShareOpen").then((m) => ({ default: m.ShareOpen })));
const Authorize = lazy(() => import("./pages/Authorize").then((m) => ({ default: m.Authorize })));
const Agents = lazy(() => import("./pages/Agents").then((m) => ({ default: m.Agents })));

// appOS Desktop is gone (Dec 12, 2026), but installed copies still open this page and hand it a bridge to the Mac (a
// shell among it). The page never uses one: in Desktop it says so and starts nothing, no app loads, so a stale
// Desktop.app gives no page of appOS a way in. Only Desktop's own bridge says so: other Electron apps (nomOS.app, Slack,
// editors' webviews) run appOS as any browser.
const isApposDesktop = () => "apposDesktop" in window;

if (isApposDesktop()) {
  createRoot(document.getElementById("root")!).render(
    <div className="app-message" role="alert">
      <h2>appOS Desktop is gone</h2>
      <p>Use appOS in your browser at {location.origin}. You can delete the Desktop app.</p>
    </div>,
  );
  window.apposStarted = true;
} else {
  start();
}

function start() {
  // Back from a sign-in, the #fragment the redirect dropped (a link's key, #k=…) comes back before any page reads it.
  restoreReturnHash();
  watchShellErrors();
  ensureShellStyles(fileShellError);
  pinViewport();
  watchInputMode();
  startPwa();
  warmSandbox();
  void db().catch(() => {});
  if (location.pathname === "/") {
    void listApps().catch(() => {});
    void listLiveFiles().catch(() => {});
  }

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary
        fallback={(error) => (
          <div className="app-message" role="alert">
            <h2>appOS stopped</h2>
            <p>{errorText(error)}</p>
            <button onClick={() => location.reload()}>Reload</button>
          </div>
        )}
      >
        <BrowserRouter>
          <Suspense fallback={null}>
            <Routes>
              {/* appOS's consent page for agents: no shell around it either. */}
              <Route path="oauth/authorize" element={<Authorize />} />
              <Route path="oauth/device" element={<Authorize device />} />
              {/* Where a custom connection's server sends its sign-in window back (src/lib/connections-account.ts): no shell around it. */}
              <Route path="settings/connections" element={<ConnectionSignIn />} />
              {/* Where a host's DBCR sends the tab back after an app's sign-in (src/lib/dbcr.ts). */}
              <Route path="dbcr/callback" element={<DbcrCallback />} />
              <Route element={<Layout />}>
                {/* Home. The worker sends /home here (worker.ts shellFile); the shell at /home (offline, or vite dev) goes to Home too. */}
                <Route index element={<Dashboard />} />
                <Route path="home" element={<ToHome />} />
                {/* An open file, then the page its app is on (src/lib/app-url.ts). */}
                <Route path="apps/:id/*" element={<AppRoute />} />
                {/* The App Store's page until Dec 14, 2026: the store is Home's Store tab now. This can go Jan 14, 2027. */}
                <Route path="apps/store" element={<Navigate to="/?tab=store" replace />} />
                <Route path="a/:did/:id" element={<ShareOpen />} />
                <Route path="a/:did" element={<ShareOpen />} />
                <Route path="f/:id" element={<FileOpen />} />
                {/* Agents (the avatar menu): agent sessions (src/pages/Agents.tsx). "agents" is a reserved handle. */}
                <Route path="agents" element={<Agents />} />
                <Route path="agents/:id" element={<Agents />} />
                <Route path="dev" element={<Dev />} />
                {/* /dev/chat/<thread> is a conversation with the assistant; the same route, so Developer stays as it is across them. */}
                <Route path="dev/:id/:thread?" element={<Dev />} />
                {/* Settings' addresses: Home, with the dialog open over it (Layout's paneAt). Sign-ins come back to them. */}
                <Route path="settings" element={<Dashboard />} />
                <Route path="settings/google" element={<Dashboard />} />
                <Route path="settings/github" element={<Dashboard />} />
                <Route path="settings/atproto" element={<Dashboard />} />
                <Route path="accounts" element={<Dashboard />} />
                {/* A file's address: /<owner's handle>/<folders>/<name> (src/pages/PathOpen.tsx). Handles never name a route above. */}
                <Route path=":handle/*" element={<PathOpen />} />
                {/* Only a path that :handle/* doesn't take (one starting //) lands here; PathOpen sends any other non-address home. */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ErrorBoundary>
    </StrictMode>,
  );

  // The entry and its imports ran. The inline startup check can leave this page alone.
  window.apposStarted = true;

  requestAnimationFrame(() => {
    startUpdateChecks();
    void startHosts();
    void fillMissingIcons();
    // Signed in: this device's AI key and each app's AI grant and limit reach the account.
    void loadAccount().then((a) => {
      if (a.status === "signed-in") void syncAi();
    });
    // This device's notifications: only for who is signed in here, and closed once their notice is gone.
    void import("./lib/push").then((m) => m.startPush()).catch(() => {});
  });
}
