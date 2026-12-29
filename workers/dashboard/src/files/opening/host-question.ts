// Alto's own words where an app opens and a host that may have its file doesn't answer (files/opening/hosts.ts goWithout): the person
// tries again, or goes on without it. And once that host is back with a file of the app after all (files/opening/hosts.ts sayOther):
// which one the app opens, and the way to the other. PermissionPrompts shows both.
import type { AppSummary } from "../../apps/records/model";
import { promptQueue } from "../../lib/prompt-queue";

type OfApp = Pick<AppSummary, "bundleId" | "name" | "icon" | "key">;

/** What the person is asked while a host that may have the app's file doesn't answer. */
export interface WithoutQuestion {
  /** The hosts out of reach, and those of them that only want the person to sign in again. */
  missing: string[];
  signedOut: string[];
  /** Going on without them, on the button, and where a file is meanwhile. */
  without: string;
  there?: string;
}

export type HomePrompt = { id: number; app: OfApp } & (
  | {
      question: WithoutQuestion;
      /** Waits for the next host to answer (`again`: asks those that didn't once more): the question as it is then, undefined when there is none any more, or "silent" when no host is being asked. */
      look: (again: boolean) => Promise<WithoutQuestion | undefined | "silent">;
      other?: undefined;
      answer: (go: "without" | undefined) => void;
    }
  | {
      /** Where the other file is and where the one the app opens is, inside a sentence. */
      other: string;
      opens: string;
      answer: (go: "other" | undefined) => void;
    }
);
type Ask = Extract<HomePrompt, { question: WithoutQuestion }>;
type Tell = Extract<HomePrompt, { opens: string }>;

const prompts = promptQueue<{ id: number; app: OfApp; answer: (go: string | undefined) => void }>();
export const currentHomePrompt = prompts.current;
export const onHomePrompts = prompts.on;
export const answerHomePrompt = prompts.answer;

export const askWithout = async (ask: Omit<Ask, "id" | "answer">) => (await prompts.ask(ask))[0] as "without" | undefined;
export const tellOther = async (tell: Omit<Tell, "id" | "answer">) => (await prompts.ask(tell))[0] === "other";
