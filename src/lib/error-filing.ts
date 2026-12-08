// The shell's side of error reports (src/lib/error-reports.ts): an app page's go to the host of the file the app has
// open (POST /appos-host/v1/error-reports through host-client.ts), or to the appOS cloud's log when that's the cloud
// or there is no file; the shell's own go to the cloud as app "appos-shell". Nothing is sent signed out of the cloud
// or to a host the shell isn't signed in to; a host without the path (404) or no connection drops the batch.
import { loadAccount, signedInFetch } from "./cloud";
import type { InstalledApp } from "./apps";
import { CLOUD, parseLiveWorkerId } from "./live-workers/model";
import { liveWorkerHosts } from "./live-workers/hosts";
import { SHELL_APP, errorFiler, errorMessage, urlAppReportId, type ErrorDest, type ErrorReport } from "./error-reports";
import { withKeepalive } from "./keepalive";

const hostOf = (id: string) => liveWorkerHosts().find((h) => h.id === id);

/**
 * Sends a batch as a keepalive request, which outlives the page, while the page's keepalive budget has room, and as a
 * plain one otherwise (keepalive.ts): one that's closing gets it out. To a host, fetch is called with no await before it
 * (prepareErrorReports signed a proof for each batch held).
 */
async function send(dest: ErrorDest, reports: ErrorReport[]): Promise<void> {
  if (dest.host !== CLOUD) {
    await hostOf(dest.host)?.errorReports?.({ did: dest.app }, reports);
    return;
  }
  if ((await loadAccount()).status !== "signed-in") return;
  const body = JSON.stringify({ app: dest.app, reports });
  await withKeepalive(body, (keepalive) =>
    signedInFetch("/api/cloud/error-reports", { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", keepalive }),
  );
}

const filer = errorFiler(send);

/** Files one report: `raw` as an app page's appos:error-report carries it. Its host readies a send for each batch held. */
export function fileErrorReport(dest: ErrorDest, raw: unknown): void {
  filer.file(dest, raw);
  if (dest.host !== CLOUD) hostOf(dest.host)?.prepareErrorReports?.(filer.batches(dest.host));
}

/**
 * An app page's appos:error-report, filed with the host of `actor`, the file it has open (the cloud with none), under
 * the app's DID: the one that signed it, also for an app its host serves (read by range). An app from a URL has none:
 * its reports go under its urlAppReportId. Not logged here: the page's own appos:log has the error in the app's log.
 */
export function fileAppErrorReport(app: Pick<InstalledApp, "bundleId" | "key" | "remote">, actor: string | undefined, report: unknown): void {
  fileErrorReport({ host: parseLiveWorkerId(actor)?.host ?? CLOUD, app: app.remote ? urlAppReportId(app.bundleId, app.key) : app.bundleId }, report);
}

/**
 * The shell's own uncaught errors and rejections, filed as app "appos-shell"; and every report still held, sent when
 * the page hides (another tab, the app in the background) or goes away, so closing it within the wait loses none.
 */
export function watchShellErrors(): void {
  const file = (code: string, message: string) => fileErrorReport({ host: CLOUD, app: SHELL_APP }, { code, message, route: location.pathname });
  window.addEventListener("error", (e) => file("uncaught", errorMessage(e.error ?? e.message)));
  window.addEventListener("unhandledrejection", (e) => file("rejection", errorMessage(e.reason)));
  window.addEventListener("pagehide", filer.flushNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") filer.flushNow();
  });
}
