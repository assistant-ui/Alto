import { MAX_REPORTS_BYTES, errorReportLines, reportBody, reportEvent } from "../../../packages/protocol/src/error-reports";
import { MAX_TIMINGS_BYTES, readTimings, timingFields } from "../../dashboard/src/platform/telemetry/timings";
import { MAX_PERF, MAX_PERF_BYTES, readPerfReports, reportVersion } from "../../../packages/protocol/src/perf-reports";
import { fail, json } from "../answers";
import { readRequestCapped } from "./bodies";
import type { Env } from "./config";
import { log } from "./log";

/**
 * Errors in the signed-in person's shell and its apps' pages: { app, reports }, `app` a
 * DID, an app from a URL's urlAppReportId or "alto-shell", each report one client-error line in Workers Logs (shell-count for one of the shell's counts). Who
 * sent it isn't logged.
 */
export async function errorReports(request: Request): Promise<Response> {
  const r = errorReportLines(await readRequestCapped(request, MAX_REPORTS_BYTES));
  if ("refused" in r) return fail(r.refused.code, r.refused.message, r.refused.status);
  for (const line of r.lines) log(reportEvent(line), line);
  return json({ kept: r.lines.length }, 202);
}

/**
 * Slow spots in the signed-in person's shell and its apps' pages: { app,
 * version?, reports }, each report one client-perf line in Workers Logs (times, element shapes, script URLs, the
 * path), which nomOS reads as perf groups. `app` is the shell's word for the frame it ran. Who sent it isn't logged.
 */
export async function perfReports(request: Request): Promise<Response> {
  const raw = await readRequestCapped(request, MAX_PERF_BYTES);
  if (!raw) return fail("too-big", `Perf reports are capped at ${MAX_PERF_BYTES / 1024} KB a request.`, 413);
  const result = reportBody(raw);
  if ("refused" in result) return fail(result.refused.code, result.refused.message, result.refused.status);
  const { app, body, version: rawVersion } = result;
  const reports = readPerfReports(body);
  if (!reports) return fail("bad-request", `Send { app, version?, reports }, at most ${MAX_PERF} reports.`, 400);
  const version = reportVersion(rawVersion);
  for (const report of reports) log("client-perf", { app, ...(version && { version }), report });
  return json({ kept: reports.length }, 202);
}

/**
 * How long the signed-in person's shell took, fast or slow: counts by fixed
 * words, one shell-timings line in Workers Logs, which nomOS adds up. The line doesn't say who sent it. Counted per person.
 */
export async function shellTimings(request: Request, user: string, shell: { env: Pick<Env, "TIMINGS_LIMIT"> }): Promise<Response> {
  if (shell.env.TIMINGS_LIMIT && !(await shell.env.TIMINGS_LIMIT.limit({ key: user })).success) return fail("too-many", "Too many at once.", 429);
  const timings = readTimings(await readRequestCapped(request, MAX_TIMINGS_BYTES));
  if (!timings) return fail("bad-request", `Send { version, device, net, rows }, at most ${MAX_TIMINGS_BYTES / 1024} KB.`, 400);
  log("shell-timings", timingFields(timings));
  return json({ kept: timings.rows.length }, 202);
}
