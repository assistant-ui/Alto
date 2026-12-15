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
