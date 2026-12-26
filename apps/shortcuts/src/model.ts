import { z } from "zod";

export const MAX_INPUT = 20_000;
export const MAX_STEPS = 16;
export const MAX_SHORTCUTS = 50;
export const MAX_BYTES = 100 * 1024;

/** One line of text: a step's parameter or a list's title. */
const line = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\r\n]*$/);
const step = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("split"), by: z.enum(["commas", "lines", "semicolons"]) }),
  z.strictObject({ kind: z.literal("unique"), matchCase: z.boolean() }),
  z.strictObject({ kind: z.literal("tasks") }),
  z.strictObject({ kind: z.literal("links") }),
  z.strictObject({ kind: z.literal("sort"), descending: z.boolean() }),
  z.strictObject({ kind: z.literal("clean") }),
  z.strictObject({ kind: z.literal("filter"), keep: z.boolean(), text: line(200) }),
  z.strictObject({ kind: z.literal("replace"), find: line(200), with: line(200) }),
  z.strictObject({ kind: z.literal("extract"), what: z.enum(["emails", "tags", "mentions", "numbers"]) }),
  z.strictObject({ kind: z.literal("limit"), from: z.enum(["first", "last"]), count: z.number().int().min(1).max(1000) }),
  z.strictObject({ kind: z.literal("template"), text: line(200).describe("Each item’s new text: {item} is the item (required), {n} its number, {date} the day.") }),
  z.strictObject({ kind: z.literal("count") }),
  /** Sends the items and instruction to the AI model set up in Alto Settings, only after confirmation. */
  z.strictObject({ kind: z.literal("ai"), prompt: line(500) }),
]);
export const shortcut = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  name: line(80).refine((name) => !!name.trim()),
  icon: z.enum(["basket", "tasks", "links", "bolt"]),
  input: z.string().max(MAX_INPUT),
  ask: z.boolean().optional().describe("Ask the person for the note at each run instead of saving one. input is then empty."),
  steps: z.array(step).max(MAX_STEPS),
  title: line(80).describe("The list’s title. {date} in it becomes the day of the run."),
  format: z.enum(["checklist", "bullets", "numbered", "plain"]),
  first: z.enum(["copy", "download"]).describe("The result’s main button. The other one stays beside it."),
});
export type Shortcut = z.infer<typeof shortcut>;
export type Step = z.infer<typeof step>;
export type Library = { rev: number; shortcuts: Shortcut[] };

export function readShortcuts(value: unknown): Shortcut[] {
  const parsed = z.array(shortcut).max(MAX_SHORTCUTS).safeParse(value);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[1] === "input" && issue.code === "too_big")) throw new Error("Shorten the note to 20,000 characters.");
    throw new Error("Invalid shortcuts. Choose a file exported by Shortcuts.");
  }
  if (parsed.data.some((s) => s.ask && s.input)) throw new Error("Clear the saved note before turning on Ask each run.");
  if (new Set(parsed.data.map((s) => s.id)).size !== parsed.data.length) throw new Error("Invalid shortcuts. Each shortcut needs a different ID.");
  if (new TextEncoder().encode(JSON.stringify(parsed.data)).length > MAX_BYTES)
    throw new Error("This library is over 100 KB. Shorten a note or export and remove a shortcut.");
  return parsed.data;
}

export const examples: Shortcut[] = [
  {
    id: "shopping",
    name: "Shopping list",
    icon: "basket",
    input: "Coffee, bread, milk, bread, apples",
    steps: [
      { kind: "split", by: "commas" },
      { kind: "unique", matchCase: false },
    ],
    title: "Groceries",
    format: "checklist",
    first: "copy",
  },
  {
    id: "meeting",
    name: "Meeting tasks",
    icon: "tasks",
    input: "# Monday standup\n- [x] Review the mockups\n- [ ] Send the meeting notes\n- [ ] Book a room for Friday",
    steps: [{ kind: "tasks" }, { kind: "unique", matchCase: false }],
    title: "Follow-up",
    format: "checklist",
    first: "copy",
  },
  {
    id: "reading",
    name: "Save links",
    icon: "links",
    input: "https://developer.mozilla.org/en-US/docs/Web?utm_source=email#reference\nhttps://www.youtube.com/watch?v=aqz-KE-bpKQ&fbclid=abc&t=30",
    steps: [{ kind: "links" }, { kind: "unique", matchCase: true }],
    title: "Reading list",
    format: "bullets",
    first: "download",
  },
];

export function newShortcut(name: string): Shortcut {
  return { id: crypto.randomUUID(), name, icon: "bolt", input: "", steps: [], format: "checklist", title: name, first: "copy" };
}
