// Alto's own questions to a file's owner about that one file, one at a time (PermissionPrompts shows them): opening
// it to the open web (src/files/sharing/open-web.ts), giving it more room for its files (src/lib/storage.ts) and copying it into
// a fork of its app (src/files/library.ts). The app only asks; the answer becomes a grant on the file's LiveWorker,
// or the copy, never something the app holds.

import { fileName, shownName } from "./shown-name";
import { promptQueue } from "./prompt-queue";

export interface OwnerPrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the app is by, as Alto checked it (publisher.ts authorLine). */
  publisher: string;
  fileName: string;
  /** More room: the bytes asked for, and what the file has now. Absent, with no `fork`: opening it to the open web. */
  storage?: { bytes: number; has: number };
  /** A copy of the file into `appName`, a fork of the file's app the person made on this device, which then reads everything in it. */
  fork?: true;
  answer: (allow: boolean) => void;
}

const prompts = promptQueue<OwnerPrompt>();
export const currentOwnerPrompt = prompts.current;
export const onOwnerPrompts = prompts.on;
/** The prompt's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerOwnerPrompt = prompts.answer;

/** Asks the owner and waits for their answer. */
export async function askOwner({ did, ...prompt }: Omit<OwnerPrompt, "id" | "answer"> & { did: string }): Promise<boolean> {
  const [allow] = await prompts.ask({ ...prompt, appName: shownName(prompt.appName, did), fileName: fileName(prompt.fileName) ?? "Untitled" });
  return allow;
}
