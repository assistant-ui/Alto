// The shell's side of error reports: an app page's go to the host of the file the app has
// open (POST /alto-host/v1/error-reports through the host client), or to the Alto cloud's log when that's the cloud
// or there is no file; the shell's own go to the cloud as app "alto-shell". Signed out of the cloud, the shell's own
// go to this site's guest path (GUEST_REPORTS). Nothing goes to a host the shell isn't signed in to; a host without
// the path (404) or no connection drops the batch.
import { ENTRY_TRIES } from "../../../entry-retry";
import { accountNow, loadAccount } from "../../account/session";
import { isDevRun, type InstalledApp } from "../../apps/records/model";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { liveWorkerHosts } from "../../runtime/live-workers/hosts";
import { GUEST_REPORTS, SHELL_APP, errorFiler, guestReport, urlAppReportId, type ErrorDest, type CountCode, type ErrorReport, type ShellCode, type SidebarPart } from "../../../../../packages/protocol/src/error-reports";
import { perfFiler, type PerfDest, type PerfReport } from "../../../../../packages/protocol/src/perf-reports";
import { GUEST_TIMINGS, type Timing, type Timings } from "./timings";
import { altoDesktop } from "../desktop/alto-desktop";
import { netNow, watchTimings } from "./timing-watch";
import { watchSlowSpots } from "../../../../sandbox/src/slow-spots";
import { watchPageReports } from "../../../../sandbox/src/page-reports";
import { watchCommits } from "./react-commits";
import { withKeepalive } from "../../../../../packages/protocol/src/keepalive";
import { isStaleChunk } from "../browser/chunk-retry";
import { StorageBlocked } from "../storage/db";
import { watchStaleChunks } from "../browser/stale-chunks";
import { signedInFetch } from "../cloud/request";

const hostOf = (id: string) => liveWorkerHosts().find((h) => h.id === id);

/**
 * Sends a batch as a keepalive request, which outlives the page, while the page's keepalive budget has room, and as a
 * plain one otherwise: one that's closing gets it out. fetch is called with no await before it: to a host,
 * prepareErrorReports signed a proof for each batch held; to the cloud, the sign-in is the one already read.
 */
