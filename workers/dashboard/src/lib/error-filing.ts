// The shell's side of error reports (src/lib/error-reports.ts): an app page's go to the host of the file the app has
// open (POST /appos-host/v1/error-reports through host-client.ts), or to the appOS cloud's log when that's the cloud
// or there is no file; the shell's own go to the cloud as app "appos-shell". Nothing is sent signed out of the cloud
// or to a host the shell isn't signed in to; a host without the path (404) or no connection drops the batch.
import { accountNow, loadAccount, signedInFetch } from "./cloud";
import type { InstalledApp } from "./apps";
import { CLOUD, parseLiveWorkerId } from "./live-workers/model";
import { liveWorkerHosts } from "./live-workers/hosts";
import { SHELL_APP, errorFiler, urlAppReportId, type ErrorDest, type ErrorReport } from "./error-reports";
import { perfFiler, type PerfDest, type PerfReport } from "./perf-reports";
import { watchSlowSpots } from "../../../sandbox/src/slow-spots";
import { watchPageReports } from "../../../sandbox/src/page-reports";
import { withKeepalive } from "./keepalive";
import { isStaleChunk, watchStaleChunks } from "./stale-chunks";

const hostOf = (id: string) => liveWorkerHosts().find((h) => h.id === id);

/**
 * Sends a batch as a keepalive request, which outlives the page, while the page's keepalive budget has room, and as a
 * plain one otherwise (keepalive.ts): one that's closing gets it out. fetch is called with no await before it: to a host,
 * prepareErrorReports signed a proof for each batch held; to the cloud, the sign-in is the one already read.
 */
