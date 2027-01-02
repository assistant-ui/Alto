import { readRequestCapped } from "../../cloud/platform/bodies";
import { ipKey } from "../../cloud/ip-key";
import { MAX_REPORTS_BYTES, errorReportLines, reportEvent } from "../../../packages/protocol/src/error-reports";
import { MAX_TIMINGS_BYTES, readTimings, timingFields } from "../src/platform/telemetry/timings";
import type { Env } from "./env";

/**
 * POST /api/guest-error-reports: errors in a signed-out visitor's shell and its apps' pages,
 * which the cloud's error-reports takes only signed in: the shell's own only, read as there (errorReportLines), each one
 * client-error line (shell-count for one of the shell's counts) in this Worker's log with a code the shell files, the error's name, a sidebar section if known, its build and a count, marked guest (nomOS takes
 * a guest's report as unverified: one case per kind, never a flush). No sign-in, so counted
 * per address (GUEST_REPORT_LIMIT). Who sent it isn't logged.
 */
export async function guestErrorReports(request: Request, env: Env): Promise<Response> {
  const no = await guestRefused(request, env);
  if (no) return no;
  const r = errorReportLines(await readRequestCapped(request, MAX_REPORTS_BYTES), true);
  if ("refused" in r) return Response.json({ error: r.refused.code, message: r.refused.message }, { status: r.refused.status });
  for (const line of r.lines) console.log(JSON.stringify({ src: "alto", event: reportEvent(line), ...line }));
  return Response.json({ kept: r.lines.length }, { status: 202 });
}

/**
 * POST GUEST_TIMINGS: how long a signed-out visitor's shell took, as the cloud's shell-timings takes a
 * signed-in one's: one line, marked guest, as anyone can send one. Taken as guestErrorReports' are, and
 * counted apart from them.
 */
export async function guestTimings(request: Request, env: Env): Promise<Response> {
  const no = await guestRefused(request, env, "timings ");
  if (no) return no;
  const timings = readTimings(await readRequestCapped(request, MAX_TIMINGS_BYTES));
  if (!timings) return Response.json({ error: "bad-request" }, { status: 400 });
  console.log(JSON.stringify({ src: "alto", event: "shell-timings", guest: true, ...timingFields(timings) }));
  return Response.json({ kept: timings.rows.length }, { status: 202 });
}

/** Why a guest's report isn't taken; undefined when it is. `kind`: what it counts with, of an address's. */
async function guestRefused(request: Request, env: Env, kind = ""): Promise<Response | undefined> {
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  // This site's own pages only: a browser says where a request comes from, and another site's is refused.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "cross-site" }, { status: 403 });
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!env.GUEST_REPORT_LIMIT || !(await env.GUEST_REPORT_LIMIT.limit({ key: kind + ipKey(ip) })).success) return Response.json({ error: "too-many" }, { status: 429 });
}
