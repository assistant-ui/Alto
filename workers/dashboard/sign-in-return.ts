// A sign-in's callback that comes again (workers/dashboard/worker.ts). Its code is single use, so the second exchange
// fails, and aui-auth sends the person to `/?error=…` though the first one signed them in: a navigation the browser
// sent twice, Back or a reload onto the callback. Here the error page asks again, with the request that carries the
// first callback's cookies: someone signed in goes where the sign-in was taking them instead.
import { sanitizeReturnPath } from "aui-auth";

/**
 * aui-auth's errors for a callback a sign-in that worked can leave behind: its flow cookie gone (`invalid_state`),
 * or its code spent (`invalid_grant`; aui-auth 0.5.1 still calls that `accounts_unavailable`, as it does an outage).
 */
const SPENT = new Set(["invalid_state", "invalid_grant", "accounts_unavailable"]);

const CALLBACK = "/api/auth/callback";

/**
 * aui-auth's callback answer, with the sign-in's destination added to its error redirect as `return`: read from the
 * flow cookie the request still carries (aui-auth's: `<token cookie prefix>flow.<state>`, base64url JSON with the
 * path as `r`). The answer as it was otherwise.
 */
export function withSignInReturn(request: Request, res: Response, accessTokenCookie: string): Response {
  const url = new URL(request.url);
  if (request.method !== "GET" || url.pathname !== CALLBACK || res.status !== 302) return res;
  const location = res.headers.get("location");
  const to = location ? new URL(location, url) : null;
  if (!to || to.origin !== url.origin || to.pathname !== "/" || !SPENT.has(to.searchParams.get("error") ?? "")) return res;
  const state = url.searchParams.get("state");
  const back = state ? flowReturn(request, `${accessTokenCookie.replace(/at$/, "")}flow.${state}`) : null;
  if (!back) return res;
  to.searchParams.set("return", back);
  const out = new Response(res.body, res);
  out.headers.set("location", to.toString());
  return out;
}

/**
 * Where `/?error=…` sends someone: signed in after an error a sign-in that worked leaves behind, to where that sign-in
 * was taking them; signed in otherwise, Home (/) with the error; signed out, the landing page (/home) with it.
 */
export function afterSignInError(search: string, signedIn: boolean): string {
  const q = new URLSearchParams(search);
  const back = q.get("return");
  if (signedIn && SPENT.has(q.get("error") ?? "")) return sanitizeReturnPath(back ?? "/");
  q.delete("return");
  const rest = q.toString();
  return `${signedIn ? "/" : "/home"}${rest ? `?${rest}` : ""}`;
}

/** Whether `/?…` is an error page asking whether the person is signed in now. */
export function isSpentSignInError(search: string): boolean {
  return SPENT.has(new URLSearchParams(search).get("error") ?? "");
}

function flowReturn(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at === -1 || part.slice(0, at).trim() !== name) continue;
    try {
      const flow = JSON.parse(atob(part.slice(at + 1).trim().replace(/-/g, "+").replace(/_/g, "/")));
      return typeof flow?.r === "string" ? sanitizeReturnPath(flow.r) : null;
    } catch {
      return null;
    }
  }
  return null;
}
