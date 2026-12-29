// How Ask Alto is set in an app on this device, whichever file it is open on: the model that answers and how long it
// thinks, whether it may change what it is about, and where its card is and how large.
import { useSyncExternalStore } from "react";
import type { LogoMark } from "./kit/icons";
import { ClaudeIconLogo, GeminiLogo, OpenaiLogo } from "./kit/logos";
import { CLAUDE, GPT, modelNow, type SharedModel } from "./models";
import { keep, kept } from "./storage/kept";

const ABLE: Record<SharedModel, number> = { "claude-opus-5-6": 10, "claude-sonnet-5-6": 8, "claude-haiku-5-5": 5, "openai/gpt-6.2-sol": 10, "openai/gpt-6-luna": 6 };
/**
 * The models it offers, by who makes them. Claude is Alto's own to call (models.ts).
 * The others are the AI Gateway app's (apps/aigateway), with the person's own key: Alto tells no app but Chat whether the
 * person has it, so they are always offered, and without it Alto asks whether Claude may answer (workers/dashboard/src/lib/ai-instead.ts).
 * `able`: how capable each is, of 10, as its maker places it among its own.
 */
export const MAKERS = [
  {
    name: "Claude",
    icon: ClaudeIconLogo,
    color: "#d97757",
    models: CLAUDE.map((m) => ({ ...m, able: ABLE[m.id] })),
  },
  {
    name: "ChatGPT",
    icon: OpenaiLogo,
    models: GPT.map((m) => ({ ...m, able: ABLE[m.id] })),
  },
  { name: "Gemini", icon: GeminiLogo, color: "#d6409f", models: [{ id: "google/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", able: 4 }] },
] satisfies { name: string; icon: LogoMark; color?: string; models: { id: string; name: string; able: number }[] }[];
export const MODELS = MAKERS.flatMap((m) => m.models);
/** How long the model thinks before it answers. Without one, as long as it does by itself. */
export const THINKING = [
  { value: undefined, name: "Automatic" },
  { value: "low", name: "Low" },
  { value: "medium", name: "Medium" },
  { value: "high", name: "High" },
] as const;

export type AssistantLook = {
  model: string;
  thinking?: "low" | "medium" | "high";
  /** It only answers: it changes nothing. */
  asks?: boolean;
  /** Open, it is a panel at the page's right. Else its card floats over the page. */
  panel?: boolean;
  /** Where the card was dragged: how far from the page's right and lower edge. Without it, in the corner. */
  at?: { right: number; bottom: number };
  /** The size the card was dragged to, each way by itself, and how wide the panel was. Without them, the usual ones. */
  width?: number;
  height?: number;
  wide?: number;
};
const KEY = "ask-alto";
const was = kept<Partial<AssistantLook>>(KEY);
let look: AssistantLook = { ...was, model: MODELS.find((m) => m.id === modelNow(was?.model ?? ""))?.id ?? "claude-sonnet-5-6" };
const hear = new Set<() => void>();

export const assistantLook = (): AssistantLook => look;
export function setAssistantLook(to: Partial<AssistantLook>) {
  look = { ...look, ...to };
  keep(KEY, look);
  for (const fn of [...hear]) fn();
}
export const useAssistantLook = (): AssistantLook =>
  useSyncExternalStore((fn) => (hear.add(fn), () => void hear.delete(fn)), assistantLook, assistantLook);
