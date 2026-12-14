// "Mail's update wants to reach: api.example.com": a newer build whose appos.network lists hosts the installed one
// doesn't waits for this answer (updates.ts askHeld). appOS's own dialog (PermissionPrompts' NetworkUpdateDialog).

import { promptQueue } from "./prompt-queue";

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

/** How long the question may be first in line without its dialog showing before the open goes on without it. */
const SHOW_MS = 5000;
const shown = new Set<number>();

/** The dialog is on screen (PermissionPrompts' NetworkUpdateDialog). */
export const networkPromptShown = (id: number) => void shown.add(id);

let tickets = 0;

/**
 * Asks; true for Allow. An app's open waits for this, so it never waits on a dialog that can't show (its code didn't
 * load, no page mounts it): first in line and not on screen within SHOW_MS, it answers no, and the app opens on the
 * build it has. Behind another question it waits for that one.
 */
export async function askNetworkUpdate(prompt: Omit<NetworkUpdatePrompt, "id" | "answer" | "ticket">): Promise<boolean> {
  const ticket = ++tickets;
  let id: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    const now = prompts.current();
    if (timer || now?.ticket !== ticket || shown.has(now.id)) return;
    const mine = (id = now.id);
    timer = setTimeout(() => {
      if (!shown.has(mine)) prompts.answer(mine, false);
    }, SHOW_MS);
  };
  const off = prompts.on(watch);
  const asked = prompts.ask({ ...prompt, ticket });
  watch();
  try {
    const [allow] = await asked;
    return allow;
  } finally {
    off();
    clearTimeout(timer);
    if (id !== undefined) shown.delete(id);
  }
}
