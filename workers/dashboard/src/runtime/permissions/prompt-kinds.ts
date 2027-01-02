// Alto's own questions, one list for the two places that read them: Layout mounts the prompt layer while any is
// waiting, and PermissionPrompts shows one dialog at a time, the first kind here with a question (prompt-queue.ts).
import { answerAddPrompt as answerConnection } from "../../shell/shell-actions";
import { connections, fileQuestions, keyQuestions, startSheets } from "./app-questions";
import { answerPrompt, currentLimitNotice, currentPrompt, currentSetupNotice, dismissLimitNotice, dismissSetupNotice, onPrompts } from "./permissions";
import { answerInsteadPrompt, currentInsteadPrompt, onInsteadPrompts } from "../capabilities/ai-instead";
import { answerOwnerPrompt, currentOwnerPrompt, onOwnerPrompts } from "./owner-prompts";
import { answerDeletePrompt, currentDeletePrompt, onDeletePrompts } from "../../files/trash/delete-question";
import { answerHomePrompt, currentHomePrompt, onHomePrompts } from "../../files/opening/host-question";
import { answerAddPrompt, currentAddPrompt, onAddPrompts } from "../../apps/install/add-question";
import { answerUrlInstallPrompt, currentUrlInstallPrompt, onUrlInstallPrompts } from "../../apps/install/install-question";
import { answerLeavePrompt, currentLeavePrompt, onLeavePrompts } from "../dbat/dbcr";
import { answerConnectPrompt, currentConnectPrompt, onConnectPrompts } from "../dbat/prompts";
import { answerNetworkPrompt, currentNetworkPrompt, onNetworkPrompts } from "../../apps/updates/network-question";
import { answerPressPrompt, currentPressPrompt, onPressPrompts } from "./press-question";
import { answerAgentAttachPrompt, answerAgentStartPrompt, currentAgentAttachPrompt, currentAgentStartPrompt, onAgentAttachPrompts, onAgentStartPrompts } from "../../agents/sessions/agent-start";

const row = <K extends string, V extends object>(kind: K, current: () => V | undefined, on: (fn: () => void) => () => void, no: (value: V) => void) => ({
  on,
  shown: () => {
    const value = current();
    return value && { kind, value, no: () => no(value) };
  },
});

/**
 * In the order they show. `no`: what Escape answers, for a question nobody can answer any more (refuse, refuseAll). But "Sign out
 * without saving?" (`goesOn`) is done then: only the person's Cancel stops a sign-out.
 */
const PROMPT_KINDS = [
  row("permission", currentPrompt, onPrompts, (p) => answerPrompt(p.id, undefined)),
  row("assistant-key", keyQuestions.current, keyQuestions.on, (p) => keyQuestions.answer(p.id)),
  row("setup", currentSetupNotice, onPrompts, dismissSetupNotice),
  row("instead", currentInsteadPrompt, onInsteadPrompts, (p) => answerInsteadPrompt(p.id, undefined)),
  row("owner", currentOwnerPrompt, onOwnerPrompts, (p) => answerOwnerPrompt(p.id, false)),
  row("delete", currentDeletePrompt, onDeletePrompts, (p) => answerDeletePrompt(p.id, p.goesOn === true)),
  row("home", currentHomePrompt, onHomePrompts, (p) => answerHomePrompt(p.id, undefined)),
  row("press", currentPressPrompt, onPressPrompts, (p) => answerPressPrompt(p.id, false)),
  row("add", currentAddPrompt, onAddPrompts, (p) => answerAddPrompt(p.id, false)),
  row("url-install", currentUrlInstallPrompt, onUrlInstallPrompts, (p) => answerUrlInstallPrompt(p.id, false)),
  row("connection", connections.current, connections.on, (p) => answerConnection(connections, p.id, undefined)),
  row("leave", currentLeavePrompt, onLeavePrompts, (p) => answerLeavePrompt(p.id, false)),
  row("connect-host", currentConnectPrompt, onConnectPrompts, (p) => answerConnectPrompt(p.id, false)),
  row("network", currentNetworkPrompt, onNetworkPrompts, (p) => answerNetworkPrompt(p.id, false)),
  row("agent-start", currentAgentStartPrompt, onAgentStartPrompts, (p) => answerAgentStartPrompt(p.id, null)),
  row("agent-attach", currentAgentAttachPrompt, onAgentAttachPrompts, (p) => answerAgentAttachPrompt(p.id, null)),
  row("assistant-start", startSheets.current, startSheets.on, (p) => startSheets.answer(p.id, null)),
  row("assistant-file", fileQuestions.current, fileQuestions.on, (p) => fileQuestions.answer(p.id, undefined)),
] as const;

export type Shown = NonNullable<ReturnType<(typeof PROMPT_KINDS)[number]["shown"]>>;
export type PromptKind = Shown["kind"];
export type PromptValues = { [S in Shown as S["kind"]]: S["value"] };

/** The question on screen now: the first kind's, or none. */
export function shownPrompt(): Shown | undefined {
  for (const k of PROMPT_KINDS) {
    const shown = k.shown();
    if (shown) return shown;
  }
  return undefined;
}

/** Its kind's no to a question whose dialog failed, as if the person had closed it. One already answered is left be (prompt-queue.ts answer). */
export function refuse(shown: Shown): void {
  shown.no();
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
