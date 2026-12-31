import * as z from "zod";

const subject = z.string().min(1).max(160);
export const message = z.strictObject({ to: z.string().min(1).max(160), subject, body: z.string().max(2000) });
export const reply = message.extend({ canSave: z.boolean() });
const id = z.string().min(1).max(64);
export const receipt = z.strictObject({ draftId: id });
export const summaries = z.array(z.strictObject({ id, subject, preview: z.string().max(120) }));
export type Message = z.infer<typeof message>;
export type Summary = z.infer<typeof summaries>[number];

// The Vite plugin and both pages use the same input validators.
export const screens = [
  { html: "reply.html", title: "Reply", input: reply },
  { html: "drafts.html", title: "Saved drafts", input: summaries },
];