async function send(dest: ErrorDest, reports: ErrorReport[]): Promise<void> {
  if (dest.host !== CLOUD) {
    await hostOf(dest.host)?.errorReports?.({ did: dest.app }, reports);
    return;
  }
  // Signed in or out as last read: no await, so a page closing calls fetch at once (WebKit drops a fetch that starts
  // after an await in pagehide). Any other state reads the sign-in again (loadAccount retries one that failed).
  const known = accountNow();
  const status = known.status === "signed-in" || known.status === "signed-out" ? known.status : (await loadAccount()).status;
  const body = JSON.stringify({ app: dest.app, ...(dest.version && { version: dest.version }), reports });
  // Signed out (a first visit, the sign-in page's way back): the shell's own, to this site's guest path, counted per
  // address there. An app's stay here: signed out, an app's name is anyone's to claim.
  if (status === "signed-out") {
    if (dest.app !== SHELL_APP) return;
    const guest = JSON.stringify({ app: dest.app, ...(dest.version && { version: dest.version }), reports: reports.map(guestReport) });
    await withKeepalive(guest, (keepalive) => fetch(GUEST_REPORTS, { method: "POST", headers: { "content-type": "application/json" }, body: guest, cache: "no-store", credentials: "omit", keepalive }));
    return;
  }
  if (status !== "signed-in") return;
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

/** How long the shell took: to the cloud's log, or signed out to this site's. */
async function sendTimings(device: Timings["device"], requests: Timing[][]): Promise<void> {
  const known = accountNow();
  const status = known.status === "signed-in" || known.status === "signed-out" ? known.status : (await loadAccount()).status;
  if (status !== "signed-in" && status !== "signed-out") return;
  for (const rows of requests) {
    const body = JSON.stringify({ version: shellBuild().slice(0, 12), device: altoDesktop() ? "app chromium" : device, net: netNow(), rows });
    // Once, answered or not (signedInFetch asks again): one sent twice counts twice.
    void withKeepalive(body, (keepalive) =>
      fetch(status === "signed-in" ? "/api/cloud/shell-timings" : GUEST_TIMINGS, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", credentials: status === "signed-in" ? "same-origin" : "omit", keepalive }),
    ).catch(() => {});
  }
}

/** The app as a report names it: its DID, or an app from a URL's urlAppReportId; and the version this shell ran. */
const reportApp = (app: Pick<InstalledApp, "bundleId" | "key" | "remote" | "version">) => ({
  app: app.remote ? urlAppReportId(app.bundleId, app.key) : app.bundleId,
  ...(app.version && { version: String(app.version).replace(/[^\w.+-]/g, "-").slice(0, 40) }),
});

/** An app page's alto:perf-report, filed under the app this shell ran in that frame, never what the page says it is. */
export function fileAppPerfReport(app: Pick<InstalledApp, "id" | "bundleId" | "key" | "remote" | "version">, report: unknown): void {
  if (isDevRun(app)) return;
  perf.file(reportApp(app), report);
}

/** Files one report: `raw` as an app page's alto:error-report carries it. Its host readies a send for each batch held. */
function fileErrorReport(dest: ErrorDest, raw: unknown): void {
  filer.file(dest, raw);
  if (dest.host !== CLOUD) hostOf(dest.host)?.prepareErrorReports?.(filer.batches(dest.host));
}

/**
 * An app page's alto:error-report, filed with the host of `actor`, the file it has open (the cloud with none), under
 * the app's DID: the one that signed it, also for an app its host serves (read by range). An app from a URL has none:
 * its reports go under its urlAppReportId. Not logged here: the page's own alto:log has the error in the app's log.
 * Nothing is filed of an app alto dev serves, its slow spots and refusals included: its developer has the page and its
 * console, and a half-written app's errors are nobody else's.
 */
export function fileAppErrorReport(app: Pick<InstalledApp, "id" | "bundleId" | "key" | "remote" | "version">, actor: string | undefined, report: unknown): void {
  if (isDevRun(app)) return;
  fileErrorReport({ host: parseLiveWorkerId(actor)?.host ?? CLOUD, ...reportApp(app) }, report);
}

/** The deployed shell's commit, from index.html, or "dev". */
const shellBuild = () => document.querySelector<HTMLMetaElement>('meta[name="alto-build"]')?.content || "dev";

/**
 * Why an installed app can't open that no retry fixes: its DID no longer lists the key that signed it ("identity"), its
 * host keeps no build of it ("gone") or its build can't be checked ("verify"). The shell says it can no longer open and
 * offers Remove (AppView); the check's own words are a developer's (an `alto dev` app, the app's log). A build below its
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
export function reportOpenRefusal(app: Pick<InstalledApp, "id" | "bundleId" | "key" | "remote" | "name" | "version">, code: unknown, shown: string, actor?: string): void {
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
 * A remove that failed, filed as the shell's "remove-failed" with why, in fixed words:
 * "timeout/<step>" (the sandbox frame didn't answer in time; the step it was on, eraseOrigin: "load", "others"
 * or "origin"), "refused/<code>" (the sandbox answered with an error; codes are its own fixed strings), "files-changed",
 * "erase" (the erase failed in the shell, before or after the frame), or "other".
 */
export function fileRemoveFailed(e: unknown, seconds: number): void {
  const { code, step, cause } = (e as { code?: unknown; step?: unknown; cause?: unknown } | null) ?? {};
  const at = (cause as { step?: unknown } | null)?.step ?? step;
  const timeout = typeof at === "string" && /^[a-z]{1,10}$/.test(at) ? `timeout/${at}` : "timeout";
  const why =
    code === "no-sandbox" ? timeout : code === "files-changed" || code === "erase" ? code : typeof code === "string" && /^[a-z][a-z-]{0,39}$/.test(code) ? `refused/${code}` : "other";
  fileShellError("remove-failed", `Removing an app failed (${why}) after ${seconds} s`);
}

/** One of the shell's own errors, filed as app "alto-shell" with the shell's route. */
export function fileShellError(code: ShellCode, message: string, sidebar?: SidebarPart): void {
  // The address may name a person's file, and a file that is gone has nothing to do with it.
  const route = code === "chunk-gone" ? undefined : location.pathname;
  fileErrorReport({ host: CLOUD, app: SHELL_APP, version: shellBuild().slice(0, 12) }, { code, message, route, sidebar });
}

/** Files that this page had to load itself again before it started: the failed tries, and the wait since the first. */
export function tellEntryTries(): void {
  try {
    const { tries, at, since } = JSON.parse(sessionStorage.getItem(ENTRY_TRIES) ?? "{}") as { tries?: number; at: number; since?: number };
    if (!tries || !since) return;
    sessionStorage.removeItem(ENTRY_TRIES);
    // A last try over a minute ago isn't this load's: they gave up then, and came back later.
    const loaded = Date.now() - at < 60_000;
    const seconds = Math.round(((loaded ? Date.now() : at) - since) / 1000);
    fileShellError("entry-retry", `The page ${loaded ? "loaded" : "didn't load"} after ${tries} failed ${tries === 1 ? "try" : "tries"}, ${seconds} s from the first`);
  } catch {
    // Storage blocked: nothing counted them.
  }
}

/** `n` of something the shell counts (COUNT_CODES), with no message and no route. */
export function fileShellCount(code: CountCode, n: number): void {
  for (let i = 0; i < n; i++) fileErrorReport({ host: CLOUD, app: SHELL_APP, version: shellBuild().slice(0, 12) }, { code, message: "" });
}

/**
 * How long one of the shell's own actions took, on its route: `target` in fixed words (never a name of an app or file).
 * "tap": what the person waited for, from the press to what it showed; "idle": work behind the page, which nobody did.
 * Under 50 ms it isn't kept, as no slow spot is.
 */
export function fileShellTiming(target: string, ms: number, interaction: "tap" | "idle"): void {
  perf.file(
    { app: SHELL_APP, version: shellBuild().slice(0, 12) },
    { source: "event", interaction, route: location.pathname, target, count: 1, durations: [Math.round(ms)], at: new Date().toISOString() },
  );
}

/**
 * The shell's own uncaught errors and rejections, console.error and .warn, CSP violations, resources that didn't load
 * and slow spots, filed as app "alto-shell" (another site's script's and a browser extension's are noise, not filed), and how long it takes;
 * and every report still held, sent when the page hides (another tab, the app in the background) or goes away, so
 * closing it within the wait loses none.
 */
export function watchShellErrors(): void {
  // A chunk that failed to load is watchStaleChunks's: it files the ones that aren't the network. The rest
  // by the rule an app's page follows too.
  watchStaleChunks(fileShellError);
  // Storage that is blocked is told and filed once, not for everyone who asked for it.
  watchPageReports((code, message) => fileShellError(code, message), (reason) => isStaleChunk(reason) || reason instanceof StorageBlocked);
  // The shell's own slow spots, as an app page's are, with the React work in each.
  const spots = watchSlowSpots((report) => perf.file({ app: SHELL_APP, version: shellBuild().slice(0, 12) }, report), watchCommits());
  const flushAll = () => {
    filer.flushNow();
    perf.flushNow();
  };
  window.addEventListener("pagehide", flushAll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAll();
  });
  // How long everything took, fast or slow. This runs before the page draws: a browser without a part of it goes uncounted.
  try {
    watchTimings(spots, (requests) => void sendTimings(spots.device, requests).catch(() => {}));
  } catch {
    // Nothing is counted.
  }
}
