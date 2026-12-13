// GitHub for PR Summaries: through appOS's GitHub service by default (appos-examples/gallery/docs/01-spec/09-github.md), so the person connects
// GitHub once in appOS Settings and this app never holds a token. vendor/src/github.ts (pr-summary's own)
// fetches api.github.com with a token; it gets APPOS_TOKEN, and requests that carry it go through appos.github.fetch
// instead, where appOS adds the person's own. A pasted token is the fallback, only while appOS has no GitHub to offer
// (not connected, turned off, or an appOS without the service): its requests go straight to GitHub as before.
import { appos, CloudError } from "@assistant-ui/appos";

/** What vendor/src/github.ts gets as the token when appOS makes the calls. Not a credential: GitHub never sees it. */
export const APPOS_TOKEN = "appos";

/** Codes from appos.github that mean "no GitHub through appOS here": the pasted token takes over. */
const UNAVAILABLE = new Set(["not-connected", "reconnect", "denied", "not-declared", "no-shell", "timeout"]);

export const isUnavailable = (e: unknown) => e instanceof CloudError && UNAVAILABLE.has(e.code);

const API = "https://api.github.com/";

/** Routes vendor's GitHub requests that carry APPOS_TOKEN through appOS. Installed once, at start. */
export function routeGithubThroughAppos() {
  const direct = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (!req.url.startsWith(API) || req.headers.get("authorization") !== `Bearer ${APPOS_TOKEN}`) return direct(input, init);
    const headers: Record<string, string> = {};
    for (const name of ["accept", "content-type", "if-none-match", "x-github-api-version"]) {
      const v = req.headers.get(name);
      if (v) headers[name] = v;
    }
    const body = req.method === "GET" || req.method === "HEAD" ? null : await req.text();
    // appOS's call can't be cancelled: the caller's abort ends the wait for it, as fetch's would.
    return Promise.race([appos.github.fetch(req.url.slice(API.length - 1), { method: req.method, headers, body }), aborted(req.signal)]);
  };
}

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
