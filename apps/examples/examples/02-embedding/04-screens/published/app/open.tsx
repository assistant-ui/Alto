import { alto } from "@alto-os/sdk";
import { createRoot } from "react-dom/client";
import { Compose, EmailList, Mail } from "./mail";
import { message, receipt, summaries } from "./screens";

const site = alto.experimental.site<{
  readView(): { path: string; data: unknown };
  writeBody(input: { body: string }): { draftId: string };
  finishReply(result: { status: "completed"; value: { draftId: string } } | { status: "cancelled" }): void;
}>();
const root = createRoot(document.getElementById("root")!);

async function open() {
  const tools = await site.tools();
  if (!tools.some((t) => t.name === "readView")) return <Mail />;
  const { path, data } = await site.call("readView");
  if (path === "/drafts.html") return <EmailList input={summaries.parse(data)} />;
  if (path !== "/reply.html") throw new Error("Choose a Mail page.");
  const input = message.parse(data);
  async function save(body: string) {
    const value = receipt.parse(await site.call("writeBody", { body }));
    await site.call("finishReply", { status: "completed", value });
  }
  const cancel = () => site.call("finishReply", { status: "cancelled" });
  return <Compose input={input} save={tools.some((t) => t.name === "writeBody") ? save : undefined} cancel={cancel} />;
}

export function openMail() {
  void open().then(
    (page) => root.render(page),
    () => root.render(<p role="alert">Couldn’t open Mail. Check the page and its input.</p>),
  );
}

export { openMail as openReply, openMail as openDrafts };
