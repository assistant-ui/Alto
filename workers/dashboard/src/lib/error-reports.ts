// Errors in app pages and in the shell, filed where someone can see them.
// An app's page sends alto:error-report (the sandbox's script does it for every uncaught error, rejection and
// resource that failed to load); the shell files each report with the host of the file the app has open, or with
// the Alto cloud's log for an app with no file there and for the shell's own errors (app "alto-shell").
//
// Only what an error is, never what people wrote: a code, the error's message clipped, the route's path.
//
// The wire, to a host (POST <host>/alto-host/v1/error-reports, x-alto-app: <DID>) and to the cloud
// (POST /api/cloud/error-reports, with "app" and the app's "version" the shell ran in the body):
//   { reports: [{ code, message, route?, count }] }   at most MAX_REPORTS → 202 { kept }
//
// Signed out, the shell's own go to the alto Worker's guest path instead (GUEST_REPORTS): the error's name for its
// message and no route (guestReport). It keeps only a code the shell files (SHELL_CODES, else "other"), a name of
// ERROR_NAMES (else "other"), the shell's build and a count: anyone can send one.
//
// Pure: the cloud worker reads the wire with readErrorReports; the shell's sending is error-filing.ts.
import { parseDid } from "./swbn/identity.ts";
import { reportVersion } from "./perf-reports.ts";

/** One report on the wire: `count` times since the last one sent for the same app, code and message. */
export interface ErrorReport {
  code: string;
  message: string;
  /** The page's path, with no query or fragment. */
  route?: string;
  count: number;
}

/** Where a report goes: "cloud" or a host's id, and the app (its DID, an app from a URL's urlAppReportId, or SHELL_APP). */
export interface ErrorDest {
  host: string;
  app: string;
  /** The app's version the shell ran (its signed manifest's), for the cloud's log. */
  version?: string;
}

export const SHELL_APP = "alto-shell";
/**
 * The codes the shell files: its pages' (workers/sandbox/src/page-reports.ts PageCode) and its own (fileShellError
 * takes a ShellCode, so a new one fails the typecheck until it is here).
 */
export const SHELL_CODES = ["uncaught", "rejection", "console-error", "console-warn", "csp", "resource", "chunk", "shell-css", "open-failed", "move-failed", "remove-failed", "storage-move", "key-move", "service-worker", "storage-blocked"] as const;
export type ShellCode = (typeof SHELL_CODES)[number];
/**
 * What the shell counts, no error: they come the same way, and are logged as "shell-count", apart from the errors
 * (reportEvent). The apps on a key from before Dec 19, 2026 (device-moves.ts), once a day per browser: installed, moved to
 * a new key, without their key here, with something in the cloud, and failed at the last try. And where the browser doesn't
 * say which frame was pressed (first-open.ts framePresses), how often a likely press for alto.install was surely the app's
 * ("heard") or not ("unsure", so Alto asked). And the apps a device has twice, under an address each, so that the old copy
 * can't follow its move (did-moves.ts), once a day per browser. And, once a launch where the browser does say it, whether
 * an app's save or assistant key came with the browser's word ("told") or from an older script without it ("old",
 * sandbox.ts countKey).
 */
export const COUNT_CODES = ["install-press/safari-heard", "install-press/safari-unsure", "install-press/firefox-heard", "install-press/firefox-unsure", "old-key-apps/installed", "old-key-apps/moved", "old-key-apps/no-key", "old-key-apps/cloud", "old-key-apps/failed", "moved-twice/apps", "app-key/told", "app-key/old"] as const;
export type CountCode = (typeof COUNT_CODES)[number];
const isCount = (code: unknown) => (COUNT_CODES as readonly unknown[]).includes(code);
const isShellCode = (code: string): boolean => (SHELL_CODES as readonly string[]).includes(code) || isCount(code);
/** The log event of one of errorReportLines' lines. */
export const reportEvent = (line: Record<string, unknown>): "shell-count" | "client-error" => (line.app === SHELL_APP && isCount(line.code) ? "shell-count" : "client-error");
/** A shell build as index.html names it (error-filing.ts shellBuild): a commit's first 12 hex digits, or "dev". */
const SHELL_BUILD = /^(?:[0-9a-f]{12}|dev)$/;
/** The shell's name in a report before the Alto rename, which tabs on an older shell still send. */
const OLD_SHELL_APP = "appos-shell";

