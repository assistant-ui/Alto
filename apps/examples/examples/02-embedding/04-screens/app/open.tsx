import { alto } from "@alto-os/sdk";
import { createRoot } from "react-dom/client";
import { Compose, EmailList, Mail } from "./mail";
import { receipt, reply, summaries } from "./screens";

const site = alto.experimental.site<{
  writeBody(input: { body: string }): { draftId: string };
  finishReply(result: { status: "completed"; value: { draftId: string } } | { status: "cancelled" }): void;
}>();
const root = createRoot(document.getElementById("root")!);
const failed = <p role="alert">Couldn’t open Mail. Check the page input.</p>;

export function openMail() {
  root.render(<Mail />);
}

export function openDrafts() {
  return alto.onData((data) => {
    const list = summaries.safeParse(data);
    root.render(list.success ? <EmailList input={list.data} /> : failed);
  });
}

export function openReply() {
  return alto.onData((data) => {
    const draft = reply.safeParse(data);
    if (!draft.success) return root.render(failed);

    async function save(body: string) {
      const value = receipt.parse(await site.call("writeBody", { body }));
      await site.call("finishReply", { status: "completed", value });
    }
    const cancel = () => site.call("finishReply", { status: "cancelled" });
    root.render(<Compose input={draft.data} save={draft.data.canSave ? save : undefined} cancel={cancel} />);
  });
}
