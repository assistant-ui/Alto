// Alto's own questions, one list for the two places that read them: Layout mounts the prompt layer while any is
// waiting, and PermissionPrompts shows one dialog at a time, the first kind here with a question. A new kind is added
// here only (each keeps its queue in its own module: prompt-queue.ts).
import { answerPrompt, currentLimitNotice, currentPrompt, currentSetupNotice, dismissLimitNotice, dismissSetupNotice, onPrompts } from "../runtime/permissions/permissions";
import { answerInsteadPrompt, currentInsteadPrompt, onInsteadPrompts } from "./ai-instead";
import { answerOwnerPrompt, currentOwnerPrompt, onOwnerPrompts } from "./owner-prompts";
import { answerDeletePrompt, currentDeletePrompt, onDeletePrompts } from "../files/trash/delete-question";
import { answerHomePrompt, currentHomePrompt, onHomePrompts } from "../files/opening/host-question";
import { answerAddPrompt, currentAddPrompt, onAddPrompts } from "../apps/install/add-question";
import { answerUrlInstallPrompt, currentUrlInstallPrompt, onUrlInstallPrompts } from "../apps/install/install-question";
import { answerConnectionPrompt, currentConnectionPrompt, onConnectionPrompts } from "../account/connections/connections-account";
import { answerLeavePrompt, currentLeavePrompt, onLeavePrompts } from "./dbcr";
import { answerConnectPrompt, currentConnectPrompt, onConnectPrompts } from "../runtime/dbat/prompts";
import { answerNetworkPrompt, currentNetworkPrompt, onNetworkPrompts } from "./network-question";
import { answerPressPrompt, currentPressPrompt, onPressPrompts } from "./press-question";
import { answerAgentAttachPrompt, answerAgentStartPrompt, currentAgentAttachPrompt, currentAgentStartPrompt, onAgentAttachPrompts, onAgentStartPrompts } from "../agents/sessions/agent-start";
import { answerFileQuestion, currentFileQuestion, onFileQuestions } from "../agents/assistant/file-access";
import { answerStartSheet, currentStartSheet, onStartSheets } from "../agents/assistant/host-calls";

/**
 * In the order they show. `no`: what Escape answers, for a question nobody can answer any more (refuse, refuseAll). But "Sign out
 * without saving?" (`goesOn`) is done then: only the person's Cancel stops a sign-out.
 */
export const PROMPT_KINDS = [
  { kind: "permission", current: currentPrompt, on: onPrompts, no: (id: number) => answerPrompt(id, undefined) },
  { kind: "setup", current: currentSetupNotice, on: onPrompts, no: dismissSetupNotice },
  { kind: "instead", current: currentInsteadPrompt, on: onInsteadPrompts, no: (id: number) => answerInsteadPrompt(id, undefined) },
  { kind: "owner", current: currentOwnerPrompt, on: onOwnerPrompts, no: (id: number) => answerOwnerPrompt(id, false) },
  { kind: "delete", current: currentDeletePrompt, on: onDeletePrompts, no: (id: number, value: object) => answerDeletePrompt(id, (value as { goesOn?: true }).goesOn === true) },
  { kind: "home", current: currentHomePrompt, on: onHomePrompts, no: (id: number) => answerHomePrompt(id, undefined) },
  { kind: "press", current: currentPressPrompt, on: onPressPrompts, no: (id: number) => answerPressPrompt(id, false) },
  { kind: "add", current: currentAddPrompt, on: onAddPrompts, no: (id: number) => answerAddPrompt(id, false) },
  { kind: "url-install", current: currentUrlInstallPrompt, on: onUrlInstallPrompts, no: (id: number) => answerUrlInstallPrompt(id, false) },
  { kind: "connection", current: currentConnectionPrompt, on: onConnectionPrompts, no: (id: number) => answerConnectionPrompt(id, undefined) },
  { kind: "leave", current: currentLeavePrompt, on: onLeavePrompts, no: (id: number) => answerLeavePrompt(id, false) },
  { kind: "connect-host", current: currentConnectPrompt, on: onConnectPrompts, no: (id: number) => answerConnectPrompt(id, false) },
  { kind: "network", current: currentNetworkPrompt, on: onNetworkPrompts, no: (id: number) => answerNetworkPrompt(id, false) },
  { kind: "agent-start", current: currentAgentStartPrompt, on: onAgentStartPrompts, no: (id: number) => answerAgentStartPrompt(id, null) },
  { kind: "agent-attach", current: currentAgentAttachPrompt, on: onAgentAttachPrompts, no: (id: number) => answerAgentAttachPrompt(id, null) },
  { kind: "assistant-start", current: currentStartSheet, on: onStartSheets, no: (id: number) => answerStartSheet(id, null) },
  { kind: "assistant-file", current: currentFileQuestion, on: onFileQuestions, no: (id: number) => answerFileQuestion(id, undefined) },
] as const;

export type PromptKind = (typeof PROMPT_KINDS)[number]["kind"];

/** The question on screen now: the first kind's, or none. */
export function shownPrompt(): { kind: PromptKind; value: object } | undefined {
  for (const k of PROMPT_KINDS) {
    const value = k.current();
    if (value) return { kind: k.kind, value };
  }
  return undefined;
}

/** Its kind's no to a question whose dialog failed, as if the person had closed it. One already answered is left be (prompt-queue.ts answer). */
export function refuse({ kind, value }: { kind: PromptKind; value: object }): void {
  PROMPT_KINDS.find((k) => k.kind === kind)!.no((value as { id: number }).id, value);
}

/** And to every question that waits: Alto stopped (main.tsx) or signs out (sign-out.ts), or the dialogs' code failed or didn't load. */
export function refuseAll(): void {
  for (let shown = shownPrompt(); shown; shown = shownPrompt()) refuse(shown);
  if (currentLimitNotice()) dismissLimitNotice();
}

/** The shown question itself (a stable object while it shows): for useSyncExternalStore. */
export const shownValue = (): object | undefined => shownPrompt()?.value;

/** Whether the prompt layer has anything to show: a question, or the AI spend limit's notice bar. */
export const anyPrompt = (): boolean => Boolean(shownPrompt() || currentLimitNotice());

/** Calls `fn` when any kind's queue changes; returns its removal. */
export function onAnyPrompt(fn: () => void): () => void {
  const offs = [...new Set(PROMPT_KINDS.map((k) => k.on))].map((on) => on(fn));
  return () => offs.forEach((off) => off());
}
