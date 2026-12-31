import { alto } from "@alto-os/sdk";
import { Compose, EmailList, Mail } from "./mail";
import { screens } from "./screens";

const site = alto.experimental.site<{
  readScreen(): unknown;
  saveDraft(input: { body: string }): void;
}>();

export async function openMail() {
  const tools = await site.tools();
  if (!tools.some((tool) => tool.name === "readScreen")) return <Mail />;
  const { screen, input } = screens.parse(await site.call("readScreen"));
  if (screen === "EmailList") return <EmailList input={input} />;

  const save = tools.some((tool) => tool.name === "saveDraft") ? (body: string) => site.call("saveDraft", { body }) : undefined;
  return <Compose input={input} save={save} />;
}
