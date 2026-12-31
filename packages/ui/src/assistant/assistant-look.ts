// How Ask Alto is set in an app on this device, whichever file it is open on: the model that answers and how long it
// thinks, which of its changes the person approves first, and where its card is and how large.
import { useSyncExternalStore } from "react";
import type { LogoMark } from "../kit/icons";
import { ClaudeIconLogo, GeminiLogo, OpenaiLogo } from "../kit/logos";
import { CLAUDE, GPT, modelNow } from "./models";
import { change, kept } from "../storage/kept";
import { KEPT } from "../storage/kept-names";
import { ownKept } from "../storage/own-kept";
import { signIn } from "../storage/sign-in";
import { markOf } from "../storage/as-seen";

/**
 * The models it offers, by who makes them. Claude is Alto's own to call (CLAUDE).
 * The others are the AI Gateway app's, with the person's own key: Alto tells no app but Chat whether the
 * person has it, so they are always offered, and without it Alto asks whether Claude may answer (the shell's AI capabilities).
 * `color`: the maker's own, for how long its models think. Without one, ink.
 */
export const MAKERS = [
  {
    name: "Claude",
    icon: ClaudeIconLogo,
    color: "#d97757",
    models: [...CLAUDE],
  },
  {
    name: "ChatGPT",
    icon: OpenaiLogo,
    models: [...GPT],
  },
  { name: "Gemini", icon: GeminiLogo, color: "#d6409f", models: [{ id: "google/gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite" }] },
] satisfies { name: string; icon: LogoMark; color?: string; models: { id: string; name: string }[] }[];
export const MODELS = MAKERS.flatMap((m) => m.models);
/** How long the model thinks before it answers, and how much that is, of 10. Without a value, as long as it does by itself. */
export const THINKING = [
  { value: undefined, name: "Automatic", much: undefined },
  { value: "low", name: "Low", much: 3 },
  { value: "medium", name: "Medium", much: 6 },
  { value: "high", name: "High", much: 10 },
] as const;

/** Which of its changes wait until the person approves them: all, those that could lose something, or none. */
export const PERMISSIONS = [
  { value: "ask", name: "Ask for approval", about: "Always ask before it changes anything" },
  { value: "safe", name: "Approve for me", about: "Only ask when a change could lose something" },
  { value: "full", name: "Full access", about: "Make every change right away, without asking" },
] as const;

export type AssistantLook = {
  model: string;
  thinking?: "low" | "medium" | "high";
  permission: (typeof PERMISSIONS)[number]["value"];
  /** Open, it is a panel at the page's right. Else its card floats over the page, as it always opens (Assistant.show). */
  panel?: boolean;
  /** Where the card was dragged: how far from the page's right and lower edge. Without it, in the corner. */
  at?: { right: number; bottom: number };
  /** The size the card was dragged to, each way by itself, and how wide the panel was. Without them, the usual ones. */
  width?: number;
  height?: number;
  wide?: number;
};
const KEY = "ask-alto";
/** What is kept. `approvals`: each person's `permission`, by their mark (chooser). The one without a name, and `asks` from before it, count only where they ask, for everybody, until somebody chooses. */
type Look = Partial<AssistantLook> & { approvals?: Record<string, AssistantLook["permission"]>; asks?: boolean };
// Whose page it is may change while it is open, or be known only later: what is approved goes with it.
const own = ownKept({
  left: () => over(),
  known() {
    const chosen = early;
    over();
    if (chosen) setAssistantLook({ permission: chosen });
  },
});
/** A choice made while waiting belongs to whoever signs in, or just this page if nobody does. */
let early: AssistantLook["permission"] | undefined;
/** Who is signed in, as a mark; null for nobody, undefined until it is known. */
function chooser(): string | null | undefined {
  const who = own.who();
  if (signIn.pending || who === undefined) return undefined;
  return who === "nobody" ? null : markOf(who);
}
function lookKept(guest?: AssistantLook["permission"]): AssistantLook {
  const { asks, approvals, permission = asks ? "ask" : "safe", ...was } = kept<Look>(KEY) ?? {};
  const mark = chooser();
  // A word this build doesn't know asks.
  const known = (word: unknown) => PERMISSIONS.find((p) => p.value === word)?.value ?? "ask";
  // Not known yet, they may be anybody who chose here.
  const strict = known(permission) === "ask" || (mark === undefined && Object.values(approvals ?? {}).some((word) => known(word) === "ask"));
  const chosen = mark === null ? guest : mark && approvals?.[mark];
  return {
    ...was,
    model: MODELS.find((m) => m.id === modelNow(was.model ?? ""))?.id ?? "claude-sonnet-5-6",
    // A word this build doesn't know: it thinks as long as it does by itself.
    thinking: THINKING.find((t) => t.value === was.thinking)?.value,
    permission: strict ? "ask" : known(chosen ?? "safe"),
  };
}
let look = lookKept();
const hear = new Set<() => void>();
// Set in another window, it holds here too, for the next change of an answer that is under way. Where the card is stays each window's.
function again(guest?: AssistantLook["permission"]) {
  const { model, thinking, permission } = lookKept(guest);
  look = { ...look, model, thinking, permission };
  for (const fn of [...hear]) fn();
}
const over = () => ((early = undefined), again());
addEventListener("storage", (e: StorageEvent) => void (e.key === KEPT + KEY && e.newValue !== null && again()));
signIn.started = over;
signIn.stillNobody = () => {
  // The choice was already written. Writing it again could replace a later choice from another window.
  const chosen = early;
  early = undefined;
  again(chosen);
};

export const assistantLook = (): AssistantLook => look;
export function setAssistantLook(to: Partial<AssistantLook>) {
  look = { ...look, ...to };
  // Only what was set here: another window may have set the rest since.
  if (to.permission && chooser() === undefined) early = to.permission;
  const mark = to.permission && chooser();
  change<Look>(KEY, (was) => ({ ...was, ...to, ...(mark && { permission: undefined, asks: undefined, approvals: { ...was?.approvals, [mark]: to.permission! } }) }));
  for (const fn of [...hear]) fn();
}
export const useAssistantLook = (): AssistantLook =>
  useSyncExternalStore((fn) => (hear.add(fn), () => void hear.delete(fn)), assistantLook, assistantLook);
