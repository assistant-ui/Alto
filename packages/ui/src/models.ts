// The models Chat and Ask Alto (assistant-look.ts) both offer, best first. Each says in its own words what one is good for.

/** Alto calls these by itself. */
export const CLAUDE = [
  { id: "claude-opus-5-6", name: "Opus 5.6" },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5" },
] as const;
/** These are the AI Gateway app's to call (apps/aigateway), with the person's OpenAI key. */
export const GPT = [
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol" },
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna" },
] as const;
export type SharedModel = (typeof CLAUDE | typeof GPT)[number]["id"];

/** Models offered before: a kept pick of one asks what came after it, so it stays as dear, and on the same key. */
const REPLACED: Record<string, SharedModel> = {
  "claude-opus-5-5": "claude-opus-5-6",
  "claude-sonnet-5-5": "claude-sonnet-5-6",
  "openai/gpt-5": "openai/gpt-6.2-sol",
  "openai/gpt-5-mini": "openai/gpt-6-luna",
};
/** The model a kept pick asks today. */
export const modelNow = (id: string): string => REPLACED[id] ?? id;
