import * as z from "zod";

const subject = z.string().min(1).max(160);
export const message = z.strictObject({ to: z.string().min(1).max(160), subject, body: z.string().max(2000) });
const id = z.string().min(1).max(64);
export const receipt = z.strictObject({ draftId: id });
export const summaries = z.array(z.strictObject({ id, subject, preview: z.string().max(120) }));
export type Message = z.infer<typeof message>;
export type Summary = z.infer<typeof summaries>[number];

// The build and the pages use the same schemas.
export const views = {
  "/reply.html": {
    inputSchema: message.toJSONSchema(),
    outputSchema: receipt.toJSONSchema(),
    actions: ["saveDraft"],
  },
  "/drafts.html": { inputSchema: summaries.toJSONSchema() },
};
