import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { Layout } from "./Layout";
import { AppRoute } from "./pages/AppView";
import { startUpdateChecks } from "./lib/updates";
import { startPwa } from "./lib/pwa";
import { pinViewport } from "./lib/viewport";
import { startHosts } from "./lib/live-workers/saved-hosts";
import { warmSandbox } from "./lib/sandbox";
import { loadAccount } from "./lib/cloud";
import { syncAi } from "./lib/ai-account";
import { watchShellErrors } from "./lib/error-filing";
import { ErrorBoundary, errorText } from "./components/ErrorBoundary";
import "./styles.css";

const Dashboard = lazy(() => import("./pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const PathOpen = lazy(() => import("./pages/PathOpen").then((m) => ({ default: m.PathOpen })));
const FileOpen = lazy(() => import("./pages/FileOpen").then((m) => ({ default: m.FileOpen })));
const Dev = lazy(() => import("./pages/Dev").then((m) => ({ default: m.Dev })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const ConnectionSignIn = lazy(() => import("./pages/Settings").then((m) => ({ default: m.ConnectionSignIn })));
const Accounts = lazy(() => import("./pages/Accounts").then((m) => ({ default: m.Accounts })));
const ShareOpen = lazy(() => import("./pages/ShareOpen").then((m) => ({ default: m.ShareOpen })));
const ShareViewer = lazy(() => import("./share/Viewer").then((m) => ({ default: m.ShareViewer })));
const Authorize = lazy(() => import("./pages/Authorize").then((m) => ({ default: m.Authorize })));

watchShellErrors();
pinViewport();
startPwa();
warmSandbox();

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
            {/* A shared canvas frame, in any browser: no shell around it. */}
            <Route path="share/:id" element={<ShareViewer />} />
            {/* appOS's consent page for agents: no shell around it either. */}
            <Route path="oauth/authorize" element={<Authorize />} />
            <Route path="oauth/device" element={<Authorize device />} />
            {/* Where a custom connection's server sends its sign-in window back (src/lib/connections-account.ts): no shell around it. */}
            <Route path="settings/connections" element={<ConnectionSignIn />} />
            <Route element={<Layout />}>
              <Route index element={<Dashboard />} />
              {/* An open file, then the page its app is on (src/lib/app-url.ts). */}
              <Route path="apps/:id/*" element={<AppRoute />} />
              <Route path="a/:did/:id" element={<ShareOpen />} />
              <Route path="a/:did" element={<ShareOpen />} />
              <Route path="f/:id" element={<FileOpen />} />
              <Route path="dev" element={<Dev />} />
              <Route path="dev/:id" element={<Dev />} />
              <Route path="settings" element={<Settings />} />
              <Route path="settings/github" element={<Settings />} />
              <Route path="settings/atproto" element={<Settings />} />
              <Route path="accounts" element={<Accounts />} />
              {/* A file's address: /<owner's handle>/<folders>/<name> (src/pages/PathOpen.tsx). Handles never name a route above. */}
              <Route path=":handle/*" element={<PathOpen />} />
              {/* Any other path, such as an old /docs link, goes home. */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);

requestAnimationFrame(() => {
  startUpdateChecks();
  void startHosts();
  // Signed in: this device's AI key and each app's AI grant and limit reach the account.
  void loadAccount().then((a) => {
    if (a.status === "signed-in") void syncAi();
  });
});
