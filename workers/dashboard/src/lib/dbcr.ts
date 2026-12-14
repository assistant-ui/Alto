// This shell's part in an app's sign-in: the host-owned one (liveWorker.oauth: the tab goes to the file's host's
// /dbcr/<DID>/start, workers/cloud/oauth-signin.ts) and, deprecated until it goes, DBCR, the DID-Bound Code Relay
// (workers/relay, appos.relay). An app asks it to start a sign-in, and it adds where the tab comes back. The relay checks that address against this
// shell's client metadata (/oauth-client.json, the document it signs in to hosts with), which lists it in
// dbcr_redirect_uris. Back at /dbcr/callback (pages/DbcrCallback.tsx), the shell reopens the window the state names and
// passes on how it went. Nothing here is secret: the relay never tells the shell the code.

import { DBCR_CALLBACK } from "../../client-metadata";
import { promptQueue } from "./prompt-queue";
import { shownName } from "./shown-name";
import { browserDidFetch } from "./swbn/did-fetch";
import { parseDid, RELAY_SUFFIX, relayLabel, signInAllowed, signInProviders } from "./swbn/identity";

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

/** Sign-in services people know by name, by their sign-in host. */
const PROVIDER_NAMES: Record<string, string> = {
  "accounts.google.com": "Google",
  "github.com": "GitHub",
  "login.microsoftonline.com": "Microsoft",
  "appleid.apple.com": "Apple",
  "www.facebook.com": "Facebook",
  "x.com": "X",
  "twitter.com": "X",
  "discord.com": "Discord",
  "slack.com": "Slack",
  "www.dropbox.com": "Dropbox",
  "bsky.social": "Bluesky",
};

/**
 * Who the sign-in is with, for the shell's question, only when the shell can check it: the tab goes to the app's own
 * relay (`<relayLabel(did)>.relay.auiusercontent.com`, for this app's DID), and its `authorize` is on a provider the app's
 * own DID document lists (AppOSSignIn), so that relay takes no other. By name when it's a known one, else its host.
 * Undefined otherwise (another host, a did:key, no document or no list): the question then names only where the tab goes.
 */
export async function signInWith(url: URL, did: string): Promise<string | undefined> {
  try {
    if (url.protocol !== "https:" || url.searchParams.get("did") !== did || url.host !== `${await relayLabel(did)}.${RELAY_SUFFIX}`) return undefined;
    const provider = new URL(url.searchParams.get("authorize") ?? "");
    if (parseDid(did)?.method === "key") return undefined;
    const res = await browserDidFetch(`/__appos/did?id=${encodeURIComponent(did)}`);
    if (!res.ok) return undefined;
    if (!signInAllowed(signInProviders(await res.json(), did), provider)) return undefined;
    return PROVIDER_NAMES[provider.host] ?? provider.host;
  } catch {
    return undefined;
  }
}

export interface LeavePrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the sign-in is with, when the shell checked it (signInWith). */
  provider?: string;
  /** The file the app runs, and its host: the sign-in is for it. */
  file?: { name: string; host: string };
  /** Where the tab goes. */
  host: string;
  /** This host's own start of a sign-in for the app's file (workers/cloud/oauth-signin.ts): it goes on to the provider. */
  viaHost?: true;
  /** Takes the tab there: run from Continue's own click. */
  go: () => void;
  answer: (went: boolean) => void;
}

const leavePrompts = promptQueue<LeavePrompt>();
export const currentLeavePrompt = leavePrompts.current;
export const onLeavePrompts = leavePrompts.on;
/** The dialog's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerLeavePrompt = leavePrompts.answer;

/** "Mail wants to sign you in with Google": asks before the tab leaves appOS for a sign-in; true once it went. */
export async function askToLeave(prompt: Omit<LeavePrompt, "id" | "answer">): Promise<boolean> {
  const file = prompt.file && { name: shownName(prompt.file.name), host: prompt.file.host };
  const [went] = await leavePrompts.ask({ ...prompt, appName: shownName(prompt.appName), ...(file ? { file } : {}) });
  return went;
}
