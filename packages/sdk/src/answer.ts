// An answer as an app's code gets it. A module of its own so that scripts/app-stub/client.ts, which has no shell and no
// host, runs the same code over the answers a page gets there. No export of the package.

/** The platform's headers on a direct answer, which the shell hears and the app's code doesn't (app-direct.ts exposes them). */
export const PLATFORM_HEADERS = ["x-alto-role", "x-alto-ai-refused", "x-alto-ai-since"];

/**
 * Whether an answer of this status has no body. A browser makes none with one, not even with the empty one it gave the
 * answer it fetched. (101 is a WebSocket's: no page fetches one, or can make one.)
 */
export const bodiless = (status: number): boolean => status === 204 || status === 205 || status === 304;

/** `res` without the platform's headers. */
export function appAnswer(res: Response): Response {
  if (!PLATFORM_HEADERS.some((k) => res.headers.has(k))) return res;
  const headers = new Headers(res.headers);
  for (const k of PLATFORM_HEADERS) headers.delete(k);
  return new Response(bodiless(res.status) ? null : res.body, { status: res.status, statusText: res.statusText, headers });
}