async function send(dest: ErrorDest, reports: ErrorReport[]): Promise<void> {
  if (dest.host !== CLOUD) {
    await hostOf(dest.host)?.errorReports?.({ did: dest.app }, reports);
    return;
  }
  // Signed in as last read: no await, so a page closing calls fetch at once (WebKit drops a fetch that starts after an
  // await in pagehide). Any other state reads the sign-in again (loadAccount retries one that failed).
  const known = accountNow();
  if ((known.status === "signed-in" ? known : await loadAccount()).status !== "signed-in") return;
  const body = JSON.stringify({ app: dest.app, ...(dest.version && { version: dest.version }), reports });
  await withKeepalive(body, (keepalive) =>
    signedInFetch("/api/cloud/error-reports", { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", keepalive }),
  );
}

const filer = errorFiler(send);

/** A batch of slow spots, always to the cloud's log (they name no file: nothing of a host's), signed in only. */
async function sendPerf(dest: PerfDest, reports: PerfReport[]): Promise<void> {
  const known = accountNow();
  if ((known.status === "signed-in" ? known : await loadAccount()).status !== "signed-in") return;
  const body = JSON.stringify({ app: dest.app, ...(dest.version && { version: dest.version }), reports });
  await withKeepalive(body, (keepalive) =>
    signedInFetch("/api/cloud/perf-reports", { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", keepalive }),
  );
}

const perf = perfFiler(sendPerf);

/** The app as a report names it: its DID, or an app from a URL's urlAppReportId; and the version this shell ran. */
const reportApp = (app: Pick<InstalledApp, "bundleId" | "key" | "remote" | "version">) => ({
  app: app.remote ? urlAppReportId(app.bundleId, app.key) : app.bundleId,
  ...(app.version && { version: String(app.version).replace(/[^\w.+-]/g, "-").slice(0, 40) }),
});

/** An app page's appos:perf-report, filed under the app this shell ran in that frame, never what the page says it is. */
export function fileAppPerfReport(app: Pick<InstalledApp, "bundleId" | "key" | "remote" | "version">, report: unknown): void {
  perf.file(reportApp(app), report);
}

/** Files one report: `raw` as an app page's appos:error-report carries it. Its host readies a send for each batch held. */
function fileErrorReport(dest: ErrorDest, raw: unknown): void {
  filer.file(dest, raw);
  if (dest.host !== CLOUD) hostOf(dest.host)?.prepareErrorReports?.(filer.batches(dest.host));
}

/**
 * An app page's appos:error-report, filed with the host of `actor`, the file it has open (the cloud with none), under
 * the app's DID: the one that signed it, also for an app its host serves (read by range). An app from a URL has none:
 * its reports go under its urlAppReportId. Not logged here: the page's own appos:log has the error in the app's log.
 */
export function fileAppErrorReport(app: Pick<InstalledApp, "bundleId" | "key" | "remote" | "version">, actor: string | undefined, report: unknown): void {
  fileErrorReport({ host: parseLiveWorkerId(actor)?.host ?? CLOUD, ...reportApp(app) }, report);
}

/** The deployed shell's commit, from index.html (vite.config.ts), or "dev". */
const shellBuild = () => document.querySelector<HTMLMetaElement>('meta[name="appos-build"]')?.content || "dev";

/**
 * Why an installed app can't open that no retry fixes: its DID no longer lists the key that signed it ("identity"), its
 * host keeps no build of it ("gone") or its build can't be checked ("verify"). The shell says it can no longer open and
 * offers Remove (AppView); the check's own words are a developer's (an `appos dev` app, the app's log). A build below its
 * DID document's floor ("below-floor"), or one that can't be checked, is AppView's TooOld first: an update may fix it,
 * and one below the floor never ends as "can no longer open" (it waits for a newer build, with its data).
 */
export const noLongerOpens = (code: unknown): boolean => code === "verify" || code === "identity" || code === "gone";

/** An app that can no longer open, or whose build is below its DID document's floor: the shell's words, not the check's. */
const ownWords = (code: unknown): boolean => noLongerOpens(code) || code === "below-floor";

/**
 * An app this shell refused to open, filed under the app as code "open-refused/<reason>" (the boot page's or the
 * shell's code, "unknown" without one), so one broken release is one case with a count. The message names the shell's
 * build and what the person saw, in parentheses, which error grouping leaves out; nothing from the bundle's files.
 * Only refusals: a prompt the person declined never gets here. Offline, nothing is filed (the network, not the app).
 */
export function reportOpenRefusal(app: Pick<InstalledApp, "bundleId" | "key" | "remote" | "name" | "version">, code: unknown, shown: string, actor?: string): void {
  if (!navigator.onLine) return;
  // A string code only: a DOMException's is a number.
  const reason = (typeof code === "string" && code ? code : "unknown").toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 40);
  // An installed app that won't open is a problem to look at, whatever the reason: one of these is filed as one too
  // (never as info, where a check that refuses good builds would hide), with no words from the check.
  // No route: a report's route is the app's own page, and the shell's address may name another open file.
  const detail = ownWords(code) ? "" : `; ${shown}`;
  fileAppErrorReport(app, actor, { code: `open-refused/${reason}`, message: `${app.name} can't open: ${reason} (shell ${shellBuild()}${detail})` });
}

/**
 * A remove that failed (`what`: which remove), filed as the shell's "remove-failed" with why, in fixed words:
 * "timeout/<step>" (the sandbox frame didn't answer in time; the step it was on, sandbox.ts eraseOrigin: "load", "others"
 * or "origin"), "refused/<code>" (the sandbox answered with an error; codes are its own fixed strings), "files-changed",
 * "erase" (the erase failed in the shell, before or after the frame), or "other".
 */
export function fileRemoveFailed(what: string, e: unknown, seconds: number): void {
  const { code, step, cause } = (e as { code?: unknown; step?: unknown; cause?: unknown } | null) ?? {};
  const at = (cause as { step?: unknown } | null)?.step ?? step;
  const timeout = typeof at === "string" && /^[a-z]{1,10}$/.test(at) ? `timeout/${at}` : "timeout";
  const why =
    code === "no-sandbox" ? timeout : code === "files-changed" || code === "erase" ? code : typeof code === "string" && /^[a-z][a-z-]{0,39}$/.test(code) ? `refused/${code}` : "other";
  fileShellError("remove-failed", `Removing ${what} failed (${why}) after ${seconds} s`);
}

/** One of the shell's own errors, filed as app "appos-shell" with the shell's route. */
export function fileShellError(code: string, message: string): void {
  fileErrorReport({ host: CLOUD, app: SHELL_APP, version: shellBuild().slice(0, 12) }, { code, message, route: location.pathname });
}

/**
 * How long one of the shell's own actions took, as a tap's event on the shell's route: `target` in fixed words (never a
 * name of an app or file). Under 50 ms it isn't kept, as no slow spot is.
 */
export function fileShellTiming(target: string, ms: number): void {
  perf.file(
    { app: SHELL_APP, version: shellBuild().slice(0, 12) },
    { source: "event", interaction: "tap", route: location.pathname, target, count: 1, durations: [Math.round(ms)], at: new Date().toISOString() },
  );
}

/**
 * The shell's own uncaught errors and rejections, console.error and .warn, CSP violations, resources that didn't load
 * and slow spots, filed as app "appos-shell" (another site's script's and a browser extension's are noise, not filed);
 * and every report still held, sent when the page hides (another tab, the app in the background) or goes away, so
 * closing it within the wait loses none.
 */
export function watchShellErrors(): void {
  // A chunk that failed to load is stale-chunks.ts's: it files the ones that aren't a deploy or the network. The rest
  // by the rule an app's page follows too (page-reports.ts).
  watchStaleChunks((message) => fileShellError("chunk", message));
  watchPageReports(fileShellError, isStaleChunk);
  // The shell's own slow spots, as an app page's are (sandbox/src/slow-spots.ts).
  watchSlowSpots((report) => perf.file({ app: SHELL_APP, version: shellBuild().slice(0, 12) }, report));
  const flushAll = () => {
    filer.flushNow();
    perf.flushNow();
  };
  window.addEventListener("pagehide", flushAll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAll();
  });
}