/**
 * What a report names an app from a URL by (src/lib/remote.ts), which has no DID: its URL's origin and its origin
 * label, the hash of its whole URL (swbn/identity.ts labelForUrl), as in "https://app.example#<label>". Who serves
 * it, and which of that server's apps, without the URL's path.
 */
export const urlAppReportId = (base: string, label: string): string => `${new URL(base).origin}#${label}`;
const URL_APP_RE = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?#[a-z2-7]{52}$/;
/** True for an app as a report may name it: a DID, an app from a URL's urlAppReportId, or SHELL_APP. */
export const isReportApp = (app: unknown): app is string =>
  typeof app === "string" && (app === SHELL_APP || app === OLD_SHELL_APP || URL_APP_RE.test(app) || !!parseDid(app));
export const MAX_REPORTS = 20;
const MAX_CODE = 60;
const MAX_MESSAGE = 300;
const MAX_ROUTE = 200;
/**
 * A request's body at most, in bytes as sent (the cloud refuses a bigger one): the shell splits a batch to fit, since
 * fields are clipped by characters and a control character is sent as 6 bytes, a non-ASCII one as 2 to 4.
 */
export const MAX_REPORTS_BYTES = 32 * 1024;
/** Where a signed-out visitor's shell sends its reports (workers/dashboard/worker.ts guestErrorReports): the cloud's take only a sign-in. */
export const GUEST_REPORTS = "/api/guest-error-reports";
const CODE_RE = /^[a-z0-9/_-]{1,60}$/;
const enc = new TextEncoder();
/** A value's bytes as JSON on the wire. */
const bytesOf = (v: unknown) => enc.encode(JSON.stringify(v)).length;

/** A path with no query or fragment, clipped; undefined for anything that isn't a path. */
const routeOf = (v: unknown): string | undefined => {
  if (typeof v !== "string" || !v.startsWith("/")) return undefined;
  return v.split(/[?#]/, 1)[0].slice(0, MAX_ROUTE);
};

/**
 * A page's report as the shell files it: a plain object with a string `code` (lower-cased, anything outside
 * [a-z0-9/_-] made "-"), its `message`'s first line and `route`'s path, clipped. Other fields stay in the page's log.
 */
function cleanReport(raw: unknown): Omit<ErrorReport, "count"> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.code !== "string") return undefined;
  const code = r.code.toLowerCase().replace(/[^a-z0-9/_-]/g, "-").slice(0, MAX_CODE);
  if (!code) return undefined;
  const message = typeof r.message === "string" ? r.message.split("\n", 1)[0].slice(0, MAX_MESSAGE) : "";
  const route = routeOf(r.route);
  return { code, message, ...(route && { route }) };
}

/** An error's message as a report carries it: "Name: message", its first line, clipped. */
export function errorMessage(e: unknown): string {
  let text: string;
  try {
    text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  } catch {
    text = typeof e;
  }
  return text.split("\n", 1)[0].slice(0, MAX_MESSAGE);
}

/** The errors' names a guest's report may say, the browser's own: which kind it was, and nothing of what it was about. */
const ERROR_NAMES = ["TypeError", "ReferenceError", "RangeError", "SyntaxError", "SecurityError", "QuotaExceededError", "NetworkError", "AbortError", "NotAllowedError", "NotFoundError", "InvalidStateError", "DataError", "DataCloneError", "TimeoutError", "UnknownError", "Error"];

/** The name an error's message starts with ("TypeError: …", or the name alone), else "other". */
const nameIn = (message: string): string => ERROR_NAMES.find((n) => message === n || message.startsWith(`${n}:`)) ?? "other";

