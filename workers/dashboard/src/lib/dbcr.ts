// This shell's part in an app's sign-in to a provider (host-owned sign-in, workers/cloud/oauth-signin.ts): an app asks
// it to take the tab to its file's host's /dbcr/<DID>/start (liveWorker.oauth's signIn), and it adds where the host
// sends the tab back. Back at /dbcr/callback (pages/DbcrCallback.tsx), the shell reopens the window the state names;
// the app asks its file how it went. Nothing here is secret: the host never tells the shell the code, nor where the
// sign-in page was.

import { DBCR_CALLBACK } from "../../client-metadata";
import { promptQueue } from "./prompt-queue";
import { shownName } from "./shown-name";

const KEY = "appos:dbcr:";
/** As long as the host keeps a sign-in in progress. */
const KEEP_MS = 10 * 60_000;

/** The shell's client metadata: its client_id. */
export const shellClientId = () => `${location.origin}/oauth-client.json`;

/**
 * Adds the shell's part to a sign-in's /start URL: `shell`, `redirect_uri` and `state`, a random id for the window to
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

/** Where /dbcr/callback goes: the window its state names (a path on this origin). Home when the state is unknown or old. */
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
  return to.pathname + to.search + to.hash;
}

export interface LeavePrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** The file the app runs, and its host: the sign-in is for it. */
  file?: { name: string; host: string };
  /** Takes the tab there: run from Continue's own click. */
  go: () => void;
  answer: (went: boolean) => void;
}

const leavePrompts = promptQueue<LeavePrompt>();
export const currentLeavePrompt = leavePrompts.current;
export const onLeavePrompts = leavePrompts.on;
/** The dialog's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerLeavePrompt = leavePrompts.answer;

/** "Mail wants to sign you in": asks before the tab leaves appOS for a sign-in; true once it went. */
export async function askToLeave(prompt: Omit<LeavePrompt, "id" | "answer">): Promise<boolean> {
  const file = prompt.file && { name: shownName(prompt.file.name), host: prompt.file.host };
  const [went] = await leavePrompts.ask({ ...prompt, appName: shownName(prompt.appName), ...(file ? { file } : {}) });
  return went;
}
