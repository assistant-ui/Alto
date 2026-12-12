// appOS's own questions to a file's owner about that one file, one at a time (PermissionPrompts shows them): opening
// it to the open web (src/lib/open-web.ts) and giving it more room for its files (src/lib/storage.ts). The app only
// asks; the answer becomes a grant on the file's LiveWorker, never with the app.

import { shownName } from "./shown-name";

export interface OwnerPrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  fileName: string;
  /** More room: the bytes asked for, and what the file has now. Absent: opening it to the open web. */
  storage?: { bytes: number; has: number };
  answer: (allow: boolean) => void;
}

let queue: OwnerPrompt[] = [];
let seq = 0;
const listeners = new Set<() => void>();

export const currentOwnerPrompt = (): OwnerPrompt | undefined => queue[0];

export function onOwnerPrompts(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The prompt's answer; called by PermissionPrompts. Dismissed is a no. */
export function answerOwnerPrompt(id: number, allow: boolean) {
  const p = queue.find((q) => q.id === id);
  if (!p) return;
  queue = queue.filter((q) => q.id !== id);
  p.answer(allow);
  listeners.forEach((fn) => fn());
}

/** Asks the owner and waits for their answer. */
export function askOwner(prompt: Omit<OwnerPrompt, "id" | "answer">): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue.push({ ...prompt, appName: shownName(prompt.appName), id: ++seq, answer: resolve });
    listeners.forEach((fn) => fn());
  });
}
