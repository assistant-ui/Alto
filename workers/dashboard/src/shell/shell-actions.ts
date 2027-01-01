import type { PromptQueue, Queued } from "../runtime/permissions/prompt-queue";
import type { AppSummary } from "../apps/records/model";
import { sdkRequest } from "../runtime/sandbox/messages/sdk-requests";

/** Asks the shell for Quick open, its search of apps, drafts, files and places (Layout listens). */
export const OPEN_QUICK = "alto:quick-open";
/** Opens Search over the page that is open, as ⌘K does. */
export const openQuickOpen = () => void window.dispatchEvent(new Event(OPEN_QUICK));
/** Asks the shell for its New app dialog (Layout listens). */
export const OPEN_NEW_APP = "alto:open-new-app";
/** Asks the shell to fork an app, by its one fork flow: detail is a ForkAsk (Layout listens). */
export const OPEN_FORK = "alto:open-fork";
export interface ForkAsk {
  app: AppSummary;
  /** How it went: the flow's own answer, false when the person said no. */
  answer: (forked: Promise<boolean>) => void;
}
/** Asks the shell to show a file's Share sheet: detail ShareAsk (Layout listens). */
export const OPEN_SHARE = "alto:open-share";
/** `liveWorker`: "" for a file still on this device. */
export interface ShareAsk {
  app: AppSummary;
  liveWorker: string;
  title?: string;
}

/** The shell's own event: open this agent session's page in Agents (Layout listens). */
export const OPEN_AGENT_SESSION = "alto:open-agent-session";

/** Asks the shell's router to go to one of its own pages: detail is its path (Layout listens). */
export const OPEN_PAGE = "alto:open-page";

/** Asks the shell's router to open a live file (Layout listens). */
export const OPEN_LIVE_FILE = "alto:open-live-file";

/** The shell's own event: the file `to` was picked or made in the tab of `from`, which had none (files/livefile/blank.ts), and takes its place (Layout listens). */
export const FILL_BLANK = "alto:fill-blank";
export interface BlankFilled {
  from: string;
  to: string;
}

/** The shell's own event: show this draft (an app's alto.drafts; Layout listens). */
export const OPEN_DRAFT = "alto:open-draft";
/** The draft, and the app that shows it, by its DID. */
export interface DraftShown {
  id: string;
  by: string;
  /** It was made just now, not opened by the person's press. */
  made?: true;
}

/** What alto.files' changes (alto:files-do) put before the person: Alto's delete and fork questions, the Share sheet, the New dialog. Rename, move, folders and Trash are quiet. */
const FILES_DO_ACTIONS = new Set(["delete", "fork", "share", "new"]);

/**
 * Requests that act on the shell where the person sees it: a tab, a dialog, a prompt, a page or a sign-in. An app gets
 * SHELL_ACTIONS_MAX of them in any SHELL_ACTION_WINDOW_MS, across all its frames; more are refused ("rate-limited"),
 * so an app can't bury the person in them. alto:open-settings, alto:connections' add and alto:open-external
 * count too; reads, quiet requests and the Files app's files-open-in don't.
 */
export const isShellAction = (msg: { type?: unknown; op?: unknown }): boolean => {
  const shows = sdkRequest(String(msg.type))?.shellAction;
  return shows === "always" || (shows === "when it asks" && FILES_DO_ACTIONS.has(String(msg.op)));
};
const SHELL_ACTIONS_MAX = 5;
const SHELL_ACTION_WINDOW_MS = 10_000;
const shellActionTimes = new Map<string, number[]>();

/** Counts one of the app's shell actions: false (refuse it) when it has had SHELL_ACTIONS_MAX in the window. */
export function mayAct(appId: string, now = Date.now()): boolean {
  const recent = (shellActionTimes.get(appId) ?? []).filter((t) => now - t < SHELL_ACTION_WINDOW_MS);
  const ok = recent.length < SHELL_ACTIONS_MAX;
  if (ok) recent.push(now);
  shellActionTimes.set(appId, recent);
  return ok;
}

/**
 * An app's way to a sheet of the shell's, for a request that only sometimes asks (the sandbox makes it): `seen` settles
 * once its person sees the frame; `count` counts the sheet as it opens, and throws when the app is over its limit.
 */
export interface SheetGate {
  seen(): Promise<void>;
  count(): void;
}

export const RATE_LIMITED = `Too many requests to Alto at once: at most ${SHELL_ACTIONS_MAX} every ${SHELL_ACTION_WINDOW_MS / 1000} seconds.`;

/**
 * alto.connections.add after the person cancelled the app's dialog: refused ("rate-limited", no dialog) for
 * ADD_PAUSE_MS, so an app can't ask again and again, each dialog cancelled slower than the limit above notices.
 * Kept in this tab's memory: reloading Alto ends it.
 */
const ADD_PAUSE_MS = 10 * 60_000;
const addCancelledAt = new Map<string, number>();

/** The person cancelled the app's Add connection dialog. */
export function addCancelled(appId: string, now = Date.now()): void {
  addCancelledAt.set(appId, now);
}

/** False while the app's add requests are paused after a cancel. */
export function mayAdd(appId: string, now = Date.now()): boolean {
  const at = addCancelledAt.get(appId);
  if (at === undefined) return true;
  if (now - at < ADD_PAUSE_MS) return false;
  addCancelledAt.delete(appId);
  return true;
}

export const ADD_PAUSED = `You cancelled this app's last Add connection, so Alto won't ask again for ${ADD_PAUSE_MS / 60_000} minutes.`;

/**
 * The person's answer to an app's Add connection dialog, in its queue. A cancel also refuses the app's dialogs
 * already waiting behind it, unseen (null: the app is answered "rate-limited"), as its later asks are refused.
 */
export function answerAddPrompt<P extends Queued<[{ id: string } | undefined | null]> & { target: { app: string } }>(queue: PromptQueue<P, [{ id: string } | undefined | null]>, id: number, added: { id: string } | undefined): void {
  const app = queue.queued().find((q) => q.id === id)?.target.app;
  queue.answer(id, added);
  if (!added && app) queue.answerWhere((q) => q.target.app === app, null);
}