/** A report as a signed-out shell sends it: its code, count and the error's name, never its words or the page's path. */
export const guestReport = ({ code, message, count }: ErrorReport): ErrorReport => ({ code, message: nameIn(message), count });

/**
 * A request's `{ reports }`, checked: undefined unless it is an array of at most MAX_REPORTS; of those, only the
 * well-formed ones (a code of [a-z0-9/_-], a message and route within their lengths, the route a bare path, a whole
 * count ≥ 1).
 */
export function readErrorReports(body: unknown): ErrorReport[] | undefined {
  const list = (body as { reports?: unknown } | null)?.reports;
  if (!Array.isArray(list) || list.length > MAX_REPORTS) return undefined;
  return list.flatMap((r: Record<string, unknown> | null): ErrorReport[] => {
    if (!r || typeof r !== "object") return [];
    const { code, message, route, count } = r;
    if (typeof code !== "string" || !CODE_RE.test(code)) return [];
    if (typeof message !== "string" || message.length > MAX_MESSAGE) return [];
    if (route !== undefined && (typeof route !== "string" || route.length > MAX_ROUTE || routeOf(route) !== route)) return [];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) return [];
    return [{ code, message, ...(route !== undefined && { route }), count }];
  });
}

type Refused = { refused: { code: string; message: string; status: number } };

/**
 * A POST of error reports (`raw`: its body, undefined past MAX_REPORTS_BYTES), checked: one client-error line's fields
 * per report, or why it's refused. The cloud's /api/cloud/error-reports (signed in) and the alto Worker's guest path
 * (signed out: `guest`, which takes the shell's own reports only, SHELL_APP, keeps only a code of SHELL_CODES and an
 * error's name of ERROR_NAMES (each else "other"), the shell's build and a count, and marks it guest) both log these.
 */
export function errorReportLines(raw: Uint8Array | undefined, guest = false): { lines: Record<string, unknown>[] } | Refused {
  const no = (code: string, message: string, status = 400): Refused => ({ refused: { code, message, status } });
  if (!raw) return no("too-big", `Error reports are capped at ${MAX_REPORTS_BYTES / 1024} KB a request.`, 413);
  let body: { app?: unknown; version?: unknown } | null;
  try {
    body = JSON.parse(new TextDecoder().decode(raw)) as typeof body;
  } catch {
    return no("bad-request", "Send JSON.");
  }
  const app = body?.app;
  if (guest ? app !== SHELL_APP : !isReportApp(app)) return no("bad-app", guest ? `Signed out, only "${SHELL_APP}" reports.` : `Name the app: its DID, an app from a URL's "<origin>#<label>", or "${SHELL_APP}".`);
  const reports = readErrorReports(body);
  if (!reports) return no("bad-request", `Send { app, reports }, at most ${MAX_REPORTS} reports.`);
  const version = reportVersion(body?.version);
  // A guest's are anyone's to send: a code, an error's name and a count only, no text and no path, so nothing of theirs
  // is read as words. A tab from before guestReport sends the whole message: only the name is taken from it.
  if (guest) {
    const build = typeof body?.version === "string" && SHELL_BUILD.test(body.version) ? body.version : undefined;
    return { lines: reports.map((r) => ({ app, ...(build && { version: build }), guest: true, code: isShellCode(r.code) ? r.code : "other", name: nameIn(r.message), count: r.count })) };
  }
  return { lines: reports.map((r) => ({ app, ...(version && { version }), code: r.code, message: r.message, route: r.route, count: r.count })) };
}

/** A new report's wait before it goes, with any others that came meanwhile. */
const FIRST_MS = 5_000;
/** Repeats of a report sent already go as a count, at most this often. */
const REPEAT_MS = 60_000;
/** Distinct reports one tab files; past it, new ones aren't. */
const MAX_KEPT = 500;

