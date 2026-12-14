// "Mail's update wants to reach: api.example.com": a newer build whose appos.network lists hosts the installed one
// doesn't waits for this answer (updates.ts askHeld). appOS's own dialog (PermissionPrompts' NetworkUpdateDialog).

import { promptQueue } from "./prompt-queue.ts";

export interface NetworkUpdatePrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** The installed release and the held one, as App info says them. */
  from: string;
  to: string;
  /** The hosts it adds, as hostsText says them. */
  hosts: string;
  /** Which ask() this is (askNetworkUpdate), before the queue gives it an id. */
  ticket: number;
  answer: (allow: boolean) => void;
}

const prompts = promptQueue<NetworkUpdatePrompt>();
export const currentNetworkPrompt = prompts.current;
export const onNetworkPrompts = prompts.on;
/** The dialog's answer; dismissed is Not now. */
export const answerNetworkPrompt = prompts.answer;

/** How long the question may have its turn without its dialog showing before the open goes on without it. */
const SHOW_MS = 5000;

/**
 * Whose turn it is among all of appOS's questions (prompt-kinds.ts, which Layout loads): the dialog shows one at a
 * time, so the network question waits behind another without its timer running. Without it (no prompt layer was
 * loaded), being first in its own queue is its turn.
 */
let turns: { mine: () => boolean; on: (fn: () => void) => () => void } | undefined;
export function promptTurns(t: typeof turns): void {
  turns = t;
}
const shown = new Set<number>();

/** The dialog is on screen (PermissionPrompts' NetworkUpdateDialog). */
export const networkPromptShown = (id: number) => void shown.add(id);

let tickets = 0;

/**
 * Asks; true for Allow. An app's open waits for this, so it never waits on a dialog that can't show (its code didn't
 * load, no page mounts it): its turn and not on screen within SHOW_MS, it answers no, and the app opens on the build
 * it has. Behind another question, of any kind, it waits for that one with no timer running.
 */
export async function askNetworkUpdate(prompt: Omit<NetworkUpdatePrompt, "id" | "answer" | "ticket">): Promise<boolean> {
  const ticket = ++tickets;
  let id: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    const now = prompts.current();
    const myTurn = now?.ticket === ticket && !shown.has(now.id) && (!turns || turns.mine());
    if (!myTurn) {
      // Another question came first: its time doesn't count.
      clearTimeout(timer);
      timer = undefined;
      return;
    }
    if (timer) return;
    const mine = (id = now.id);
    timer = setTimeout(() => {
      if (!shown.has(mine)) prompts.answer(mine, false);
    }, SHOW_MS);
  };
  const offs = [prompts.on(watch), turns?.on(watch)];
  const asked = prompts.ask({ ...prompt, ticket });
  watch();
  try {
    const [allow] = await asked;
    return allow;
  } finally {
    offs.forEach((off) => off?.());
    clearTimeout(timer);
    if (id !== undefined) shown.delete(id);
  }
}
