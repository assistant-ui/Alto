// This shell's part in an app's sign-in, which is host-only (liveWorker.oauth: the tab goes to the file's host's
// /dbcr/<DID>/start, workers/cloud/identity/oauth/sign-in.ts; sign-in-start.ts is the only address it may go to). An app asks it
// to start a sign-in, and it adds where the tab comes back, which the host checks against the shells it knows
// (workers/cloud/identity/oauth/sign-in.ts, shellReturn). Back at /dbcr/callback (main.tsx), the shell reopens the
// window the state names and passes on how it went. Nothing here is secret: the host never tells the shell the code.

import { DBCR_CALLBACK } from "../../client-metadata";
import { promptQueue } from "./prompt-queue";
import { plainName, shownName } from "./shown-name";

const KEY = "alto:dbcr:";
/** As long as the host keeps a sign-in in progress. */
const KEEP_MS = 10 * 60_000;

/**
 * Adds the shell's part to a host's /dbcr/<DID>/start URL: `redirect_uri` and `state`, a random id for the window to
 * reopen (`href`, this tab's address now), kept in this tab's sessionStorage, which outlives the trip to the provider.
 */
export function addShellPart(url: URL, href: string) {
  const state = crypto.randomUUID();
  try {
    sessionStorage.setItem(KEY + state, JSON.stringify({ href, at: Date.now() }));
  } catch {
    // Without sessionStorage the callback opens Alto's home.
  }
  url.searchParams.set("redirect_uri", `${location.origin}${DBCR_CALLBACK}`);
  url.searchParams.set("state", state);
}

/**
 * Where /dbcr/callback goes: the window its state names (a path on this origin), with `dbcr=ok` or `dbcr_error=<code>`
 * in the app page's address. Home when the state is unknown or old.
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

export interface LeavePrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the app is by, as Alto checked it (publisher.ts authorLine). */
  publisher: string;
  /** The file the app runs, and its host: the sign-in is for it. */
  file?: { name: string; host: string };
  /** The provider's host the tab goes to, as the file's host says; none from a host other than Alto's cloud. */
  to?: string;
  /** Takes the tab there: run from Continue's own click. */
  go: () => void;
  answer: (went: boolean) => void;
}

const leavePrompts = promptQueue<LeavePrompt>();
export const currentLeavePrompt = leavePrompts.current;
export const onLeavePrompts = leavePrompts.on;
/** The dialog's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerLeavePrompt = leavePrompts.answer;

/** "Mail wants to sign you in with Google": asks before the tab leaves Alto for a sign-in; true once it went. */
export async function askToLeave({ did, ...prompt }: Omit<LeavePrompt, "id" | "answer"> & { did: string }): Promise<boolean> {
  const file = prompt.file && { name: plainName(prompt.file.name), host: prompt.file.host };
  const [went] = await leavePrompts.ask({ ...prompt, appName: shownName(prompt.appName, did), ...(file ? { file } : {}) });
  return went;
}
