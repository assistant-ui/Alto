import { useCallback, useRef, useState } from "react";
import { unstable_tool as tool } from "@alto-os/shell";
import * as z from "zod";
import { replyPages, screen } from "./screen";

const drafts = [
  { id: "proof", to: "Maya", subject: "Approve the print proof", body: "The cover looks good. Let’s go ahead with the first run." },
  { id: "visit", to: "Sam", subject: "Friday’s studio visit", body: "Could you come by at ten? I’ll meet you downstairs." },
];

const receipt = z.strictObject({ draftId: z.string() });
const outcome = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("completed"), value: receipt }),
  z.strictObject({ status: z.literal("cancelled") }),
]);
export type Outcome = z.infer<typeof outcome>;

// Mail's storage adapter. Each reply keeps its authorized draft ID outside the frame.
export function useMail() {
  const records = useRef(drafts);
  const [saved, setSaved] = useState(drafts);

  const reply = useCallback(({ threadId }: { threadId: string }) => {
    const draft = records.current.find((d) => d.id === threadId);
    if (!draft) throw new Error("Choose a thread in this mailbox.");
    const { id, ...input } = draft;
    const { promise, resolve } = Promise.withResolvers<Outcome>();
    let closed = false;
    let written = false;

    function finish(result: Outcome) {
      if (closed) return;
      if (result.status === "completed" && (!written || result.value.draftId !== id)) throw new Error("Save this draft first.");
      closed = true;
      resolve(result);
    }

    const tools = {
      writeBody: tool({
        needsPress: true,
        inputSchema: z.strictObject({ body: z.string().max(2000) }),
        outputSchema: receipt,
        execute({ body }) {
          if (closed) throw new Error("Open the reply again.");
          records.current = records.current.map((d) => (d.id === id ? { ...d, body } : d));
          setSaved(records.current);
          written = true;
          return { draftId: id };
        },
      }),
      finishReply: tool({ inputSchema: outcome, execute: finish }),
    };
    return { to: input.to, ...replyPages("/reply.html", input, tools), result: promise, cancel: () => finish({ status: "cancelled" }) };
  }, []);

  const summaries = saved.map(({ id, subject, body }) => ({ id, subject, preview: body.slice(0, 120) }));
  return { reply, threads: saved.map((draft) => draft.id), list: screen("/drafts.html", summaries) };
}
