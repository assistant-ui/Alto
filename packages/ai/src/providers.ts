/**
 * The person's AI gateway app has no key for the provider an app asks for, and another would answer, or Alto's built-in AI
 * would, which only has Claude: what Alto asks them (ai-instead.ts), as the gateway app or onlyClaude says it.
 */
export interface OtherProvider {
  /** The provider that would answer: its id, and its name. */
  use: string;
  name: string;
  /** The name of the one the app asked for, which has no key; or of the model, when that is no known provider's. */
  asked: string;
  /** What it asked for is none the gateway app has a place for a key of. */
  unknown?: true;
}

/** A model as the AI gateway protocol names one, "openai/gpt-5": a bare name by the provider whose names start so. One of nobody's stays bare. The SDK reference says which (gallery/api/03-app-sdk/03-sdk-ai.md, `model`). */
export function withProvider(model: string): string {
  if (model.includes("/")) return model;
  const by = /^claude-/.test(model) ? "anthropic" : /^(gpt-|o\d)/.test(model) ? "openai" : /^gemini-/.test(model) ? "google" : undefined;
  return by ? `${by}/${model}` : model;
}

/**
 * Alto's built-in AI among the InsteadAnswers: whether its Claude may answer for another provider. No provider's id, so an
 * answer about it says nothing of an AI gateway app's Anthropic, nor that one's of it.
 */
export const BUILT_IN = "alto";
const OTHERS: Record<string, string> = { openai: "OpenAI", google: "Google" };

/** The provider an app asked for that isn't Anthropic, by its id ("openai"), or the model that is no known provider's ("grok-4"); undefined for Claude's, or none. */
export function otherThanClaude(model: string | null | undefined): string | undefined {
  if (!model || /^claude/i.test(model)) return undefined;
  const placed = withProvider(model);
  const by = placed.includes("/") ? placed.slice(0, placed.indexOf("/")).toLowerCase() : placed;
  // Shown in the question and the refusal: plain characters only.
  return by === "anthropic" ? undefined : by.replace(/[^\w.:-]/g, "").slice(0, 60) || "an unknown model";
}

/** What Alto's built-in AI says to a call for `asked` (otherThanClaude): the app's error, and what the person is asked. */
export function onlyClaude(asked: string): { message: string; question: OtherProvider } {
  const known = Object.hasOwn(OTHERS, asked) ? OTHERS[asked]! : undefined;
  return {
    message: known ? `Alto's built-in AI only has Claude. For ${known}, use AI Gateway.` : `Alto's built-in AI only has Claude, not ${asked}.`,
    question: { use: BUILT_IN, name: "Claude", asked: known ?? asked, ...(known ? {} : { unknown: true as const }) },
  };
}

/** What the person said for one app, by the id of the provider that takes over, or BUILT_IN. */
export type InsteadAnswers = Record<string, { ok: boolean; name: string }>;

/** The model a call gets when the app names none, or one that isn't a Claude model id. */
export const DEFAULT_MODEL = "claude-haiku-5-5";

/** The Claude model an app named, bare or by its provider ("claude-haiku-5.5", "anthropic/claude-haiku-5-5": dots as dashes), else DEFAULT_MODEL. */
export function claudeModel(id: string | null | undefined): string {
  const named = /^(?:anthropic\/)?(claude-[a-z0-9.-]{1,60})$/.exec(id ?? "")?.[1];
  return named ? named.replace(/\./g, "-") : DEFAULT_MODEL;
}
