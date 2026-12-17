// The models Developer's Chat can ask (pages/DevChat.tsx picks one, lib/dev-assistant.ts asks it). A Claude model is
// appOS's own to call. A GPT one is the AI Gateway app's (apps/aigateway), with the person's OpenAI key: without that
// app holding the AI gateway role, appOS would answer with its default Claude model, so the picker doesn't offer it.

export interface ChatModel {
  /** The model as a call names it: a Claude id, or "openai/…" for the gateway. */
  id: string;
  name: string;
  description: string;
  /** Only the AI Gateway app can call it. */
  gateway?: true;
}

export const CLAUDE_MODELS: ChatModel[] = [
  { id: "claude-opus-5-5", name: "Opus 5.5", description: "Best at writing apps" },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", description: "Quicker, costs less" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", description: "Quickest, costs least" },
];

export const GPT_MODELS: ChatModel[] = [
  { id: "openai/gpt-5", name: "GPT-5", description: "OpenAI's, with your key", gateway: true },
  { id: "openai/gpt-5-mini", name: "GPT-5 mini", description: "Quicker, costs less", gateway: true },
];

/** The model Chat asks until the person picks another. */
export const DEFAULT_CHAT_MODEL = CLAUDE_MODELS[0]!.id;

/** The model with this id, else the default one: a kept choice may name a model that is gone. */
export const chatModel = (id: string): ChatModel => [...CLAUDE_MODELS, ...GPT_MODELS].find((m) => m.id === id) ?? CLAUDE_MODELS[0]!;
