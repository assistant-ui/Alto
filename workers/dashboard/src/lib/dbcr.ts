// This shell's part in DBCR, the DID-Bound Code Relay (workers/relay): an app asks it to start a sign-in
// (appos.signInRedirect), and it adds where the relay sends the tab back. The relay checks that address against this
// shell's client metadata (/oauth-client.json, the document it signs in to hosts with), which lists it in
// dbcr_redirect_uris. Back at /dbcr/callback (pages/DbcrCallback.tsx), the shell reopens the window the state names and
// passes on how it went. Nothing here is secret: the relay never tells the shell the code.

import { DBCR_CALLBACK } from "../../client-metadata";

const KEY = "appos:dbcr:";
/** As long as the relay keeps a sign-in in progress. */
const KEEP_MS = 10 * 60_000;

/** The shell's client metadata: its client_id, and the document the relay reads. */
export const shellClientId = () => `${location.origin}/oauth-client.json`;

/**
 * Adds the shell's part to a relay's /start URL: `shell`, `redirect_uri` and `state`, a random id for the window to
 * reopen (`href`, this tab's address now), kept in this tab's sessionStorage, which outlives the trip to the relay.
 */
export function addShellPart(url: URL, href: string) {
  const state = crypto.randomUUID();
  try {
    sessionStorage.setItem(KEY + state, JSON.stringify({ href, at: Date.now() }));
  } catch {
    // Without sessionStorage the callback opens appOS's home.
  }
  url.searchParams.set("shell", shellClientId());
  url.searchParams.set("redirect_uri", `${location.origin}${DBCR_CALLBACK}`);
  url.searchParams.set("state", state);
}

/**
 * Where /dbcr/callback goes: the window its state names (a path on this origin), with `dbcr=ok` or `dbcr_error=<code>`
 * in the app page's address, which the app reads (appos.relay.returned). Home when the state is unknown or old.
 */
export function dbcrReturn(search: string): string {
  const q = new URLSearchParams(search);
  const state = q.get("state") ?? "";
  let kept: { href?: unknown; at?: unknown } | null = null;
  try {
    kept = JSON.parse(sessionStorage.getItem(KEY + state) ?? "null");
    sessionStorage.removeItem(KEY + state);
  } catch {
    kept = null;
  }
  if (!kept || typeof kept.href !== "string" || typeof kept.at !== "number" || Date.now() - kept.at > KEEP_MS) return "/";
  let to: URL;
  try {
    to = new URL(kept.href);
  } catch {
    return "/";
  }
  if (to.origin !== location.origin) return "/";
  const error = q.get("error");
  if (error !== null) to.searchParams.set("dbcr_error", /^[a-z_]{1,64}$/.test(error) ? error : "invalid_request");
  else if (q.get("dbcr") === "ok") to.searchParams.set("dbcr", "ok");
  return to.pathname + to.search + to.hash;
}
