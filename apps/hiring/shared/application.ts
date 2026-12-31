import type { Data } from "../../shared/collection";

/** What a new application waits for. */
export const SCREEN = "Screen";

/** The longest application, in characters. */
export const MAX_TEXT = 20_000;

export const STEPS = ["interview", "hold", "reject"] as const;
export type Step = (typeof STEPS)[number];
export const DECIDE: Record<Step, string> = { interview: "Interview", hold: "Hold", reject: "Reject" };
export type Application = { name: string; role: string; email: string; text: string; note: string; step?: Step };

const words = (value: unknown) => (typeof value === "string" ? value : "");

/** An application as it was kept by any build: whatever of it is missing, or isn't words, reads as empty. */
export const read = (data: Data): Application => ({ name: words(data.name), role: words(data.role), email: words(data.email), text: words(data.text), note: words(data.note), step: STEPS.find((step) => step === data.step) });
