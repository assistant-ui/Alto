// A website embedding an app with @assistant-ui/appos-host, for embed.spec.ts. The page
// is served by the dev dashboard (an allowed sandbox parent); the query says
// which bundle, sandbox, default permission and color scheme to use, how
// the fake AI service answers, (inset) a margin around the app, and
// (errors) where the app's error reports go.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AiError,
  type AiService,
  type ColorSchemePreference,
  type PermissionState,
} from "../../../packages/appos-host/src/index";
import { AppOSApp } from "../../../packages/appos-host/src/react";

const q = new URLSearchParams(location.search);
const mode = q.get("ai") ?? "echo";
const calls: { model?: string; text: string }[] = [];
(window as unknown as { aiCalls: typeof calls }).aiCalls = calls;

const ai: AiService = async function* ({ options, model }) {
  const prompt = options.prompt as { role: string; content: { text: string }[] }[];
  const text = [...prompt].reverse().find((m) => m.role === "user")?.content[0]?.text ?? "";
  calls.push({ model, text });
  if (mode === "limited") throw new AiError("rate-limited", "Too many requests. Try again in 30 s.");
  yield { type: "stream-start", warnings: [] };
  yield { type: "text-start", id: "1" };
  for (const word of ["fake", " reply", ` to ${text}`]) yield { type: "text-delta", id: "1", delta: word };
  yield { type: "text-end", id: "1" };
  // AI SDK v4 shapes: streamText reads them (tests/e2e/next.spec.ts).
  const tokens = { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined };
  yield {
    type: "finish",
    finishReason: { unified: "stop", raw: undefined },
    usage: { inputTokens: tokens, outputTokens: { total: undefined, text: undefined, reasoning: undefined } },
  };
};

/** The site's theme toggle: window.setScheme("dark") in tests. */
function Page() {
  const [scheme, setScheme] = useState((q.get("scheme") ?? "system") as ColorSchemePreference);
  (window as unknown as { setScheme: typeof setScheme }).setScheme = setScheme;
  return (
    <AppOSApp
      src={q.get("src")!}
      sandbox={q.get("sandbox")!}
      services={{ ai }}
      permissions={{ ai: (q.get("permission") ?? "granted") as PermissionState }}
      colorScheme={scheme}
      forwardErrors={q.get("errors") ?? undefined}
      style={{ height: "100%", boxSizing: "border-box", padding: q.get("inset") ?? 0 }}
    />
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
