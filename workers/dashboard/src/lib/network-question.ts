// "Mail's update wants to reach: api.example.com": a newer build whose appos.network lists hosts the installed one
// doesn't waits for this answer (updates.ts askHeld). appOS's own dialog (PermissionPrompts' NetworkUpdateDialog).

import { promptQueue } from "./prompt-queue.ts";

export interface NetworkUpdatePrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the app is by, as appOS checked it (publisher.ts authorLine). */
  publisher: string;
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

/** How long the question waits for the prompt layer to mount before the open goes on without it. */
const MOUNT_MS = 5000;

/** How many prompt layers are mounted (PermissionPrompts, while Layout shows it). */
let mounted = 0;

/**
 * PermissionPrompts mounted: the dialogs can show, so the question waits its turn behind any other with no timer.
 * Returns its unmount.
 */
export function promptLayerMounted(): () => void {
  mounted++;
  return () => void mounted--;
}

let tickets = 0;

/**
 * Asks; true for Allow. An app's open waits for this, so it never waits on a layer that can't show it (its code
 * didn't load, no page mounts it): with no prompt layer mounted MOUNT_MS after it asks, it answers no, and the app
 * opens on the build it has, whatever else is queued. Once a layer is mounted it waits for the person, behind any
 * other question.
 */
export async function askNetworkUpdate(prompt: Omit<NetworkUpdatePrompt, "id" | "answer" | "ticket">): Promise<boolean> {
  const ticket = ++tickets;
  const asked = prompts.ask({ ...prompt, ticket });
  const timer = setTimeout(() => {
    const mine = prompts.queued().find((p) => p.ticket === ticket);
    if (!mounted && mine) prompts.answer(mine.id, false);
  }, MOUNT_MS);
  try {
    const [allow] = await asked;
    return allow;
  } finally {
    clearTimeout(timer);
  }
}
