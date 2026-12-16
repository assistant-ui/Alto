import type { PromptQueue, Queued } from "./prompt-queue";

/**
 * Requests that act on the shell where the person sees it: a tab, a dialog, a prompt, a page or a sign-in. An app gets
 * SHELL_ACTIONS_MAX of them in any SHELL_ACTION_WINDOW_MS, across all its frames; more are refused ("rate-limited"),
 * so an app can't bury the person in them. appos:open-settings, appos:connections' add and appos:open-external
 * (sandbox-frame.ts) count too; reads, quiet requests and the Files app's own (files-open-in, files-do) don't.
 */
export const SHELL_ACTIONS = new Set([
  "appos:new-grain",
  "appos:open-grain",
  "appos:files-open",
  "appos:files-new",
  "appos:files-open-address",
  "appos:open-web",
  "appos:install",
  "appos:storage",
  "appos:share-sheet",
  "appos:sign-in",
]);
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

export const RATE_LIMITED = `Too many requests to appOS at once: at most ${SHELL_ACTIONS_MAX} every ${SHELL_ACTION_WINDOW_MS / 1000} seconds.`;

/**
 * appos.connections.add after the person cancelled the app's dialog: refused ("rate-limited", no dialog) for
 * ADD_PAUSE_MS, so an app can't ask again and again, each dialog cancelled slower than the limit above notices.
 * Kept in this tab's memory: reloading appOS ends it.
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

export const ADD_PAUSED = `You cancelled this app's last Add connection, so appOS won't ask again for ${ADD_PAUSE_MS / 60_000} minutes.`;

/**
 * The person's answer to an app's Add connection dialog, in its queue. A cancel also refuses the app's dialogs
 * already waiting behind it, unseen (null: sandbox.ts answers "rate-limited"), as its later asks are refused.
 */
export function answerAddPrompt<P extends Queued<[{ id: string } | undefined | null]> & { target: { app: string } }>(queue: PromptQueue<P, [{ id: string } | undefined | null]>, id: number, added: { id: string } | undefined): void {
  const app = queue.queued().find((q) => q.id === id)?.target.app;
  queue.answer(id, added);
  if (!added && app) queue.answerWhere((q) => q.target.app === app, null);
}
