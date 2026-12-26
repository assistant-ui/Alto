// The models Developer's Chat can ask (pages/DevChat.tsx picks one, lib/dev-assistant.ts asks it). A Claude model is
// Alto's own to call. A GPT one is the AI Gateway app's (apps/aigateway), with the person's OpenAI key: without that
// app holding the AI gateway role, Alto would answer with its default Claude model, so the picker doesn't offer it.

export interface ChatModel {
  /** The model as a call names it: a Claude id, or "openai/…" for the gateway. */
  id: string;
  name: string;
  description: string;
  /** Only the AI Gateway app can call it. */
  gateway?: true;
}

export const CLAUDE_MODELS: ChatModel[] = [
  { id: "claude-opus-5-6", name: "Opus 5.6", description: "Best at writing apps" },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", description: "Quicker, costs less" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", description: "Quickest, costs least" },
];

export const GPT_MODELS: ChatModel[] = [
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", description: "OpenAI's, with your key", gateway: true },
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna", description: "Quicker, costs less", gateway: true },
];

/** The model Chat asks until the person picks another. */
export const DEFAULT_CHAT_MODEL = CLAUDE_MODELS[0]!.id;

/** Models Chat offered before: a kept pick of one asks what came after it, so it stays as dear, and on the same key. */
const REPLACED: Record<string, string> = {
  "claude-opus-5-5": "claude-opus-5-6",
  "claude-sonnet-5-5": "claude-sonnet-5-6",
  "openai/gpt-5": "openai/gpt-6.2-sol",
  "openai/gpt-5-mini": "openai/gpt-6-luna",
};

/** The model with this id, or the one that replaced it, else the default one. */
export const chatModel = (id: string): ChatModel => [...CLAUDE_MODELS, ...GPT_MODELS].find((m) => m.id === (REPLACED[id] ?? id)) ?? CLAUDE_MODELS[0]!;