/**
 * Files reports, each app's code and message once: the first within FIRST_MS, batched by where it goes; repeats
 * only bump a count, sent at most once every REPEAT_MS. `send` failing drops the batch. `flushNow` sends everything
 * held, repeats too, at once: for a page that hides and may never come back, whose timers won't run again. What it
 * sent is held no more, so a later flush never sends it twice. `batches(host)` is how many requests flushNow would
 * send to `host` now, so each can be readied ahead.
 */
export function errorFiler(send: (dest: ErrorDest, reports: ErrorReport[]) => Promise<unknown>) {
  type Entry = { dest: ErrorDest; report: Omit<ErrorReport, "count">; pending: number; sent?: number };
  const seen = new Map<string, Entry>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = Infinity;
  const schedule = (at: number) => {
    if (at >= due) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => flush(), Math.max(0, at - Date.now()));
  };
  /** A repeat sent less than REPEAT_MS ago waits, unless the page is closing. */
  const waits = (e: Entry, closing: boolean, now: number) => !closing && e.sent !== undefined && now - e.sent < REPEAT_MS;
  /**
   * What a flush sends now, request by request: each host and app's reports, at most MAX_REPORTS a request and at
   * most MAX_REPORTS_BYTES of body, measured as the cloud's (the host's has no "app", so it's smaller).
   */
  const requests = (closing: boolean, now: number): { dest: ErrorDest; entries: Entry[] }[] => {
    const byDest = new Map<string, { dest: ErrorDest; entries: Entry[] }>();
    for (const e of seen.values()) {
      if (!e.pending || waits(e, closing, now)) continue;
      const key = `${e.dest.host}\n${e.dest.app}\n${e.dest.version ?? ""}`;
      const batch = byDest.get(key) ?? { dest: e.dest, entries: [] };
      batch.entries.push(e);
      byDest.set(key, batch);
    }
    const out: { dest: ErrorDest; entries: Entry[] }[] = [];
    for (const { dest, entries } of byDest.values()) {
      const empty = bytesOf({ app: dest.app, version: dest.version, reports: [] });
      let req: Entry[] = [];
      /** The bytes of req's reports, each with a comma: the body is empty + size - 1. */
      let size = 0;
      for (const e of entries) {
        const add = bytesOf({ ...e.report, count: e.pending }) + 1;
        if (req.length === MAX_REPORTS || (req.length && empty + size + add - 1 > MAX_REPORTS_BYTES)) {
          out.push({ dest, entries: req });
          req = [];
          size = 0;
        }
        req.push(e);
        size += add;
      }
      if (req.length) out.push({ dest, entries: req });
    }
    return out;
  };
  const flush = (closing = false) => {
    clearTimeout(timer);
    due = Infinity;
    timer = undefined;
    const now = Date.now();
    for (const { dest, entries } of requests(closing, now)) {
      const reports = entries.map((e) => ({ ...e.report, count: e.pending }));
      for (const e of entries) {
        e.pending = 0;
        e.sent = now;
      }
      send(dest, reports).catch(() => {});
    }
    let next = Infinity;
    for (const e of seen.values()) if (e.pending && e.sent !== undefined && waits(e, closing, now)) next = Math.min(next, e.sent + REPEAT_MS);
    if (next < Infinity) schedule(next);
  };
  const file = (dest: ErrorDest, raw: unknown) => {
    const report = cleanReport(raw);
    if (!report) return;
    const key = JSON.stringify([dest.host, dest.app, dest.version, report.code, report.message]);
    const now = Date.now();
    const e = seen.get(key);
    if (e) {
      e.pending++;
      schedule(e.sent === undefined ? now + FIRST_MS : Math.max(now + FIRST_MS, e.sent + REPEAT_MS));
      return;
    }
    if (seen.size >= MAX_KEPT) return;
    seen.set(key, { dest, report, pending: 1 });
    schedule(now + FIRST_MS);
  };
  const batches = (host: string) => requests(true, Date.now()).filter((r) => r.dest.host === host).length;
  return { file, flushNow: () => flush(true), batches };
}
