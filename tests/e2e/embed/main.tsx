// A website embedding an app with appos-host, for embed.spec.ts. The page
// is served by the dev dashboard (an allowed sandbox parent); the query says
// which bundle, sandbox and default permission to use, and how the fake AI
// service answers.
import { createRoot } from "react-dom/client";
import { AiError, AppOSApp, type AiService, type PermissionState } from "../../../packages/appos-host/src/index";

const q = new URLSearchParams(location.search);
const mode = q.get("ai") ?? "echo";
const calls: { model?: string; text: string }[] = [];
(window as unknown as { aiCalls: typeof calls }).aiCalls = calls;

const ai: AiService = async function* ({ options, model }) {
  const prompt = options.prompt as { content: { text: string }[] }[];
  const text = prompt[0]?.content[0]?.text ?? "";
  calls.push({ model, text });
  if (mode === "limited") throw new AiError("rate-limited", "Too many requests. Try again in 30 s.");
  yield { type: "stream-start", warnings: [] };
  for (const word of ["fake", " reply", ` to ${text}`]) yield { type: "text-delta", id: "1", delta: word };
  yield { type: "finish", finishReason: "stop", usage: {} };
};

createRoot(document.getElementById("root")!).render(
  <AppOSApp
    src={q.get("src")!}
    sandbox={q.get("sandbox")!}
    services={{ ai }}
    permissions={{ ai: (q.get("permission") ?? "granted") as PermissionState }}
    style={{ height: "100%" }}
  />,
);
