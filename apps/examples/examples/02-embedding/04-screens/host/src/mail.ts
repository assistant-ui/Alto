import { useState } from "react";
import { unstable_tool as tool } from "@alto-os/shell";
import * as z from "zod";

const drafts = [
  { id: "proof", to: "Maya", subject: "Approve the print proof", body: "The cover looks good. Let’s go ahead with the first run." },
  { id: "visit", to: "Sam", subject: "Friday’s studio visit", body: "Could you come by at ten? I’ll meet you downstairs." },
];

// Mail's storage adapter. Each command keeps its draft ID here, outside the frame.
export function useMail() {
  const [saved, setSaved] = useState(drafts);
  const [editors] = useState(() =>
    drafts.map(({ id, ...input }) => ({
      id,
      input,
      actions: {
        saveDraft: tool({
          needsPress: true,
          inputSchema: z.strictObject({ body: z.string().max(2000) }),
          execute({ body }) {
            setSaved((all) => all.map((d) => (d.id === id ? { ...d, body } : d)));
          },
        }),
      },
    })),
  );
  const summaries = saved.map(({ id, subject, body }) => ({ id, subject, preview: body.slice(0, 120) }));
  return { editors, summaries };
}
