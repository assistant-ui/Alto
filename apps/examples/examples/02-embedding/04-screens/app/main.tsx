import { alto } from "@alto-os/sdk";
import { createRoot } from "react-dom/client";
import { Compose, EmailList, Mail } from "./mail";
import { screens } from "./screens";

const site = alto.experimental.site<{
  readScreen(): unknown;
  saveDraft(input: { body: string }): void;
}>();

function problem(message: string) {
  return (
    <p role="alert" className="p-4">
      {message}
    </p>
  );
}

async function openMail() {
  const tools = await site.tools();
  if (!tools.some((tool) => tool.name === "readScreen")) return <Mail />;

  const request = screens.safeParse(await site.call("readScreen"));
  if (!request.success) return problem("Choose EmailList or Compose and check its input.");

  const { screen, input } = request.data;
  if (screen === "EmailList") return <EmailList input={input} />;
  if (!tools.some((tool) => tool.name === "saveDraft")) {
    return problem("Offer saveDraft to open Compose.");
  }
  return <Compose input={input} save={(body) => site.call("saveDraft", { body })} />;
}

const root = createRoot(document.getElementById("root")!);
root.render(
  <p role="status" className="p-4">
    Opening Mail…
  </p>,
);
openMail().then(
  (page) => root.render(page),
  () => root.render(problem("Couldn’t read the screen. Reload to try again.")),
);
