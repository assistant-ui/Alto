import { cleanText } from "./shown-name.ts";

const draft = "https://json-schema.org/draft/2020-12/schema";
const steps = { interview: "Interview", next: "Next", hold: "Hold", reject: "Reject" };
const replies = { accepted: "Accept", tentative: "Tentative", declined: "Decline" };

export const screenTypes = {
  candidate: {
    name: "Candidate",
    description: "One candidate and the screening note for their application.",
    answer: {
      $schema: draft, type: "object", additionalProperties: false, required: ["step"],
      properties: { step: { enum: Object.keys(steps) } },
    },
  },
  "calendar-invite": {
    name: "Calendar invite",
    description: "One invite and the events around it.",
    answer: {
      $schema: draft, type: "object", additionalProperties: false, required: ["start", "answer"],
      properties: { start: { type: "string", format: "date-time" }, answer: { enum: Object.keys(replies) } },
    },
  },
  mail: {
    name: "Mail",
    description: "A plain text email or an unsent draft without id or date. No screen sends mail. Sending stays with Inbox.",
  },
} as const;

export const screenActions = ["view", "edit", "respond"] as const;
type Registry = typeof screenTypes;
export type ScreenType = keyof Registry;
export type ScreenAction = typeof screenActions[number];
export type ScreenRequest = {
  [T in ScreenType]: { type: T; action?: "answer" extends keyof Registry[T] ? ScreenAction : Exclude<ScreenAction, "respond"> }
}[ScreenType];

export function actionsFor(type: ScreenType) {
  return screenActions.filter(action => action !== "respond" || "answer" in screenTypes[type]);
}

/** Inbox entries written before the registry keep their original meaning. */
export function screenType(value: unknown): ScreenType | undefined {
  if (value === "alto-os.com/candidate") return "candidate";
  if (value === "alto-os.com/calendar-invite") return "calendar-invite";
  if (typeof value === "string" && Object.hasOwn(screenTypes, value)) return value as ScreenType;
}

// Date.parse alone accepts a bare date and rolls February 30 into March.
export function realTime(value: string) {
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return false;
  return /^T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.test(value.slice(10)) && Number.isFinite(Date.parse(value));
}

function record(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

/** The ID and name belong to the entry the person read. The screen may know that record under another name. */
export function readAnswer(type: ScreenType, data: unknown, value: unknown) {
  const fields = record(value);
  if (!fields) return;
  const { step, start, answer } = fields;
  const entry = record(data);
  const result = <T>(answer: T, verb: string, id: unknown, name: unknown) => ({
    ...(typeof id === "string" && /\S/.test(id) && { id }),
    answer,
    sentence: cleanText(verb + ": " + (cleanText(name, 120) ?? screenTypes[type].name), 120)!,
  });
  if (type === "candidate" && typeof step === "string" && Object.hasOwn(steps, step)) {
    return result({ step }, steps[step as keyof typeof steps], entry?.id, entry?.name);
  }
  const invite = record(entry?.invite);
  // The start says which time was answered. Another one than the entry's isn't what the person read.
  if (type === "calendar-invite" && typeof start === "string" && realTime(start) && Date.parse(start) === Date.parse(String(invite?.start)) &&
      typeof answer === "string" && Object.hasOwn(replies, answer)) {
    return result({ start, answer }, replies[answer as keyof typeof replies], invite?.id, invite?.title);
  }
}
