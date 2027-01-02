// The AI key that Alto's assistant answers with: whether one is still needed, for its own page (runtime/sandbox/messages/watches.ts
// alto:ai-key), and Alto's question and window for it, asked for from there. That page never gets the key, nor a word about it but this yes or no.
import { asker, askKey, saveKey, type KeyAsked, type KeyThen } from "../../account/key-ask";
import { loadRoles, onRolesChanged } from "../../account/roles-account";
import { loadCloudAi, onCloudAiChanged } from "../../runtime/capabilities/ai-account";
import { keyQuestions as questions } from "../../runtime/permissions/app-questions";

/** The key, as Settings names it too, and what it is for. */
export const AI_KEY: { label: string; then: KeyThen } = { label: "Anthropic API key", then: { kind: "ai", field: "anthropicKey" } };
export const saveAiKey = (key: string, who: string | null) => saveKey(AI_KEY.then, key, who);

/** The question for a key, or its window alone (ai-key-dialog.tsx). */
export interface KeyQuestion {
  id: number;
  /** The window a press opened already, in place of the question. */
  asked?: KeyAsked;
  /** Who pressed: the key is theirs alone. */
  who: string | null;
  /** Whether a key was saved. */
  answer: (saved?: true) => void;
}
export const currentKeyQuestion = questions.current;
export const onKeyQuestions = questions.on;
export const answerKeyQuestion = questions.answer;

/** Opens the window, right at the person's press on "Add a key" in the assistant's page. One at a time. */
export function addAiKey(): void {
  if (questions.current()) return;
  const who = asker();
  void questions.ask({ asked: askKey(AI_KEY.label, AI_KEY.then), who });
}
/** Asks for one before a message goes off, as the person sent it. Whether they saved one here; whether one is there at all is told by watchKeyNeeded. */
export const askForAiKey = async (): Promise<boolean> => !questions.current() && (await questions.ask({ who: asker() }))[0] === true;

/**
 * Tells whether the assistant's answers need an AI key that isn't there, now and as that changes, until `stop`; `again`
 * tells it once more: none is saved in the person's account, and no app of theirs has the AI gateway role, whose own keys would serve. While
 * that can't be read, or nobody is signed in, it tells nothing.
 */
export function watchKeyNeeded(tell: (needed: boolean) => void): { again(): void; stop(): void } {
  let over = false;
  let told: boolean | undefined;
  const look = async (again?: true) => {
    const [ai, roles] = await Promise.all([loadCloudAi(), loadRoles()]);
    if (over) return;
    const needed = ai && (ai.key.saved || roles) ? !ai.key.saved && !roles?.holders["ai-gateway"] : told;
    if (needed !== undefined && (again || needed !== told)) tell((told = needed));
  };
  const offs = [onCloudAiChanged(() => void look()), onRolesChanged(() => void look())];
  void look();
  return {
    again: () => void look(true),
    stop: () => {
      over = true;
      for (const off of offs) off();
    },
  };
}
